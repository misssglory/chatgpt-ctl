import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conversationLengthLimitPattern as limit } from '../src/conversation-length-limit.mjs';
const code=fs.readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const ctl=fs.readFileSync(new URL('../ctl/src/main.rs',import.meta.url),'utf8');
const schema=fs.readFileSync(new URL('../sql/schema.sql',import.meta.url),'utf8');

test('known conversation-length prompts recognized without treating normal chat text as UI',()=>{
  for(const text of ['This conversation has reached its maximum length.',
    'This conversation has reached its limit. Start a new chat.',
    'Conversation is too long',
    'You have reached the chat length limit']) assert.match(text,limit);
  for(const text of ['This is a normal ChatGPT conversation', 'Please continue building ZIP files',
    'What is the maximum file size?']) assert.doesNotMatch(text,limit);
  assert.match(code,/closest\('\[data-message-author-role\]/);
});
test('archive is verified before the first successor message is created',()=>{
  const archive=code.indexOf('async function createContinuationArchive');
  const spawn=code.indexOf('const proc = Bun.spawn([userShell, shellFlag, "wcz ."]',archive);
  const section=code.slice(code.indexOf('const rolloverChats = async'),code.indexOf('const handledHookDownloads'));
  assert.ok(archive>0&&spawn>archive);
  assert.ok(section.indexOf('await createContinuationArchive(configPath, hook)')<section.indexOf('successor = await runtime.context.newPage()'));
  assert.match(code,/info\.mtimeMs < started/);
  assert.match(code,/archive is not a ZIP/);
  assert.match(code,/unzip", "-tqq"/);
});
test('successor receives ZIP in first sent message and hook is copied after UUID',()=>{
  const section=code.slice(code.indexOf('const rolloverChats = async'),code.indexOf('const handledHookDownloads'));
  const first=section.indexOf('await sendInPage(successor, opening, undefined, [archive], true)');
  const uuid=section.indexOf('const nextId = normalizeUuid(successor.url())');
  const link=section.indexOf('INSERT INTO chatgpt_watcher_chat_links');
  const transfer=section.indexOf('await transferContinuationHook');
  assert.ok(first>0&&uuid>first&&link>uuid&&transfer>uuid);
  assert.doesNotMatch(section,/sendInPage\(successor, "", undefined, \[archive\], false\)/);
});
test('manual links have ordered CLI syntax and cycle protection',()=>{
  assert.match(ctl,/Commands::Link \{ previous, next \}/);
  assert.match(ctl,/Commands::Links \{ chat \}/);
  assert.match(ctl,/link would create a cycle/);
  assert.match(schema,/previous_chat_id uuid PRIMARY KEY/);
  assert.match(schema,/next_chat_id uuid NOT NULL UNIQUE/);
});
test('draft does not require visible Send button',()=>{
  const i=code.indexOf('if (!submit) {\n    // Drafts do not need a Send button');
  const j=code.indexOf('const readySendButton = await chooseSendButton()',i);
  assert.ok(i>0&&j>i);
});
