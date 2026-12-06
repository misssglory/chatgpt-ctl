"""Offline Chromium: cancellation controls, running counter and favicon ownership."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os,json
root=Path(__file__).resolve().parents[1]
runner=(root/'src/browser-code-runner.mjs').read_text().replace('export function','function')
header=(root/'src/browser-hook-header.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
url='https://chatgpt.com/c/'+chat
html='''<link id="native-icon" rel="icon" href="/favicon.ico"><main><div data-code-block="true" data-language="bash"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>sleep 60</code></pre></div><div data-code-block="true" data-language="python"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>print(1)</code></pre></div><form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div><button aria-label="Select ChatGPT model">Medium</button><button type="button" aria-label="Stop" style="--color-background-composer-primary:#123456;background:blue"><svg width="20" height="20" fill="currentColor"><rect width="10" height="10"/></svg></button></form></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content(html)
 page.evaluate('''()=>{window.runs=[];window.stops=[];window.pending=new Map();window.__chatgptCtlRunCodeBlock=req=>{runs.push(req);return new Promise(resolve=>pending.set(req.runId,resolve));};window.__chatgptCtlStopCodeBlock=async req=>{stops.push(req);const resolve=pending.get(req.runId);if(!resolve)return false;resolve({exit_code:143,cancelled:true,streams:{stdout:{},stderr:{}}});pending.delete(req.runId);return true;};}''')
 page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+runner+'\n'+header+'\ninstallCodeRunnerButtons({monaco:false});installBrowserHookHeader();})()')
 stop=page.locator('[aria-label=Stop]');page.wait_for_function('document.querySelector("[data-ctl-stop-style]")');assert stop.evaluate('e=>getComputedStyle(e).backgroundColor')=='rgba(0, 0, 0, 0)';assert stop.evaluate('e=>getComputedStyle(e).color')=='rgb(18, 52, 86)';stop.evaluate('e=>e.remove()');
 bash=page.locator('[data-ctl-code-language=bash] [data-chatgpt-ctl-run]');py=page.locator('[data-ctl-code-language=python] [data-chatgpt-ctl-run]')
 bash.click();py.click();page.wait_for_function('runs.length===2');assert bash.inner_text()=='■';assert py.inner_text()=='■';assert bash.is_enabled();assert 'Running code 2' in page.locator('#ctl-output-progress').inner_text();page.wait_for_function('document.querySelector("#ctl-chat-status-icon").dataset.status==="running"');assert page.locator('#native-icon').get_attribute('rel')=='ctl-inactive-icon'
 bash.click();page.wait_for_function('stops.length===1 && !document.querySelector("[data-chatgpt-ctl-run=bash]").dataset.ctlRunning');assert bash.inner_text()=='▶';assert 'Running code 1' in page.locator('#ctl-output-progress').inner_text();assert py.inner_text()=='■';assert page.evaluate('stops[0].runId===runs[0].runId')
 py.click();page.wait_for_function('window.__ctlCodeRunning===0');page.wait_for_function('document.querySelector("#ctl-chat-status-icon").dataset.status!=="running"');assert 'exit [143]' in page.locator('[data-ctl-code-language=bash] .ctl-run-history-nav button').inner_text()
 page.evaluate('url=>window.__ctlShellState={url,active:true,nix:false}',url);session=page.locator('[data-ctl-code-language=bash] [data-ctl-session-run]');session.wait_for(state='visible');session.click();page.wait_for_function('runs.length===3');assert session.locator('.chatgpt-ctl-run-spinner').count()==1;assert session.is_enabled();session.click();page.wait_for_function('stops.length===3 && window.__ctlCodeRunning===0');assert page.evaluate('runs[2].session===true && stops[2].runId===runs[2].runId');b.close()
 print('Stop controls, independent runs, session cancellation, running indicator and favicon ownership passed')
