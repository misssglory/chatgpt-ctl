import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const scanner=source.slice(source.indexOf('async function findZipTargets('),source.indexOf('async function waitForDownload('));
const downloader=source.slice(source.indexOf('async function downloadLastZip('),source.indexOf('async function sendInPage('));
const hook=source.slice(source.indexOf('async function runHookWithLastZip('),source.indexOf('function openConversationPages('));
test('generic generated downloads remain eligible but must pass ZIP signature verification',()=>{
  assert.match(scanner,/const isGeneratedDownload = isLink/);
  assert.match(scanner,/!hasZipExtension && !isDescriptiveZipLink && !isGeneratedDownload/);
  assert.match(source,/candidate .*?is not a ZIP archive; trying other candidates/);
});
test('manual ZIP downloader falls back within latest assistant message only',()=>{
  assert.match(downloader,/const first = candidates\[0\]!/);
  assert.match(downloader,/const inMessage = candidates.filter\(sameMessage\)/);
  assert.match(downloader,/for \(const \[attemptIndex, option\] of inMessage.entries\(\)\)/);
  assert.match(downloader,/retrieveFileFromControl\(page, matches\[0\]!, directory\)/);
});
test('manual hook does not prefer possibly stale Files-in-chat menu',()=>{
  assert.match(hook,/chatTargets\[0\]/);
  assert.doesNotMatch(hook,/menuZip/);
});
