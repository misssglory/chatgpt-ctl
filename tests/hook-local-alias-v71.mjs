import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
test('recognizes local-chatgpt IDs only when tied to active visible transcript', () => {
  assert.match(source, /activeTranscriptAlias = activeTranscript\?\.getAttribute\("data-chatgpt-conversation-selection-target"\)/);
  assert.match(source, /ownerToken\.startsWith\("local-chatgpt:"\)/);
  assert.match(source, /ownerToken === activeTranscriptAlias/);
  assert.match(source, /activeTranscript\?\.contains\(node\)/);
});
test('manual hook timeout prints assistant diagnostics', () => {
  assert.match(source, /lastDiagnostics = `scraped=/);
  assert.match(source, /assistants=\$\{chat\?\.messages\.filter/);
});
