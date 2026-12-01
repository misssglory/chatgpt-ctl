import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { snapshotBrowserDownloads, recoverBrowserDownload } from '../src/download-fallback.mjs';
const root = await mkdtemp(path.join(os.tmpdir(), 'native-hook-zip-v72-'));
const downloads = path.join(root, 'downloads');
const target = path.join(root, 'verified');
await mkdir(downloads);
const zip = Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]);
const label = 'Open hydra-eth-bundle-0.2.5.39.zip';
const before = await snapshotBrowserDownloads([downloads]);
await writeFile(path.join(downloads, 'hydra-eth-bundle-0.2.5.39.zip'), zip);
const saved = await recoverBrowserDownload({ before, label, directory: target, dirs: [downloads], sleep: async () => {}, attempts: 2 });
assert(saved && saved.endsWith('hydra-eth-bundle-0.2.5.39.zip'));
assert.deepEqual(await readFile(saved), zip);
// Don't replay an existing browser download after another hook invocation.
const later = await snapshotBrowserDownloads([downloads]);
assert.equal(await recoverBrowserDownload({ before: later, label, directory: target, dirs: [downloads], sleep: async () => {}, attempts: 1 }), null);
// Chromium's duplicate-name suffix is permitted only for the exact version.
await writeFile(path.join(downloads, 'hydra-eth-bundle-0.2.5.39 (1).zip'), zip);
const duplicate = await recoverBrowserDownload({ before: later, label, directory: target, dirs: [downloads], sleep: async () => {}, attempts: 1 });
assert(duplicate && duplicate.endsWith('hydra-eth-bundle-0.2.5.39 (1).zip'));
// A different version must never satisfy the current release.
const after = await snapshotBrowserDownloads([downloads]);
await writeFile(path.join(downloads, 'hydra-eth-bundle-0.2.5.38.zip'), zip);
assert.equal(await recoverBrowserDownload({ before: after, label, directory: target, dirs: [downloads], sleep: async () => {}, attempts: 1 }), null);
// Malformed ZIP content cannot reach extraction even if the name matches.
const afterOlder = await snapshotBrowserDownloads([downloads]);
await writeFile(path.join(downloads, 'hydra-eth-bundle-0.2.5.39 (2).zip'), Buffer.from('not zip'));
assert.equal(await recoverBrowserDownload({ before: afterOlder, label, directory: target, dirs: [downloads], sleep: async () => {}, attempts: 1 }), null);
console.log('native-hook-zip-v72 passed');
