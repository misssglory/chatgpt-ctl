import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installCodeRunnerButtons } from '../src/browser-code-runner.mjs';
const backend = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const frontend = installCodeRunnerButtons.toString();
test('code runner decorates only bash/sql code blocks and keeps native controls', () => {
  assert.match(frontend, /data-code-block-controls/);
  assert.match(frontend, /bash\|sh\|shell\|zsh/);
  assert.match(frontend, /\^sql\$/);
  assert.match(frontend, /controls\.appendChild\(btn\)/);
  assert.match(frontend, /MutationObserver/);
});
test('execution appends to existing ProseMirror composer rather than replacing', () => {
  assert.match(frontend, /range\.collapse\(false\)/);
  assert.match(frontend, /execCommand\('insertText'/);
  assert.doesNotMatch(frontend, /el\.innerHTML\s*=|el\.textContent\s*=/);
  assert.match(frontend, /__chatgptCtlRunCodeBlock/);
});
test('run uses wcc -t language -o, hook cwd and per-stage nix override', () => {
  assert.match(backend, /"wcc", "-t", request\.language, "-o"/);
  assert.match(backend, /hook\.child_folder \|\| "\."/);
  assert.match(backend, /buildStage\?\.nix_flake \?\? hook\.nix_flake/);
  assert.match(backend, /Bun\.spawn\(isolated \? \["setsid", \.\.\.args\] : args/);
  assert.match(backend, /const stdout = drain\(proc\.stdout, "stdout"\)/);
  assert.match(backend, /const stderr = drain\(proc\.stderr, "stderr"\)/);
  assert.match(backend, /await runtime\.context\.addInitScript\(installCodeRunnerButtons\)/);
  assert.match(backend, /page\.evaluate\(installCodeRunnerButtons\)/);
});
