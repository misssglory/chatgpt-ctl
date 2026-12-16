"""Offline Chromium: MRU wcc selector, header placement and run payloads."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
source=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
other='6b0ec74e-de40-83eb-8de6-086941872516'
url='https://chatgpt.com/c/'+chat
block=lambda lang,code:f'<div data-code-block="true" data-language="{lang}"><div style="display:flex;align-items:center"><div class="min-w-0 truncate flex-1" style="flex:1">{lang.upper()}</div><div><div data-code-block-controls="true"><button>Copy</button></div></div></div><pre><code>{code}</code></pre></div>'
html='<main>'+block('sql','SELECT 1;')+block('sql','SELECT 2;')+block('bash','echo test')+'<form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div><button aria-label="Select ChatGPT model">Medium</button></form></main>'
a={'user':'uniswap','database':'uniswap_vx_hydrator','last_used':'2026-12-16T15:15:23Z'}
bb={'user':'uniswap','database':'uniswap_vx_hydrator_v030','last_used':'2026-12-16T14:54:28Z'}
c={'user':'other','database':'other_db','last_used':'2026-12-16T15:15:23Z'}
folders={chat:{'folder':'/home/mg/gh/hydra','connections':[a,bb]},other:{'folder':'/home/mg/gh/other','connections':[c]}}
requests=[]
fail=False
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=browser.new_page()
 def bridge(request):
  requests.append(request)
  key=request['pageUrl'].split('/')[-1];state=folders[key]
  if 'selection' in request:
   if fail: raise RuntimeError('wcc connection set failed')
   sel=request['selection'];index=next(i for i,entry in enumerate(state['connections']) if all(entry[k]==v for k,v in sel.items()))
   state['connections'].insert(0,state['connections'].pop(index))
  return state
 page.expose_function('__chatgptCtlSqlConnections',bridge)
 def load(url):
  page.goto('about:blank');page.set_content(html)
  page.evaluate('''()=>{window.runs=[];window.__chatgptCtlListCodeOutputs=async()=>[];window.__chatgptCtlRunCodeBlock=async req=>{runs.push(req);window.__ctlCodeExecutionStarted(req.runId,Date.now());return {exit_code:0,streams:{stdout:{},stderr:{}}};};window.__ctlShellState={url:location.href,configured:true,active:true};}''')
  page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':url.split('chatgpt.com')[1],'origin':'https://chatgpt.com'})+';window.__ctlShellState.url=location.href;'+source+'\ninstallCodeRunnerButtons({monaco:false});})()')
  page.wait_for_function("document.querySelectorAll('[data-ctl-sql-target] select').length===2 && [...document.querySelectorAll('[data-ctl-sql-target] select')].every(e=>!e.disabled)")
 load(url)
 fields=page.get_by_role('combobox',name='SQL database');assert fields.count()==2
 assert len(requests)==1,requests
 assert fields.first.locator('option').all_text_contents()==['uniswap / uniswap_vx_hydrator','uniswap / uniswap_vx_hydrator_v030']
 assert fields.first.evaluate("e=>e.parentElement.previousElementSibling.textContent==='SQL' && Math.abs(e.getBoundingClientRect().y-e.parentElement.previousElementSibling.getBoundingClientRect().y)<12")
 assert fields.first.evaluate("e=>e.getBoundingClientRect().x-e.parentElement.previousElementSibling.getBoundingClientRect().right<25")
 assert not page.locator('[data-ctl-sql-target] input').count()
 fields.first.select_option(label='uniswap / uniswap_vx_hydrator_v030');page.wait_for_function("[...document.querySelectorAll('[data-ctl-sql-target] select')].every(e=>!e.disabled&&e.selectedOptions[0].textContent.endsWith('v030'))")
 target={'user':bb['user'],'database':bb['database']}
 assert requests[-1]['selection']==target
 fields.first.press('Control+Enter');assert page.evaluate('runs.length')==0
 page.locator('[data-chatgpt-ctl-run=sql]').first.click();page.wait_for_function('runs.length===1 && window.__ctlCodeRunning===0');assert page.evaluate('runs[0].sqlConnection')==target;assert page.evaluate('runs[0].sqlFolder')==folders[chat]['folder']
 page.locator('[data-ctl-session-run=sql]').nth(1).click();page.wait_for_function('runs.length===2 && window.__ctlCodeRunning===0');assert page.evaluate('runs[1].session && runs[1].sqlConnection')==target
 page.locator('[data-chatgpt-ctl-run=bash]').click();page.wait_for_function('runs.length===3 && window.__ctlCodeRunning===0');assert page.evaluate('!("sqlConnection" in runs[2])')
 load(url);assert fields.first.locator('option:checked').inner_text().endswith('v030')
 load('https://chatgpt.com/c/'+other);assert fields.first.locator('option:checked').inner_text()=='other / other_db'
 load(url);assert fields.first.locator('option:checked').inner_text().endswith('v030')
 folders[chat]['connections'].reverse();page.get_by_role('button',name='Refresh SQL databases').first.click();page.wait_for_function("[...document.querySelectorAll('[data-ctl-sql-target] select')].every(e=>!e.disabled&&!e.selectedOptions[0].textContent.endsWith('v030'))")
 fail=True;fields.first.select_option(label='uniswap / uniswap_vx_hydrator_v030');page.wait_for_function("document.querySelector('[data-ctl-sql-target] select').selectedOptions[0]?.textContent==='Unavailable'")
 page.locator('[data-chatgpt-ctl-run=sql]').first.click();assert page.evaluate('runs.length')==0
 fail=False;page.get_by_role('button',name='Refresh SQL databases').first.click();page.wait_for_function("!document.querySelector('[data-ctl-sql-target] select').disabled")
 browser.close()
 print('wcc dropdown header, MRU, folder persistence, synchronized peers, refresh, normal and shell routing, failure gate passed')
