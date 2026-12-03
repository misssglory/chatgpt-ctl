import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const backend = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const browser = readFileSync(new URL('../src/browser-code-runner.mjs', import.meta.url), 'utf8');
test('captured streams spool to durable watcher directory, not /tmp', () => {
  assert.match(backend, /\.chatgpt-ctl-code-outputs/);
  assert.match(backend, /path\.join\(codeStore, request\.runId\)/);
  assert.match(backend, /await saveCodeRun\(\{ runId: request\.runId/);
  assert.match(backend, /await rename\(tmp, path\.join\(dir, "run.json"\)\)/);
  assert.doesNotMatch(backend, /mkdtemp\(path\.join\(os\.tmpdir\(\), "chatgpt-ctl-wcc-"\)\)/);
});
test('restored run is owned by chat not an expired page object', () => {
  assert.match(backend, /record\.chatId !== chatId/);
  assert.match(backend, /run\.chatId !== chatId \|\| run\.state !== "pending"/);
  assert.match(backend, /__chatgptCtlListCodeOutputs/);
  assert.match(backend, /__chatgptCtlReadCodeOutputPreview/);
  assert.match(backend, /__chatgptCtlSetCodeOutputSelection/);
});
test('browser restores pending stream tabs and persists checkbox changes', () => {
  assert.match(browser, /const restorePending = async/);
  assert.match(browser, /__chatgptCtlListCodeOutputs/);
  assert.match(browser, /pendingRuns\.set\(run\.runId/);
  assert.match(browser, /saveSelection\(run\.runId, stream/);
  assert.match(browser, /void restorePending\(\)/);
});
