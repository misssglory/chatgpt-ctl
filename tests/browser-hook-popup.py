"""Offline browser regression for stage tabs and manual hook invocation."""
from pathlib import Path
import os,json
from playwright.sync_api import sync_playwright
chat='6b0ec74e-de40-83eb-8de6-086941872515'
source=Path(__file__).resolve().parents[1].joinpath('src/browser-hook-header.mjs').read_text().replace('export function','function').replace('location.pathname.match',json.dumps('/c/'+chat)+'.match')
run='2026-12-05T20:00:00Z'
def event(stage,label,detail,stamp=run):
 return dict(stage=stage,label=label,detail=detail,at=stamp,run_started_at=stamp)
state=dict(configured=True,progress=dict(status='completed',started_at=run,stage='2/2 build',stage_started_at=run,completed_at=run),events=[event('1/2 custom','stdout','OLD RUN','2026-12-04T20:00:00Z'),event('download','ZIP downloaded','test.zip'),event('1/2 custom','command','["sh","-lc","echo one"]'),event('1/2 custom','stdout','ONE'),event('1/2 custom','hook stage completed','1/2 custom'),event('2/2 build','command','["nix","develop","-c","sh","-lc","wcc build -o"]'),event('2/2 build','stdout','TWO'),event('2/2 build','stderr','warning'),event('2/2 build','hook stage completed','2/2 build')])
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content('<header data-app-shell-header-toolbar="true"><div class="px-conversation-title-inline">ChatGPT CTL</div></header>')
 page.evaluate('(()=>{'+source+'\nwindow.calls=[];window.__chatgptCtlRunHook=async id=>{calls.push(id);await new Promise(r=>setTimeout(r,200));};installBrowserHookHeader();})()')
 page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,state]);page.locator('.ctl-hook-summary').click()
 page.get_by_role('tab',name='1/2 custom',exact=False).click();panel=page.get_by_role('tabpanel');assert 'ONE' in panel.inner_text() and 'TWO' not in panel.inner_text() and 'OLD RUN' not in panel.inner_text();assert 'echo one' in panel.inner_text()
 page.get_by_role('tab',name='2/2 build',exact=False).click();assert 'TWO' in panel.inner_text() and 'warning' in panel.inner_text() and 'wcc build -o' in panel.inner_text();page.wait_for_timeout(1200);assert 'TWO' in panel.inner_text()
 page.get_by_role('button',name='Run hook').click();assert page.get_by_role('button',name='Starting / running…').is_disabled();page.wait_for_timeout(350);assert page.evaluate('calls')==[chat]
 state['progress']['status']='running';page.evaluate('([id,data])=>window.__chatgptCtlHookHeaderUpdate(id,data)',[chat,state]);assert page.get_by_role('button',name='Run hook').is_disabled();b.close()
 print('stage isolation, actual command display, stderr, retained tab, manual run and running guard passed')
