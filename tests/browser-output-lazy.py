"""Offline Chromium fixture: metadata-first history, lazy stream previews and progress."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os, json
chat='6b0ec74e-de40-83eb-8de6-086941872515'
source=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
header=Path(__file__).resolve().parents[1].joinpath('src/browser-hook-header.mjs').read_text().replace('export function','function')
html='''<main><div data-code-block="true" data-language="bash"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>echo test</code></pre></div><form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div><div><button aria-label="Select ChatGPT model">Medium</button></div></form></main>'''
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=browser.new_page()
    page.set_content(html)
    page.evaluate('''()=>{window.calls=[];window.__chatgptCtlListCodeOutputs=async()=>{await new Promise(r=>setTimeout(r,150));return [1,2,3].map(i=>({runId:'r'+i,code:'echo test',language:'bash',finishedAt:'2026-12-05T00:0'+i+':00Z',startedAt:'2026-12-05T00:0'+i+':00Z',exitCode:0,includeStdout:i===3,includeStderr:false,stdout:{bytes:100},stderr:{bytes:40}}))};window.__chatgptCtlReadCodeOutputPreview=async(id,stream)=>{calls.push([id,stream]);await new Promise(r=>setTimeout(r,250));return '\\u001b[32m'+id+' '+stream+'\\u001b[0m'};}''')
    page.evaluate('(()=>{const location='+json.dumps({'href':'https://chatgpt.com/c/'+chat,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+source+'\n'+header+'\ninstallCodeRunnerButtons({monaco:false});installBrowserHookHeader();})()')
    page.wait_for_selector('#ctl-output-progress');assert page.locator('#ctl-output-progress').evaluate('(e)=>e.nextElementSibling.getAttribute("aria-label")')=='Select ChatGPT model'
    page.wait_for_function("document.querySelectorAll('.ctl-run-history-nav button').length===3")
    page.wait_for_function("document.querySelector('.chatgpt-ctl-stream:not([hidden]) pre:not([hidden])').textContent.includes('r3 stdout')")
    assert '0.0s · exit [0]' in page.locator('.ctl-run-history-nav button').last.inner_text()
    assert page.evaluate('calls')==[['r3','stdout']],page.evaluate('calls')
    # Active stream border is independent of the Bash outer frame; stderr stays red.
    style=lambda selector,prop: page.locator('.chatgpt-ctl-stream:not([hidden]) '+selector).evaluate('(e,p)=>getComputedStyle(e)[p]',prop)
    assert style('.stream-tab[data-stream=stdout]','borderTopColor')=='rgb(132, 191, 255)'
    assert style('.stream-tab[data-stream=stderr]','color')=='rgb(255, 155, 155)'
    assert style('.stream-tab[data-stream=stdout]','color')=='rgb(255, 255, 255)'

    page.locator('.chatgpt-ctl-stream:not([hidden]) .stream-tab[data-stream=stderr]').click()
    page.wait_for_function("document.querySelector('.chatgpt-ctl-stream:not([hidden]) pre:not([hidden])').textContent.includes('r3 stderr')")
    page.locator('.ctl-run-history-nav button').first.click()
    page.wait_for_function("document.querySelector('.chatgpt-ctl-stream:not([hidden]) pre:not([hidden])').textContent.includes('r1 stdout')")
    page.wait_for_timeout(2200)
    assert page.evaluate('calls')==[['r3','stdout'],['r3','stderr'],['r1','stdout']],page.evaluate('calls')
    page.evaluate('(id)=>window.__chatgptCtlHookHeaderUpdate(id,{progress:{status:"running",started_at:new Date().toISOString(),stage_started_at:new Date().toISOString()}})',chat)
    assert page.locator('#ctl-chat-status-icon').get_attribute('data-status')=='running'
    page.evaluate('(id)=>window.__chatgptCtlHookHeaderUpdate(id,{progress:{status:"completed"}})',chat)
    assert page.locator('#ctl-chat-status-icon').get_attribute('data-status')=='completed'
    print('metadata restore, lazy preview, historical tab, cached preview, composer progress, tab status passed')
    browser.close()
