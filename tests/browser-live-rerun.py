"""Repeated execution retains selectable live output alongside restored history."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
source=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
url='https://chatgpt.com/c/'+chat
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page()
 page.set_content('<main><div data-code-block="true" data-language="bash"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>echo test</code></pre></div><form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div><button aria-label="Select ChatGPT model">Medium</button></form></main>')
 page.evaluate('''()=>{window.runs=[];window.saved=[];window.pending=new Map();window.__chatgptCtlListCodeOutputs=async()=>saved;window.__chatgptCtlRunCodeBlock=req=>{runs.push(req);return new Promise(resolve=>pending.set(req.runId,resolve));};window.__chatgptCtlReadCodeOutputPreview=async()=>"saved";}''')
 page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+source+'\ninstallCodeRunnerButtons({monaco:false});})()')
 run=page.locator('[data-chatgpt-ctl-run]');run.click();page.wait_for_function('runs.length===1');page.evaluate('''()=>{const id=runs[0].runId;__chatgptCtlCodeRunnerChunk(id,'stdout','first output');pending.get(id)({exit_code:0,streams:{stdout:{},stderr:{}}});}''');page.wait_for_function('window.__ctlCodeRunning===0')
 run.click();page.wait_for_function('runs.length===2');page.evaluate('''()=>{const id=runs[1].runId;__chatgptCtlCodeRunnerChunk(id,'stdout','second stdout');__chatgptCtlCodeRunnerChunk(id,'stderr','second stderr');}''')
 nav=page.locator('.ctl-run-history-nav button');panel=page.locator('.chatgpt-ctl-stream:not([hidden])');nav.first.click();assert 'first output' in panel.locator('pre').first.inner_text();nav.nth(1).click();page.wait_for_function("document.querySelector('.chatgpt-ctl-stream:not([hidden]) pre:not([hidden])').textContent.includes('second stdout')")
 panel.locator('summary').click();assert panel.get_attribute('open') is None;page.locator('[data-chatgpt-ctl-run-status]').click();assert panel.get_attribute('open') is not None
 panel.locator('[data-stream=stderr].stream-tab').click();assert 'second stderr' in panel.locator('pre:not([hidden])').inner_text()
 # Reopening live history must not switch away from stderr or discard later chunks.
 nav.first.click();nav.nth(1).click();page.evaluate("__chatgptCtlCodeRunnerChunk(runs[1].runId,'stderr',' more')");page.wait_for_function("document.querySelector('.chatgpt-ctl-stream:not([hidden]) pre:not([hidden])').textContent.includes('second stderr more')")
 page.evaluate('''()=>pending.get(runs[1].runId)({exit_code:0,streams:{stdout:{},stderr:{}}})''');page.wait_for_function('window.__ctlCodeRunning===0');b.close()
 print('Repeated execution, historical selection, live stderr/stdout, and reopening passed')
