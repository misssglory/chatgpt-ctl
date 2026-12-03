import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const ui = readFileSync(new URL('../src/browser-code-runner.mjs', import.meta.url), 'utf8');
test('share controls show selected state and green highlight', () => {
  assert.match(ui, /className = 'stream-share'/);
  assert.match(ui, /setAttribute\('aria-pressed', String\(selected\)\)/);
  assert.match(ui, /\.stream-share\[aria-pressed="true"\].*#56d48b/);
  assert.match(ui, /shareSvg\.appendChild\(sharePath\)/);
  assert.doesNotMatch(ui, /document\.createTextNode\('include'\)/);
});
test('live share buttons are referenced by pending send selections, not boolean snapshots', () => {
  assert.match(ui, /pendingRuns\.set\(runId, \{ stdout: live\.stdout\.share, stderr: live\.stderr\.share \}\)/);
  assert.match(ui, /pendingRuns\.set\(run\.runId, \{ stdout: live\.stdout\.share, stderr: live\.stderr\.share \}\)/);
  assert.match(ui, /stdout: shareSelected\(item\.stdout\), stderr: shareSelected\(item\.stderr\)/);
  assert.doesNotMatch(ui, /pendingRuns\.set\([^\n]*\.checked/);
});
test('selections persist and queued saves settle before preparing attachments', () => {
  assert.match(ui, /bindShare\(runId, stream, live\[stream\]\.share\)/);
  assert.match(ui, /bindShare\(run\.runId, stream, state\.share\)/);
  assert.match(ui, /selectionSaves\.set\(runId, next\)/);
  assert.match(ui, /await Promise\.all\(\[\.\.\.selectionSaves\.values\(\)\]/);
});
