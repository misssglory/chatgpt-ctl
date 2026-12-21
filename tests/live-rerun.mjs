import assert from 'node:assert/strict';
import { installBrowserHookHeader } from '../src/browser-hook-header.mjs';
import { chromium } from 'playwright-core';
import { installCodeRunnerButtons } from '../src/browser-code-runner.mjs';

const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.route('**/*', route => route.fulfill({contentType:'text/html',body:
    '<main><div data-code-block="true"><div data-code-block-controls="true"></div><div data-code-block-source="true"><code data-language="bash"><span>echo hello</span></code></div></div></main>'}));
  await page.goto('https://chatgpt.com/local/12345678-1234-1234-1234-123456789abc');
  await page.evaluate(()=>{
    window.saved=[];
    window.__chatgptCtlSetCodeOutputSelection=(...args)=>window.saved.push(args);
    window.__chatgptCtlRunCodeBlock=({runId})=>new Promise(resolve=>{
      window.lastId=runId;
      window.finish=()=>resolve({exit_code:0,streams:{}});
      window.__chatgptCtlCodeRunnerChunk(runId,'stderr','live error');
    });
  });
  await page.evaluate(installCodeRunnerButtons);
  const run = page.locator('[data-chatgpt-ctl-run]');
  await run.click();
  await page.evaluate(()=>window.finish());
  await run.click();
  const tabs=page.locator('.ctl-run-history-nav button');
  await tabs.first().click();
  await tabs.last().click();
  const panel=page.locator('.chatgpt-ctl-stream:visible');
  await panel.locator('.stream-tab[data-stream=stderr]').click();
  await panel.locator('pre:visible').getByText('live error').waitFor();
  await panel.locator('.stream-share[data-stream=stderr]').click();
  assert.deepEqual(await page.evaluate(()=>window.saved),[]);
  await page.evaluate(()=>window.finish());
  await page.waitForFunction(()=>window.saved.length===1);
  assert.deepEqual(await page.evaluate(()=>window.saved[0]),[await page.evaluate(()=>window.lastId),'stderr',false]);
  await page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div data-app-shell-header-toolbar="true">Project</div>'));
  await page.evaluate(installBrowserHookHeader);
  await page.evaluate(()=>{
    const at=new Date().toISOString();
    const events=[['PR','hook started','https://github.com/example/project/pull/4'],
      ['1/1 PR','stdout','merged #4'],['1/1 PR','stderr','Fast-forward']]
      .map(([stage,label,detail])=>({stage,label,detail,at,run_started_at:at}));
    window.__chatgptCtlHookHeaderUpdate(location.pathname.split('/').pop(),{
      configured:true, events, progress:{status:'running',started_at:new Date(Date.now()+1).toISOString(),stage:'download'}
    });
  });
  await page.locator('#chatgpt-ctl-hook-header button').first().click();
  await page.getByRole('tab',{name:'Last PR'}).click();
  const logs=await page.locator('div[role=tabpanel]').innerText();
  assert.match(logs,/merged #4/);
  assert.match(logs,/Fast-forward/);
} finally { await browser.close(); }
