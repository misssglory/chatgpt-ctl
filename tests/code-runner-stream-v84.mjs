import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const backend = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/browser-code-runner.mjs', import.meta.url), 'utf8');
test('wcc streams stdout and stderr separately, with bounded capture and hook cwd/nix', () => {
  assert.match(backend, /"wcc", "-t", request.language, "-o", "--stream"/);
  assert.match(backend, /const stdout = drain\(proc.stdout, "stdout"\)/);
  assert.match(backend, /const stderr = drain\(proc.stderr, "stderr"\)/);
  assert.match(backend, /FORCE_COLOR: "1", CLICOLOR_FORCE: "1"/);
  assert.match(backend, /displayLimit = 160_000/);
  assert.match(backend, /const useNixFlake = buildStage\?\.nix_flake \?\? hook.nix_flake/);
  assert.match(backend, /runId: string/);
});
test('live browser panel interprets ANSI without HTML injection and preserves composer append', () => {
  assert.match(ui, /document.createElement\('details'\)/);
  assert.match(ui, /panel.open = true/);
  assert.match(ui, /const appendAnsi = \(state, chunk\)/);
  assert.match(ui, /span.textContent = value/);
  assert.doesNotMatch(ui, /span.innerHTML/);
  assert.match(ui, /__chatgptCtlCodeRunnerChunk/);
  assert.match(ui, /activeRuns.set\(runId, live\)/);
  assert.match(ui, /activeRuns.delete\(runId\)/);
  assert.match(ui, /appendToComposer\(result.text\)/);
});
