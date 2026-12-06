//! Interactive message composer; no browser-side terminal text selection required.
use anyhow::{Context, Result};
use crossterm::{event::{self, Event, KeyCode, KeyEventKind, KeyModifiers}, execute, terminal::{disable_raw_mode, enable_raw_mode, EnterAlternateScreen, LeaveAlternateScreen}};
use ratatui::{backend::CrosstermBackend, layout::{Constraint, Direction, Layout}, style::{Color, Modifier, Style}, text::{Line, Span}, widgets::{Block, Borders, List, ListItem, ListState, Paragraph, Wrap}, Terminal};
use std::{io, time::Duration};
use tokio_postgres::Client;
use uuid::Uuid;
use crate::watcher_request;

fn readiness(id: Uuid) -> String {
    match watcher_request("GET", &format!("/send/readiness?chat_id={id}"), None)
        .ok().and_then(|v|serde_json::from_str::<serde_json::Value>(&v).ok()) {
        Some(v) if v.get("ready").and_then(|x|x.as_bool()) == Some(true) => "READY".into(),
        Some(v) => format!("BUSY: {}",v.get("reason").and_then(|x|x.as_str()).unwrap_or("unknown")),
        None => "STATUS UNKNOWN".into(),
    }
}

pub struct Draft { pub chat_id: Uuid, pub text: String, pub zip_followup: bool, pub zip_retries: i32 }

struct Pane { id: Uuid, title: String, history: Vec<String>, cursor: usize }

async fn history(client: &Client, id: Uuid) -> Result<Vec<String>> {
    let rows = client.query("SELECT content FROM messages WHERE chat_id=$1 AND role='user' AND trim(content)<>'' ORDER BY sequence DESC LIMIT 100", &[&id]).await?;
    Ok(rows.iter().map(|r| r.get::<_, String>(0)).collect())
}

pub async fn compose(client: &Client) -> Result<Option<Draft>> {
    let status: serde_json::Value = serde_json::from_str(&watcher_request("GET", "/status", None)?)?;
    let focused = status.get("chat_id").and_then(|v| v.as_str()).and_then(|s| Uuid::parse_str(s).ok());
    let ids: Vec<Uuid> = status.get("panes").and_then(|v| v.as_array()).into_iter().flatten()
        .filter_map(|p| p.get("chat_id")?.as_str().and_then(|s| Uuid::parse_str(s).ok())).collect();
    if ids.is_empty() { anyhow::bail!("send composer: no open chats; use `chatgpt-ctl open` first"); }
    let mut panes = Vec::new();
    for id in ids {
        let title = client.query_opt("SELECT title FROM chats WHERE id=$1", &[&id]).await?
            .map(|r| r.get::<_, String>(0)).unwrap_or_else(|| "<untitled>".into());
        panes.push(Pane { id, title, history: history(client, id).await?, cursor: 0 });
    }
    let mut selected = focused.and_then(|id| panes.iter().position(|p|p.id==id)).unwrap_or(0);
    client.batch_execute("CREATE TABLE IF NOT EXISTS chat_send_zip_settings (chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE, retries integer NOT NULL DEFAULT 0 CHECK(retries BETWEEN 0 AND 20), updated_at timestamptz NOT NULL DEFAULT now())").await?;
    let mut retries = Vec::new();
    for p in &panes {
        let count = client.query_opt("SELECT retries FROM chat_send_zip_settings WHERE chat_id=$1", &[&p.id]).await?.map(|r|r.get::<_, i32>(0)).unwrap_or(0);
        retries.push(count);
    }
    let mut chat_status = readiness(panes[selected].id);
    let mut buffer = String::new();
    let mut zip_followup = false;
    let mut pick_chat = false;
    let mut list_state = ListState::default();
    let mut status_line = String::from("Ctrl+Enter/F10: send · Tab: chats · Ctrl+arrows: history · Ctrl+R: status · Esc: cancel");
    enable_raw_mode()?;
    let mut out = io::stdout();
    execute!(out, EnterAlternateScreen)?;
    let mut terminal = Terminal::new(CrosstermBackend::new(out))?;
    let outcome = (|| -> Result<Option<Draft>> {
        loop {
            list_state.select(Some(selected));
            terminal.draw(|frame| {
                let chunks = Layout::default().direction(Direction::Vertical)
                    .constraints([Constraint::Length(3), Constraint::Min(6), Constraint::Length(3),Constraint::Length(2)]).split(frame.area());
                let pane = &panes[selected];
                let header = format!("Chat {}/{} · {} · {} · {}", selected+1, panes.len(), pane.title, pane.id, chat_status);
                frame.render_widget(Paragraph::new(header).block(Block::default().title(" Destination  [Tab to choose] ").borders(Borders::ALL)), chunks[0]);
                if pick_chat {
                    let items:Vec<_> = panes.iter().enumerate().map(|(i,p)| ListItem::new(format!("{}  {}  {}",i,p.title,p.id))).collect();
                    frame.render_stateful_widget(List::new(items).highlight_style(Style::default().bg(Color::Blue).add_modifier(Modifier::BOLD))
                        .block(Block::default().title(" Select chat · ↑↓ · Enter ").borders(Borders::ALL)),chunks[1], &mut list_state);
                } else {
                    frame.render_widget(Paragraph::new(buffer.as_str()).wrap(Wrap { trim:false })
                        .block(Block::default().title(" Message · paste or type multiline text ").borders(Borders::ALL)),chunks[1]);
                }
                let settings = Line::from(vec![Span::raw("ZIP follow-up: "),Span::styled(if zip_followup { "ON" } else { "OFF" },Style::default().fg(if zip_followup {Color::Green}else{Color::DarkGray})),
                    Span::raw(format!("  ·  retries: {}  ·  Ctrl+Z toggle  ·  Ctrl+ +/- adjust", retries[selected]))]);
                frame.render_widget(Paragraph::new(settings).block(Block::default().title(" Automatic ZIP recovery ").borders(Borders::ALL)),chunks[2]);
                frame.render_widget(Paragraph::new(status_line.as_str()),chunks[3]);
            })?;
            if !event::poll(Duration::from_millis(150))? { continue; }
            let Event::Key(key) = event::read()? else {continue};
            if key.kind != KeyEventKind::Press {continue;}
            let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
            match (key.code, ctrl) {
                (KeyCode::Esc, _) if pick_chat => {pick_chat=false;}
                (KeyCode::Esc, _) => return Ok(None),
                (KeyCode::Tab, _) => {pick_chat=!pick_chat;},
                (KeyCode::Char('r'), true) => {chat_status=readiness(panes[selected].id);},
                (KeyCode::Up, false) if pick_chat => { selected=selected.saturating_sub(1);chat_status=readiness(panes[selected].id); },
                (KeyCode::Down, false) if pick_chat => { selected=(selected+1).min(panes.len()-1);chat_status=readiness(panes[selected].id); },
                (KeyCode::Enter, false) if pick_chat => {pick_chat=false;},
                (KeyCode::Char('z'), true) => {zip_followup=!zip_followup;},
                (KeyCode::Char('+') | KeyCode::Char('='), true) => {retries[selected]=(retries[selected]+1).min(20);},
                (KeyCode::Char('-'), true) => {retries[selected]=(retries[selected]-1).max(0);},
                (KeyCode::Up | KeyCode::Left, true) => {
                    let pane=&mut panes[selected];
                    if pane.cursor < pane.history.len() {buffer=pane.history[pane.cursor].clone();pane.cursor+=1;}
                    else {status_line="No earlier sent messages".into();}
                },
                (KeyCode::Down | KeyCode::Right, true) => {
                    let pane=&mut panes[selected];
                    if pane.cursor>0 {pane.cursor-=1;buffer=if pane.cursor==0 {String::new()}else{pane.history[pane.cursor-1].clone()};}
                },
                (KeyCode::Enter, true) | (KeyCode::F(10), _) => {
                    if buffer.trim().is_empty() {status_line="Enter a message before sending".into();continue;}
                    return Ok(Some(Draft {chat_id:panes[selected].id,text:buffer.clone(),zip_followup,zip_retries:retries[selected]}));
                },
                (KeyCode::Enter, false) if !pick_chat => {buffer.push('\n');},
                (KeyCode::Backspace, false) if !pick_chat => {buffer.pop();},
                (KeyCode::Char('u'), true) if !pick_chat => {buffer.clear();},
                (KeyCode::Char(c), false) if !pick_chat => {buffer.push(c);},
                _ => {}
            }
        }
    })();
    disable_raw_mode().ok();
    execute!(terminal.backend_mut(), LeaveAlternateScreen).ok();
    terminal.show_cursor().ok();
    let result=outcome?;
    if let Some(ref draft) = result {
        client.execute("INSERT INTO chat_send_zip_settings(chat_id,retries) VALUES($1,$2) ON CONFLICT(chat_id) DO UPDATE SET retries=EXCLUDED.retries,updated_at=now()", &[&draft.chat_id,&draft.zip_retries]).await.context("save ZIP retry count")?;
    }
    Ok(result)
}
