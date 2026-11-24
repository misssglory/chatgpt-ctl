import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shouldMarkZipHandled } from '../src/historical-zip-eligibility.mjs';
import { freshZipCandidates } from '../src/fresh-zip-candidates.mjs';
import { autoZipCandidates } from '../src/auto-zip-candidates.mjs';
const messageId = '11111111-2222-3333-4444-555555555555';
const zip = { identity: `${messageId}|release.zip`, messageId, messageOrder: null };
const handled = new Set();
// Poll #1: the ZIP control is visible but the assistant is still streaming.
if (shouldMarkZipHandled(zip, [], new Set([messageId]))) handled.add(zip.identity);
assert.equal(handled.size, 0, 'unfinished turn must not consume the ZIP');
// Poll #2: assistant finishes; exactly this archive becomes eligible.
const fresh = freshZipCandidates([zip], null, new Set([messageId]));
assert.deepEqual(autoZipCandidates(fresh, handled), [zip]);
assert.equal(shouldMarkZipHandled(zip, fresh, new Set()), false);
assert.equal(shouldMarkZipHandled(zip, [], new Set()), true, 'completed historical ZIPs can be baselined');
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const cli = readFileSync(new URL('../ctl/src/main.rs', import.meta.url), 'utf8');
assert.match(source, /shouldMarkZipHandled\(historical, associated, incompleteAssistantIds\)/);
assert.match(source, /stage\.nix_flake \?\? hook\.nix_flake/);
assert.match(source, /nix_flake=\$\{useNixFlake\}/);
assert.match(source, /typeof step\.nix_flake !== "boolean"/);
for (const flag of ['build@nix', 'build@no-nix', 'custom@nix:', 'custom@no-nix:']) assert.ok(cli.includes(flag), flag);
assert.match(cli, /stage\["nix_flake"\] = serde_json::json!\(use_nix\)/);
console.log('hook v70 stage-local Nix and streaming ZIP regression passed');
