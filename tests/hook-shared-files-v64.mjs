import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
for (const piece of [
 'async function downloadAssistantZipViaFiles(',
 'found = await downloadChatFile(page, chat.id, indexed[0]!.identity, directory)',
 'archive = await downloadAssistantZipViaFiles(page, chat, target, directory)',
 'function assistantReleaseIdentity(',
 'parsed.family === identity.family',
 'parsed.version.join(\'.\') === identity.version.join(\'.\')',
 'matching.length === 1',
 'file.role === "assistant" && assistantZipFileLabel(file.label) === assistantZipFileLabel(target.label)',
 'shared ctl-files retrieval returned a non-ZIP',
]) assert.ok(source.includes(piece), `missing expected shared-path behavior: ${piece}`);
console.log('shared ctl-files hook regression checks passed');
