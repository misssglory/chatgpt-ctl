"""Offline Chromium checks for active ring animation and stable terminal icons."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os,json
chat='6b0ec74e-de40-83eb-8de6-086941872515'
source=Path(__file__).resolve().parents[1].joinpath('src/browser-hook-header.mjs').read_text().replace('export function','function').replace('location.pathname.match',json.dumps('/c/'+chat)+'.match')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page()
    page.set_content('<head><link rel="icon" href="/icon.png"></head><body><main><button aria-label="Stop generating">Stop</button></main></body>')
    page.evaluate('(()=>{'+source+'\ninstallBrowserHookHeader({interval_ms:200});})()')
    icon=page.locator('#ctl-chat-status-icon')
    assert icon.get_attribute('data-status')=='generating'
    assert icon.get_attribute('data-color')=='#a855f7'
    # A running hook must not mask the purple generation indicator.
    started=page.evaluate("new Date(Date.now()-125000).toISOString()")
    saved=dict(status='running',run_id='generation-1',started_at=started)
    state=dict(generation=saved,progress=dict(status='running',started_at=started))
    page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,state])
    assert icon.get_attribute('data-status')=='generating'
    assert page.evaluate('window.__ctlAnswerGeneration.startedMs')==page.evaluate('(s)=>Date.parse(s)',started)
    assert 'ANSWER 2m' in page.title()
    # Observe multiple interpolated updates instead of a 12-step jump.
    page.evaluate("""() => {window.__ctlTestFrames=new Set();new MutationObserver(()=>__ctlTestFrames.add(document.getElementById('ctl-chat-status-icon').href)).observe(document.getElementById('ctl-chat-status-icon'),{attributes:true,attributeFilter:['href']});}""")
    page.wait_for_timeout(600);assert page.evaluate('__ctlTestFrames.size')>=4
    # Fresh document simulates a reopened tab; the saved start must win.
    reopened=browser.new_page()
    reopened.set_content('<head></head><body><main><button aria-label="Stop generating">Stop</button></main></body>')
    reopened.evaluate('(()=>{'+source+'\ninstallBrowserHookHeader({interval_ms:200});})()')
    reopened.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,state])
    assert reopened.evaluate('window.__ctlAnswerGeneration.startedMs')==reopened.evaluate('(s)=>Date.parse(s)',started)
    reopened.close()
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first!=icon.get_attribute('href')
    page.locator('button[aria-label="Stop generating"]').evaluate('(el)=>el.remove()')
    page.wait_for_timeout(500)
    page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'running'}}]);assert icon.get_attribute('data-status')=='running'
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first!=icon.get_attribute('href')
    page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'completed'}}]);assert icon.get_attribute('data-status')=='completed'
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first==icon.get_attribute('href')
    page.emulate_media(reduced_motion='reduce');page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'running'}}]);first=icon.get_attribute('href');page.wait_for_timeout(450);assert first==icon.get_attribute('href')
    browser.close()
print('purple timed generation, reopened tab, interpolated favicon frames, hook animation and reduced motion passed')
