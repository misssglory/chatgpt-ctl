import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { installChatNavigation, normalizedNavigation } from '../src/browser-navigation.mjs';
import { installBrowserHookHeader } from '../src/browser-hook-header.mjs';

const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
try {
  const page=await browser.newPage();
  page.setDefaultTimeout(5000);
  const chat='12345678-1234-1234-1234-123456789abc';
  const question='12345678-1234-1234-1234-123456789def';
  const url='https://github.com/example/project/pull/5';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <nav data-app-navigation-rail="true" style="width:60px;height:700px;float:left"></nav>
    <div data-app-shell-header-toolbar="true">Project</div>
    <main><div data-content-search-unit-key="${question}:1:user" data-chatgpt-search-message-ids="${question}" data-user-message-bubble>Build</div></main>`}));
  await page.goto('https://chatgpt.com/c/'+chat);
  await page.evaluate(({question,url})=>{
    window.__ctlNavigationMessages=async()=>[{id:question,text:'Build',prs:[{url,state:'MERGED'}]}];
  },{question,url});
  await page.evaluate(installChatNavigation,normalizedNavigation());
  await page.evaluate(installBrowserHookHeader);
  await page.evaluate(({chat,url})=>window.__chatgptCtlHookHeaderUpdate(chat,{
    latest_pr:{url,state:'MERGED'},progress:{zip:'old.zip',status:'completed'},events:[]
  }),{chat,url});
  const header=await page.locator('#chatgpt-ctl-hook-header').innerText();
  assert.match(header,/example\/project #5 · MERGED/);
  assert.doesNotMatch(header,/old.zip/);
  await page.locator('.ctl-rail-dot').first().hover();
  const link=page.locator('#ctl-question-preview a');
  await link.hover();
  await page.waitForTimeout(400);
  assert.ok(await link.isVisible());
  assert.equal(await link.getAttribute('href'),url);
  assert.match(await link.innerText(),/MERGED/);
} finally { await browser.close(); }
