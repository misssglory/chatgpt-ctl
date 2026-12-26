//! chatgpt-ctl — browse ChatGPT history persisted by chatgpt-history-watcher.
//!
//! Autocompletion:
//!   - Shell: `chatgpt-ctl completions bash|zsh|fish` (clap command/option completions)
//!   - Dynamic chat candidates: hidden `__complete-chat` helper for shell integrations
//!   - Interactive: `open` / `history` without an argument complete DB chat titles / UUIDs.

mod watch;
mod send_composer;
mod chat_index;

use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use clap::{CommandFactory, Parser, Subcommand, ValueEnum};
use clap_complete::{generate, Shell};
use rustyline::completion::{Completer, Pair};
use rustyline::error::ReadlineError;
use rustyline::highlight::Highlighter;
use rustyline::hint::Hinter;
use rustyline::validate::Validator;
use rustyline::{CompletionType, Config, Context as RlContext, Editor, Helper};
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::Command;
use tokio_postgres::{Client, NoTls};
use uuid::Uuid;

#[derive(Parser, Debug)]
#[command(name = "chatgpt-ctl", version, about = "Watch / query ChatGPT history from PostgreSQL")]
struct Cli {
    /// Postgres connection string (default: CHATGPT_DATABASE_URL or local chatgpt_history)
    #[arg(long, env = "CHATGPT_DATABASE_URL", global = true)]
    database_url: Option<String>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Print the CLI version (same as --version).
    Version,

    /// Rename a chat through the native ChatGPT browser interface.
    Rename {
        /// New title
        title: String,
        /// Chat UUID, title, or open pane index; defaults to virtual focus
        #[arg(short = 'c', long = "chat", allow_hyphen_values = true)]
        chat: Option<String>,
    },

    /// List chats (most recently updated first); --open shows only live open panes
    Chats {
        /// Show only chats currently open in watcher browser panes (live OPEN# order)
        #[arg(short = 'o', long = "open")]
        open_only: bool,
        /// Max rows (0 = all chats across all browser profiles)
        #[arg(short, long, default_value_t = 0)]
        limit: i64,
        /// Case-insensitive title substring filter
        #[arg(short, long)]
        query: Option<String>,
        /// Refresh all chats and titles from the live sidebar before listing
        #[arg(short, long)]
        refresh: bool,
    },

    /// Send to virtual focus, or select a chat with -c UUID/TITLE/OPEN_INDEX. Updates focus and activates its browser pane.
    Send {
        /// Optional message text. Without arguments, launch the Ratatui message composer.
        text: Option<String>,
        /// UUID, title, or open-pane index (-c 0 = first, -c -1 = last, -c -2 = second-last)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", conflicts_with = "new_chat", allow_hyphen_values = true)]
        chat: Option<String>,
        /// Create a separate blank chat, send the first message, and return its new conversation UUID
        #[arg(long = "new-chat", alias = "new", conflicts_with = "chat")]
        new_chat: bool,
        /// Start a new chat continuing CHAT, copy its hook and attach a fresh wcz project ZIP in the first message.
        #[arg(long = "continue-from", value_name = "CHAT", num_args = 0..=1, default_missing_value = "current", allow_hyphen_values = true, conflicts_with = "chat")]
        continue_from: Option<String>,
        /// File to upload; repeat for multiple attachments
        #[arg(short = 'f', long = "file", value_name = "PATH", value_hint = clap::ValueHint::FilePath)]
        files: Vec<PathBuf>,
        /// Attach files and fill the composer, but do not submit the message
        #[arg(long, alias = "no-send", conflicts_with = "new_chat")]
        draft: bool,
        /// Legacy ZIP follow-up switch; requires a positive --zip-retries count.
        #[arg(long = "zip-followup", conflicts_with = "draft")]
        zip_followup: bool,
        /// Maximum automatic ZIP follow-ups (default: 0, max: 20). A positive count enables retries.
        #[arg(long = "zip-retries", value_parser = clap::value_parser!(i32))]
        zip_retries: Option<i32>,
        /// Run the requested number of ZIP follow-ups even if a ZIP was already provided.
        #[arg(long = "zip-force-retries")]
        zip_force_retries: bool,
        /// Gate a send on the prior response: none (default), wait-for-answer, or wait-for-hook (includes build-log replies).
        #[arg(long = "wait", value_parser = ["none", "wait-for-answer", "wait-for-hook"], default_value = "none")]
        wait: String,
    },

    /// Print the virtually focused chat UUID (use -v to include its title).
    Current {
        /// Include chat title when available from PostgreSQL
        #[arg(short, long)]
        verbose: bool,
    },

    /// Open a chat; numeric CHAT selects a live pane (0 = first, -1 = last).
    ///
    /// With no CHAT argument, opens fzf to search chats by index, ID, or title.
    Open {
        /// Chat UUID, title, or live pane index (0 = first, -1 = last, -2 = second-last)
        #[arg(allow_hyphen_values = true, conflicts_with = "chat_option")]
        chat: Option<String>,
        /// Alternative explicit chat selector (supports negative indices)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true, conflicts_with = "chat")]
        chat_option: Option<String>,
        /// Search chats configured for this hook root (omit DIR for current directory)
        #[arg(long, value_name = "DIR", value_hint = clap::ValueHint::DirPath, num_args = 0..=1, default_missing_value = ".", conflicts_with_all = ["chat", "chat_option", "repo", "hooks"])]
        folder: Option<PathBuf>,
        /// Search hook chats for GitHub OWNER/REPO or the current checkout's origin
        #[arg(long, value_name = "OWNER/REPO", num_args = 0..=1, default_missing_value = ".", conflicts_with_all = ["chat", "chat_option", "folder", "hooks"])]
        repo: Option<String>,
        /// Search every configured hook, including disabled hooks
        #[arg(long, conflicts_with_all = ["chat", "chat_option", "folder", "repo"])]
        hooks: bool,
    },

    /// Close an open chat by UUID, title, or live pane index (0 = first, -1 = last).
    Close {
        /// Chat UUID, title, or live open-pane index (0 = first, -1 = last)
        #[arg(allow_hyphen_values = true)]
        chat: String,
    },

    /// Open a blank new chat in its own watcher browser pane (URL has no conversation UUID).
    NewChat,

    /// Download the newest ZIP attachment from virtual focus or a selected chat.
    DownloadLastZip {
        /// Destination directory for the ZIP file (default: ./var/downloads)
        #[arg(value_name = "DIR", value_hint = clap::ValueHint::DirPath)]
        directory: Option<PathBuf>,
        /// Chat UUID, title, or live open-pane index (negative counts from end)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true)]
        chat: Option<String>,
        /// Extract the downloaded ZIP into this directory (keeps the ZIP file)
        #[arg(long = "extract-to", alias = "unzip-to", value_name = "DIR", value_hint = clap::ValueHint::DirPath)]
        extract_to: Option<PathBuf>,
    },

    /// Show message history for a chat.
    ///
    /// With no CHAT argument, enters an interactive prompt with DB-backed
    /// autocomplete on chat titles and UUIDs.
    History {
        /// Chat UUID, title, live pane index (negative from end), or "current"
        #[arg(allow_hyphen_values = true)]
        chat: Option<String>,
        /// Only completed messages
        #[arg(long, default_value_t = true)]
        completed_only: bool,
        /// Include incomplete / still-streaming rows
        #[arg(long, default_value_t = false)]
        all: bool,
        /// Max messages (0 = unlimited)
        #[arg(short, long, default_value_t = 0)]
        limit: i64,
        /// Print raw JSON instead of human text
        #[arg(long)]
        json: bool,
        /// Follow (poll) for new completed messages
        #[arg(short, long)]
        follow: bool,
        /// Follow poll interval in milliseconds
        #[arg(long, default_value_t = 1500)]
        interval_ms: u64,
    },

    /// Refresh persisted questions, answers, code blocks and files from a chat's history.
    Rescan {
        /// Chat UUID/title/live pane index; defaults to virtual focus
        #[arg(allow_hyphen_values = true, conflicts_with = "chat_option")]
        chat: Option<String>,
        /// Explicit chat selector (negative pane indices supported)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true, conflicts_with = "chat")]
        chat_option: Option<String>,
    },

    /// Set or show the default ChatGPT project for a watcher browser.
    /// PROJECT may be a visible project title, g-p-* slug, or ChatGPT project URL.
    /// Use 'clear' to disable the default project.
    DefaultProject {
        project: Option<String>,
        #[arg(short = 'b', long = "browser")]
        browser: Option<String>,
    },

    /// Scan every chat in a project newest-first; resume completed scans from DB.
    RescanAll {
        /// Project name, g-p-* ID or URL; defaults to browser's configured project
        project: Option<String>,
        /// Browser profile (defaults to current virtual-focus browser)
        #[arg(short = 'b', long = "browser")]
        browser: Option<String>,
        /// Maximum simultaneous chat scans (1..=8)
        #[arg(short = 'j', long = "jobs", default_value_t = 2, value_parser = clap::value_parser!(usize))]
        jobs: usize,
        /// Rescan completed chats again
        #[arg(long)]
        force: bool,
        /// Only refresh project chat IDs, titles and newest-first indices; do not scan message history
        #[arg(long = "index-only", alias = "order-only", alias = "recency-only")]
        index_only: bool,
    },

    /// Browse persisted questions/answers and code blocks in a Ratatui interface.
    Watch {
        /// Chat UUID/title/live pane index; defaults to virtual focus
        #[arg(allow_hyphen_values = true, conflicts_with = "chat_option")]
        chat: Option<String>,
        /// Explicit chat selector (negative pane indices supported)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true, conflicts_with = "chat")]
        chat_option: Option<String>,
    },

    /// Print the latest recorded user question and its assistant answer(s).
    #[command(visible_alias = "last-exchange")]
    Last {
        /// Chat UUID/title/live pane index; defaults to virtual focus
        #[arg(allow_hyphen_values = true, conflicts_with = "chat_option")]
        chat: Option<String>,
        /// Explicit chat selector (negative pane indices supported)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true, conflicts_with = "chat")]
        chat_option: Option<String>,
        /// Output a JSON object with question and answers, including completion state
        #[arg(long)]
        json: bool,
    },

    /// Output the live HTML DOM of an opened chat (stdout by default).
    Html {
        /// Chat UUID, title, or live open-pane index (negative counts from the end); defaults to virtual focus
        #[arg(allow_hyphen_values = true, conflicts_with = "chat_option")]
        chat: Option<String>,
        /// Explicit chat selector
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true, conflicts_with = "chat")]
        chat_option: Option<String>,
        /// Save HTML to this file instead of stdout
        #[arg(short = 'o', long = "output", value_name = "FILE", value_hint = clap::ValueHint::FilePath)]
        output: Option<PathBuf>,
    },

    /// Browse assistant downloads and user uploads with fzf (newest first).
    #[command(alias = "file")]
    Files {
        /// Limit to a chat UUID, title, or live pane index (-1 = last)
        #[arg(short = 'c', long = "chat", value_name = "CHAT", allow_hyphen_values = true)]
        chat: Option<String>,
        /// Copy downloaded file contents to the Wayland clipboard (wl-copy)
        #[arg(long, conflicts_with_all = ["edit", "download"])]
        copy: bool,
        /// Open the downloaded file in $EDITOR (or --editor)
        #[arg(long, conflicts_with = "download")]
        edit: bool,
        /// Editor command (default: $EDITOR, fallback: vi)
        #[arg(long, value_name = "COMMAND", requires = "edit")]
        editor: Option<String>,
        /// Download selected file into this folder (without opening it)
        #[arg(short = 'd', long = "download", value_name = "DIR", value_hint = clap::ValueHint::DirPath)]
        download: Option<PathBuf>,
        /// Search indexed files but show one row per matching chat; Enter opens/focuses the chat
        #[arg(long = "open-chat", conflicts_with_all = ["copy", "edit", "download"])]
        open_chat: bool,
    },

    /// Print one message by id
    Message {
        id: String,
        #[arg(long)]
        json: bool,
    },

    /// Enable or disable automatic clicking of a Retry button at the end of a chat
    Retry {
        /// Chat UUID, unique title substring, or live pane index (negative from end)
        #[arg(allow_hyphen_values = true)]
        chat: String,
        /// Whether automatic retry clicking is enabled
        mode: RetryMode,
    },

    /// Link two existing chats in chronological order: PREVIOUS -> NEXT.
    Link {
        /// Older chat UUID, title, or live-pane index
        #[arg(allow_hyphen_values = true)]
        previous: String,
        /// Successor chat UUID, title, or live-pane index
        #[arg(allow_hyphen_values = true)]
        next: String,
    },

    /// Show previous and next chats linked to CHAT.
    Links {
        #[arg(allow_hyphen_values = true)]
        chat: String,
    },

    /// Manage per-conversation ZIP/build automation hooks (stored in PostgreSQL)
    Hook {
        #[command(subcommand)]
        action: HookAction,
    },

    /// Internal helper used by shell completion snippets to suggest chat titles and UUIDs
    #[command(name = "__complete-chat", hide = true)]
    CompleteChat {
        /// Current word prefix
        prefix: Option<String>,
    },

    /// Emit shell completions for bash / zsh / fish / elvish / powershell
    Completions {
        shell: ShellKind,
    },
}

#[derive(Subcommand, Debug)]
enum HookAction {
    /// Append a stage without replacing existing hook settings
    Append {
        stage: String,
        #[arg(long)]
        pr: bool,
        #[arg(long, allow_negative_numbers = true)]
        chat: Option<String>,
    },
    /// Remove one stage by its one-based index
    RemoveStage {
        index: usize,
        #[arg(long)]
        pr: bool,
        #[arg(long, allow_negative_numbers = true)]
        chat: Option<String>,
    },
    /// Copy ZIP and PR hook settings between chats (UUID, unique title, or open pane index)
    #[command(visible_alias = "translate")]
    Copy {
        #[arg(allow_negative_numbers = true)]
        source: String,
        #[arg(allow_negative_numbers = true)]
        destination: String,
        /// Overwrite an existing destination configuration
        #[arg(long)]
        replace: bool,
    },
    /// List or open hook-associated chats by folder or GitHub repo (includes disabled hooks)
    Chats {
        /// Hook root (default: current directory)
        #[arg(value_hint = clap::ValueHint::DirPath)]
        folder: Option<PathBuf>,
        /// Hook root
        #[arg(long = "folder", value_name = "DIR", conflicts_with = "folder", value_hint = clap::ValueHint::DirPath)]
        folder_option: Option<PathBuf>,
        /// GitHub OWNER/REPO or the current checkout's origin when omitted
        #[arg(long, value_name = "OWNER/REPO", num_args = 0..=1, default_missing_value = ".", conflicts_with_all = ["folder", "folder_option", "all"])]
        repo: Option<String>,
        /// Show every configured hook
        #[arg(long, conflicts_with_all = ["folder", "folder_option", "repo"])]
        all: bool,
        /// Select and open a chat in the same fzf picker used by ctl open
        #[arg(short = 'o', long)]
        open: bool,
    },
    /// Configure an additional PR pipeline for an existing chat hook
    Pr {
        #[arg(allow_hyphen_values = true)]
        chat: String,
        /// Ordered stages as in hook set. Insert merge after build to run subsequent custom stages after sync.
        /// Custom-only stages skip automatic merge.
        #[arg(long = "stage", value_name = "COMMAND", conflicts_with = "disable")]
        stages: Vec<String>,
        /// Replace the PR build with a standalone command, without wrapping it in nix develop
        #[arg(long, value_name = "COMMAND", conflicts_with = "disable")]
        build_command: Option<String>,
        /// Run after confirmed squash merge and local main sync (repeatable)
        #[arg(long = "after-merge", value_name = "COMMAND", conflicts_with = "disable")]
        after_merge: Vec<String>,
        /// Remove only the PR pipeline
        #[arg(long)]
        disable: bool,
    },
    /// Create or replace a hook for a chat
    Set {
        /// Chat UUID, unique title substring, or live pane index (negative from end)
        #[arg(allow_hyphen_values = true)]
        chat: String,
        /// Project root / Git working tree (stored as an absolute path)
        #[arg(long, value_name = "DIR", value_hint = clap::ValueHint::DirPath)]
        folder: PathBuf,
        /// Build directory below --folder (default: .)
        #[arg(long, default_value = ".", value_name = "DIR", value_hint = clap::ValueHint::DirPath)]
        child_folder: String,
        /// Build command executed from --child-folder; use `none` to skip building (default: wcc build)
        #[arg(long, default_value = "wcc build")]
        build_command: String,
        /// Ordered pipeline stage (repeatable): build, git-add, git-commit, custom:COMMAND.
        /// For shell stages override Nix individually with build@nix, build@no-nix,
        /// custom@nix:COMMAND or custom@no-nix:COMMAND.
        /// Unqualified stages inherit --nix-flake. Default: build, git-add.
        #[arg(long = "stage", value_name = "STAGE")]
        stages: Vec<String>,
        /// Run the build command inside `nix develop <build-dir>`
        #[arg(long)]
        nix_flake: bool,
        /// Clipboard executable (default: wl-paste)
        #[arg(long, default_value = "wl-paste")]
        clipboard_command: String,
        /// Extra argument to the clipboard executable (repeatable; default: -n)
        #[arg(long = "clipboard-arg")]
        clipboard_args: Vec<String>,
    },
    /// List configured hooks
    List,
    /// Show the hook for CHAT, or the virtually focused chat when omitted
    Show {
        /// Chat UUID, unique title substring, or live pane index (negative from end); defaults to virtual focus
        #[arg(allow_hyphen_values = true)]
        chat: Option<String>,
    },
    /// Run the latest ZIP or an indexed PR in the selected or virtual-focus conversation
    #[command(alias = "trigger")]
    Run {
        /// Run the PR pipeline for an indexed URL, or use latest for the latest PR
        #[arg(long, value_name="URL|latest")]
        pr: Option<String>,
        /// Optional UUID, title, or live pane index; defaults to virtual focus
        #[arg(allow_hyphen_values = true)]
        chat: Option<String>,
    },
    /// Abort a running hook for CHAT (defaults to virtual focus); wait for the build process to exit
    Abort {
        /// Optional UUID, title, or live pane index; defaults to virtual focus
        #[arg(allow_hyphen_values = true)]
        chat: Option<String>,
    },
    /// Enable a hook
    Enable {
        /// Chat UUID, title, or live pane index (negative counts from end)
        #[arg(allow_hyphen_values = true)]
        chat: String,
    },
    /// Disable a hook without deleting it
    Disable {
        /// Chat UUID, title, or live pane index (negative counts from end)
        #[arg(allow_hyphen_values = true)]
        chat: String,
    },
    /// Remove a hook
    Remove {
        /// Chat UUID, title, or live pane index (negative counts from end)
        #[arg(allow_hyphen_values = true)]
        chat: String,
    },
}

#[derive(Clone, Debug, ValueEnum)]
enum RetryMode {
    Enable,
    Disable,
}

#[derive(Clone, Copy, Debug, ValueEnum)]
enum ShellKind {
    Bash,
    Elvish,
    Fish,
    Powershell,
    Zsh,
}

impl From<ShellKind> for Shell {
    fn from(s: ShellKind) -> Self {
        match s {
            ShellKind::Bash => Shell::Bash,
            ShellKind::Elvish => Shell::Elvish,
            ShellKind::Fish => Shell::Fish,
            ShellKind::Powershell => Shell::PowerShell,
            ShellKind::Zsh => Shell::Zsh,
        }
    }
}

/// Emit clap's complete static zsh parser with small additions for invocation
/// through a path (`./target/release/chatgpt-ctl`) and database-backed chat IDs.
/// The clap-generated body remains responsible for every command and option.
fn zsh_completion_text(cmd: &mut clap::Command) -> Result<String> {
    const ZSH_DYNAMIC_CHAT: &str = r#"
# Resolve the executable as it was invoked. This matters when the user runs
# ./ctl/target/release/chatgpt-ctl rather than a PATH-installed command.
local _ctl_completion_bin="${words[1]}"
if [[ ! -x "$_ctl_completion_bin" ]]; then
  _ctl_completion_bin="${commands[chatgpt-ctl]:-chatgpt-ctl}"
fi

# Supply UUID candidates (with titles as descriptions) for chat-taking args.
local _ctl_wants_chat=0
case "${words[2]:-}" in
  open|watch|rescan|html|last|last-exchange)
    if (( CURRENT == 3 )) && [[ "${PREFIX}" != -* ]]; then
      _ctl_wants_chat=1
    elif (( CURRENT > 2 )) && [[ "${words[CURRENT-1]:-}" == (-c|--chat) ]]; then
      _ctl_wants_chat=1
    fi
    ;;
  close|history|retry)
    (( CURRENT == 3 )) && _ctl_wants_chat=1
    ;;
  send|download-last-zip|files|file|rename)
    if (( CURRENT > 2 )) && [[ "${words[CURRENT-1]:-}" == (-c|--chat) ]]; then
      _ctl_wants_chat=1
    fi
    ;;
  hook)
    case "${words[3]:-}" in
      copy|translate)
        (( CURRENT == 4 || CURRENT == 5 )) && _ctl_wants_chat=1
        ;;
      set|show|run|trigger|enable|disable|remove)
        (( CURRENT == 4 )) && _ctl_wants_chat=1
        ;;
    esac
    ;;
esac

if (( _ctl_wants_chat )); then
  local -a _ctl_chat_ids _ctl_chat_descriptions
  local _ctl_chat_id _ctl_chat_title
  while IFS=$'\t' read -r _ctl_chat_id _ctl_chat_title; do
    [[ -n "$_ctl_chat_id" ]] || continue
    _ctl_chat_ids+=("$_ctl_chat_id")
    _ctl_chat_descriptions+=("$_ctl_chat_title")
  done < <("$_ctl_completion_bin" __complete-chat "$PREFIX" 2>/dev/null)
  if (( ${#_ctl_chat_ids[@]} > 0 )); then
    compadd -Q -d _ctl_chat_descriptions -- "${_ctl_chat_ids[@]}"
  else
    _message 'no matching chats (check CHATGPT_DATABASE_URL and PostgreSQL)'
  fi
  return 0
fi
"#;

    let mut generated = Vec::new();
    generate(Shell::Zsh, cmd, "chatgpt-ctl", &mut generated);
    let generated = String::from_utf8(generated)
        .context("clap generated non-UTF8 zsh completion output")?;
    let (header, body) = generated
        .split_once('\n')
        .context("clap zsh completion did not contain a #compdef header")?;
    if !header.starts_with("#compdef") {
        anyhow::bail!("unexpected clap zsh completion header: {header}");
    }

    // The injected code uses `local`, `CURRENT`, `PREFIX`, and `return`.
    // It MUST be inside the generated completion function, not between the
    // #compdef header and `autoload` / the function declaration. In v0.1.21
    // it was injected at top level and broke `compinit` for installed shells.
    let function_marker = "_chatgpt-ctl() {";
    let function_start = body.find(function_marker)
        .context("clap zsh completion function was not found")?;
    let insert_at = function_start + function_marker.len();
    let (before, after) = body.split_at(insert_at);
    // -p registers a completion for any invocation ending in chatgpt-ctl,
    // including ./ctl/target/release/chatgpt-ctl. Also support the `ctl` alias.
    Ok(format!("#compdef chatgpt-ctl ctl -p '*chatgpt-ctl'\n{before}\n{ZSH_DYNAMIC_CHAT}\n{after}"))
}

/// Preserve Clap's Bash command/option completion, but intercept arguments that
/// identify conversations. The v0.1.24 Bash output had no database integration.
fn bash_completion_text(cmd: &mut clap::Command) -> Result<String> {
    let mut generated = Vec::new();
    generate(Shell::Bash, cmd, "chatgpt-ctl", &mut generated);
    let generated = String::from_utf8(generated)
        .context("clap generated non-UTF8 bash completion output")?;
    // `complete -F` is last-wins: install our wrapper after Clap's own binding.
    // On non-chat positions we delegate to Clap for flags, subcommands, and paths.
    const DYNAMIC_BASH: &str = r#"
_chatgpt_ctl_dynamic() {
  local cur="${COMP_WORDS[COMP_CWORD]}"
  local prev=""
  (( COMP_CWORD > 0 )) && prev="${COMP_WORDS[COMP_CWORD-1]}"
  local root="${COMP_WORDS[1]:-}" sub="${COMP_WORDS[2]:-}"
  local wants_chat=0
  case "$root" in
    open|watch|rescan|html|last|last-exchange)
      if (( COMP_CWORD == 2 )) && [[ "$cur" != -* ]]; then wants_chat=1; fi
      if [[ "$prev" == "-c" || "$prev" == "--chat" ]]; then wants_chat=1; fi
      ;;
    close|history|retry)
      if (( COMP_CWORD == 2 )) && [[ "$cur" != -* ]]; then wants_chat=1; fi
      ;;
    send|download-last-zip|files|file|rename)
      if [[ "$prev" == "-c" || "$prev" == "--chat" ]]; then wants_chat=1; fi
      ;;
    hook)
      case "$sub" in
        copy|translate)
        (( CURRENT == 4 || CURRENT == 5 )) && _ctl_wants_chat=1
        ;;
      set|show|run|trigger|enable|disable|remove)
          if (( COMP_CWORD == 3 )) && [[ "$cur" != -* ]]; then wants_chat=1; fi
          ;;
      esac
      ;;
  esac
  if (( wants_chat )); then
    COMPREPLY=()
    local id title completion_bin="${COMP_WORDS[0]}"
    if [[ ! -x "$completion_bin" ]]; then
      completion_bin="$(type -P chatgpt-ctl 2>/dev/null || printf chatgpt-ctl)"
    fi
    while IFS=$'\t' read -r id title; do
      [[ -n "$id" && "$id" == "$cur"* ]] && COMPREPLY+=("$id")
    done < <("$completion_bin" __complete-chat "$cur" 2>/dev/null)
    # Suppress Bash's filesystem fallback even when the DB has no matches.
    compopt +o default +o bashdefault 2>/dev/null || :
    return 0
  fi
  _chatgpt-ctl
}
complete -F _chatgpt_ctl_dynamic -o bashdefault -o default chatgpt-ctl ctl
"#;
    Ok(format!("{generated}\n{DYNAMIC_BASH}"))
}

fn print_zsh_completions(cmd: &mut clap::Command) -> Result<()> {
    print!("{}", zsh_completion_text(cmd)?);
    Ok(())
}

fn default_database_url() -> String {
    std::env::var("CHATGPT_DATABASE_URL").unwrap_or_else(|_| {
        "postgres://chatgpt:chatgpt@127.0.0.1:5432/chatgpt_history".to_string()
    })
}

/// Browser commands stay in the optional watcher, keeping this Rust binary small.
fn run_watcher(args: &[String]) -> Result<()> {
    let script = std::env::var_os("CHATGPT_WATCHER")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("src/index.ts"));
    if !script.is_file() {
        anyhow::bail!(
            "watcher script not found at {}; run from the repository root or set CHATGPT_WATCHER=/path/to/src/index.ts",
            script.display()
        );
    }
    let bun = std::env::var_os("CHATGPT_BUN").unwrap_or_else(|| "bun".into());
    let status = Command::new(&bun)
        .arg(&script)
        .args(args)
        .status()
        .with_context(|| format!("run watcher with {:?}", bun))?;
    if !status.success() {
        anyhow::bail!("watcher command failed with {status}");
    }
    Ok(())
}

fn watcher_args(command: &str, values: &[String]) -> Vec<String> {
    std::iter::once(command.to_string())
        .chain(values.iter().cloned())
        .collect()
}

async fn connect(url: &str) -> Result<Client> {
    let (client, connection) = tokio_postgres::connect(url, NoTls)
        .await
        .with_context(|| format!("connect to {url}"))?;
    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("postgres connection error: {e}");
        }
    });
    Ok(client)
}

#[derive(Debug, Clone)]
struct ChatRow {
    id: Uuid,
    title: String,
    browser_name: String,
    updated_at: Option<DateTime<Utc>>,
    message_count: i64,
    /// Zero-based position in the complete, unfiltered combined chat ordering.
    global_index: i64,
}

async fn ensure_browser_map_table(client: &Client) -> Result<()> {
    client.execute(
        r#"CREATE TABLE IF NOT EXISTS chatgpt_watcher_chat_browsers (
             chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
             browser_name text NOT NULL DEFAULT 'default',
             updated_at timestamptz NOT NULL DEFAULT now()
           )"#,
        &[],
    ).await?;
    Ok(())
}

async fn list_chats(client: &Client, limit: i64, query: Option<&str>) -> Result<Vec<ChatRow>> {
    ensure_browser_map_table(client).await?;
    let rows = if let Some(q) = query {
        let pattern = format!("%{}%", q);
        client
            .query(
                r#"
                WITH ranked_chats AS (
                    SELECT c.id, c.title, COALESCE(b.browser_name, 'default') AS browser_name,
                           c.updated_at,
                           (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
                           (row_number() OVER (ORDER BY c.updated_at DESC NULLS LAST, c.id DESC) - 1) AS global_index
                    FROM chats c
                    LEFT JOIN chatgpt_watcher_chat_browsers b ON b.chat_id = c.id
                )
                SELECT id, title, browser_name, updated_at, message_count, global_index
                FROM ranked_chats
                WHERE title ILIKE $1 OR id::text ILIKE $1
                ORDER BY global_index
                LIMIT NULLIF($2::bigint, 0::bigint)
                "#,
                &[&pattern, &limit],
            )
            .await?
    } else {
        client
            .query(
                r#"
                WITH ranked_chats AS (
                    SELECT c.id, c.title, COALESCE(b.browser_name, 'default') AS browser_name,
                           c.updated_at,
                           (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
                           (row_number() OVER (ORDER BY c.updated_at DESC NULLS LAST, c.id DESC) - 1) AS global_index
                    FROM chats c
                    LEFT JOIN chatgpt_watcher_chat_browsers b ON b.chat_id = c.id
                )
                SELECT id, title, browser_name, updated_at, message_count, global_index
                FROM ranked_chats
                ORDER BY global_index
                LIMIT NULLIF($1::bigint, 0::bigint)
                "#,
                &[&limit],
            )
            .await?
    };

    Ok(rows
        .into_iter()
        .map(|r| ChatRow {
            id: r.get(0),
            title: r.get(1),
            browser_name: r.get(2),
            updated_at: r.get(3),
            message_count: r.get(4),
            global_index: r.get(5),
        })
        .collect())
}

fn local_chat_id(spec: &str) -> Option<Uuid> {
    let path = spec.strip_prefix("https://chatgpt.com").unwrap_or(spec);
    let id = path.strip_prefix("/local/")?.split(['?', '#']).next()?.trim_end_matches('/');
    Uuid::parse_str(id).ok()
}

async fn resolve_chat_id(client: &Client, spec: &str) -> Result<Uuid> {
    ensure_browser_map_table(client).await?;
    if spec.eq_ignore_ascii_case("current") || spec.is_empty() {
        let row = client
            .query_opt(
                "SELECT id FROM chats ORDER BY updated_at DESC NULLS LAST, id DESC LIMIT 1",
                &[],
            )
            .await?
            .context("no chats in database — run the watcher first")?;
        return Ok(row.get(0));
    }

    if let Ok(u) = Uuid::parse_str(spec) {
        return Ok(u);
    }

    // All numeric chat selectors use the live open-pane order, including negatives.
    // Example: 0 = first open pane, -1 = last, -2 = penultimate.
    if let Some(index) = parse_chat_index(spec)? {
        return resolve_open_chat_index(index);
    }

    // Title / partial uuid match
    let pattern = format!("%{}%", spec);
    let rows = client
        .query(
            r#"
            SELECT c.id, c.title, COALESCE(b.browser_name, 'default')
            FROM chats c LEFT JOIN chatgpt_watcher_chat_browsers b ON b.chat_id = c.id
            WHERE c.title ILIKE $1 OR c.id::text ILIKE $1
            ORDER BY c.updated_at DESC NULLS LAST, c.id DESC
            LIMIT 10
            "#,
            &[&pattern],
        )
        .await?;

    if rows.is_empty() {
        anyhow::bail!("no chat matching '{spec}'");
    }
    if rows.len() > 1 {
        eprintln!("multiple matches for '{spec}':");
        for r in &rows {
            let id: Uuid = r.get(0);
            let title: String = r.get(1);
            let browser_name: String = r.get(2);
            eprintln!("  [{}] {}  {}", browser_name, id, title);
        }
        anyhow::bail!("refine the query (or pass a full UUID)");
    }
    Ok(rows[0].get(0))
}

async fn ensure_retry_table(client: &Client) -> Result<()> {
    client.execute(
        r#"CREATE TABLE IF NOT EXISTS chat_retry_settings (
             chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
             enabled boolean NOT NULL DEFAULT false,
             updated_at timestamptz NOT NULL DEFAULT now()
           )"#,
        &[],
    ).await?;
    Ok(())
}

async fn set_retry_setting(client: &Client, chat: &str, mode: RetryMode) -> Result<()> {
    ensure_retry_table(client).await?;
    let id = resolve_chat_id(client, chat).await?;
    let enabled = matches!(mode, RetryMode::Enable);
    client.execute(
        r#"INSERT INTO chat_retry_settings (chat_id, enabled, updated_at)
           VALUES ($1, $2, now())
           ON CONFLICT (chat_id) DO UPDATE SET enabled=EXCLUDED.enabled, updated_at=now()"#,
        &[&id, &enabled],
    ).await?;
    println!("automatic Retry clicking {} for {id}", if enabled { "enabled" } else { "disabled" });
    Ok(())
}

async fn ensure_chat_link_table(client: &Client) -> Result<()> {
    client.batch_execute(r#"
        CREATE TABLE IF NOT EXISTS chatgpt_watcher_chat_links (
            previous_chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
            next_chat_id uuid NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
            draft_ready boolean NOT NULL DEFAULT true,
            archive_created boolean NOT NULL DEFAULT false,
            archive_path text,
            last_error text,
            linked_at timestamptz NOT NULL DEFAULT now(),
            CHECK (previous_chat_id <> next_chat_id)
        );
    "#).await?;
    client.batch_execute("ALTER TABLE chatgpt_watcher_chat_links ADD COLUMN IF NOT EXISTS archive_created boolean NOT NULL DEFAULT false").await?;
    Ok(())
}

async fn create_ordered_chat_link(client: &Client, previous: &str, next: &str) -> Result<()> {
    ensure_chat_link_table(client).await?;
    let previous_id = resolve_chat_id(client, previous).await?;
    let next_id = resolve_chat_id(client, next).await?;
    anyhow::ensure!(previous_id != next_id, "cannot link chat to itself");
    // An existing chain must remain linear, acyclic, and unambiguous.
    let found = client.query_opt(r#"
        WITH RECURSIVE chain(id) AS (
            SELECT $1::uuid
            UNION
            SELECT l.next_chat_id FROM chatgpt_watcher_chat_links l
              JOIN chain c ON c.id=l.previous_chat_id
        ) SELECT 1 FROM chain WHERE id=$2::uuid
    "#, &[&next_id,&previous_id]).await?;
    anyhow::ensure!(found.is_none(), "link would create a cycle");
    // Permit an already-identical link, without clearing rollover draft state.
    let already = client.query_opt("SELECT next_chat_id FROM chatgpt_watcher_chat_links WHERE previous_chat_id=$1", &[&previous_id]).await?;
    if let Some(row) = already {
        let existing: Uuid = row.get(0);
        anyhow::ensure!(existing == next_id,
            "previous chat already has a different successor: {}", existing);
        println!("link already exists: {} -> {}", previous_id, next_id);
        return Ok(());
    }
    client.execute(r#"
        INSERT INTO chatgpt_watcher_chat_links (previous_chat_id,next_chat_id,draft_ready)
        VALUES ($1,$2,true)
    "#, &[&previous_id,&next_id]).await
        .context("link conflict: successor already has a predecessor")?;
    println!("linked previous={} -> next={}",previous_id,next_id);
    Ok(())
}

async fn ensure_hook_table(client: &Client) -> Result<()> {
    client.execute(
        r#"
        CREATE TABLE IF NOT EXISTS chat_hooks (
          chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
          folder text NOT NULL,
          child_folder text NOT NULL DEFAULT '.',
          nix_flake boolean NOT NULL DEFAULT false,
          clipboard_command jsonb NOT NULL DEFAULT '["wl-paste", "-n"]'::jsonb,
          build_command text DEFAULT 'wcc build',
          stages jsonb,
          enabled boolean NOT NULL DEFAULT true,
          updated_at timestamptz NOT NULL DEFAULT now()
        )
        "#,
        &[],
    ).await?;
    // Additive migration for databases created by older watcher versions.
    client.execute("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS build_command text DEFAULT 'wcc build'", &[]).await?;
    client.execute("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS pr_stages jsonb", &[]).await?;
    client.execute("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS stages jsonb", &[]).await?;
    Ok(())
}

async fn complete_chat_values(client: &Client, prefix: &str) -> Result<()> {
    let pattern = format!("%{}%", prefix);
    let rows = client.query(
        "SELECT id, title FROM chats WHERE title ILIKE $1 OR id::text ILIKE $1 ORDER BY updated_at DESC NULLS LAST LIMIT 30",
        &[&pattern],
    ).await?;
    for row in rows {
        let id: Uuid = row.get(0);
        let title: String = row.get(1);
        println!("{}\t{}", id, title.replace('\n', " " ).replace('\r', " " ).replace('\t', " " ));
    }
    Ok(())
}


async fn abort_hook_request(chat: Option<String>, database_url: &str) -> Result<()> {
    let requested_id = if let Some(spec) = chat {
        let client = connect(database_url).await?;
        Some(resolve_chat_id(&client, &spec).await?)
    } else { None };
    let body = match requested_id.as_ref() {
        Some(id) => serde_json::json!({ "chat_id": id }).to_string(),
        None => "{}".to_string(),
    };
    let response = watcher_request("POST", "/hook/abort", Some(&body))
        .context("could not abort hook; is `bun run watch` running?")?;
    let value: serde_json::Value = serde_json::from_str(&response)?;
    let id = value.get("chat_id").and_then(|v| v.as_str()).unwrap_or("unknown");
    if value.get("aborted").and_then(|v| v.as_bool()).unwrap_or(false) {
        println!("hook aborted for {id}");
    } else {
        println!("no running hook for {id}");
    }
    Ok(())
}

async fn run_hook_request(chat: Option<String>, pr: Option<String>, database_url: &str) -> Result<()> {
    // Only explicit selectors need a CLI-side database lookup. For the default
    // virtual-focus target, the watcher already owns the database connection.
    let requested_id = if let Some(spec) = chat {
        let client = connect(database_url).await?;
        Some(resolve_chat_id(&client, &spec).await?)
    } else {
        None
    };
    let body = serde_json::json!({"chat_id": requested_id, "pr":pr, "reject_running":pr.is_some()}).to_string();
    let response = watcher_request("POST", "/hook/run", Some(&body))
        .context("could not trigger hook; is `bun run watch` running?")?;
    let value: serde_json::Value = serde_json::from_str(&response)?;
    let response_id = value.get("chat_id").and_then(|v| v.as_str()).map(str::to_owned);
    let id = response_id.or_else(|| requested_id.as_ref().map(ToString::to_string))
        .context("watcher response did not include the hook chat UUID")?;
    if let Some(path) = value.get("archive").and_then(|v| v.as_str()) {
        println!("hook completed for {id}: {path}");
    } else {
        println!("hook completed for {id}");
    }
    Ok(())
}

fn parse_hook_stage(raw: &str) -> Result<serde_json::Value> {
    let (kind, command) = raw.split_once(':').map_or((raw, None), |(k,c)| (k, Some(c)));
    let (name, nix) = if let Some(name) = kind.strip_suffix("@no-nix") {
        (name, Some(false))
    } else if let Some(name) = kind.strip_suffix("@nix") {
        (name, Some(true))
    } else { (kind, None) };
    let mut stage = match (name, command) {
        ("build", None) => serde_json::json!({"type":"build"}),
        ("git-add" | "git-commit", None) if nix.is_none() => serde_json::json!({"type":name}),
        ("custom", Some(cmd)) if !cmd.trim().is_empty() => serde_json::json!({"type":"custom","command":cmd}),
        _ => anyhow::bail!("invalid --stage '{raw}': expected build, git-add, git-commit or custom:COMMAND with optional @nix or @no-nix on build/custom"),
    };
    if let Some(value) = nix { stage["nix_flake"] = value.into(); }
    Ok(stage)
}

fn pr_pipeline(mut stages: Vec<String>, build: Option<&str>, after: Vec<String>) -> Result<serde_json::Value> {
    if stages.is_empty() { stages.push("build".into()); }
    let mut pipeline = Vec::new();
    let mut merged = false;
    let mut builds = 0;
    let mut legacy = false;
    for raw in stages {
        let token = raw.trim();
        if token == "merge" {
            if merged || builds == 0 { anyhow::bail!("use one merge stage after build"); }
            merged = true;
            continue;
        }
        let mut stage = match token {
            "" => anyhow::bail!("empty PR stage"),
            "git-add" | "git-commit" => anyhow::bail!("use merge for PRs instead of {token}"),
            "build" | "build@nix" | "build@no-nix" => {
                if merged { anyhow::bail!("build must precede merge"); }
                builds += 1;
                if let Some(command) = build {
                    if builds > 1 || token == "build@nix" || command.trim().is_empty() || command.trim().eq_ignore_ascii_case("none") {
                        anyhow::bail!("--build-command requires a nonempty command and one build or build@no-nix stage");
                    }
                    serde_json::json!({"type":"pr-build","command":command})
                } else { parse_hook_stage(token)? }
            }
            _ if token.starts_with("custom:") || token.starts_with("custom@") => {
                let mut custom = parse_hook_stage(token)?;
                custom["type"] = if merged { "post-custom" } else { "pr-custom" }.into();
                custom
            }
            _ => {
                if token == "gh-merge-latest -y" {
                    if merged { anyhow::bail!("duplicate merge command"); }
                    legacy = true;
                }
                serde_json::json!({"type":"custom","command":raw,"nix_flake":false})
            }
        };
        if merged && stage["type"] == "custom" { stage["type"] = "after-merge".into(); }
        pipeline.push(stage);
    }
    if builds == 0 && (build.is_some() || (!after.is_empty() && !legacy)) {
        anyhow::bail!("include a build stage before merging");
    }
    for cmd in after {
        if cmd.trim().is_empty() { anyhow::bail!("empty PR stage"); }
        pipeline.push(serde_json::json!({"type":"after-merge","command":cmd}));
    }
    Ok(serde_json::Value::Array(pipeline))
}

async fn run_hook_action(client: &Client, action: HookAction) -> Result<()> {
    ensure_hook_table(client).await?;
    match action {
        HookAction::Append { stage, pr, chat } => {
            let id = match chat {
                Some(spec) => resolve_chat_id(client, &spec).await?,
                None => watcher_status().1.context("no chat under virtual focus")?,
            };
            let mut value = parse_hook_stage(&stage)?;
            if pr {
                match value["type"].as_str() {
                    Some("custom") => value["type"] = "pr-custom".into(),
                    Some("build") => {},
                    _ => anyhow::bail!("PR stages must be build or custom"),
                }
            }
            let column = if pr { "pr_stages" } else { "stages" };
            let fallback = if pr { "'[]'::jsonb" } else { "'[{\"type\":\"build\"},{\"type\":\"git-add\"}]'::jsonb" };
            let query = format!("UPDATE chat_hooks SET {column}=COALESCE({column},{fallback}) || jsonb_build_array($2::jsonb), updated_at=now() WHERE chat_id=$1 RETURNING {column}");
            let row = client.query_opt(&query, &[&id, &value]).await?.context("no hook configured")?;
            println!("{}", row.get::<_, serde_json::Value>(0));
        }
        HookAction::RemoveStage { index, pr, chat } => {
            let id = match chat {
                Some(spec) => resolve_chat_id(client, &spec).await?,
                None => watcher_status().1.context("no chat under virtual focus")?,
            };
            let offset = i32::try_from(index.checked_sub(1).context("stage index starts at 1")?)?;
            let column = if pr { "pr_stages" } else { "stages" };
            let fallback = if pr { "'[]'::jsonb" } else { "'[{\"type\":\"build\"},{\"type\":\"git-add\"}]'::jsonb" };
            let array = format!("COALESCE({column},{fallback})");
            let query = format!("UPDATE chat_hooks SET {column}={array} - $2::int, updated_at=now() WHERE chat_id=$1 AND jsonb_array_length({array}) > $2::int RETURNING {column}");
            let row = client.query_opt(&query, &[&id, &offset]).await?.context("no hook configured or stage index out of range")?;
            println!("{}", row.get::<_, serde_json::Value>(0));
        }
        HookAction::Copy { source, destination, replace } => {
            let (from, to) = match (parse_chat_index(&source)?, parse_chat_index(&destination)?) {
                (Some(a), Some(b)) => {
                    // Resolve both positions against the same snapshot if panes are reordered.
                    let status = open_pane_status()?;
                    (pane_at(&status, a)?, pane_at(&status, b)?)
                }
                _ => (resolve_chat_id(client, &source).await?, resolve_chat_id(client, &destination).await?),
            };
            if from == to { anyhow::bail!("source and destination resolve to the same chat"); }
            let copied = client.query_one(r#"
                WITH src AS (SELECT * FROM chat_hooks WHERE chat_id=$1),
                dest AS (SELECT id FROM chats WHERE id=$2),
                copied AS (
                    INSERT INTO chat_hooks (chat_id, folder, child_folder, nix_flake, clipboard_command,
                                            build_command, stages, pr_stages, enabled)
                    SELECT dest.id, folder, child_folder, nix_flake, clipboard_command,
                           build_command, stages, pr_stages, enabled
                    FROM src CROSS JOIN dest
                    ON CONFLICT (chat_id) DO UPDATE SET
                        folder=EXCLUDED.folder, child_folder=EXCLUDED.child_folder,
                        nix_flake=EXCLUDED.nix_flake, clipboard_command=EXCLUDED.clipboard_command,
                        build_command=EXCLUDED.build_command, stages=EXCLUDED.stages,
                        pr_stages=EXCLUDED.pr_stages, enabled=EXCLUDED.enabled, updated_at=now()
                    WHERE $3
                    RETURNING chat_id
                )
                SELECT EXISTS(SELECT FROM src), EXISTS(SELECT FROM dest), EXISTS(SELECT FROM copied)
            "#, &[&from, &to, &replace]).await?;
            if !copied.get::<_, bool>(0) { anyhow::bail!("no hook configured for {from}"); }
            if !copied.get::<_, bool>(1) { anyhow::bail!("unknown destination chat {to}"); }
            if !copied.get::<_, bool>(2) { anyhow::bail!("hook already configured for {to}. Use --replace to overwrite it"); }
            println!("Copied hook settings from {from} to {to}");
        }
        HookAction::Chats { folder, folder_option, repo, all, open } => {
            let started = std::time::Instant::now();
            let scope = chat_index::Scope::from_args(folder.or(folder_option), repo, all)?;
            if let Some(id) = chat_index::browse(client, scope, open).await? {
                open_chat(id, false, started)?;
            }
        }
        HookAction::Pr { chat, stages, build_command, after_merge, disable } => {
            let id = resolve_chat_id(client, &chat).await?;
            let pipeline = if disable { None } else {
                Some(pr_pipeline(stages, build_command.as_deref(), after_merge)?)
            };
            if client.execute("UPDATE chat_hooks SET pr_stages=$2, updated_at=now() WHERE chat_id=$1", &[&id, &pipeline]).await? == 0 {
                anyhow::bail!("configure the project folder with hook set first");
            }
            println!("PR pipeline for {id}: {}", pipeline.map(|v| v.to_string()).unwrap_or_else(|| "disabled".into()));
        }
        HookAction::Set { chat, folder, child_folder, build_command, stages, nix_flake, clipboard_command, clipboard_args } => {
            let id = resolve_chat_id(client, &chat).await?;
            let folder = folder.canonicalize().with_context(|| format!("resolve hook folder {}", folder.display()))?;
            if !folder.is_dir() { anyhow::bail!("hook folder is not a directory: {}", folder.display()); }
            let mut command = vec![clipboard_command];
            if clipboard_args.is_empty() {
                if command[0] == "wl-paste" { command.push("-n".into()); }
            } else {
                command.extend(clipboard_args);
            }
            let command_json = serde_json::to_value(command)?;
            let build_command = if build_command.trim().eq_ignore_ascii_case("none") { None } else { Some(build_command.trim().to_string()) };
            let stages: Vec<serde_json::Value> = if stages.is_empty() {
                let mut default_stages = Vec::new();
                if build_command.is_some() { default_stages.push(serde_json::json!({"type":"build"})); }
                default_stages.push(serde_json::json!({"type":"git-add"}));
                default_stages
            } else {
                stages.iter().map(|raw| parse_hook_stage(raw)).collect::<Result<Vec<_>>>()?
            };
            let stages_json = serde_json::to_value(stages)?;
            let folder_text = folder.to_string_lossy().to_string();
            client.execute(
                r#"INSERT INTO chat_hooks (chat_id, folder, child_folder, nix_flake, clipboard_command, build_command, stages, enabled, updated_at)
                   VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, true, now())
                   ON CONFLICT (chat_id) DO UPDATE SET folder=EXCLUDED.folder,
                     child_folder=EXCLUDED.child_folder, nix_flake=EXCLUDED.nix_flake,
                     clipboard_command=EXCLUDED.clipboard_command, build_command=EXCLUDED.build_command,
                     pr_stages=CASE WHEN chat_hooks.folder=EXCLUDED.folder AND chat_hooks.child_folder=EXCLUDED.child_folder
                                    THEN chat_hooks.pr_stages ELSE NULL END,
                     stages=EXCLUDED.stages, enabled=true, updated_at=now()"#,
                &[&id, &folder_text, &child_folder, &nix_flake, &command_json, &build_command, &stages_json],
            ).await?;
            println!("hook configured for {id} ({})", chat);
        }
        HookAction::List => {
            let rows = client.query(
                "SELECT h.chat_id, c.title, h.folder, h.child_folder, h.nix_flake, h.enabled, h.build_command FROM chat_hooks h JOIN chats c ON c.id=h.chat_id ORDER BY c.updated_at DESC NULLS LAST",
                &[],
            ).await?;
            if rows.is_empty() { println!("no hooks configured"); }
            for row in rows {
                let id: Uuid = row.get(0); let title: String = row.get(1);
                let folder: String = row.get(2); let child: String = row.get(3);
                let nix: bool = row.get(4); let enabled: bool = row.get(5); let build: Option<String> = row.get(6);
                println!("{} [{}] {} -> {} (build dir: {}; build: {}; nix_flake: {})", id, if enabled { "enabled" } else { "disabled" }, title, folder, child, build.as_deref().unwrap_or("none"), nix);
            }
        }
        HookAction::Show { chat } => {
            let spec = chat.context("hook show: no chat specified or resolved")?;
            let id = resolve_chat_id(client, &spec).await?;
            let row = client.query_opt("SELECT folder, child_folder, nix_flake, clipboard_command, enabled, build_command, stages, pr_stages FROM chat_hooks WHERE chat_id=$1", &[&id]).await?.context("no hook configured for this chat")?;
            let command: serde_json::Value = row.get(3);
            let build_command: Option<String> = row.get(5);
            let stages: Option<serde_json::Value> = row.get(6);
            let pr: Option<serde_json::Value> = row.get(7);
            let folder: String = row.get(0);
            if let Ok(output) = Command::new("git").args(["remote", "-v"]).current_dir(folder).output() {
                let remotes = String::from_utf8_lossy(&output.stdout);
                if let Some(url) = remotes.lines().find(|line| line.starts_with("origin\t") && line.ends_with("(fetch)"))
                    .and_then(|line| line.split_whitespace().nth(1)) {
                    if let Some(repo) = url.strip_prefix("https://github.com/")
                        .or_else(|| url.strip_prefix("git@github.com:"))
                        .or_else(|| url.strip_prefix("ssh://git@github.com/")) {
                        println!("repository: {}", repo.trim_end_matches(".git"));
                    }
                }
            }
            let pr_enabled = row.get::<_, bool>(4) && pr.as_ref().and_then(|v| v.as_array()).is_some_and(|v| !v.is_empty());
            println!("PR enabled: {pr_enabled}");
            println!("PR stages: {}", pr.map(|v| v.to_string()).unwrap_or_else(|| "disabled".into()));
            match watcher_request("GET", &format!("/hook/status?chat_id={id}"), None) {
                Ok(response) => {
                    let status: serde_json::Value = serde_json::from_str(&response)?;
                    if let Some(url) = status["latest_pr"]["url"].as_str() {
                        println!("latest PR: {} [{}]", url, status["latest_pr"]["state"].as_str().unwrap_or("UNKNOWN"));
                    } else {
                        println!("latest PR: none selected");
                    }
                    if let Some(progress) = status.get("progress").filter(|v| !v.is_null()) {
                        println!("hook progress: {progress}");
                    }
                }
                Err(error) => eprintln!("live hook status unavailable: {error}"),
            }
            println!("chat: {id}\nfolder: {}\nchild_folder: {}\nbuild_command: {}\nnix_flake: {}\nenabled: {}\nclipboard_command: {}\nstages: {}", row.get::<_, String>(0), row.get::<_, String>(1), build_command.as_deref().unwrap_or("none"), row.get::<_, bool>(2), row.get::<_, bool>(4), command, stages.map(|v| v.to_string()).unwrap_or_else(|| "legacy default: build + git-add".into()));
        }
        HookAction::Run { chat, pr } => {
            // Kept for completeness; the top-level dispatcher handles this action
            // without a database connection when no explicit chat was supplied.
            let requested_id = if let Some(spec) = chat {
                Some(resolve_chat_id(client, &spec).await?)
            } else {
                None
            };
            let body = serde_json::json!({"chat_id":requested_id, "pr":pr, "reject_running":pr.is_some()}).to_string();
            let response = watcher_request("POST", "/hook/run", Some(&body))
                .context("could not trigger hook; is `bun run watch` running?")?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            let response_id = value.get("chat_id").and_then(|v| v.as_str()).map(str::to_owned);
            let id = response_id.or_else(|| requested_id.map(|id| id.to_string()))
                .context("watcher response did not include the hook chat UUID")?;
            if let Some(path) = value.get("archive").and_then(|v| v.as_str()) {
                println!("hook completed for {id}: {path}");
            } else {
                println!("hook completed for {id}");
            }
        }
        HookAction::Abort { chat } => {
            // The dispatcher normally handles this without a database connection.
            let body = match chat {
                Some(spec) => serde_json::json!({"chat_id": resolve_chat_id(client, &spec).await?}).to_string(),
                None => "{}".to_string(),
            };
            let response = watcher_request("POST", "/hook/abort", Some(&body))?;
            println!("{response}");
        }
        HookAction::Enable { chat } => {
            let id = resolve_chat_id(client, &chat).await?;
            let changed = client.execute("UPDATE chat_hooks SET enabled=true, updated_at=now() WHERE chat_id=$1", &[&id]).await?;
            if changed == 0 { anyhow::bail!("no hook configured for {id}"); }
            println!("hook enabled for {id}");
        }
        HookAction::Disable { chat } => {
            let id = resolve_chat_id(client, &chat).await?;
            let changed = client.execute("UPDATE chat_hooks SET enabled=false, updated_at=now() WHERE chat_id=$1", &[&id]).await?;
            if changed == 0 { anyhow::bail!("no hook configured for {id}"); }
            println!("hook disabled for {id}");
        }
        HookAction::Remove { chat } => {
            let id = resolve_chat_id(client, &chat).await?;
            let changed = client.execute("DELETE FROM chat_hooks WHERE chat_id=$1", &[&id]).await?;
            if changed == 0 { anyhow::bail!("no hook configured for {id}"); }
            println!("removed hook for {id}");
        }
    }
    Ok(())
}

#[derive(Debug)]
struct MsgRow {
    id: Uuid,
    role: String,
    content: String,
    sequence: i32,
    completed: bool,
    completed_at: Option<DateTime<Utc>>,
    created_at: Option<DateTime<Utc>>,
}

async fn fetch_messages(
    client: &Client,
    chat_id: Uuid,
    completed_only: bool,
    limit: i64,
) -> Result<Vec<MsgRow>> {
    let rows = if completed_only {
        if limit > 0 {
            client
                .query(
                    r#"
                    SELECT id, role, content, sequence, completed, completed_at, created_at
                    FROM messages
                    WHERE chat_id = $1 AND completed = true
                    ORDER BY sequence ASC, first_seen_at ASC, id ASC
                    LIMIT $2
                    "#,
                    &[&chat_id, &limit],
                )
                .await?
        } else {
            client
                .query(
                    r#"
                    SELECT id, role, content, sequence, completed, completed_at, created_at
                    FROM messages
                    WHERE chat_id = $1 AND completed = true
                    ORDER BY sequence ASC, first_seen_at ASC, id ASC
                    "#,
                    &[&chat_id],
                )
                .await?
        }
    } else if limit > 0 {
        client
            .query(
                r#"
                SELECT id, role, content, sequence, completed, completed_at, created_at
                FROM messages
                WHERE chat_id = $1
                ORDER BY sequence ASC, first_seen_at ASC, id ASC
                LIMIT $2
                "#,
                &[&chat_id, &limit],
            )
            .await?
    } else {
        client
            .query(
                r#"
                SELECT id, role, content, sequence, completed, completed_at, created_at
                FROM messages
                WHERE chat_id = $1
                ORDER BY sequence ASC, first_seen_at ASC, id ASC
                "#,
                &[&chat_id],
            )
            .await?
    };

    Ok(rows
        .into_iter()
        .map(|r| MsgRow {
            id: r.get(0),
            role: r.get(1),
            content: r.get(2),
            sequence: r.get(3),
            completed: r.get(4),
            completed_at: r.get(5),
            created_at: r.get(6),
        })
        .collect())
}

/// Read only the newest exchange, not every megabyte of a long conversation.
/// Keep the sort key identical to fetch_messages() and automatic rollover.
async fn fetch_last_exchange(client: &Client, chat_id: Uuid) -> Result<Vec<MsgRow>> {
    let rows = client.query(r#"
        WITH last_question AS (
            SELECT sequence, first_seen_at, id FROM messages
            WHERE chat_id = $1 AND role = 'user'
            ORDER BY sequence DESC, first_seen_at DESC, id DESC LIMIT 1
        )
        SELECT m.id, m.role, m.content, m.sequence, m.completed, m.completed_at, m.created_at
        FROM messages m CROSS JOIN last_question q
        WHERE m.chat_id = $1 AND m.role IN ('user', 'assistant')
            AND (m.sequence, m.first_seen_at, m.id) >= (q.sequence, q.first_seen_at, q.id)
        ORDER BY m.sequence, m.first_seen_at, m.id
    "#, &[&chat_id]).await?;
    Ok(rows.into_iter().map(|r| MsgRow {
        id: r.get(0), role: r.get(1), content: r.get(2), sequence: r.get(3),
        completed: r.get(4), completed_at: r.get(5), created_at: r.get(6),
    }).collect())
}

/// The same chronological contract as continuation-handoff.mjs: select the
/// final user, then only assistant messages following that user. An unanswered
/// question is not replaced by an older answered exchange.
fn last_exchange(messages: &[MsgRow]) -> Option<(&MsgRow, Vec<&MsgRow>)> {
    let index = messages.iter().rposition(|m| m.role == "user")?;
    Some((&messages[index], messages[index + 1..].iter().filter(|m| m.role == "assistant").collect()))
}

fn message_json(m: &MsgRow) -> serde_json::Value {
    serde_json::json!({
        "id": m.id, "role": m.role, "content": m.content,
        "sequence": m.sequence, "completed": m.completed,
        "completed_at": m.completed_at, "created_at": m.created_at,
    })
}

fn print_messages(msgs: &[MsgRow], json: bool) {
    if json {
        let v: Vec<_> = msgs
            .iter()
            .map(|m| {
                serde_json::json!({
                    "id": m.id,
                    "role": m.role,
                    "content": m.content,
                    "sequence": m.sequence,
                    "completed": m.completed,
                    "completed_at": m.completed_at,
                    "created_at": m.created_at,
                })
            })
            .collect();
        println!("{}", serde_json::to_string_pretty(&v).unwrap());
        return;
    }

    for m in msgs {
        let flag = if m.completed { "✓" } else { "…" };
        println!(
            "── {} [{}] seq={} {} ──",
            m.role.to_uppercase(),
            flag,
            m.sequence,
            m.id
        );
        println!("{}\n", m.content);
    }
}

// ---------------------------------------------------------------------------
// Interactive completer (titles + uuids from DB)
// ---------------------------------------------------------------------------

struct ChatHelper {
    candidates: Vec<(String, String)>, // (display, replacement)
}

impl Completer for ChatHelper {
    type Candidate = Pair;

    fn complete(
        &self,
        line: &str,
        pos: usize,
        _ctx: &RlContext<'_>,
    ) -> rustyline::Result<(usize, Vec<Pair>)> {
        let prefix = &line[..pos];
        let start = prefix.rfind(char::is_whitespace).map(|i| i + 1).unwrap_or(0);
        let word = &prefix[start..];
        let word_l = word.to_lowercase();

        let matches: Vec<Pair> = self
            .candidates
            .iter()
            .filter(|(disp, id)| {
                disp.to_lowercase().contains(&word_l) || id.to_lowercase().starts_with(&word_l)
            })
            .map(|(disp, id)| Pair {
                display: format!("{disp}  ({id})"),
                replacement: id.clone(),
            })
            .collect();

        Ok((start, matches))
    }
}

impl Hinter for ChatHelper {
    type Hint = String;
}
impl Highlighter for ChatHelper {}
impl Validator for ChatHelper {}
impl Helper for ChatHelper {}

async fn interactive_history(client: &Client, completed_only: bool, limit: i64, json: bool) -> Result<()> {
    let chats = list_chats(client, 1000, None).await?;
    if chats.is_empty() {
        anyhow::bail!("no chats in database — run `bun run watch` first");
    }

    let candidates: Vec<(String, String)> = chats
        .iter()
        .map(|c| (c.title.clone(), c.id.to_string()))
        .collect();

    let helper = ChatHelper { candidates };
    let config = Config::builder()
        .completion_type(CompletionType::List)
        .build();
    let mut rl = Editor::with_config(config)?;
    rl.set_helper(Some(helper));

    println!("Type a chat title or UUID (TAB to autocomplete from DB), or 'current':");
    let readline = rl.readline("history> ");
    match readline {
        Ok(line) => {
            let line = line.trim();
            if line.is_empty() {
                return Ok(());
            }
            let chat_id = resolve_chat_id(client, line).await?;
            let msgs = fetch_messages(client, chat_id, completed_only, limit).await?;
            print_messages(&msgs, json);
        }
        Err(ReadlineError::Interrupted) | Err(ReadlineError::Eof) => {}
        Err(e) => return Err(e.into()),
    }
    Ok(())
}

async fn interactive_open(client: &Client) -> Result<Option<Uuid>> {
    // Avoid list_chats(): its per-chat message counts are unnecessary for selection
    // and can be expensive on large history databases.
    let rows = client.query(
        r#"SELECT c.id, COALESCE(c.title, ''), COALESCE(b.browser_name, 'default'),
                  row_number() OVER (ORDER BY c.updated_at DESC NULLS LAST, c.id DESC) - 1 AS chat_index
           FROM chats c
           LEFT JOIN chatgpt_watcher_chat_browsers b ON b.chat_id = c.id
           ORDER BY chat_index"#,
        &[],
    ).await?;
    if rows.is_empty() {
        anyhow::bail!("no chats in database — run `chatgpt-ctl chats --refresh` first");
    }
    let lines = rows.into_iter().map(|row| {
        let id: Uuid = row.get(0);
        let title: String = row.get(1);
        let browser: String = row.get(2);
        let index: i64 = row.get(3);
        // First field is the selected ID; all remaining fields are searchable.
        format!("{id}\t{index}\t{id}\t{browser}\t{}\n",
            title.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>())
    });
    pick_chat_lines(lines, "Search by index, chat UUID or title (Esc to cancel)")
}

/// Shared UUID-backed fzf picker for global and project-scoped chat selection.
fn pick_chat_lines(lines: impl IntoIterator<Item = String>, header: &str) -> Result<Option<Uuid>> {
    let mut child = Command::new("fzf")
        .args(["--ansi", "--delimiter=\t", "--with-nth=2..", "--prompt=chat> ",
               "--layout=reverse", "--height=80%", "--no-multi"])
        .arg(format!("--header={header}"))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn()
        .context("start fzf; install fzf or use an explicit chat UUID/title/index")?;
    {
        let mut input = child.stdin.take().context("fzf stdin unavailable")?;
        for line in lines {
            if let Err(error) = input.write_all(line.as_bytes()) {
                if error.kind() == io::ErrorKind::BrokenPipe { break; } // Esc closes fzf early.
                return Err(error).context("write chat candidates to fzf");
            }
        }
    }
    let result = child.wait_with_output().context("wait for fzf")?;
    match result.status.code() {
        Some(0) => {},
        Some(1 | 130) => return Ok(None), // no match / Esc / Ctrl-C
        _ => anyhow::bail!("fzf failed with {}", result.status),
    }
    let line = String::from_utf8(result.stdout).context("fzf returned invalid UTF-8")?;
    let id = line.split('\t').next().unwrap_or("").trim();
    Ok(Some(Uuid::parse_str(id).context("fzf returned an invalid chat ID")?))
}

/// Show a *chat* per fzf row, while searching every indexed filename in that chat.
/// fzf's dynamic reload uses a short self-contained Python matcher fed from a local
/// TSV snapshot; no DB query or browser automation occurs on each keystroke.
/// The matcher ranks filename matches and reports how many files matched the query.
async fn browse_files_open_chat(client: &Client, database_url: &str, chat: Option<&str>) -> Result<()> {
    let chat_id = match chat {
        Some(spec) => Some(resolve_live_chat_selector(database_url, spec).await?),
        None => None,
    };
    let rows = client.query(
        r#"SELECT f.chat_id, f.label, COALESCE(c.title,''),
                  COALESCE(p.project_order, -1), COALESCE(p.project_id,''),
                  COALESCE(p.browser_name,''), f.discovered_at
           FROM chatgpt_watcher_files f
           JOIN chats c ON c.id=f.chat_id
           LEFT JOIN LATERAL (
               SELECT s.project_order, s.project_id, s.browser_name
               FROM chatgpt_watcher_project_scans s WHERE s.chat_id=f.chat_id
               ORDER BY s.updated_at DESC, s.project_id, s.browser_name LIMIT 1
           ) p ON TRUE
           WHERE ($1::uuid IS NULL OR f.chat_id=$1)
           AND f.id=(SELECT other.id FROM chatgpt_watcher_files other
                     WHERE other.chat_id=f.chat_id
                     AND other.message_id IS NOT DISTINCT FROM f.message_id
                     AND other.label=f.label
                     ORDER BY (other.identity=concat(other.message_id,'|',other.label,'|0')) DESC,
                              other.id DESC LIMIT 1)
           ORDER BY CASE WHEN p.project_order IS NULL THEN 1 ELSE 0 END,
                    p.project_order ASC, f.discovered_at DESC"#,
        &[&chat_id],
    ).await.context("query indexed files with project recency positions")?;
    if rows.is_empty() {
        println!("No indexed files match this scope; run ctl rescan or ctl rescan-all first.");
        return Ok(());
    }
    let unique = format!("{}-{}", std::process::id(), uuid::Uuid::new_v4());
    let dir = std::env::temp_dir().join(format!("chatgpt-ctl-open-chat-{unique}"));
    std::fs::create_dir_all(&dir)?;
    let result: Result<()> = async {
        let data_file = dir.join("files.tsv");
        let filter_file = dir.join("filter.py");
        let mut file = std::fs::File::create(&data_file)?;
        for row in &rows {
            let id: Uuid = row.get(0);
            let name: String = row.get(1);
            let title: String = row.get(2);
            let order: i32 = row.get(3);
            let project: String = row.get(4);
            let browser: String = row.get(5);
            let sanitize = |s: &str| s.replace('\t', " " ).replace('\n', " " ).replace('\r', " " );
            writeln!(file, "{}\t{}\t{}\t{}\t{}\t{}", id,
                     sanitize(&name),sanitize(&title),order,sanitize(&project),sanitize(&browser))?;
        }
        std::fs::write(&filter_file, FILES_OPEN_CHAT_FILTER)?;
        // fzf's {q} placeholder is shell-quoted by fzf. The file is a unique
        // temporary snapshot and never embeds untrusted filenames in commands.
        let reload = format!("python3 {} {} {{q}}", shell_quote(filter_file.to_string_lossy().as_ref()),
                             shell_quote(data_file.to_string_lossy().as_ref()));
        let mut child = Command::new("fzf")
            .args(["--ansi", "--disabled", "--delimiter=\t", "--with-nth=2..6",
                   "--layout=reverse", "--height=85%", "--prompt=chat-files> ",
                   "--header=BEST MATCHED FILE | CHAT | SHORT ID | RECENCY# (0=newest) | MATCHES",
                   "--bind", &format!("start:reload:{reload}"),
                   "--bind", &format!("change:reload:{reload}")])
            .stdout(std::process::Stdio::piped())
            .spawn().context("start fzf chat file search (requires fzf and python3)")?;
        let selection = child.wait_with_output().context("wait for fzf chat selection")?;
        if !selection.status.success() { return Ok(()); }
        let selected = String::from_utf8(selection.stdout)?;
        let id = selected.split('\t').next().unwrap_or("").trim();
        let chat_id = Uuid::parse_str(id).context("fzf returned invalid chat ID")?;
        let response = watcher_request("POST", "/open", Some(&serde_json::json!({"chat_id":chat_id}).to_string()))?;
        let response: serde_json::Value = serde_json::from_str(&response)?;
        println!("{} chat {} [{}]", if response["already_open"].as_bool().unwrap_or(false) {"Focused"} else {"Opened"},
                 chat_id, response["browser_name"].as_str().unwrap_or("unknown"));
        Ok(())
    }.await;
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/// Quote a filesystem path, which is the only shell argument interpolated into
/// fzf's reload command (the search query is supplied via fzf's escaped {q}).
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

/// One row per matching chat, with best filename and exact file match count.
const FILES_OPEN_CHAT_FILTER: &str = r###"#!/usr/bin/env python3
import sys
from collections import OrderedDict

path = sys.argv[1]
query = ' '.join(sys.argv[2:]).casefold().strip()
terms = query.split()
groups = OrderedDict()
with open(path, encoding='utf-8') as stream:
    for raw in stream:
        parts = raw.rstrip('\n').split('\t')
        if len(parts) != 6:
            continue
        chat, filename, title, order, project, browser = parts
        groups.setdefault(chat, []).append((filename, title, order, project, browser))

def score(filename, title):
    name = filename.casefold()
    title = title.casefold()
    if not terms:
        return 0
    total = 0
    for term in terms:
        if term in name:
            total += 100 + 20 * name.startswith(term) - name.find(term)
        elif term in title:
            total += 20 - title.find(term) // 8
        else:
            # A lightweight fuzzy subsequence, comparable to fzf matching.
            pos = -1
            for ch in term:
                pos = name.find(ch, pos + 1)
                if pos < 0:
                    return None
            total += 1
    return total

matched = []
for chat, files in groups.items():
    scored = [(s, i, row) for i, row in enumerate(files)
              if (s := score(row[0], row[1])) is not None]
    if not scored:
        continue
    best = max(scored, key=lambda item: (item[0], -item[1]))[2]
    filename, title, order, project, browser = best
    label = title[:38] + ('…' if len(title) > 38 else '')
    recency = order if order != '-1' else '-'
    label = label.replace('\t',' ')
    filename = filename[:55] + ('…' if len(filename) > 55 else '')
    matched.append((int(order) if order != '-1' else 999999, chat,
                    f'{chat}\t{filename}\t{label}\t{chat[:8]}\t{recency}\t{len(scored)}'))
for _, _, line in sorted(matched):
    print(line)
"###;

/// Select a previously observed file. The hidden first column is a stable database ID.
/// Records survive closed browser panes; the watcher reopens the chat for download.
async fn browse_files(client: &Client, database_url: &str, chat: Option<&str>, copy: bool, edit: bool, editor: Option<&str>, download: Option<PathBuf>) -> Result<()> {
    let chat_id = match chat {
        Some(spec) => Some(resolve_live_chat_selector(database_url, spec).await?),
        None => None,
    };
    let rows = client.query(
        r#"SELECT f.id, f.chat_id, f.identity, f.label, f.role,
                  COALESCE(f.user_excerpt, ''), COALESCE(c.title, ''),
                  f.discovered_at, f.message_order
           FROM chatgpt_watcher_files f
           JOIN chats c ON c.id = f.chat_id
           LEFT JOIN messages m ON m.id::text = f.message_id
           WHERE ($1::uuid IS NULL OR f.chat_id = $1)
             AND f.id = (SELECT other.id FROM chatgpt_watcher_files other
                         WHERE other.chat_id = f.chat_id
                           AND other.message_id IS NOT DISTINCT FROM f.message_id
                           AND other.label = f.label
                         ORDER BY (other.identity = concat(other.message_id, '|', other.label, '|0')) DESC,
                                  other.id DESC LIMIT 1)
           ORDER BY COALESCE(m.completed_at, m.created_at, f.discovered_at) DESC,
                    f.message_order DESC NULLS LAST, f.position DESC, f.id DESC"#,
        &[&chat_id],
    ).await.context("query indexed chat files; restart the v0.1.27 watcher to create/populate chatgpt_watcher_files")?;
    if rows.is_empty() {
        println!("No indexed files yet. Open the desired conversation in the v0.1.27 watcher and let it scan once.");
        return Ok(());
    }
    let live = watcher_open_chats();
    let mut child = Command::new("fzf")
        .args(["--ansi", "--delimiter=\t", "--with-nth=2..", "--layout=reverse", "--height=85%",
               "--prompt=file> ", "--header=Newest first | NAME | USER MESSAGE | CHAT TITLE | CHAT ID | OPEN# | OWNER"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .spawn().context("start fzf; install fzf to browse files")?;
    {
        let mut input = child.stdin.take().context("fzf input missing")?;
        for row in &rows {
            let file_id: i64 = row.get(0);
            let chat_id: Uuid = row.get(1);
            let label: String = row.get(3);
            let role: String = row.get(4);
            let excerpt: String = row.get(5);
            let title: String = row.get(6);
            let index = live.iter().position(|id| *id == chat_id).map(|n| n.to_string()).unwrap_or_else(|| "-".into());
            let sanitize = |s: String| s.replace('\t', " " ).replace('\n', " " ).replace('\r', " " );
            let line = format!("{file_id}\t{}\t{}\t{}\t{chat_id}\t{index}\t{role}\n",
                               sanitize(label), sanitize(excerpt), sanitize(title));
            if input.write_all(line.as_bytes()).is_err() { break; }
        }
    }
    let selected = child.wait_with_output().context("wait for fzf file selection")?;
    if !selected.status.success() { return Ok(()); }
    let file_id: i64 = String::from_utf8(selected.stdout)?.split('\t').next().unwrap_or("").trim().parse()
        .context("invalid selected file ID")?;
    let row = rows.iter().find(|row| row.get::<_, i64>(0) == file_id).context("selected file disappeared")?;
    let chat_id: Uuid = row.get(1);
    let identity: String = row.get(2);
    let download_only = download.is_some();
    let destination = download.unwrap_or_else(|| {
        let dir = std::env::temp_dir().join("chatgpt-ctl-files");
        dir
    });
    std::fs::create_dir_all(&destination)?;
    let folder = destination.canonicalize()?;
    let response = watcher_request("POST", "/files/download", Some(&serde_json::json!({
        "chat_id": chat_id, "identity": identity, "directory": folder,
    }).to_string()))?;
    let value: serde_json::Value = serde_json::from_str(&response)?;
    let local_path = value.get("path").and_then(|v| v.as_str()).context("watcher did not return downloaded file path")?;
    if copy {
        let mime = match std::path::Path::new(local_path).extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
            "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "webp" => "image/webp",
            "pdf" => "application/pdf", "zip" => "application/zip", "json" => "application/json",
            "txt" | "md" | "rs" | "py" | "ts" | "js" | "toml" | "csv" | "patch" => "text/plain;charset=utf-8",
            _ => "application/octet-stream",
        };
        let source = std::fs::File::open(local_path)?;
        let status = Command::new("wl-copy").arg("--type").arg(mime)
            .stdin(std::process::Stdio::from(source)).status().context("run wl-copy")?;
        anyhow::ensure!(status.success(), "wl-copy failed");
        println!("copied file contents ({mime}) from {local_path}");
    } else if edit {
        let editor = editor.map(str::to_owned).or_else(|| std::env::var("EDITOR").ok()).unwrap_or_else(|| "vi".into());
        // Support commands such as 'code --wait' without involving a shell.
        let mut parts = editor.split_whitespace();
        let program = parts.next().context("editor command is empty")?;
        let status = Command::new(program).args(parts).arg(local_path).status()?;
        anyhow::ensure!(status.success(), "editor exited unsuccessfully: {status}");
    } else if !download_only {
        // Default action: open downloaded file in desktop application.
        Command::new("xdg-open").arg(local_path).spawn().context("start xdg-open")?;
        println!("opened {local_path}");
    } else {
        println!("{local_path}");
    }
    Ok(())
}

async fn follow_history(
    client: &Client,
    chat_id: Uuid,
    completed_only: bool,
    interval_ms: u64,
) -> Result<()> {
    use std::collections::HashSet;
    let mut seen: HashSet<Uuid> = HashSet::new();
    // seed
    let initial = fetch_messages(client, chat_id, completed_only, 0).await?;
    for m in &initial {
        seen.insert(m.id);
    }
    print_messages(&initial, false);
    println!("── following chat {chat_id} (Ctrl-C to stop) ──");

    loop {
        tokio::time::sleep(std::time::Duration::from_millis(interval_ms)).await;
        let msgs = fetch_messages(client, chat_id, completed_only, 0).await?;
        for m in msgs {
            if seen.insert(m.id) {
                print_messages(std::slice::from_ref(&m), false);
            } else if !completed_only {
                // content may still grow while incomplete — skip re-print for simplicity
            }
        }
    }
}


/// Return every conversation UUID currently open in a watcher browser pane.
fn watcher_status() -> (Vec<Uuid>, Option<Uuid>) {
    let Ok(response) = watcher_request("GET", "/status", None) else {
        return (Vec::new(), None);
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(&response) else {
        return (Vec::new(), None);
    };
    let open = value.get("chat_ids").and_then(|v| v.as_array()).into_iter().flatten()
        .filter_map(|item| item.as_str()?.parse().ok())
        .collect();
    let focused = value.get("chat_id").and_then(|v| v.as_str()).and_then(|id| id.parse().ok());
    (open, focused)
}

fn watcher_open_chats() -> Vec<Uuid> {
    watcher_status().0
}

/// Numeric selectors always address the current open-chat list, never DB history.
/// Negative indices count from the end (-1 = last, -2 = second-to-last).
fn parse_chat_index(spec: &str) -> Result<Option<i64>> {
    let digits = spec.strip_prefix('-').unwrap_or(spec);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Ok(None);
    }
    let index = spec.parse::<i64>().context("chat index is too large")?;
    Ok(Some(index))
}

fn resolve_open_chat_index(index: i64) -> Result<Uuid> {
    pane_at(&open_pane_status()?, index)
}

fn open_pane_status() -> Result<serde_json::Value> {
    Ok(serde_json::from_str(&watcher_request("GET", "/status", None)?)?)
}

fn pane_at(status: &serde_json::Value, index: i64) -> Result<Uuid> {
    let panes = status.get("panes").and_then(|v| v.as_array())
        .context("watcher status does not contain opened panes")?;
    let count = i64::try_from(panes.len()).context("too many open chats")?;
    let resolved = if index < 0 { count.checked_add(index) } else { Some(index) }
        .filter(|position| *position >= 0 && *position < count)
        .with_context(|| format!(
            "open chat index {index} is out of range; currently {count} open chat(s) (valid: 0..{} or -1..-{count})",
            count.saturating_sub(1)
        ))?;
    let pane = &panes[resolved as usize];
    let id = pane.get("chat_id").and_then(|v| v.as_str())
        .with_context(|| format!("open pane {resolved} has no chat ID"))?;
    Ok(Uuid::parse_str(id)?)
}

/// Resolve UUID, title, current focus, or positive/negative live pane index.
async fn resolve_live_chat_selector(database_url: &str, spec: &str) -> Result<Uuid> {
    if let Ok(id) = Uuid::parse_str(spec) { return Ok(id); }
    if let Some(index) = parse_chat_index(spec)? {
        return resolve_open_chat_index(index);
    }
    if spec.eq_ignore_ascii_case("current") {
        return watcher_status().1.context("no chat under virtual focus");
    }
    let client = connect(database_url).await?;
    resolve_chat_id(&client, spec).await
}

fn watcher_request(method: &str, path: &str, body: Option<&str>) -> Result<String> {
    let address = std::env::var("CHATGPT_CTL_ADDR").unwrap_or_else(|_| "127.0.0.1:17381".into());
    let mut stream = TcpStream::connect(&address)
        .with_context(|| format!("connect to watcher control server at {address}; start `bun run watch`"))?;
    stream.set_read_timeout(if path == "/rescan" { None } else { Some(std::time::Duration::from_secs(70 * 60)) })?;
    let payload = body.unwrap_or("");
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {address}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    stream.write_all(request.as_bytes())?;
    let mut response = String::new();
    stream.read_to_string(&mut response)?;
    let (headers, body) = response.split_once("\r\n\r\n").unwrap_or((&response, ""));
    let status = headers.lines().next().unwrap_or("HTTP/1.1 500");
    if !status.contains(" 200 ") { anyhow::bail!("watcher request failed ({status}): {body}"); }
    Ok(body.to_string())
}


fn open_chat(chat_id: Uuid, local: bool, command_started: std::time::Instant) -> Result<()> {
    let (open_chats, focused_chat) = watcher_status();
    if focused_chat == Some(chat_id) && open_chats.contains(&chat_id) {
        // Do not call /open or bringToFront for an already focused chat.
        println!("chat {chat_id} is already under virtual focus (no action; {} ms)",
            command_started.elapsed().as_millis());
        return Ok(());
    }
    let body = serde_json::json!({ "chat_id": chat_id, "local": local }).to_string();
    let response = watcher_request("POST", "/open", Some(&body))?;
    let value: serde_json::Value = serde_json::from_str(&response)?;
    let already_open = value.get("already_open").and_then(|v| v.as_bool()).unwrap_or(false);
    let pane_index = value.get("pane_index").and_then(|v| v.as_i64());
    let browser_name = value.get("browser_name").and_then(|v| v.as_str()).unwrap_or("default");
    let watcher_ms = value.get("duration_ms").and_then(|v| v.as_u64()).unwrap_or(0);
    let total_ms = command_started.elapsed().as_millis();
    if already_open {
        println!("focused existing pane{} for {chat_id} in browser {browser_name} (total {total_ms} ms; watcher {watcher_ms} ms)", pane_index.map(|i| format!(" [{i}] ")).unwrap_or_else(|| " ".into()));
    } else {
        println!("opened {chat_id} in browser {browser_name} in a new pane{} (total {total_ms} ms; watcher {watcher_ms} ms)", pane_index.map(|i| format!(" [{i}] ")).unwrap_or_default());
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let url = cli
        .database_url
        .clone()
        .unwrap_or_else(default_database_url);

    match cli.command {
        Commands::Rename { title, chat } => {
            let title = title.trim();
            anyhow::ensure!(!title.is_empty() && title.encode_utf16().count() <= 200 && !title.chars().any(|c| matches!(c, '\r' | '\n' | '\t')), "title must be a single line of 1–200 characters");
            let id = resolve_live_chat_selector(&url, chat.as_deref().unwrap_or("current")).await?;
            let payload = serde_json::json!({"chat_id":id,"text":title}).to_string();
            watcher_request("POST", "/rename", Some(&payload))?;
            println!("{id}\t{title}");
        }

        Commands::Version => {
            println!("{}", env!("CARGO_PKG_VERSION"));
            // A watcher may be running a different release than the installed
            // Rust CLI. Version remains usable when the watcher is offline.
            if let Ok(response) = watcher_request("GET", "/status", None) {
                if let Ok(status) = serde_json::from_str::<serde_json::Value>(&response) {
                    if let Some(version) = status.get("watcher_version").and_then(|v| v.as_str()) {
                        println!("watcher: {version}");
                    }
                }
            }
        }
        Commands::Link { previous, next } => {
            let client = connect(&url).await?;
            create_ordered_chat_link(&client, &previous, &next).await?;
        }
        Commands::Links { chat } => {
            let client = connect(&url).await?;
            ensure_chat_link_table(&client).await?;
            let id = resolve_chat_id(&client, &chat).await?;
            let rows = client.query(r#"
                SELECT previous_chat_id, next_chat_id, draft_ready, archive_path
                FROM chatgpt_watcher_chat_links
                WHERE previous_chat_id=$1 OR next_chat_id=$1
                ORDER BY linked_at
            "#, &[&id]).await?;
            if rows.is_empty() { println!("no links for {id}"); }
            for row in rows {
                let old:Uuid=row.get(0); let new:Uuid=row.get(1);
                let ready:bool=row.get(2); let archive:Option<String>=row.get(3);
                println!("{old} -> {new} [{}]{}", if ready { "ready" } else { "draft pending" },
                    archive.map(|a| format!(" archive={a}")).unwrap_or_default());
            }
        }
        Commands::Retry { chat, mode } => {
            let client = connect(&url).await?;
            set_retry_setting(&client, &chat, mode).await?;
        }
        Commands::Hook { action: HookAction::Run { chat, pr } } => {
            run_hook_request(chat, pr, &url).await?;
        }
        Commands::Hook { action: HookAction::Abort { chat } } => {
            abort_hook_request(chat, &url).await?;
        }
        Commands::Hook { action: HookAction::Show { chat: None } } => {
            // Omitted CHAT means actual browser virtual focus, not the most
            // recently modified conversation in PostgreSQL.
            let focused = watcher_status().1.context(
                "hook show: no chat under virtual focus (is `bun run watch` running?)"
            )?;
            let client = connect(&url).await?;
            run_hook_action(&client, HookAction::Show { chat: Some(focused.to_string()) }).await?;
        }
        Commands::Hook { action } => {
            let client = connect(&url).await?;
            run_hook_action(&client, action).await?;
        }
        Commands::CompleteChat { prefix } => {
            let client = connect(&url).await?;
            complete_chat_values(&client, prefix.as_deref().unwrap_or("")).await?;
        }
        Commands::Completions { shell } => {
            let mut cmd = Cli::command();
            if matches!(shell, ShellKind::Zsh) {
                print_zsh_completions(&mut cmd)?;
            } else if matches!(shell, ShellKind::Bash) {
                print!("{}", bash_completion_text(&mut cmd)?);
            } else {
                let shell: Shell = shell.into();
                generate(shell, &mut cmd, "chatgpt-ctl", &mut io::stdout());
            }
            return Ok(());
        }
        Commands::Rescan { chat, chat_option } => {
            let chat_id = match chat_option.or(chat) {
                Some(spec) => resolve_live_chat_selector(&url, &spec).await?,
                None => watcher_status().1.context("ctl rescan: no chat under virtual focus; use -c CHAT")?,
            };
            let payload = serde_json::json!({"chat_id": chat_id.to_string()}).to_string();
            let response = watcher_request("POST", "/rescan", Some(&payload))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            println!("Rescanned {}: {} messages, {} files, {} history steps (genesis={})",
                chat_id, value["messages"].as_u64().unwrap_or(0),
                value["files"].as_u64().unwrap_or(0), value["steps"].as_u64().unwrap_or(0), value["genesis"].as_bool().unwrap_or(false));
        }
        Commands::DefaultProject { project, browser } => {
            // Omit project key when reading existing configuration.
            let payload = if let Some(project) = project {
                serde_json::json!({"project":project,"browser_name":browser}).to_string()
            } else {
                serde_json::json!({"browser_name":browser}).to_string()
            };
            let response = watcher_request("POST", "/project/default", Some(&payload))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            println!("browser {} default project: {}",value["browser_name"].as_str().unwrap_or("unknown"),
                value["default_project"].as_str().unwrap_or("(none)"));
        }
        Commands::RescanAll { project, browser, jobs, force, index_only } => {
            anyhow::ensure!((1..=8).contains(&jobs), "--jobs must be in 1..=8");
            let payload = serde_json::json!({"project":project,"browser_name":browser}).to_string();
            let list = watcher_request("POST", "/rescan-all/list", Some(&payload))?;
            let value: serde_json::Value = serde_json::from_str(&list)?;
            let browser_name = value["browser_name"].as_str().context("missing browser_name")?.to_owned();
            let project_id = value["project_id"].as_str().context("missing project_id")?.to_owned();
            let all = value["chats"].as_array().context("missing project chats")?;
            let pending: Vec<(String,String,i64)> = all.iter().filter(|chat| force || !chat["scanned"].as_bool().unwrap_or(false))
                .filter_map(|chat| Some((chat["id"].as_str()?.to_owned(),chat["title"].as_str().unwrap_or("").to_owned(),chat["order"].as_i64()?)))
                .collect();
            println!("[inventory] COMPLETE project {project_id} [{browser_name}]: {} chat IDs collected; {} pending",all.len(),pending.len());
            if index_only {
                println!("[index-only] Updated {} recency indices (0=newest); no chat content scanned and scan markers unchanged",all.len());
                return Ok(());
            }
            println!("[scan] START: inventory completed; scanning newest to oldest; jobs={jobs}");
            // Fixed worker pool. Each request uses an independent TCP connection;
            // the watcher creates temporary pages and persists per-chat completion.
            let queue = std::sync::Arc::new(std::sync::Mutex::new(std::collections::VecDeque::from(pending)));
            let completed = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
            let failed = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
            std::thread::scope(|scope| {
                for _ in 0..jobs {
                    let queue = queue.clone();
                    let completed = completed.clone();
                    let failed = failed.clone();
                    let browser_name = browser_name.clone();
                    let project_id = project_id.clone();
                    scope.spawn(move || loop {
                        let job = queue.lock().unwrap().pop_front();
                        let Some((id, title, order)) = job else { break };
                        let payload = serde_json::json!({"chat_id":id,"browser_name":browser_name,
                            "project_id":project_id,"project_order":order}).to_string();
                        match watcher_request("POST", "/rescan", Some(&payload)) {
                            Ok(response) => {
                                completed.fetch_add(1,std::sync::atomic::Ordering::Relaxed);
                                let data:serde_json::Value = serde_json::from_str(&response).unwrap_or_default();
                                println!("[{}] scanned \"{}\" ({}) : {} messages, {} files",order+1,title,id,
                                    data["messages"].as_u64().unwrap_or(0),data["files"].as_u64().unwrap_or(0));
                            },
                            Err(error) => {
                                failed.fetch_add(1,std::sync::atomic::Ordering::Relaxed);
                                eprintln!("[{}] FAILED \"{}\" ({}): {error:#}",order+1,title,id);
                            }
                        }
                    });
                }
            });
            let ok = completed.load(std::sync::atomic::Ordering::Relaxed);
            let errors = failed.load(std::sync::atomic::Ordering::Relaxed);
            println!("rescan-all completed: {ok} scanned, {errors} failed; completed chats persist across runs");
            if errors > 0 { anyhow::bail!("{errors} chats failed; rerun the same command to resume"); }
        }
        Commands::Last { chat, chat_option, json } => {
            let chat_id = match chat_option.or(chat) {
                Some(spec) => resolve_live_chat_selector(&url, &spec).await?,
                None => watcher_status().1.context("ctl last: no chat under virtual focus; use -c CHAT")?,
            };
            let client = connect(&url).await?;
            let messages = fetch_last_exchange(&client, chat_id).await?;
            let (question, answers) = last_exchange(&messages)
                .with_context(|| format!("no recorded user question for {chat_id}; run ctl rescan -c {chat_id}"))?;
            if json {
                let value = serde_json::json!({"chat_id": chat_id, "question": message_json(question),
                    "answers": answers.iter().map(|m| message_json(m)).collect::<Vec<_>>()});
                println!("{}", serde_json::to_string_pretty(&value)?);
            } else {
                println!("=== LAST USER QUESTION ===\n\n{}\n\n=== MODEL ANSWER ===\n", question.content);
                if answers.is_empty() {
                    println!("[No answer recorded after this question.]");
                } else {
                    for answer in answers {
                        if !answer.completed { println!("[Incomplete answer; generation may have been interrupted]\n"); }
                        println!("{}\n", answer.content);
                    }
                }
            }
        }
        Commands::Watch { chat, chat_option } => {
            let chat_id = match chat_option.or(chat) {
                Some(spec) => resolve_live_chat_selector(&url, &spec).await?,
                None => watcher_status().1.context("ctl watch: no chat under virtual focus; use -c CHAT")?,
            };
            let client = connect(&url).await?;
            let title = client.query_opt("SELECT title FROM chats WHERE id = $1", &[&chat_id]).await?
                .map(|row| row.get::<_, String>(0)).unwrap_or_else(|| chat_id.to_string());
            watch::run(&client, chat_id, title).await?;
        }
        Commands::Chats { limit, query, refresh, open_only } => {
            if refresh {
                // Prefer the already-running watcher so profile locks are never
                // contended by a second Chromium process. Fall back to a one-shot
                // sync when the control server is not running.
                match watcher_request("POST", "/sync-chats", Some("{}")) {
                    Ok(_) => {}
                    Err(error) if format!("{error:#}").contains("connect to watcher control server") => {
                        run_watcher(&watcher_args("sync-chats", &["--quiet".to_string()]))?;
                    }
                    Err(error) => return Err(error),
                }
            }
            // --open is a live snapshot; limit AFTER filtering the DB history.
            let (open_chats, focused_chat) = if open_only {
                let response = watcher_request("GET", "/status", None)
                    .context("--open requires a running watcher (bun run watch)")?;
                let status: serde_json::Value = serde_json::from_str(&response)
                    .context("parse watcher status for --open")?;
                let ids: Vec<Uuid> = status.get("chat_ids").and_then(|v| v.as_array())
                    .context("watcher status missing chat_ids")?.iter()
                    .filter_map(|v| v.as_str().and_then(|s| s.parse().ok())).collect();
                let focus = status.get("chat_id").and_then(|v| v.as_str())
                    .and_then(|s| s.parse().ok());
                (ids, focus)
            } else {
                watcher_status()
            };
            let client = connect(&url).await?;
            let chats = list_chats(&client, if open_only { 0 } else { limit }, query.as_deref()).await?;
            let chats: Vec<ChatRow> = if open_only {
                // Preserve the live OPEN# order and historical DB# values.
                open_chats.iter().filter_map(|id| chats.iter().find(|c| c.id == *id).cloned())
                    .take(if limit > 0 { limit as usize } else { usize::MAX }).collect()
            } else { chats };
            println!("OPEN#  DB#  BROWSER       STATE     CHAT ID                                  MSGS  UPDATED          TITLE");
            for c in chats.iter() {
                let ts = c.updated_at
                    .map(|t| t.format("%Y-%m-%d %H:%M").to_string())
                    .unwrap_or_else(|| "-".into());
                let pane_index = open_chats.iter().position(|id| *id == c.id);
                let state = if focused_chat == Some(c.id) { "FOCUSED" } else if pane_index.is_some() { "OPEN" } else { "" };
                let live_index = pane_index.map(|index| index.to_string()).unwrap_or_else(|| "-".into());
                let line = format!("{:>5}  {:>3}  {:<12}  {:<8}  {}  {:>4}  {:<16}  {}", live_index, c.global_index, c.browser_name, state, c.id, c.message_count, ts, c.title.replace('\n', " ").replace('\r', " "));
                if focused_chat == Some(c.id) {
                    println!("\x1b[1;30;103m▶ {line}\x1b[0m");
                } else if pane_index.is_some() {
                    println!("\x1b[1;36m● {line}\x1b[0m");
                } else {
                    println!("  {line}");
                }
            }
        }
        Commands::Html { chat, chat_option, output } => {
            let spec = chat_option.or(chat);
            let chat_id = match spec {
                Some(spec) => Some(resolve_live_chat_selector(&url, &spec).await?),
                None => None,
            };
            let body = serde_json::json!({ "chat_id": chat_id.map(|id| id.to_string()) }).to_string();
            let response = watcher_request("POST", "/html", Some(&body))?;
            let value: serde_json::Value = serde_json::from_str(&response)
                .context("parse watcher HTML response")?;
            let html = value.get("html").and_then(|v| v.as_str())
                .context("watcher HTML response has no html content")?;
            if let Some(file) = output {
                std::fs::write(&file, html.as_bytes())
                    .with_context(|| format!("write HTML snapshot to {}", file.display()))?;
                eprintln!("saved {} bytes of chat HTML to {}", html.len(), file.display());
            } else {
                let mut stdout = io::stdout().lock();
                stdout.write_all(html.as_bytes())?;
                stdout.flush()?;
            }
        }
        Commands::Files { chat, copy, edit, editor, download, open_chat } => {
            let client = connect(&url).await?;
            if open_chat {
                browse_files_open_chat(&client, &url, chat.as_deref()).await?;
            } else {
                browse_files(&client, &url, chat.as_deref(), copy, edit, editor.as_deref(), download).await?;
            }
        }
        Commands::Current { verbose } => {
            let (open, focused) = watcher_status();
            let chat_id = focused.context("no chat under virtual focus (is the watcher running?)")?;
            // stdout is intentionally UUID-only by default for shell scripts.
            if verbose {
                let client = connect(&url).await?;
                let title: Option<String> = client.query_opt("SELECT title FROM chats WHERE id = $1", &[&chat_id]).await?
                    .and_then(|row| row.get(0));
                println!("{}\t{}{}", chat_id, title.unwrap_or_else(|| "<unknown title>".into()),
                    if open.contains(&chat_id) { "" } else { " [not open]" });
            } else { println!("{chat_id}"); }
        }
        Commands::Send { text, chat, files, new_chat, continue_from, draft, zip_followup: _, zip_retries, zip_force_retries, wait } => {
            let interactive = text.is_none() && chat.is_none() && files.is_empty() && !new_chat && continue_from.is_none() && !draft;
            let composed = if interactive {
                let client = connect(&url).await?;
                match send_composer::compose(&client).await? { Some(draft) => Some(draft), None => { println!("send cancelled"); return Ok(()); } }
            } else { None };
            let zip_retries = zip_retries.or_else(|| composed.as_ref().map(|d| d.zip_retries)).unwrap_or(0);
            let zip_followup = zip_retries > 0;
            let text = composed.as_ref().map(|d| d.text.clone()).unwrap_or_else(|| text.unwrap_or_default());
            let new_chat = new_chat || continue_from.is_some();
            if continue_from.is_some() && draft { anyhow::bail!("--continue-from cannot be combined with --draft"); }
            let continue_from = match continue_from {
                Some(spec) => Some(resolve_live_chat_selector(&url, &spec).await?),
                None => None,
            };
            let send_existing = text.trim().is_empty() && files.is_empty() && !draft && !new_chat;
            if text.trim().is_empty() && files.is_empty() && !send_existing && continue_from.is_none() {
                anyhow::bail!("send: provide message text or at least one --file attachment");
            }
            let chat_id = match (composed.as_ref(), chat) {
                (Some(d), _) => Some(d.chat_id),
                (_, Some(spec)) => Some(resolve_live_chat_selector(&url, &spec).await?),
                _ => None,
            };
            let mut resolved_files = Vec::with_capacity(files.len());
            for file in files {
                let file = file
                    .canonicalize()
                    .with_context(|| format!("access attachment {}", file.display()))?;
                resolved_files.push(file);
            }
            let body = serde_json::json!({
                "chat_id": chat_id,
                "new_chat": new_chat,
                "continue_from": continue_from,
                "text": text,
                "files": resolved_files,
                "draft": draft,
                "send_existing": send_existing,
                "zip_followup": zip_followup,
                "zip_retries": zip_retries,
                "zip_force_retries": zip_force_retries,
                "wait": wait,
            }).to_string();
            // Explain why the CLI may remain blocked before posting the draft.
            // The server rechecks atomically at submission time; this is only
            // an informative, best-effort preflight status.
            if !draft && !new_chat && wait != "none" {
                let route = match &chat_id {
                    Some(id) => format!("/send/readiness?chat_id={id}"),
                    None => "/send/readiness".to_string(),
                };
                let route = format!("{route}{}wait={}", if route.contains('?') { "&" } else { "?" }, wait);
                if let Ok(status) = watcher_request("GET", &route, None) {
                    if let Ok(state) = serde_json::from_str::<serde_json::Value>(&status) {
                        if state.get("ready").and_then(|v| v.as_bool()) == Some(false) {
                            let reason = state.get("reason").and_then(|v| v.as_str()).unwrap_or("previous answer or hook pending");
                            eprintln!("[send] Gate {wait}: {reason}. Message will be sent when ready.");
                        }
                    }
                }
            }
            let response = watcher_request("POST", "/send", Some(&body))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            let destination = value.get("chat_id").and_then(|v| v.as_str()).unwrap_or("focused chat");
            let browser_name = value.get("browser_name").and_then(|v| v.as_str()).unwrap_or("default");
            let url = value.get("url").and_then(|v| v.as_str()).unwrap_or("ChatGPT pane");
            if zip_followup && zip_retries > 0 && !draft {
                println!("ZIP follow-up monitoring enabled for {destination} (runs asynchronously in watcher)");
            }
            if draft {
                println!("draft prepared in {destination} [{browser_name}] ({url}); message was not sent");
            } else if new_chat {
                println!("message sent to new chat {destination} [{browser_name}] ({url})");
            } else {
                println!("message sent to {destination} [{browser_name}] ({url})");
            }
        }
        Commands::Open { chat, chat_option, folder, repo, hooks } => {
            let command_started = std::time::Instant::now();
            let selector = chat_option.or(chat);
            let local = selector.as_deref().and_then(local_chat_id);
            let chat_id = if folder.is_some() || repo.is_some() || hooks {
                let client = connect(&url).await?;
                ensure_hook_table(&client).await?;
                let scope = chat_index::Scope::from_args(folder, repo, hooks)?;
                match chat_index::browse(&client, scope, true).await? {
                    Some(id) => id,
                    None => return Ok(()),
                }
            } else {
                match selector {
                    Some(_) if local.is_some() => local.unwrap(),
                    Some(spec) => resolve_live_chat_selector(&url, &spec).await?,
                    None => {
                        let client = connect(&url).await?;
                        match interactive_open(&client).await? {
                            Some(id) => id,
                            None => return Ok(()),
                        }
                    }
                }
            };
            open_chat(chat_id, local.is_some(), command_started)?;
        }
        Commands::Close { chat } => {
            let client = connect(&url).await?;
            let chat_id = resolve_chat_id(&client, &chat).await?;
            let body = serde_json::json!({ "chat_id": chat_id }).to_string();
            let response = watcher_request("POST", "/close", Some(&body))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            let browser_name = value.get("browser_name").and_then(|v| v.as_str()).unwrap_or("unknown");
            println!("closed {} from browser {browser_name}", value.get("closed_chat_id").and_then(|v| v.as_str()).unwrap_or(&chat));
        }
        Commands::NewChat => {
            let response = watcher_request("POST", "/new-chat", Some("{}"))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            println!("opened blank chat in a new pane ({})", value.get("url").and_then(|v| v.as_str()).unwrap_or("ChatGPT"));
        }
        Commands::DownloadLastZip { directory, chat, extract_to } => {
            let chat_id = if let Some(spec) = chat {
                let client = connect(&url).await?;
                Some(resolve_chat_id(&client, &spec).await?)
            } else {
                None
            };
            let cwd = std::env::current_dir()?;
            let absolute = |value: Option<PathBuf>| -> Option<PathBuf> {
                value.map(|path| if path.is_absolute() { path } else { cwd.join(path) })
            };
            let body = serde_json::json!({
                "chat_id": chat_id,
                "directory": absolute(directory),
                "extract_to": absolute(extract_to),
            }).to_string();
            let response = watcher_request("POST", "/download-last-zip", Some(&body))?;
            let value: serde_json::Value = serde_json::from_str(&response)?;
            println!("{} [browser: {}]", value.get("path").and_then(|v| v.as_str()).unwrap_or("download complete"), value.get("browser_name").and_then(|v| v.as_str()).unwrap_or("virtual focus"));
            if let Some(destination) = value.get("extracted_to").and_then(|v| v.as_str()) {
                println!("extracted to {destination}");
            }
        }
        Commands::History {
            chat,
            completed_only,
            all,
            limit,
            json,
            follow,
            interval_ms,
        } => {
            let client = connect(&url).await?;
            let completed_only = if all { false } else { completed_only };

            match chat {
                None => {
                    interactive_history(&client, completed_only, limit, json).await?;
                }
                Some(spec) => {
                    let chat_id = resolve_chat_id(&client, &spec).await?;
                    if follow {
                        follow_history(&client, chat_id, completed_only, interval_ms).await?;
                    } else {
                        let msgs = fetch_messages(&client, chat_id, completed_only, limit).await?;
                        print_messages(&msgs, json);
                    }
                }
            }
        }
        Commands::Message { id, json } => {
            let client = connect(&url).await?;
            let uid = Uuid::parse_str(&id).context("message id must be a UUID")?;
            let row = client
                .query_opt(
                    r#"
                    SELECT id, role, content, sequence, completed, completed_at, created_at
                    FROM messages WHERE id = $1
                    "#,
                    &[&uid],
                )
                .await?
                .context("message not found")?;
            let msg = MsgRow {
                id: row.get(0),
                role: row.get(1),
                content: row.get(2),
                sequence: row.get(3),
                completed: row.get(4),
                completed_at: row.get(5),
                created_at: row.get(6),
            };
            print_messages(&[msg], json);
        }
    }

    Ok(())
}


#[cfg(test)]
mod cli_completion_tests {
    use super::*;

    #[test]
    fn opens_local_chat_urls() {
        let id = Uuid::nil();
        assert_eq!(local_chat_id(&format!("https://chatgpt.com/local/{id}?x=1")),Some(id));
        assert_eq!(local_chat_id(&format!("/local/{id}")),Some(id));
        assert_eq!(local_chat_id(&format!("https://example.com/local/{id}")),None);
    }

    #[test]
    fn zsh_completion_supports_path_invocations_and_dynamic_chat_targets() {
        let mut command = Cli::command();
        let completion = zsh_completion_text(&mut command).expect("zsh completion output");
        assert!(completion.starts_with("#compdef chatgpt-ctl ctl -p '*chatgpt-ctl'"));
        assert!(completion.contains("__complete-chat"));
        assert!(completion.contains("hook"));
        assert!(completion.contains("--folder"));
        assert!(completion.contains("--child-folder"));
    }

    #[test]
    fn bash_completion_dispatches_chat_arguments_and_delegates_options() {
        let script = bash_completion_text(&mut Cli::command()).unwrap();
        assert!(script.contains("_chatgpt_ctl_dynamic()"));
        assert!(script.contains("__complete-chat"));
        assert!(script.contains("_chatgpt-ctl"));
        assert!(script.contains("complete -F _chatgpt_ctl_dynamic"));
    }

    #[test]
    fn html_accepts_negative_index_and_output() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "html", "-c", "-1", "-o", "/tmp/chat.html"]).unwrap();
        match cli.command {
            Commands::Html { chat, chat_option, output } => {
                assert!(chat.is_none());
                assert_eq!(chat_option.as_deref(), Some("-1"));
                assert_eq!(output.unwrap(), PathBuf::from("/tmp/chat.html"));
            }
            _ => panic!("expected html command"),
        }
    }

    #[test]
    fn open_accepts_explicit_chat_option() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "open", "-c", "-1"]).unwrap();
        match cli.command {
            Commands::Open { chat, chat_option, .. } => {
                assert!(chat.is_none());
                assert_eq!(chat_option.as_deref(), Some("-1"));
            }
            _ => panic!("expected open command"),
        }
    }

    #[test]
    fn project_chat_index_options() {
        let cli = Cli::try_parse_from(["ctl", "open", "--repo"]).unwrap();
        assert!(matches!(cli.command, Commands::Open { repo: Some(repo), .. } if repo == "."));
        let cli = Cli::try_parse_from(["ctl", "open", "--folder"]).unwrap();
        assert!(matches!(cli.command, Commands::Open { folder: Some(path), .. } if path == PathBuf::from(".")));
        for args in [
            vec!["open", "--folder", "/tmp"],
            vec!["open", "--repo", "owner/project"],
            vec!["open", "--hooks"],
            vec!["hook", "chats", "--all", "--open"],
            vec!["hook", "chats", "--repo", "owner/project", "-o"],
            vec!["hook", "chats", "--folder", "/tmp", "--open"],
        ] {
            Cli::try_parse_from(["ctl"].into_iter().chain(args)).unwrap();
        }
        for args in [
            vec!["open", "--repo", "owner/project", "--folder", "."],
            vec!["open", "-c", "-1", "--hooks"],
            vec!["open", "title", "--folder", "."],
            vec!["hook", "chats", ".", "--repo", "owner/project"],
            vec!["hook", "chats", "--all", "--folder", "."],
        ] {
            assert!(Cli::try_parse_from(["ctl"].into_iter().chain(args)).is_err());
        }
    }

    #[test]
    fn hook_transfer_selectors() {
        for args in [vec!["copy", "0", "-1"], vec!["translate", "-2", "My project", "--replace"],
                     vec!["chats"], vec!["chats", "."], vec!["chats", "--folder", "."]] {
            Cli::try_parse_from(["ctl","hook"].into_iter().chain(args)).unwrap();
        }
        assert!(Cli::try_parse_from(["ctl","hook","chats",".","--folder",".."]).is_err());
        let panes = serde_json::json!({"panes":[{"chat_id":Uuid::nil().to_string()},{"chat_id":Uuid::max().to_string()}]});
        assert_eq!(pane_at(&panes, 0).unwrap(), Uuid::nil());
        assert_eq!(pane_at(&panes, -1).unwrap(), Uuid::max());
        assert!(pane_at(&panes, -3).is_err());
    }

    #[test]
    fn ordered_pr_stages() {
        let stages = ["custom@no-nix:hydra-zellij stop", "build", "merge", "custom@no-nix:hydra-zellij reset"];
        let pipeline = pr_pipeline(stages.map(String::from).to_vec(), Some("nix run .#build-all"), vec![]).unwrap();
        assert_eq!(pipeline, serde_json::json!([
            {"type":"pr-custom","command":"hydra-zellij stop","nix_flake":false},
            {"type":"pr-build","command":"nix run .#build-all"},
            {"type":"post-custom","command":"hydra-zellij reset","nix_flake":false}
        ]));
        assert_eq!(parse_hook_stage("custom@nix:echo a:b").unwrap()["command"], "echo a:b");
        for bad in [vec!["merge"], vec!["build","merge","build"], vec!["build","merge","merge"], vec!["custom@no-nix:"]] {
            assert!(pr_pipeline(bad.into_iter().map(String::from).collect(), None, vec![]).is_err());
        }
    }

    #[test]
    fn pr_after_merge_options() {
        Cli::try_parse_from(["ctl", "hook", "pr", "project", "--build-command", "nix run .#build-all",
            "--after-merge", "hydra-zellij reset", "--after-merge", "echo done"]).unwrap();
        assert!(Cli::try_parse_from(["ctl", "hook", "pr", "project", "--disable",
            "--after-merge", "echo done"]).is_err());
    }

    #[test]
    fn project_commands_parse() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "default-project", "Dima", "--browser", "olya"]).unwrap();
        match cli.command {
            Commands::DefaultProject { project, browser } => {
                assert_eq!(project.as_deref(), Some("Dima"));
                assert_eq!(browser.as_deref(), Some("olya"));
            }
            _ => panic!("expected default-project"),
        }
        let cli = Cli::try_parse_from(["chatgpt-ctl", "rescan-all", "Dima", "--jobs", "3"]).unwrap();
        match cli.command {
            Commands::RescanAll { project, jobs, force, index_only, .. } => {
                assert_eq!(project.as_deref(), Some("Dima"));
                assert_eq!(jobs, 3);
                assert!(!force);
                assert!(!index_only);
            }
            _ => panic!("expected rescan-all"),
        }
    }

    #[test]
    fn last_accepts_focus_index_and_json() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "last"]).unwrap();
        assert!(matches!(cli.command, Commands::Last { chat: None, chat_option: None, json: false }));
        let cli = Cli::try_parse_from(["chatgpt-ctl", "last-exchange", "-c", "-1", "--json"]).unwrap();
        assert!(matches!(cli.command, Commands::Last { chat: None, chat_option: Some(spec), json: true } if spec == "-1"));
    }

    #[test]
    fn last_exchange_never_pairs_an_old_answer_with_a_new_question() {
        let row = |role: &str, content: &str, sequence: i32| MsgRow {
            id: Uuid::new_v4(), role: role.into(), content: content.into(), sequence,
            completed: role == "user", completed_at: None, created_at: None,
        };
        let mut messages = vec![row("user", "old", 0), row("assistant", "old answer", 1), row("user", "new", 2)];
        let (q, a) = last_exchange(&messages).unwrap();
        assert_eq!(q.content, "new"); assert!(a.is_empty());
        messages.push(row("assistant", "partial", 3));
        messages.push(row("tool", "tool result", 4));
        messages.push(row("assistant", "second part", 5));
        let (q, a) = last_exchange(&messages).unwrap();
        assert_eq!(q.content, "new");
        assert_eq!(a.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), vec!["partial", "second part"]);
        assert!(!a[0].completed);
    }

    #[test]
    fn watch_accepts_focused_or_explicit_chat() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "watch"]).unwrap();
        assert!(matches!(cli.command, Commands::Watch { chat: None, chat_option: None }));
        let cli = Cli::try_parse_from(["chatgpt-ctl", "watch", "-c", "-1"]).unwrap();
        match cli.command {
            Commands::Watch { chat: None, chat_option: Some(spec) } => assert_eq!(spec, "-1"),
            _ => panic!("expected watch command"),
        }
    }

    #[test]
    fn download_last_zip_is_exposed_to_clap_shell_completions() {
        let command = Cli::command();
        assert!(command.find_subcommand("download-last-zip").is_some());
    }

    #[test]
    fn hook_management_is_exposed_to_clap_shell_completions() {
        let command = Cli::command();
        let hook = command.find_subcommand("hook").expect("hook command");
        assert!(hook.find_subcommand("set").is_some());
        assert!(hook.find_subcommand("list").is_some());
        assert!(hook.find_subcommand("remove").is_some());
    }

    #[test]
    fn automatic_retry_command_is_exposed_to_clap_shell_completions() {
        assert!(Cli::command().find_subcommand("retry").is_some());
    }

    #[test]
    fn multi_pane_commands_are_exposed_to_clap_shell_completions() {
        let command = Cli::command();
        assert!(command.find_subcommand("version").is_some());
        assert!(command.find_subcommand("open").is_some());
        assert!(command.find_subcommand("close").is_some());
        assert!(command.find_subcommand("chats").is_some());
    }

    #[test]
    fn send_accepts_an_explicit_chat_target() {
        let cli = Cli::try_parse_from([
            "chatgpt-ctl", "send", "hello", "--chat", "NixOS Wayland",
        ]).expect("send with --chat should parse");
        match cli.command {
            Commands::Send { text, chat, new_chat, .. } => {
                assert_eq!(text.as_deref(), Some("hello"));
                assert_eq!(chat.as_deref(), Some("NixOS Wayland"));
                assert!(!new_chat);
            }
            _ => panic!("expected send command"),
        }
    }

    #[test]
    fn links_preserve_argument_order() {
        let cli=Cli::try_parse_from(["chatgpt-ctl", "link", "older", "newer"]).unwrap();
        match cli.command {
            Commands::Link { previous, next } => {
                assert_eq!(previous,"older");
                assert_eq!(next,"newer");
            }
            other => panic!("expected ordered link, got {other:?}"),
        }
    }

    #[test]
    fn send_without_arguments_opens_composer() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send"]).expect("send should accept no args");
        match cli.command {
            Commands::Send { text, chat, files, draft, new_chat, zip_followup, zip_retries, zip_force_retries, continue_from, wait } => {
                assert!(text.is_none());
                assert!(chat.is_none());
                assert!(files.is_empty());
                assert!(!draft && !new_chat && continue_from.is_none());
                assert!(!zip_followup);
                assert!(zip_retries.is_none());
                assert!(!zip_force_retries);
                assert_eq!(wait, "none");
            }
            other => panic!("expected send command, got {other:?}"),
        }
    }

    #[test]
    fn send_zip_retries_are_opt_in_and_force_is_explicit() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "request"]).unwrap();
        match cli.command {
            Commands::Send { zip_retries, zip_force_retries, .. } => {
                assert_eq!(zip_retries.unwrap_or(0), 0);
                assert!(!zip_force_retries);
            },
            other => panic!("{other:?}"),
        }
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "--zip-retries", "2", "--zip-force-retries", "request"]).unwrap();
        match cli.command {
            Commands::Send { zip_retries, zip_force_retries, .. } => {
                assert_eq!(zip_retries, Some(2));
                assert!(zip_force_retries);
            },
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn send_continue_from_accepts_missing_current_and_relative_indices() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "--continue-from"] ).unwrap();
        match cli.command { Commands::Send { continue_from, .. } => assert_eq!(continue_from.as_deref(), Some("current")), other => panic!("{other:?}") }
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "--continue-from", "-1"]).unwrap();
        match cli.command { Commands::Send { continue_from, .. } => assert_eq!(continue_from.as_deref(), Some("-1")), other => panic!("{other:?}") }
    }

    #[test]
    fn send_wait_modes_are_explicit_and_default_none() {
        for mode in ["none", "wait-for-answer", "wait-for-hook"] {
            let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "--wait", mode, "message"]).unwrap();
            match cli.command { Commands::Send { wait, .. } => assert_eq!(wait, mode), other => panic!("{other:?}") }
        }
        assert!(Cli::try_parse_from(["chatgpt-ctl", "send", "--wait", "invalid", "message"]).is_err());
    }

    #[test]
    fn send_can_create_a_new_chat() {
        let cli = Cli::try_parse_from(["chatgpt-ctl", "send", "--new-chat", "first prompt"])
            .expect("send --new-chat should parse");
        match cli.command {
            Commands::Send { text, chat, new_chat, .. } => {
                assert_eq!(text.as_deref(), Some("first prompt"));
                assert!(chat.is_none());
                assert!(new_chat);
            }
            _ => panic!("expected send command"),
        }
    }

    #[test]
    fn send_draft_accepts_text_and_file_without_submitting() {
        let cli = Cli::try_parse_from([
            "chatgpt-ctl", "send", "--draft", "Review this archive", "--file", "./project.zip",
        ]).expect("send --draft should parse");
        match cli.command {
            Commands::Send { text, files, draft, new_chat, .. } => {
                assert_eq!(text.as_deref(), Some("Review this archive"));
                assert_eq!(files.len(), 1);
                assert!(draft);
                assert!(!new_chat);
            }
            _ => panic!("expected send command"),
        }
    }
}
