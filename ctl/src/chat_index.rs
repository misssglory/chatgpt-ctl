//! Project-scoped chat index. GitHub identity comes from the configured hook root's
//! origin (never from incidental URLs in a conversation).
use super::pick_chat_lines;
use anyhow::{Context, Result};
use chrono::{DateTime, Local, Utc};
use std::collections::HashMap;
use std::io::{self, IsTerminal};
use std::path::{Path, PathBuf};
use std::process::Command;
use tokio_postgres::Client;
use uuid::Uuid;

pub(super) enum Scope {
    Folder(PathBuf),
    Repo(String),
    All,
}

impl Scope {
    pub(super) fn from_args(folder: Option<PathBuf>, repo: Option<String>, all: bool) -> Result<Self> {
        if all {
            return Ok(Self::All);
        }
        if let Some(repo) = repo {
            let name = if repo == "." {
                github_origin(Path::new(".")).context("current directory has no GitHub origin; use --repo OWNER/REPO")?
            } else {
                github_repo(&repo, true).context("expected a GitHub repository (OWNER/REPO or GitHub remote URL)")?
            };
            return Ok(Self::Repo(name));
        }
        let folder = folder.unwrap_or_else(|| PathBuf::from("."));
        let root = folder.canonicalize().with_context(|| format!("resolve hook folder {}", folder.display()))?;
        anyhow::ensure!(root.is_dir(), "hook folder is not a directory: {}", root.display());
        Ok(Self::Folder(root))
    }

    fn label(&self) -> String {
        match self {
            Self::Folder(path) => format!("hook folder {}", clean(&path.to_string_lossy())),
            Self::Repo(name) => format!("GitHub {name}"),
            Self::All => "all configured hooks".into(),
        }
    }

    fn matches_folder(&self, path: &Path) -> bool {
        match self {
            Self::Folder(root) => path == root.as_path() || path.canonicalize().ok().as_ref() == Some(root),
            _ => true,
        }
    }

    fn matches_repo(&self, repo: Option<&str>) -> bool {
        match self {
            Self::Repo(name) => repo == Some(name.as_str()),
            _ => true,
        }
    }
}

/// Normalize GitHub origins without accepting local paths or lookalike domains.
/// Bare owner/repo is accepted only for an explicitly supplied search argument.
fn github_repo(value: &str, allow_short: bool) -> Option<String> {
    let value = value.trim().to_ascii_lowercase();
    let path = [
        "https://github.com/", "http://github.com/", "git://github.com/",
        "git@github.com:", "ssh://git@github.com/", "ssh://git@github.com:22/",
        "ssh://git@ssh.github.com:443/",
    ].iter().find_map(|prefix| value.strip_prefix(*prefix))
        .or_else(|| if allow_short { Some(value.strip_prefix("github.com/").unwrap_or(&value)) } else { None })?;
    let path = path.trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    if owner.is_empty() || repo.is_empty() || repo == "." || repo == ".."
        || !owner.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || !repo.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.')) {
        return None;
    }
    Some(format!("{owner}/{repo}"))
}

fn github_origin(folder: &Path) -> Option<String> {
    let output = Command::new("git")
        .arg("-C").arg(folder)
        .args(["remote", "get-url", "origin"])
        .env_remove("GIT_DIR").env_remove("GIT_WORK_TREE")
        .output().ok()?;
    if !output.status.success() {
        return None;
    }
    github_repo(std::str::from_utf8(&output.stdout).ok()?, false)
}

#[derive(Debug)]
struct Hook {
    folder: String,
    repo: Option<String>,
    enabled: bool,
}

#[derive(Debug)]
struct IndexedChat {
    id: Uuid,
    title: String,
    last_at: Option<DateTime<Utc>>,
    message_count: i64,
    text_bytes: i64,
    hook: Hook,
}

async fn load(client: &Client, scope: &Scope) -> Result<Vec<IndexedChat>> {
    // Resolve each distinct working tree only once. Never fetch from GitHub,
    // execute hook stages, scan browser panes, or read conversation text in Rust.
    let rows = client.query("SELECT chat_id, folder, enabled FROM chat_hooks", &[]).await?;
    let mut origins: HashMap<String, Option<String>> = HashMap::new();
    let mut hooks = HashMap::new();
    for row in rows {
        let id: Uuid = row.get(0);
        let folder: String = row.get(1);
        let path = Path::new(&folder);
        if !scope.matches_folder(path) {
            continue;
        }
        let repo = origins.entry(folder.clone()).or_insert_with(|| github_origin(path)).clone();
        if scope.matches_repo(repo.as_deref()) {
            hooks.insert(id, Hook { folder, repo, enabled: row.get(2) });
        }
    }
    if matches!(scope, Scope::Repo(_)) {
        let unknown = origins.values().filter(|repo| repo.is_none()).count();
        if unknown > 0 {
            eprintln!("{unknown} hook folder(s) have no readable GitHub origin; use --folder or browse all hooks to find them.");
        }
    }
    if hooks.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = hooks.keys().copied().collect();
    // Only aggregate messages belonging to matched chats; the numeric size is
    // stored UTF-8 message content, not PostgreSQL storage or attachment size.
    let rows = client.query(r#"
        SELECT c.id, COALESCE(NULLIF(c.title, ''), '(untitled)'),
               COALESCE(m.last_activity, c.last_message_at, c.updated_at) AS last_at,
               COALESCE(m.message_count, 0), COALESCE(m.text_bytes, 0)
          FROM chats c
          LEFT JOIN (
              SELECT chat_id, COUNT(*) AS message_count,
                     SUM(octet_length(content)) AS text_bytes,
                     MAX(COALESCE(completed_at, created_at)) AS last_activity
                FROM messages WHERE chat_id = ANY($1::uuid[]) GROUP BY chat_id
          ) m ON m.chat_id = c.id
         WHERE c.id = ANY($1::uuid[])
         ORDER BY last_at DESC NULLS LAST, c.id DESC
    "#, &[&ids]).await?;
    Ok(rows.into_iter().filter_map(|row| {
        let id: Uuid = row.get(0);
        Some(IndexedChat {
            id, title: row.get(1), last_at: row.get(2), message_count: row.get(3),
            text_bytes: row.get(4), hook: hooks.remove(&id)?,
        })
    }).collect())
}

/// Keep terminal controls (including ANSI escapes, tabs and line breaks) out of
/// titles and paths. Only the formatting generated by the CLI may contain ANSI.
fn clean(value: &str) -> String {
    value.chars().map(|c| if c.is_control() { ' ' } else { c }).collect()
}

fn size_label(bytes: i64) -> String {
    if bytes >= 1024 * 1024 * 1024 {
        format!("{:.1} GiB", bytes as f64 / (1024.0 * 1024.0 * 1024.0))
    } else if bytes >= 1024 * 1024 {
        format!("{:.1} MiB", bytes as f64 / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{:.1} KiB", bytes as f64 / 1024.0)
    } else {
        format!("{bytes} B")
    }
}

fn paint(value: &str, code: &str, color: bool) -> String {
    if color { format!("\x1b[{code}m{value}\x1b[0m") } else { value.into() }
}

const HEADER: &str = "LAST INDEXED (LOCAL)  MSGS       TEXT     HOOK      TITLE  |  REPOSITORY  |  FOLDER  |  CHAT ID";

impl IndexedChat {
    fn display(&self, color: bool) -> String {
        let date = self.last_at.as_ref().map(|d| d.with_timezone(&Local).format("%Y-%m-%d %H:%M:%S").to_string())
            .unwrap_or_else(|| "-".into());
        let state = if self.hook.enabled { "enabled" } else { "disabled" };
        format!("{}  {}  {}  {}  {}  |  {}  |  {}  |  {}",
            paint(&format!("{date:<19}"), "36", color),
            paint(&format!("{:>5}", self.message_count), "33", color),
            paint(&format!("{:>10}", size_label(self.text_bytes)), "32", color),
            paint(&format!("{state:<8}"), if self.hook.enabled { "32" } else { "90" }, color),
            paint(&clean(&self.title), "1", color),
            paint(self.hook.repo.as_deref().unwrap_or("-"), "35", color),
            clean(&self.hook.folder), self.id)
    }

    fn picker_line(&self) -> String {
        format!("{}\t{}\n", self.id, self.display(true))
    }
}

/// List or select hook-associated conversations. The hidden UUID is never
/// reconstructed from a title, so duplicate titles select the correct chat.
pub(super) async fn browse(client: &Client, scope: Scope, interactive: bool) -> Result<Option<Uuid>> {
    let chats = load(client, &scope).await?;
    if chats.is_empty() {
        println!("No chats for {}", scope.label());
        return Ok(None);
    }
    if interactive {
        let header = format!("{} — Enter opens chat, Esc cancels\n{HEADER}", scope.label());
        pick_chat_lines(chats.iter().map(IndexedChat::picker_line), &header)
    } else {
        let color = io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none();
        println!("{HEADER}");
        for chat in &chats {
            println!("{}", chat.display(color));
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_origins_normalize_across_protocols_and_case() {
        for url in [
            "https://github.com/MisssGlory/ChatGPT-CTL.git",
            "git@github.com:misssglory/chatgpt-ctl.git",
            "ssh://git@github.com/misssglory/chatgpt-ctl/",
            "ssh://git@ssh.github.com:443/misssglory/chatgpt-ctl.git",
        ] {
            assert_eq!(github_repo(url, false).as_deref(), Some("misssglory/chatgpt-ctl"));
        }
        assert_eq!(github_repo("MisssGlory/ChatGPT-CTL", true).as_deref(), Some("misssglory/chatgpt-ctl"));
        for bad in ["owner/repo", "https://github.com.evil/owner/repo", "/local/path", "https://github.com/owner/repo/pull/5"] {
            assert!(github_repo(bad, false).is_none());
        }
        assert!(github_repo("owner/repo/extra", true).is_none());
    }

    #[test]
    fn folder_repo_and_all_scopes_match_without_title_guessing() {
        let root = Scope::Folder(PathBuf::from("/project"));
        assert!(root.matches_folder(Path::new("/project")));
        assert!(!root.matches_folder(Path::new("/project-other")));
        let repo = Scope::Repo("owner/project".into());
        assert!(repo.matches_repo(Some("owner/project")));
        assert!(!repo.matches_repo(Some("other/project")));
        assert!(!repo.matches_repo(None));
        assert!(Scope::All.matches_repo(None));
    }

    #[test]
    fn picker_preserves_id_and_sanitizes_title_and_path() {
        let chat = IndexedChat {
            id: Uuid::nil(), title: "title\n\t\x1b[31m".into(),
            last_at: None, message_count: 7, text_bytes: 2048,
            hook: Hook { folder: "/project\tname".into(), repo: Some("owner/project".into()), enabled: false },
        };
        let row = chat.picker_line();
        let (id, rest) = row.split_once('\t').unwrap();
        assert_eq!(id, Uuid::nil().to_string());
        assert_eq!(rest.lines().count(), 1);
        assert!(!rest.contains('\t'));
        let display = chat.display(false);
        assert!(!display.contains('\x1b'));
        assert!(display.contains("2.0 KiB"));
        assert!(display.contains("disabled"));
        assert!(display.contains("owner/project"));
        assert_eq!(size_label(0), "0 B");
        assert_eq!(size_label(1024 * 1024), "1.0 MiB");
    }
}
