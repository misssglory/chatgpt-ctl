import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/browser-code-runner.mjs', import.meta.url), 'utf8');
test('Bash/SQL editor has save reset cancel and does not mutate original code', () => {
  assert.match(source, /edit\.dataset\.chatgptCtlEdit = lang/);
  assert.match(source, /action\('Save'/);
  assert.match(source, /action\('Reset'/);
  assert.match(source, /action\('Cancel'/);
  assert.match(source, /original message unchanged/);
  assert.doesNotMatch(source, /code\.textContent\s*=\s*field\.value/);
});
test('runner uses persisted editable copy, not original code DOM', () => {
  assert.match(source, /const source = getEditedCode\(root, lang\)/);
  assert.match(source, /localStorage\.setItem\(editorKey\(root, lang\), field\.value\)/);
  assert.match(source, /localStorage\.removeItem\(editorKey\(root, lang\)\)/);
  assert.match(source, /const result = await exec\(\{ language: lang, code: source, pageUrl: location\.href, runId \}\)/);
});
