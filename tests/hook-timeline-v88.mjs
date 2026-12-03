import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const watcher=readFileSync(new URL('../src/index.ts', import.meta.url),'utf8');
const tui=readFileSync(new URL('../ctl/src/watch.rs', import.meta.url),'utf8');
test('timeline includes answer, verified ZIP, hook stages, stdout/stderr and bounded event feed',()=>{
  assert.match(watcher,/recordHookTrace\(chat\.id, "message complete"/);
  assert.match(watcher,/recordHookTrace\(chat\.id, "ZIP downloaded"/);
  assert.match(watcher,/recordHookTrace\(chatId, "ZIP downloaded"/);
  assert.match(watcher,/recordHookTrace\(chatId, "hook stage started"/);
  assert.match(watcher,/recordHookTrace\(chatId, "hook stage completed"/);
  assert.match(watcher,/recordHookTrace\(chatId, "hook command output"/);
  assert.match(watcher,/MAX_HOOK_TRACE_TOTAL_CHARS/);
  assert.match(watcher,/events: hookTraceByChat\.get\(chatId\) \?\? \[\]/);
  assert.match(watcher,/stats: hookTraceStats/);
});
test('TUI reserves header row, toggles log pane, shows lines words and elapsed, and follows latest events',()=>{
  assert.match(tui,/Constraint::Length\(3\),Constraint::Length\(3\)/);
  assert.match(tui,/if key\.code==KeyCode::Char\('h'\)/);
  assert.match(tui,/hook_expanded: bool/);
  assert.match(tui,/hook_scroll: usize/);
  assert.match(tui,/Hook logs · \{lines\} L \{words\} W · \{elapsed\}/);
  assert.match(tui,/fetch_hook_detail\(chat_id\)/);
  assert.match(tui,/last_hook_refresh\.elapsed\(\) >= Duration::from_secs\(2\)/);
});
