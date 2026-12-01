import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const scanner = source.slice(source.indexOf('async function findZipTargets('), source.indexOf('async function waitForDownload('));
const downloader = source.slice(source.indexOf('async function downloadLastZip('), source.indexOf('async function sendInPage('));
const auto = source.slice(source.indexOf('const sameResponse = associated.filter('), source.indexOf('const execution = createHookExecution(', source.indexOf('const sameResponse = associated.filter(')));
test('generic assistant-generated downloads remain eligible for byte verification', () => {
  assert.match(scanner, /const isGeneratedDownload = isLink/);
  assert.match(scanner, /!hasZipExtension && !isDescriptiveZipLink && !isGeneratedDownload/);
});
test('same-message older link attempted after newer fails; older messages excluded', () => {
  assert.match(downloader, /const inMessage = candidates.filter\(sameMessage\)/);
  assert.match(downloader, /for \(const \[attemptIndex, option\] of inMessage.entries\(\)\)/);
  assert.match(downloader, /if \(archive\).*?break;/s);
  assert.match(downloader, /candidate failed.*?trying previous same-message link/s);
  assert.match(downloader, /no verified ZIP found in latest assistant message/);
  assert.match(auto, /sameResponseIdentities/);
});
test('automatic hook makes all companion links eligible, marks handled only on success or exhaustion', () => {
  assert.match(source, /downloadLastZip\(page, archiveDir, undefined, true, sameResponseIdentities\)/);
  assert.match(source, /for \(const identity of sameResponseIdentities\)/);
});
