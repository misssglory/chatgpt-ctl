import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src=fs.readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const ctl=fs.readFileSync(new URL('../ctl/src/main.rs',import.meta.url),'utf8');
test('send --continue-from implies a new chat, accepts optional text, forwards source',()=>{
  assert.match(ctl,/long = "continue-from"/);
  assert.match(ctl,/let new_chat = new_chat \|\| continue_from\.is_some\(\)/);
  assert.match(ctl,/"continue_from": continue_from/);
  assert.match(ctl,/continue_from\.is_none\(\)/);
});
test('manual continuation creates archive before first send and transfers hook after acquiring UUID',()=>{
  const send=src.slice(src.indexOf('if (url.pathname === "/send")'),src.indexOf('if (url.pathname === "/files/download")'));
  const zip=send.indexOf('files.push(await createContinuationArchive(configPath, previousHook))');
  const submit=send.indexOf('const submission = await sendInPage(page, text, undefined, files, !draft)');
  const transfer=send.indexOf('await transferContinuationHook(sql, continueFrom, acquiredChatId)');
  assert.ok(zip>0&&submit>zip&&transfer>submit);
  assert.match(send,/sourceProject/);
  assert.match(send,/chatgpt_watcher_chat_links/);
});
