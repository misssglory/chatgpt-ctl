//! Full-screen PostgreSQL-backed chat history navigator.
use anyhow::{Context, Result};
use crossterm::event::{self, Event, KeyCode, KeyEventKind, KeyModifiers};
use ratatui::{
    layout::{Constraint, Direction, Layout},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Borders, List, ListItem, ListState, Paragraph, Wrap},
    Terminal,
};
use ratatui::backend::CrosstermBackend;
use std::{io, io::Write, path::PathBuf, process::{Command, Stdio}, time::Duration};
use uuid::Uuid;
use chrono::{DateTime, Utc};
use tokio_postgres::Client;
use crate::{fetch_messages, watcher_request};

#[derive(Clone)]
struct Turn {
    question: String,
    answers: String,
    answer_id: Option<Uuid>,
    question_id: Uuid,
    sequence: i32,
    question_at: Option<DateTime<Utc>>,
    answer_at: Option<DateTime<Utc>>,
    answer_completed_at: Option<DateTime<Utc>>,
}
#[derive(Clone)]
struct CodeItem {
    question: String,
    body: String,
    language: String,
    source_id: Uuid,
    sequence: i32,
    number: usize,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Tab { Questions, Code }

fn extract_code(text: &str) -> Vec<(String, String)> {
    let mut blocks = Vec::new();
    let mut in_block = false;
    let mut delim_char = '`';
    let mut delim_len = 3;
    let mut lang = String::new();
    let mut body = String::new();
    for line in text.lines() {
        let trim = line.trim_start();
        let ch = trim.chars().next().unwrap_or(' ');
        let count = trim.chars().take_while(|c| *c == ch).count();
        if !in_block && (ch == '`' || ch == '~') && count >= 3 {
            in_block = true;
            delim_char = ch;
            delim_len = count;
            lang = trim[count..].trim().to_owned();
            body.clear();
        } else if in_block && ch == delim_char && count >= delim_len && trim[count..].trim().is_empty() {
            blocks.push((lang.clone(), body.trim_end_matches('\n').to_owned()));
            in_block = false;
        } else if in_block {
            body.push_str(line);
            body.push('\n');
        }
    }
    blocks
}

fn fuzzy_positions(haystack: &str, needle: &str) -> Option<(i64, Vec<usize>)> {
    if needle.trim().is_empty() { return Some((0, vec![])); }
    let h: Vec<char> = haystack.chars().collect();
    let n: Vec<char> = needle.chars().flat_map(char::to_lowercase).collect();
    let mut pos = Vec::new();
    let mut offset = 0;
    let mut score = 0i64;
    for wanted in n {
        let found = (offset..h.len()).find(|&i| h[i].to_lowercase().next() == Some(wanted))?;
        score += 10;
        if pos.last().is_some_and(|&p| p + 1 == found) { score += 7; }
        if found == 0 || !h[found.saturating_sub(1)].is_alphanumeric() { score += 4; }
        pos.push(found);
        offset = found + 1;
    }
    score -= ((h.len().saturating_sub(pos.len())) / 12) as i64;
    Some((score, pos))
}

fn emphasis(text: &str, query: &str, max_chars: usize) -> Line<'static> {
    let chars: Vec<char> = text.chars().collect();
    let match_positions = fuzzy_positions(text, query).map(|x| x.1).unwrap_or_default();
    let first = match_positions.first().copied().unwrap_or(0);
    let start = if first >= max_chars { first.saturating_sub(max_chars / 3) } else { 0 };
    let end = chars.len().min(start + max_chars);
    let mut spans = Vec::new();
    if start != 0 { spans.push(Span::raw("…")); }
    for (idx, ch) in chars[start..end].iter().enumerate() {
        let real = idx + start;
        let s = if match_positions.contains(&real) {
            Style::default().fg(Color::Black).bg(Color::Yellow).add_modifier(Modifier::BOLD)
        } else { Style::default() };
        let visible = if *ch == '\n' || *ch == '\r' || *ch == '\t' { ' ' } else { *ch };
        spans.push(Span::styled(visible.to_string(), s));
    }
    if end < chars.len() { spans.push(Span::raw("…")); }
    Line::from(spans)
}

/// Lightweight syntax coloring for common code panes; fuzzy match positions
/// remain the highest priority visual cue. No new lexer dependencies needed.
fn syntax_line(source: &str, lang: &str, query: &str, max_chars: usize) -> Line<'static> {
    let chars: Vec<char> = source.chars().collect();
    let matches = fuzzy_positions(source, query).map(|(_,p)|p).unwrap_or_default();
    let first = matches.first().copied().unwrap_or(0);
    let start = if first >= max_chars { first.saturating_sub(max_chars / 3) } else { 0 };
    let end = chars.len().min(start + max_chars);
    let rust = matches!(lang, "rust" | "rs");
    let shell = matches!(lang, "bash" | "sh" | "shell" | "zsh" | "nix");
    let python = matches!(lang, "python" | "py");
    let toml = matches!(lang, "toml");
    let js = matches!(lang, "javascript" | "js" | "typescript" | "ts" | "tsx" | "jsx");
    let keywords: &[&str] = if rust { &[
        "fn","let","mut","pub","use","impl","struct","enum","match","if","else","for","while","loop","return","async","await","self","Self","trait","mod","const","static","true","false","Some","None","Ok","Err","where","in","move","ref"]
    } else if shell { &["if","then","fi","for","while","do","done","case","esac","function","export","local","return","in","source","echo","sudo"]
    } else if python { &["def","class","import","from","if","elif","else","for","while","return","async","await","with","as","try","except","None","True","False","lambda","yield","in"]
    } else if js { &["const","let","var","function","class","return","if","else","for","while","await","async","import","export","from","true","false","null","undefined","new","this"]
    } else { &[] };
    let mut spans = Vec::new();
    if start > 0 { spans.push(Span::raw("…")); }
    let mut i = start;
    while i < end {
        let c=chars[i];
        let comment = c == '#' && (shell || python || toml) || c == '/' && i+1 < chars.len() && chars[i+1] == '/' && (rust || js);
        if comment {
            let mut j=i;
            while j<end { j+=1; }
            for k in i..j {
                let style = if matches.contains(&k) {Style::default().fg(Color::Black).bg(Color::Yellow).add_modifier(Modifier::BOLD)}
                    else {Style::default().fg(Color::DarkGray)};
                spans.push(Span::styled(chars[k].to_string(),style));
            }
            i=j;
            continue;
        }
        if c == '\'' || c == '"' {
            let q=c; let mut j=i+1;let mut escaped=false;
            while j<end {if chars[j]==q && !escaped {j+=1;break;}if chars[j]=='\\' {escaped=!escaped;}else{escaped=false;}j+=1;}
            for k in i..j {
                let style=if matches.contains(&k){Style::default().fg(Color::Black).bg(Color::Yellow)}else{Style::default().fg(Color::Green)};
                spans.push(Span::styled(chars[k].to_string(),style));
            }
            i=j;continue;
        }
        if c.is_alphanumeric() || c=='_' {
            let mut j=i+1;
            while j<end && (chars[j].is_alphanumeric() || chars[j]=='_') {j+=1;}
            let token: String=chars[i..j].iter().collect();
            let foreground=if toml && (source.trim_start().starts_with('[') || source.trim_start().starts_with(&token)) {Color::Cyan}
                else if keywords.contains(&token.as_str()) {Color::Magenta}
                else if token.chars().next().is_some_and(|v|v.is_ascii_digit()){Color::Yellow}
                else if j<chars.len() && chars[j]=='(' {Color::Cyan}
                else {Color::Reset};
            for k in i..j {
                let style=if matches.contains(&k){Style::default().fg(Color::Black).bg(Color::Yellow).add_modifier(Modifier::BOLD)}
                    else {Style::default().fg(foreground)};
                spans.push(Span::styled(chars[k].to_string(),style));
            }
            i=j;continue;
        }
        let style=if matches.contains(&i){Style::default().fg(Color::Black).bg(Color::Yellow).add_modifier(Modifier::BOLD)}
            else{Style::default()};
        spans.push(Span::styled(c.to_string(),style));i+=1;
    }
    if end<chars.len(){spans.push(Span::raw("…"));}
    Line::from(spans)
}

fn matches_question(turn: &Turn, query: &str) -> Option<i64> {
    let q = fuzzy_positions(&turn.question, query).map(|(s, _)| s);
    let a = fuzzy_positions(&turn.answers, query).map(|(s, _)| s);
    match (q, a) { (Some(x), Some(y)) => Some(x.max(y)), (Some(x), _) | (_, Some(x)) => Some(x), _ => None }
}

fn build_items(messages: &[crate::MsgRow]) -> (Vec<Turn>, Vec<CodeItem>) {
    let mut turns: Vec<Turn> = Vec::new();
    let mut code: Vec<CodeItem> = Vec::new();
    let mut current_question = String::new();
    let mut current_index: Option<usize> = None;
    for msg in messages {
        if msg.role == "user" {
            current_question = msg.content.clone();
            turns.push(Turn { question: msg.content.clone(), answers: String::new(), answer_id: None,
                question_id: msg.id, sequence: msg.sequence,
                question_at: msg.created_at.clone(), answer_at: None, answer_completed_at: None });
            current_index = Some(turns.len() - 1);
        } else if msg.role == "assistant" {
            if let Some(i) = current_index {
                let turn = &mut turns[i];
                if !turn.answers.is_empty() { turn.answers.push_str("\n\n"); }
                turn.answers.push_str(&msg.content);
                if turn.answer_id.is_none() { turn.answer_id = Some(msg.id); }
                if turn.answer_at.is_none() { turn.answer_at = msg.created_at.clone(); }
                if let Some(done) = msg.completed_at.clone() { turn.answer_completed_at = Some(done); }
            }
        }
        for (number, (language, body)) in extract_code(&msg.content).into_iter().enumerate() {
            code.push(CodeItem { question: current_question.clone(), body, language,
                source_id: msg.id, sequence: msg.sequence, number });
        }
    }
    turns.reverse();
    // Explicit chronology, independent of the input row ordering. Later blocks within
    // one message also come first; a fuzzy search never changes this ordering.
    code.sort_by(|a, b| b.sequence.cmp(&a.sequence)
        .then_with(|| b.number.cmp(&a.number))
        .then_with(|| b.source_id.cmp(&a.source_id)));
    (turns, code)
}

fn filtered_questions(turns: &[Turn], query: &str) -> Vec<usize> {
    let mut matches: Vec<(usize, i64)> = turns.iter().enumerate().filter_map(|(i, t)| matches_question(t, query).map(|s| (i, s))).collect();
    if !query.is_empty() { matches.sort_by(|a,b| b.1.cmp(&a.1).then(a.0.cmp(&b.0))); }
    matches.into_iter().map(|(i,_)| i).collect()
}
/// An exact language name (or lang:NAME) is a language-only query.
/// Other searches continue to match question text and code contents.
fn language_query(query: &str) -> Option<&str> {
    let value = query.trim().strip_prefix("lang:").unwrap_or(query.trim());
    let value = value.trim();
    if ["rust","rs","bash","sh","shell","zsh","toml","python","py","javascript","js","typescript","ts","json","yaml","yml","nix","html","css","sql","go","c","cpp","c++","java"].contains(&value.to_ascii_lowercase().as_str()) {
        Some(value)
    } else if query.trim().starts_with("lang:") && !value.is_empty() {
        Some(value)
    } else { None }
}
fn canonical_language(lang: &str) -> &str {
    match lang.trim().to_ascii_lowercase().as_str() {
        "rs" | "rust" => "rust",
        "bash" | "sh" | "shell" | "zsh" => "bash",
        "py" | "python" => "python",
        "js" | "javascript" => "javascript",
        "ts" | "typescript" => "typescript",
        "yml" | "yaml" => "yaml",
        _ => lang,
    }
}
fn filtered_code(blocks: &[CodeItem], query: &str) -> Vec<usize> {
    if let Some(lang) = language_query(query) {
        let expected = canonical_language(lang).to_ascii_lowercase();
        return blocks.iter().enumerate().filter_map(|(i, c)|
            (canonical_language(&c.language).to_ascii_lowercase() == expected).then_some(i)
        ).collect();
    }
    let matches: Vec<(usize, i64)> = blocks.iter().enumerate().filter_map(|(i,c)| {
        let a = fuzzy_positions(&c.question,query).map(|x| x.0);
        let b = fuzzy_positions(&c.body,query).map(|x| x.0);
        let d = fuzzy_positions(&c.language,query).map(|x| x.0);
        [a,b,d].into_iter().flatten().max().map(|s| (i,s))
    }).collect();
    // Code tab is always chronological, including filtered/fuzzy results.
    matches.into_iter().map(|(i,_)| i).collect()
}
fn code_search_text<'a>(query: &'a str) -> &'a str {
    if language_query(query).is_some() { "" } else { query }
}

struct Model {
    tab: Tab,
    query: String,
    searching: bool,
    cursor: usize, // Unicode-character index within query
    search_history: Vec<String>,
    history_index: Option<usize>,
    history_draft: String,
    viewer: bool,
    viewer_scroll: usize,
    word_wrap: bool,
    viewer_page_height: usize,
    index: usize,
    status: String,
    questions: Vec<Turn>,
    code: Vec<CodeItem>,
    title: String,
    hook_status: String,
    hook_events: Vec<String>,
    hook_expanded: bool,
    hook_scroll: usize,
}
impl Model {
    fn selected(&self) -> Option<Uuid> {
        match self.tab {
            Tab::Questions => filtered_questions(&self.questions,&self.query).get(self.index)
                .map(|&i| { let t=&self.questions[i]; t.answer_id.unwrap_or(t.question_id) }),
            Tab::Code => filtered_code(&self.code,&self.query).get(self.index)
                .map(|&i| self.code[i].source_id),
        }
    }
    fn count(&self) -> usize { match self.tab {
        Tab::Questions => filtered_questions(&self.questions,&self.query).len(),
        Tab::Code => filtered_code(&self.code,&self.query).len(),
    }}
    fn clamp(&mut self) { self.index = self.index.min(self.count().saturating_sub(1)); }
    fn change_tab(&mut self) { self.tab = if self.tab == Tab::Questions {Tab::Code} else {Tab::Questions}; self.index=0; }
    fn set_query(&mut self, value: String) {
        self.query = value;
        self.cursor = self.query.chars().count();
        self.index = 0;
    }
    fn insert_query(&mut self, c: char) {
        let byte = self.query.char_indices().nth(self.cursor).map(|(i,_)|i).unwrap_or(self.query.len());
        self.query.insert(byte,c);
        self.cursor += 1;
        self.index = 0;
        self.history_index = None;
    }
    fn erase_before_cursor(&mut self) {
        if self.cursor == 0 { return; }
        let end = self.query.char_indices().nth(self.cursor).map(|(i,_)|i).unwrap_or(self.query.len());
        let start = self.query.char_indices().nth(self.cursor-1).map(|(i,_)|i).unwrap_or(0);
        self.query.replace_range(start..end, "");
        self.cursor -= 1;
        self.index = 0;
        self.history_index = None;
    }
    fn erase_at_cursor(&mut self) {
        let Some((start,_)) = self.query.char_indices().nth(self.cursor) else {return};
        let end = self.query.char_indices().nth(self.cursor+1).map(|(i,_)|i).unwrap_or(self.query.len());
        self.query.replace_range(start..end, "");
        self.index = 0;
        self.history_index = None;
    }
    fn submit_search(&mut self) {
        if !self.query.trim().is_empty() && self.search_history.last() != Some(&self.query) {
            self.search_history.push(self.query.clone());
        }
        self.searching = false;
        self.history_index = None;
    }
    fn previous_query(&mut self) {
        if self.search_history.is_empty() {return;}
        let next = match self.history_index {
            None => {self.history_draft=self.query.clone();self.search_history.len()-1},
            Some(0) => 0,
            Some(n) => n-1,
        };
        self.history_index=Some(next);
        self.set_query(self.search_history[next].clone());
    }
    fn next_query(&mut self) {
        if let Some(n) = self.history_index {
            if n+1 < self.search_history.len() {
                self.history_index=Some(n+1);
                self.set_query(self.search_history[n+1].clone());
            } else {
                self.history_index=None;
                self.set_query(self.history_draft.clone());
            }
        }
    }
    fn selected_turn(&self) -> Option<&Turn> {
        if self.tab != Tab::Questions {return None;}
        filtered_questions(&self.questions,&self.query).get(self.index).map(|&i|&self.questions[i])
    }
    fn selected_code(&self) -> Option<&CodeItem> {
        if self.tab != Tab::Code {return None;}
        filtered_code(&self.code,&self.query).get(self.index).map(|&i|&self.code[i])
    }
}

/// Render an assistant answer with code-fence-aware syntax coloring.
/// The persisted watcher text uses Markdown fences for HTML code blocks.
fn assistant_answer_lines(answer: &str, query: &str) -> Vec<Line<'static>> {
    let mut output = Vec::new();
    let mut fence: Option<(char, usize, String)> = None;
    for source in answer.lines() {
        let trimmed = source.trim_start();
        let marker = trimmed.chars().next().unwrap_or(' ');
        let length = if marker == '`' || marker == '~' {
            trimmed.chars().take_while(|&c| c == marker).count()
        } else { 0 };
        if let Some((opening, minimum, language)) = &fence {
            if marker == *opening && length >= *minimum && trimmed[length..].trim().is_empty() {
                output.push(Line::styled(source.to_string(), Style::default().fg(Color::DarkGray)));
                fence = None;
            } else {
                output.push(syntax_line(source, language, query, usize::MAX / 2));
            }
        } else if length >= 3 {
            let lang = trimmed[length..].trim().to_owned();
            output.push(Line::styled(source.to_string(), Style::default().fg(Color::Cyan)));
            fence = Some((marker, length, lang));
        } else {
            output.push(emphasis(source, query, usize::MAX / 2));
        }
    }
    output
}

fn time_label(time: Option<DateTime<Utc>>) -> String {
    time.map(|value|value.format("%Y-%m-%d %H:%M:%S UTC").to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

fn viewer_lines(m: &Model) -> Vec<Line<'static>> {
    let mut lines=Vec::new();
    if let Some(t)=m.selected_turn() {
        lines.push(Line::styled(format!("USER · seq {} · {} · q time {}",t.sequence,t.question_id,time_label(t.question_at.clone())),Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)));
        lines.extend(t.question.lines().map(|line|emphasis(line,&m.query,usize::MAX / 2)));
        lines.push(Line::raw(""));
        lines.push(Line::styled(format!("ASSISTANT · {} · answer time {} · completed {}",t.answer_id.map(|v|v.to_string()).unwrap_or_else(||"no answer indexed".into()),time_label(t.answer_at.clone()),time_label(t.answer_completed_at.clone())),Style::default().fg(Color::Green).add_modifier(Modifier::BOLD)));
        lines.extend(assistant_answer_lines(&t.answers,&m.query));
    } else if let Some(c)=m.selected_code() {
        lines.push(Line::styled(format!("{} · block {} · sequence {} · {}",c.language,c.number+1,c.sequence,c.source_id),Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)));
        lines.push(Line::styled(format!("Q: {}",c.question.lines().next().unwrap_or("")),Style::default().fg(Color::Gray)));
        lines.push(Line::raw(""));
        for (n,line) in c.body.lines().enumerate() {
            let mut spans=vec![Span::styled(format!("{:>4} │ ",n+1),Style::default().fg(Color::DarkGray))];
            spans.extend(syntax_line(line,&c.language,code_search_text(&m.query),usize::MAX/2).spans);
            lines.push(Line::from(spans));
        }
    }
    lines
}

/// Approximate the number of terminal rows after wrapping, so End can reach
/// the bottom of a long paragraph instead of stopping at the last logical line.
/// Ratatui wraps at word boundaries, so this is a conservative upper estimate.
fn viewer_visual_rows(lines: &[Line<'_>], width: usize, wrap: bool) -> usize {
    if !wrap { return lines.len(); }
    let width = width.max(1);
    lines.iter().map(|line| {
        let count = line.width();
        if count == 0 { 1 } else { (count.saturating_add(width - 1) / width).max(1) }
    }).sum()
}

fn concise_duration(seconds: i64) -> String {
    let secs = seconds.max(0);
    if secs >= 86_400 { format!("{}d{}h", secs / 86_400, secs % 86_400 / 3600) }
    else if secs >= 3600 { format!("{}h{}m", secs / 3600, secs % 3600 / 60) }
    else if secs >= 60 { format!("{}m{}s", secs / 60, secs % 60) }
    else { format!("{}s", secs) }
}
fn elapsed_since(iso: &str) -> Option<String> {
    DateTime::parse_from_rfc3339(iso).ok()
        .map(|at| concise_duration(Utc::now().signed_duration_since(at.with_timezone(&Utc)).num_seconds()))
}
fn answer_generation_label(data: &serde_json::Value) -> String {
    let run = &data["generation"];
    if run["status"] == "running" {
        let elapsed = run["started_at"].as_str().and_then(elapsed_since).unwrap_or_else(|| "?".into());
        if run["observing"].as_bool() == Some(true) {
            format!("ANSWER generating {elapsed}")
        } else {
            format!("ANSWER {elapsed} since start (unobserved)")
        }
    } else { String::new() }
}
fn with_answer_status(answer: &str, hook: String) -> String {
    if answer.is_empty() { hook } else { format!("{answer} | {hook}") }
}
fn fetch_hook_detail(chat_id: Uuid) -> (String, Vec<String>) {
    let response = match watcher_request("GET", &format!("/hook/status?chat_id={chat_id}"), None) {
        Ok(response) => response,
        Err(_) => return ("hook: watcher offline".into(), Vec::new()),
    };
    let Ok(data) = serde_json::from_str::<serde_json::Value>(&response) else { return ("hook: unavailable".into(),Vec::new()); };
    let answer = answer_generation_label(&data);
    let events = data.get("events").and_then(|e|e.as_array()).map(|events| events.iter().map(|event| {
        let at=event.get("at").and_then(|v|v.as_str()).unwrap_or("?");
        let time=at.get(11..19).unwrap_or(at);
        let label=event.get("label").and_then(|v|v.as_str()).unwrap_or("event");
        let detail=event.get("detail").and_then(|v|v.as_str()).unwrap_or("");
        let elapsed=event.get("elapsed_ms").and_then(|v|v.as_u64())
            .map(|ms|format!(" ({:.1}s)",ms as f64/1000.0)).unwrap_or_default();
        format!("{time} {label}{elapsed}: {detail}")
    }).collect::<Vec<_>>()).unwrap_or_default();
    if data.get("configured").and_then(|v| v.as_bool()) != Some(true) {
        return (with_answer_status(&answer, "hook: not configured".into()),events);
    }
    let zip = data.get("latest_zip");
    let label = zip.and_then(|v| v.get("label")).and_then(|v| v.as_str()).unwrap_or("none");
    let age = zip.and_then(|v| v.get("saved_at")).and_then(|v| v.as_str()).and_then(elapsed_since);
    let mut result = format!("ZIP: {label} ({})", age.map(|v|format!("{v} ago")).unwrap_or_else(|| "never".into()));
    let latest = data.get("latest_pr").filter(|p| !p.is_null());
    if let Some(pr) = latest {
        let url = pr["url"].as_str().unwrap_or("");
        let state = pr["state"].as_str().unwrap_or("UNKNOWN");
        result = format!("PR: {url} · {state}");
        if data["progress"]["status"] != "running" && data["progress"]["pr"] != pr["url"] {
            return (with_answer_status(&answer,result), events);
        }
    }
    if let Some(progress) = data.get("progress").filter(|p| !p.is_null()) {
        if let Some(pr) = progress.get("pr").and_then(|v| v.as_str()) {
            if latest.is_none_or(|link| link["url"] != pr) {
                result = format!("PR: {pr}");
            }
        }
        let state = progress.get("status").and_then(|v| v.as_str()).unwrap_or("unknown");
        let start = progress.get("started_at").and_then(|v| v.as_str()).and_then(elapsed_since).unwrap_or_else(||"?".into());
        let stage = progress.get("stage").and_then(|v| v.as_str()).unwrap_or("unknown");
        let stage_time = progress.get("stage_started_at").and_then(|v| v.as_str()).and_then(elapsed_since).unwrap_or_else(||"?".into());
        if state == "running" {
            result.push_str(&format!(" | RUNNING {start} | {stage} {stage_time}"));
        } else {
            let ended = progress.get("completed_at").and_then(|v| v.as_str()).and_then(elapsed_since).unwrap_or_else(||"?".into());
            // Total duration is computed from stored start and finish, not from refresh time.
            let total = progress.get("started_at").and_then(|v|v.as_str()).and_then(|from|
                progress.get("completed_at").and_then(|v|v.as_str()).and_then(|to|
                    DateTime::parse_from_rfc3339(from).ok().zip(DateTime::parse_from_rfc3339(to).ok())
                )).map(|(from,to)|concise_duration(to.signed_duration_since(from).num_seconds())).unwrap_or_default();
            result.push_str(&format!(" | {} {} ({} ago)", state.to_uppercase(),total,ended));
        }
    }
    if let Some(last) = data.get("events").and_then(|v|v.as_array()).and_then(|v|v.last()) {
        let label=last.get("label").and_then(|v|v.as_str()).unwrap_or("");
        if !label.is_empty() && data.get("progress").is_none_or(|p|p.is_null()) {
            result.push_str(&format!(" | {label}"));
        }
    }
    (with_answer_status(&answer,result),events)
}
fn fetch_hook_status(chat_id: Uuid) -> String { fetch_hook_detail(chat_id).0 }
fn hook_log_text(m: &Model, height: usize) -> String {
    let content=m.hook_events.join("\n");
    let lines=if content.is_empty() {0} else {content.lines().count()};
    let words=content.split_whitespace().count();
    let displayed=content.lines().rev().skip(m.hook_scroll).take(height.max(1))
        .collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
    let elapsed=m.hook_status.split(" | ").find(|piece|piece.contains("RUNNING") || piece.contains("COMPLETED")
        || piece.contains("FAILED") || piece.contains("ABORTED")).unwrap_or("idle");
    format!("Hook logs · {lines} L {words} W · {elapsed} · [ older / ] newer\n{}",
        if displayed.is_empty() {"No hook events yet"} else {&displayed})
}

fn draw_viewer(frame: &mut ratatui::Frame, m: &Model) {
    let parts=Layout::default().direction(Direction::Vertical)
        .constraints(if m.hook_expanded {
            vec![Constraint::Length(3),Constraint::Min(3),Constraint::Length(10),Constraint::Length(2)]
        } else {vec![Constraint::Length(3),Constraint::Min(3),Constraint::Length(2)]}).split(frame.area());
    let title=if m.tab==Tab::Questions {"Question & answer"} else {"Code block"};
    frame.render_widget(Paragraph::new(format!(" {} · {}\n {}\n [h] hook logs {}",m.title,title,m.hook_status,if m.hook_expanded {"▼"} else {"▶"}))
        .style(Style::default().fg(Color::Cyan)),parts[0]);
    let content=viewer_lines(m);
    let content_width = parts[1].width.saturating_sub(2) as usize;
    let content_height = parts[1].height.saturating_sub(2) as usize;
    let max_scroll=viewer_visual_rows(&content,content_width,m.word_wrap).saturating_sub(content_height);
    let scroll=m.viewer_scroll.min(max_scroll);
    let mut paragraph = Paragraph::new(content).block(Block::default().borders(Borders::ALL).title(title));
    if m.word_wrap { paragraph = paragraph.wrap(Wrap { trim: false }); }
    frame.render_widget(paragraph.scroll((scroll.min(u16::MAX as usize) as u16,0)),parts[1]);
    let actions = if m.tab == Tab::Code { "c copy   e editor   " } else { "" };
    if m.hook_expanded {
        frame.render_widget(Paragraph::new(hook_log_text(m,parts[2].height.saturating_sub(3) as usize)).block(Block::default().borders(Borders::ALL).title("Hook timeline · newest events at bottom"))
            .wrap(Wrap{trim:false}).style(Style::default().fg(Color::Gray)),parts[2]);
    }
    frame.render_widget(Paragraph::new(format!("↑↓/jk scroll   PgUp/PgDn page   h hook logs   {actions}w wrap:{}   Esc/Enter back   b browser jump   {}",if m.word_wrap {"ON"} else {"OFF"},m.status))
        .style(Style::default().fg(Color::Gray)),parts[parts.len()-1]);
}

fn draw(frame: &mut ratatui::Frame, m: &Model) {
    if m.viewer {draw_viewer(frame,m);return;}
    let parts = Layout::default().direction(Direction::Vertical)
        .constraints(if m.hook_expanded {
            vec![Constraint::Length(3),Constraint::Length(3),Constraint::Min(3),Constraint::Length(10),Constraint::Length(2)]
        } else {vec![Constraint::Length(3),Constraint::Length(3),Constraint::Min(3),Constraint::Length(2)]})
        .split(frame.area());
    let tab_title = format!(" {}   [1] Questions ({})   [2] Code blocks ({})\n {}\n [h] hook logs {}", m.title, m.questions.len(), m.code.len(),m.hook_status,if m.hook_expanded {"▼"} else {"▶"});
    frame.render_widget(Paragraph::new(tab_title).style(Style::default().fg(Color::Cyan).add_modifier(Modifier::BOLD)),parts[0]);
    let prompt = if m.searching { "Search (type, Esc to stop): " } else { "Filter (/ to edit): " };
    let visible_width=parts[1].width.saturating_sub(2) as usize;
    let prefix_width=prompt.chars().count();
    let available=visible_width.saturating_sub(prefix_width).max(1);
    let query_chars:Vec<char>=m.query.chars().collect();
    let scroll=if m.searching {m.cursor.saturating_sub(available.saturating_sub(1))} else {0};
    let shown:String=query_chars.iter().skip(scroll).take(available).collect();
    let field_text=format!("{prompt}{shown}");
    frame.render_widget(Paragraph::new(field_text)
        .block(Block::default().borders(Borders::ALL).title("Fuzzy search: questions + answers / code")), parts[1]);
    if m.searching && visible_width>0 {
        let x=(prefix_width+m.cursor.saturating_sub(scroll)).min(visible_width-1);
        frame.set_cursor_position((parts[1].x.saturating_add(1).saturating_add(x as u16),parts[1].y+1));
    }
    let width = parts[2].width.saturating_sub(9) as usize;
    let display_width = width.clamp(32,180);
    let mut list_state = ListState::default();
    if m.count()>0 { list_state.select(Some(m.index)); }
    let items: Vec<ListItem<'static>> = match m.tab {
        Tab::Questions => filtered_questions(&m.questions,&m.query).into_iter().map(|i| {
            let t = &m.questions[i];
            let mut lines = vec![Line::styled(format!("seq {}  Q {} · q {} · answer {}", t.sequence, t.question_id,time_label(t.question_at.clone()),time_label(t.answer_completed_at.clone().or(t.answer_at.clone()))),Style::default().fg(Color::Blue)),
                emphasis(&t.question,&m.query,display_width)];
            if !m.query.is_empty() && fuzzy_positions(&t.answers,&m.query).is_some() {
                lines.push(Line::styled("↳ matching assistant answer:",Style::default().fg(Color::Green)));
                lines.push(emphasis(&t.answers,&m.query,display_width));
            }
            lines.push(Line::raw(""));
            ListItem::new(lines)
        }).collect(),
        Tab::Code => filtered_code(&m.code,&m.query).into_iter().map(|i| {
            let b=&m.code[i];
            let mut lines=vec![Line::styled(format!("seq {}  {} #{}  · {}", b.sequence, b.language, b.number+1,b.source_id),Style::default().fg(Color::Blue)),
                emphasis(&format!("Q: {}",b.question),code_search_text(&m.query),display_width)];
            let mut shown=0;
            for line in b.body.lines() {
                if shown >= 4 { break; }
                lines.push(syntax_line(line,&b.language,code_search_text(&m.query),display_width));
                shown+=1;
            }
            if b.body.lines().count()>shown {lines.push(Line::raw("…"));}
            lines.push(Line::raw(""));
            ListItem::new(lines)
        }).collect(),
    };
    let list=List::new(items).block(Block::default().borders(Borders::ALL)
        .title(format!("{} | {} matches",if m.tab==Tab::Questions {"Questions"} else {"Code"},m.count())))
        .highlight_style(Style::default().bg(Color::DarkGray).add_modifier(Modifier::BOLD))
        .highlight_symbol("▶ ");
    frame.render_stateful_widget(list,parts[2],&mut list_state);
    if m.hook_expanded {
        frame.render_widget(Paragraph::new(hook_log_text(m,parts[3].height.saturating_sub(3) as usize)).block(Block::default().borders(Borders::ALL).title("Hook timeline · newest events at bottom"))
            .wrap(Wrap{trim:false}).style(Style::default().fg(Color::Gray)),parts[3]);
    }
    frame.render_widget(Paragraph::new(format!("↑↓/jk select   Enter view   h hook logs   b browser jump   Tab switch   / filter   Esc clear   q quit   {}",m.status))
        .wrap(Wrap{trim:true}).style(Style::default().fg(Color::Gray)),parts[parts.len()-1]);
}

/// Copy the unmodified code block (no line numbers or ANSI colors). This
/// works within Zellij because wl-copy talks directly to Wayland.
fn copy_selected_code(m: &mut Model) {
    let Some(body) = m.selected_code().map(|c| c.body.clone()) else { return; };
    m.status = match (|| -> Result<()> {
        let mut child = Command::new("wl-copy").arg("--type").arg("text/plain;charset=utf-8")
            .stdin(Stdio::piped()).spawn().context("start wl-copy (install wl-clipboard)")?;
        child.stdin.take().context("wl-copy stdin missing")?.write_all(body.as_bytes())?;
        let result = child.wait().context("wait for wl-copy")?;
        anyhow::ensure!(result.success(), "wl-copy exited with {result}");
        Ok(())
    })() {
        Ok(()) => format!("copied {} bytes to Wayland clipboard", body.len()),
        Err(err) => format!("copy failed: {err:#}"),
    };
}

fn editor_filename(code: &CodeItem) -> PathBuf {
    let extension = match canonical_language(&code.language).to_ascii_lowercase().as_str() {
        "rust" => "rs", "bash" => "sh", "python" => "py", "javascript" => "js",
        "typescript" => "ts", "yaml" => "yaml", "toml" => "toml", "json" => "json",
        "html" => "html", "css" => "css", "sql" => "sql", "nix" => "nix",
        "go" => "go", "c" => "c", "cpp" | "c++" => "cpp", "markdown" | "md" => "md",
        "" => "txt", _ => "txt",
    };
    std::env::temp_dir().join("chatgpt-ctl-code")
        .join(format!("{}-seq{}-block{}.{}", code.source_id, code.sequence, code.number + 1, extension))
}

/// Launch the user's editor outside the alternate screen. Always restore the
/// terminal on return (also on editor failure) so Zellij can redraw the TUI.
fn edit_selected_code(m: &mut Model, terminal: &mut Terminal<CrosstermBackend<io::Stdout>>) {
    let Some(code) = m.selected_code().cloned() else { return; };
    let path = editor_filename(&code);
    let prepared = (|| -> Result<()> {
        std::fs::create_dir_all(path.parent().context("missing temporary directory")?)?;
        std::fs::write(&path, code.body.as_bytes()).context("write editor copy")?;
        Ok(())
    })();
    if let Err(err) = prepared { m.status = format!("editor preparation failed: {err:#}"); return; }

    let editor = std::env::var("EDITOR").ok().filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "vi".to_owned());
    let open_result = (|| -> Result<()> {
        crossterm::terminal::disable_raw_mode()?;
        crossterm::execute!(terminal.backend_mut(), crossterm::event::DisableMouseCapture,
            crossterm::terminal::LeaveAlternateScreen)?;
        let run_result = (|| -> Result<()> {
            // Same simple command-with-arguments convention as `ctl files --edit`.
            let mut args = editor.split_whitespace();
            let executable = args.next().context("EDITOR is empty")?;
            let status = Command::new(executable).args(args).arg(&path).status()
                .with_context(|| format!("launch editor {editor}"))?;
            anyhow::ensure!(status.success(), "editor exited with {status}");
            Ok(())
        })();
        let restore = crossterm::execute!(terminal.backend_mut(),
            crossterm::terminal::EnterAlternateScreen, crossterm::event::EnableMouseCapture)
            .and_then(|_| crossterm::terminal::enable_raw_mode());
        restore.context("restore TUI after editor")?;
        terminal.clear()?;
        run_result
    })();
    m.status = match open_result {
        Ok(()) => format!("opened code in {editor}: {}", path.display()),
        Err(err) => format!("editor failed: {err:#} (file: {})", path.display()),
    };
}

fn browser_jump(m: &mut Model, chat_id: Uuid) {
    if let Some(message_id)=m.selected() {
        let payload=serde_json::json!({"chat_id":chat_id.to_string(),"message_id":message_id.to_string()}).to_string();
        m.status=match watcher_request("POST","/jump-message",Some(&payload)) {
            Ok(_) => format!("opened {message_id} in browser"),
            Err(err) => format!("browser jump failed: {err:#}"),
        };
    }
}

pub(crate) async fn run(client: &Client, chat_id: Uuid, title: String) -> Result<()> {
    let messages=fetch_messages(client,chat_id,false,0).await?;
    let (questions,code)=build_items(&messages);
    if questions.is_empty() && code.is_empty() { anyhow::bail!("no persisted messages for chat {chat_id}"); }
    let mut m=Model { tab:Tab::Questions,query:String::new(),searching:false,cursor:0,
        search_history:Vec::new(),history_index:None,history_draft:String::new(),viewer:false,viewer_scroll:0,word_wrap:true,viewer_page_height:20,
        index:0,status:String::new(),questions,code,title,hook_status:fetch_hook_status(chat_id),
        hook_events:Vec::new(),hook_expanded:false,hook_scroll:0 };
    (m.hook_status,m.hook_events)=fetch_hook_detail(chat_id);
    crossterm::terminal::enable_raw_mode()?;
    let mut stdout=io::stdout();
    crossterm::execute!(stdout,crossterm::terminal::EnterAlternateScreen,crossterm::event::EnableMouseCapture)?;
    let mut terminal=Terminal::new(CrosstermBackend::new(stdout))?;
    let result=(|| -> Result<()> {
        let mut last_hook_refresh = std::time::Instant::now();
        loop {
            if last_hook_refresh.elapsed() >= Duration::from_secs(2) {
                (m.hook_status,m.hook_events)=fetch_hook_detail(chat_id);
                last_hook_refresh = std::time::Instant::now();
            }
            terminal.draw(|frame|draw(frame,&m))?;
            if !event::poll(Duration::from_millis(300))? {continue;}
            let Event::Key(key)=event::read()? else {continue};
            if key.kind!=KeyEventKind::Press {continue;}
            if key.modifiers.contains(KeyModifiers::CONTROL) && key.code==KeyCode::Char('c') {break;}
            if m.searching {
                match key.code {
                    KeyCode::Esc => {m.searching=false;m.history_index=None;},
                    KeyCode::Enter => m.submit_search(),
                    KeyCode::Left => m.cursor=m.cursor.saturating_sub(1),
                    KeyCode::Right => m.cursor=(m.cursor+1).min(m.query.chars().count()),
                    KeyCode::Home => m.cursor=0,
                    KeyCode::End => m.cursor=m.query.chars().count(),
                    KeyCode::Up => m.previous_query(),
                    KeyCode::Down => m.next_query(),
                    KeyCode::Backspace => m.erase_before_cursor(),
                    KeyCode::Delete => m.erase_at_cursor(),
                    KeyCode::Char(c) => m.insert_query(c),
                    _ => {}
                }
                continue;
            }
            if key.code==KeyCode::Char('h') {
                m.hook_expanded=!m.hook_expanded;
                continue;
            }
            if m.hook_expanded && key.code==KeyCode::Char('[') {
                m.hook_scroll=m.hook_scroll.saturating_add(5);
                continue;
            }
            if m.hook_expanded && key.code==KeyCode::Char(']') {
                m.hook_scroll=m.hook_scroll.saturating_sub(5);
                continue;
            }
            if m.viewer {
                if let Ok(size) = terminal.size() { m.viewer_page_height = size.height.saturating_sub(6).max(1) as usize; }
                match key.code {
                    KeyCode::Esc | KeyCode::Enter => {m.viewer=false;m.viewer_scroll=0;},
                    KeyCode::Down | KeyCode::Char('j') => m.viewer_scroll=m.viewer_scroll.saturating_add(1),
                    KeyCode::Up | KeyCode::Char('k') => m.viewer_scroll=m.viewer_scroll.saturating_sub(1),
                    KeyCode::PageDown => m.viewer_scroll=m.viewer_scroll.saturating_add(m.viewer_page_height),
                    KeyCode::PageUp => m.viewer_scroll=m.viewer_scroll.saturating_sub(m.viewer_page_height),
                    KeyCode::Home => m.viewer_scroll=0,
                    KeyCode::End => {
                        let width = terminal.size().map(|s| s.width.saturating_sub(2) as usize).unwrap_or(80);
                        m.viewer_scroll=viewer_visual_rows(&viewer_lines(&m), width, m.word_wrap)
                            .saturating_sub(m.viewer_page_height);
                    },
                    KeyCode::Char('w') => {m.word_wrap=!m.word_wrap;m.viewer_scroll=0;},
                    KeyCode::Char('c') if m.tab == Tab::Code => copy_selected_code(&mut m),
                    KeyCode::Char('e') if m.tab == Tab::Code => edit_selected_code(&mut m, &mut terminal),
                    KeyCode::Char('b') | KeyCode::Char('o') => browser_jump(&mut m,chat_id),
                    _ => {}
                }
                continue;
            }
            match key.code {
                KeyCode::Char('q') | KeyCode::Esc => {if m.query.is_empty(){break;}else{m.set_query(String::new());}},
                KeyCode::Char('/') => {m.searching=true;m.cursor=m.query.chars().count();},
                KeyCode::Tab => m.change_tab(),
                KeyCode::Char('1') => {m.tab=Tab::Questions;m.index=0;},
                KeyCode::Char('2') => {m.tab=Tab::Code;m.index=0;},
                KeyCode::Down | KeyCode::Char('j') => m.index=(m.index+1).min(m.count().saturating_sub(1)),
                KeyCode::Up | KeyCode::Char('k') => m.index=m.index.saturating_sub(1),
                KeyCode::PageDown => m.index=(m.index+10).min(m.count().saturating_sub(1)),
                KeyCode::PageUp => m.index=m.index.saturating_sub(10),
                KeyCode::Home => m.index=0,
                KeyCode::End => m.index=m.count().saturating_sub(1),
                KeyCode::Enter => {if m.selected().is_some(){m.viewer=true;m.viewer_scroll=0;}},
                KeyCode::Char('b') | KeyCode::Char('o') => browser_jump(&mut m,chat_id),
                _=>{}
            }
            m.clamp();
        }
        Ok(())
    })();
    crossterm::terminal::disable_raw_mode()?;
    crossterm::execute!(terminal.backend_mut(),crossterm::terminal::LeaveAlternateScreen,crossterm::event::DisableMouseCapture)?;
    terminal.show_cursor()?;
    result.context("Ratatui watch interface")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn code_remains_newest_first_even_after_fuzzy_filter() {
        let make = |seq, number, body: &str| CodeItem { question: "request".into(),
            body: body.into(), language: "rust".into(), source_id: Uuid::nil(),
            sequence: seq, number };
        let mut items = vec![make(4, 0, "needle"), make(9, 0, "needle"),
            make(9, 1, "needle"), make(7, 0, "needle needle needle")];
        items.sort_by(|a,b| b.sequence.cmp(&a.sequence).then_with(||b.number.cmp(&a.number)));
        assert_eq!(items.iter().map(|x| (x.sequence, x.number)).collect::<Vec<_>>(),
            vec![(9,1), (9,0), (7,0), (4,0)]);
        assert_eq!(filtered_code(&items, "needle"), vec![0,1,2,3]);
        assert_eq!(filtered_code(&items, "lang:rust"), vec![0,1,2,3]);
        assert_eq!(filtered_code(&items, ""), vec![0,1,2,3]);
    }
    #[test] fn editor_path_uses_language_extension() {
        let item=CodeItem {question:String::new(),body:String::new(),language:"rust".into(),
            source_id:Uuid::nil(),sequence:3,number:1};
        assert!(editor_filename(&item).to_string_lossy().ends_with("block2.rs"));
    }
    #[test] fn exact_language_filter_only_matches_language() {
        let make = |lang: &str| CodeItem { question: "rust mentioned in question".into(),
            body: "bash appears as code text".into(),language:lang.into(),
            source_id:Uuid::nil(),sequence:1,number:0 };
        let blocks = vec![make("toml"),make("rust"),make("Bash"),make("shell")];
        assert_eq!(filtered_code(&blocks,"toml"),vec![0]);
        assert_eq!(filtered_code(&blocks,"rust"),vec![1]);
        assert_eq!(filtered_code(&blocks,"bash"),vec![2,3]);
        assert_eq!(filtered_code(&blocks,"lang:toml"),vec![0]);
        assert_eq!(code_search_text("toml"),"");
    }
    #[test] fn fuzzy_matches_subsequence() {
        assert!(fuzzy_positions("hello world","hwd").is_some());
        assert!(fuzzy_positions("hello world","hzz").is_none());
    }
    #[test] fn syntax_rust_and_bash() {
        assert!(!syntax_line("fn main() { println!(\"ok\"); }", "rust", "main", 90).spans.is_empty());
        assert!(!syntax_line("echo hello # comment", "bash", "echo", 90).spans.is_empty());
    }
    #[test] fn search_history_and_unicode_cursor() {
        let mut m=Model {tab:Tab::Questions,query:String::new(),searching:true,cursor:0,
            search_history:Vec::new(),history_index:None,history_draft:String::new(),viewer:false,viewer_scroll:0,word_wrap:true,viewer_page_height:20,
            index:0,status:String::new(),questions:Vec::new(),code:Vec::new(),title:String::new(),hook_status:String::new(),hook_events:Vec::new(),hook_expanded:false,hook_scroll:0};
        m.insert_query('Ж');m.insert_query('x');m.cursor=1;m.insert_query('и');
        assert_eq!(m.query,"Жиx");m.erase_before_cursor();assert_eq!(m.query,"Жx");
        m.submit_search();m.set_query("second".into());m.submit_search();
        m.set_query("draft".into());m.previous_query();assert_eq!(m.query,"second");
        m.previous_query();assert_eq!(m.query,"Жx");
        m.next_query();assert_eq!(m.query,"second");m.next_query();assert_eq!(m.query,"draft");
    }
    #[test] fn answer_preview_colors_fenced_code() {
        let lines=assistant_answer_lines("Explanation\n```rust\nfn main() {}\n```\n```bash\necho done\n```","");
        assert_eq!(lines.len(),7);
        assert!(lines[2].spans.iter().any(|s| s.style.fg == Some(Color::Magenta)));
        assert!(lines[5].spans.iter().any(|s| s.style.fg == Some(Color::Magenta)));
    }
    #[test] fn wrapping_counts_visual_lines() {
        let lines=vec![Line::raw("1234567890"),Line::raw("short")];
        assert_eq!(viewer_visual_rows(&lines,5,false),2);
        assert_eq!(viewer_visual_rows(&lines,5,true),3);
    }
    #[test] fn extracts_multiple_code_blocks() {
        assert_eq!(extract_code("```rust\nfn main() {}\n```\n~~~bash\necho hi\n~~~").len(),2);
    }
}
