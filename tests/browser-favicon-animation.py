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
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first!=icon.get_attribute('href')
    page.locator('button[aria-label="Stop generating"]').evaluate('(el)=>el.remove()')
    page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'running'}}]);assert icon.get_attribute('data-status')=='running'
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first!=icon.get_attribute('href')
    page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'completed'}}]);assert icon.get_attribute('data-status')=='completed'
    first=icon.get_attribute('href');page.wait_for_timeout(450);assert first==icon.get_attribute('href')
    page.emulate_media(reduced_motion='reduce');page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,{'progress':{'status':'running'}}]);first=icon.get_attribute('href');page.wait_for_timeout(450);assert first==icon.get_attribute('href')
    browser.close()
print('generating and running favicon animation, static completed state, reduced motion passed')
