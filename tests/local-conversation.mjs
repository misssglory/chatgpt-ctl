import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { isConversationMounted, isShellConversationMounted } from '../src/browser-readiness.mjs';
import { historyViewport } from '../src/history-rescan.mjs';
import { installBrowserHookHeader } from '../src/browser-hook-header.mjs';
const source=await readFile(new URL('../src/index.ts',import.meta.url),'utf8');
function extract(name,end){
  const start=source.indexOf('async function '+name+'(');
  const js=ts.transpile(source.slice(start,source.indexOf(end,start)),{target:ts.ScriptTarget.ESNext});
  return Function(js+';return '+name)();
}
const scrape=extract('scrapeCurrentChat','/** Opening a pane requires hydration');
const target=extract('conversationUrl','async function restoreOpenChatSession');
const id='12345678-1234-1234-1234-123456789abc';
const q='12345678-1234-1234-1234-123456789def';
const a='12345678-1234-1234-1234-123456789aaa';
const cfg={chatgpt:{url:'https://chatgpt.com'}};
const url=cfg.chatgpt.url+'/local/'+id;
for(const stored of [url,'/local/'+id,url+'?x=1'])
  assert.equal(await target(async()=>[{url:stored}],cfg,id),url);
assert.equal(await target(async()=>[],cfg,id),cfg.chatgpt.url+'/c/'+id);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <div data-app-shell-header-toolbar="true">Project</div>
    <main><div data-rail-chat-transcript="true" data-chatgpt-conversation-selection-target="local-chatgpt:${id}">
    <div data-message-author-role="user" data-message-id="${q}">Question</div>
    <div data-message-author-role="assistant" data-message-id="${a}"><a href="https://github.com/example/project/pull/5">PR</a></div>
    </div><textarea id="prompt-textarea"></textarea></main>`}));
  await page.goto(url);
  const chat=await scrape(page);
  assert.equal(chat.id,id);
  assert.equal(chat.url,url);
  assert.deepEqual(chat.messages.map(m=>[m.id,m.role]),[[q,'user'],[a,'assistant']]);
  assert.equal(chat.messages[1].pullLinks.length,1);
  assert.equal(await page.evaluate(isConversationMounted,id),true);
  assert.equal(await page.evaluate(isShellConversationMounted,id),true);
  assert.deepEqual((await page.evaluate(historyViewport,{chatId:id})).keys,[q,a]);
  await page.evaluate(installBrowserHookHeader);
  await page.evaluate(id=>window.__chatgptCtlHookHeaderUpdate(id,{latest_pr:{url:'https://github.com/example/project/pull/5',state:'OPEN'}}),id);
  assert.match(await page.locator('#chatgpt-ctl-hook-header').innerText(),/#5 · OPEN/);
} finally { await browser.close(); }
