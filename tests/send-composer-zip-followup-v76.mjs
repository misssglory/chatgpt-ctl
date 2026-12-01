import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const rust = readFileSync(new URL('../ctl/src/send_composer.rs', import.meta.url), 'utf8');
const cli = readFileSync(new URL('../ctl/src/main.rs', import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
test('no-argument send opens ratatui composer, with chat status and navigation', () => {
 assert.match(cli,/send_composer::compose/);
 assert.match(rust,/Ctrl\+arrows/);
 assert.match(rust,/KeyCode::Up \| KeyCode::Left, true/);
 assert.match(rust,/KeyCode::Down \| KeyCode::Right, true/);
 assert.match(rust,/send\/readiness\?chat_id=/);
 assert.match(rust,/KeyCode::Tab/);
});
test('ZIP followup persists retries, respects hook/send gate and runs asynchronously', () => {
 assert.match(rust,/chat_send_zip_settings/);
 assert.match(server,/zipFollowupJobs/);
 assert.match(server,/sendGateReason\(page\)/);
 assert.match(server,/"Provide next version ZIP project"/);
 assert.match(server,/zip_followup: zipFollowup/);
 assert.match(server,/SELECT retries FROM chat_send_zip_settings/);
 assert.match(server,/lastUserIndex|lastUser = chat\.messages\.findLastIndex/);
});
test('followup budget and hook gating decision', async () => {
 const { zipFollowupDecision: d } = await import('../src/zip-followup-policy.mjs');
 assert.equal(d({attempt:0,retries:2,verifiedZip:false,gateReason:'hook running'}),'wait');
 assert.equal(d({attempt:0,retries:2,verifiedZip:true,gateReason:null}),'done');
 assert.equal(d({attempt:0,retries:2,verifiedZip:false,gateReason:null}),'send');
 assert.equal(d({attempt:1,retries:2,verifiedZip:false,gateReason:null}),'send');
 assert.equal(d({attempt:2,retries:2,verifiedZip:false,gateReason:null}),'exhausted');
 assert.equal(d({attempt:0,retries:0,verifiedZip:false,gateReason:null}),'exhausted');
});
