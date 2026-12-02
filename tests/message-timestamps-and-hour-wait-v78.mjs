import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const src=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const watch=readFileSync(new URL('../ctl/src/watch.rs',import.meta.url),'utf8');
const ctl=readFileSync(new URL('../ctl/src/main.rs',import.meta.url),'utf8');
test('current and legacy message markup both acknowledged',()=>{
  const send=src.slice(src.indexOf('async function sendInPage('),src.indexOf('async function runHookForZip('));
  assert.match(send,/data-conversation-role/);
  assert.match(send,/data-chatgpt-search-message-ids/);
  assert.match(send,/data-message-author-role/);
  assert.match(send,/composer cleared after attempt/);
});
test('answer and previous-answer hook gate allow more than one hour',()=>{
  assert.match(src,/const deadline = Date\.now\(\) \+ 65 \* 60_000/);
  assert.match(src,/timeoutMs = 65 \* 60_000/);
});
test('stored timestamps visible in ctl watch and ctl messages',()=>{
  assert.match(ctl,/completed_at, created_at/);
  assert.match(ctl,/"created_at": m\.created_at/);
  assert.match(watch,/q time/);
  assert.match(watch,/answer time/);
  assert.match(watch,/answer_completed_at/);
});
