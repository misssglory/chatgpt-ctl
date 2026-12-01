import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const cli = readFileSync(new URL('../ctl/src/main.rs', import.meta.url), 'utf8');
assert.match(source, /function assistantZipFileLabel\(label: string\)/);
assert.match(source, /replace\(\/\^Open\\s\+\(\?:Download\\s\+\)\?\/i/);
assert.equal((source.match(/assistantZipFileLabel\(file.label\) === assistantZipFileLabel\(target.label\)/g) || []).length, 2);
assert.match(source, /if \(indexed.length === 1\) \{/);
assert.match(source, /watcher_version: packageJson.version/);
assert.match(cli, /watcher_request\("GET", "\/status", None\)/);
assert.match(cli, /println!\("watcher: \{version\}"\)/);
function normalized(s) { return s.trim().replace(/^Open\s+(?:Download\s+)?/i, '').replace(/^Download\s+/i, '').trim(); }
assert.equal(normalized('Open hydra-eth-bundle-0.2.5.39.zip'), normalized('hydra-eth-bundle-0.2.5.39.zip'));
assert.notEqual(normalized('Open hydra-eth-bundle-0.2.5.38.zip'), normalized('hydra-eth-bundle-0.2.5.39.zip'));
console.log('normalized shared ZIP lookup and watcher version checks passed');
