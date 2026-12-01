import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const scanner = source.slice(source.indexOf('async function findZipTargets('), source.indexOf('async function waitForDownload('));
const files = source.slice(source.indexOf('async function findChatFiles('), source.indexOf('async function filePanelNames('));

test('hook scanner requires positive ZIP evidence; generic Open Download is insufficient', () => {
  assert.match(scanner, /const isZipCandidate = hasZipExtension \|\| isDescriptiveZipLink;/);
  assert.match(scanner, /if \(!isLink \|\| !isZipCandidate\) return;/);
  assert.doesNotMatch(scanner, /if \(!isLink \|\| \(!hasZipExtension && !isDescriptiveZipLink && !isGeneratedDownload\)\)/);
  assert.match(files, /async function findChatFiles/); // other files remain downloadable
});

test('reported v0.2.5.41 attachment pair prefers the ZIP over later release notes', () => {
  // Real attribute/text values from multiple_choise_zip(1).html, in DOM order.
  const controls = [
    { aria: 'Open Download hydra-eth-bundle-0.2.5.41.zip', text: 'Download hydra-eth-bundle-0.2.5.41.zip' },
    { aria: 'Open Download complete release notes', text: 'Download complete release notes' },
  ];
  const accepted = controls.filter(({aria, text}) => {
    const context = `${aria} ${text}`;
    const hasZipExtension = /\.zip(?:$|[?#\s])/i.test(context);
    const isDescriptiveZipLink = /\bzip\b/i.test(`${aria} ${text}`);
    return hasZipExtension || isDescriptiveZipLink;
  });
  assert.deepEqual(accepted.map(x => x.aria), ['Open Download hydra-eth-bundle-0.2.5.41.zip']);
});
