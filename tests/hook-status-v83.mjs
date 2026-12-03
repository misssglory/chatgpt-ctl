import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const watcher = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const tui = readFileSync(new URL('../ctl/src/watch.rs', import.meta.url), 'utf8');
test('hook state tracks stage transitions and completion, and endpoint loads last successful zip', () => {
  assert.match(watcher, /hookProgressByChat = new Map/);
  assert.match(watcher, /setHookStage\(chatId, "extract", path\.basename\(archive\)\)/);
  assert.match(watcher, /setHookStage\(chatId, label\)/);
  assert.match(watcher, /finishHookProgress\(chat\.id, "completed"\)/);
  assert.match(watcher, /url\.pathname === "\/hook\/status"/);
  assert.match(watcher, /latest_zip: latest \? \{ label: latest\.label, saved_at: latest\.savedAt \}/);
});
test('ctl watch shows live zip metadata and stage elapsed in both title headers', () => {
  assert.match(tui, /fetch_hook_status\(chat_id\)/);
  assert.match(tui, /RUNNING \{start\} \| \{stage\} \{stage_time\}/);
  assert.match(tui, /last_hook_refresh\.elapsed\(\) >= Duration::from_secs\(2\)/);
  assert.match(tui, /m\.title,title,m\.hook_status/);
});
