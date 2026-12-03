import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const browser = readFileSync(new URL('../src/browser-hook-header.mjs', import.meta.url), 'utf8');

test('browser hook status installed in new and existing controlled pages', () => {
  assert.match(source, /addInitScript\(installBrowserHookHeader\)/);
  assert.match(source, /page\.evaluate\(installBrowserHookHeader\)/);
  assert.match(source, /\/hook\/status\?chat_id=/);
  assert.match(source, /clearInterval\(headerPoll\)/);
  assert.match(source, /normalizeUuid\(page\.url\(\)\) !== chatId/);
});
test('browser title header supports state, live stage elapsed and expandable logs', () => {
  assert.match(browser, /conversation-title/);
  assert.match(browser, /ctl-hook-summary/);
  assert.match(browser, /ctl-hook-log/);
  assert.match(browser, /progress\.stage_started_at/);
  assert.match(browser, /aria-expanded/);
  assert.match(browser, /stats\?\.lines/);
  assert.match(browser, /stats\?\.words/);
  assert.match(browser, /snapshotChat !== activeChat\(\)/);
});
test('ctl watch hook timeline remains installed', () => {
  const watch = readFileSync(new URL('../ctl/src/watch.rs', import.meta.url), 'utf8');
  assert.match(watch, /hook_status|hook.status|hook_status_line/i);
});
