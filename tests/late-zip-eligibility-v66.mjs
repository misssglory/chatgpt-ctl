import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshZipCandidates } from '../src/fresh-zip-candidates.mjs';
import { rememberCompletedAssistantZipMessages, eligibleLateZipMessageIds } from '../src/late-zip-eligibility.mjs';

const newest = '80b99917-9c3b-4b97-af8b-ba6e2a5b518c';
const historical = '58955a7f-8216-432e-b6f4-0bdee360cf8f';
const link = { identity: `${newest}|Download complete project ZIP — v0.2.5.35`, messageId: newest, messageOrder: null };
const oldLink = { identity: `${historical}|hydra-old.zip`, messageId: historical, messageOrder: null };

// Response was persisted in poll #1, but ZIP control appears in poll #2.
const pending = rememberCompletedAssistantZipMessages(new Map(), new Set([newest]), newest, 1000);
const later = rememberCompletedAssistantZipMessages(pending, new Set(), newest, 2000);
assert.deepEqual(freshZipCandidates([link, oldLink], null, eligibleLateZipMessageIds(later)), [link]);
assert.equal(pending.get(newest), 1000);
assert.deepEqual([...rememberCompletedAssistantZipMessages(new Map(), new Set(), newest).keys()], [], 'opening existing chat does not qualify old ZIP');
const replaced = rememberCompletedAssistantZipMessages(later, new Set([historical]), historical, 3000);
assert.deepEqual([...replaced.keys()], [historical], 'new completed reply supersedes old eligible reply');
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
assert.ok(source.includes('pendingHookMessages.set(chat.id, updated)'), 'eligibility is retained by watch loop');
assert.ok(source.includes('eligibleLateZipMessageIds(pendingHookMessages.get(chat.id)'), 'freshness uses retained messages');
assert.ok(source.includes('pendingHookMessages.get(chat.id)?.delete(newest.messageId)'), 'successful hook clears pending eligibility');
console.log('Late ZIP eligibility v66 regression passed');
