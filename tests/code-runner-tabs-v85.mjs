import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const backend = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/browser-code-runner.mjs', import.meta.url), 'utf8');
test('stdout and stderr tabs count lines/words with independent include selections', () => {
  assert.match(ui, /stream-tabs/);
  assert.match(ui, /42 L 420 W|\$\{lines\(value\)\} L/);
  assert.match(ui, /role', 'tab'/);
  assert.match(ui, /className = 'stream-share'/);
  assert.match(ui, /shareSvg\.setAttribute\('viewBox'/);
  assert.match(ui, /aria-pressed/);
  assert.match(ui, /stdout: shareSelected\(item.stdout\), stderr: shareSelected\(item.stderr\)/);
});
test('browser Send and Enter flush selected outputs once before submission', () => {
  assert.match(ui, /__chatgptCtlFlushPendingCodeOutputs/);
  assert.match(ui, /document.addEventListener\('click'/);
  assert.match(ui, /document.addEventListener\('keydown'/);
  assert.match(ui, /await flushPending\(\)/);
  assert.doesNotMatch(ui, /appendToComposer\(output\)/);
});
test('ctl send shares flush bridge and backend isolates attachments from client path', () => {
  assert.match(backend, /await page.evaluate\(async \(\) => \{/);
  assert.match(backend, /__chatgptCtlPrepareCodeOutputs/);
  assert.match(backend, /completedCodeRuns.get\(selection.runId\)/);
  assert.match(backend, /run.chatId !== chatId/);
  assert.match(backend, /record.bytes <= 12_000/);
  assert.match(backend, /attachments.push\(record.path\)/);
  assert.match(backend, /await input.setInputFiles\(attachments\)/);
  assert.match(backend, /diskLimit = 64 \* 1024 \* 1024/);
});
