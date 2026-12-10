"""Offline regression for hook readiness, detached ZIP slider and suspended text."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
root=Path(__file__).resolve().parents[1]
runner=(root/'src/browser-code-runner.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
url='https://chatgpt.com/c/'+chat
html='''<main><form data-chatgpt-composer style="position:fixed;bottom:0;left:0;right:0;overflow:hidden;height:65px;background:#222;color:white"><div contenteditable="true" data-composer-markdown></div><div style="display:flex;flex-direction:column"><div data-composer-trailing-picker style="display:flex;flex-direction:column"><button type="button" aria-label="Select ChatGPT model">Medium</button></div><button type="button" aria-label="Start Voice">Voice</button></div></form></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content(html)
 page.evaluate('''()=>{window.gateReady=false;window.sent=[];window.checks=0;window.__chatgptCtlBrowserZip=async req=>{if(req.action==='send-ready'){checks++;return {ready:gateReady,reason:gateReady?'':'previous hook is running'};}return {busy:false};};}''')
 page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+runner+'\ninstallCodeRunnerButtons({monaco:false});})()')
 zip=page.locator('[data-ctl-zip-toggle]');zip.wait_for();assert 'ZIP 0' in zip.inner_text();picker=page.locator('[aria-label="Select ChatGPT model"]');assert abs((zip.bounding_box()['y']+zip.bounding_box()['height']/2)-(picker.bounding_box()['y']+picker.bounding_box()['height']/2))<2;zip.click();panel=page.locator('.ctl-zip-slider');assert panel.is_visible();assert panel.evaluate('e=>e.parentElement===document.body');assert panel.bounding_box()['y']+panel.bounding_box()['height']<zip.bounding_box()['y'];zip.hover();page.mouse.wheel(0,-100);page.wait_for_function('document.querySelector("[data-ctl-zip-toggle]").textContent.includes("ZIP 1")');assert panel.locator('input[type=range]').input_value()=='1';page.mouse.wheel(0,100);page.wait_for_function('document.querySelector("[data-ctl-zip-toggle]").textContent.includes("ZIP 0")');page.keyboard.press('7');assert 'ZIP 7' in zip.inner_text();assert panel.locator('input[type=range]').input_value()=='7';panel.get_by_role('checkbox').check();assert 'ZIP 7!' in zip.inner_text();page.keyboard.press('Escape');assert panel.count()==0;zip.click();assert panel.get_by_role('checkbox').is_checked();panel.get_by_role('checkbox').uncheck();zip.hover();page.keyboard.press('0');assert 'ZIP 0' in zip.inner_text();page.keyboard.press('Escape');assert panel.count()==0
 page.evaluate('''()=>{const el=document.querySelector('[data-composer-markdown]');el.textContent='queued text';const button=document.createElement('button');button.type='button';button.setAttribute('aria-label','Send');button.textContent='Send';button.onclick=()=>{sent.push(el.innerText);el.textContent='';button.remove();};document.querySelector('[aria-label="Start Voice"]').replaceWith(button);}''')
 wait=page.locator('[data-ctl-wait-send]');wait.click();page.wait_for_function('checks>0');assert page.evaluate('sent.length')==0
 # Simulate the automatic build diagnostic replacing and submitting the draft.
 page.evaluate('''()=>{window.__ctlSuspendDelayedDraft();const el=document.querySelector('[data-composer-markdown]');el.textContent='Build failed';window.__ctlBackendSend=true;document.querySelector('[aria-label="Send"]').click();window.__ctlBackendSend=false;}''');page.wait_for_timeout(1200);assert page.evaluate('sent')==['Build failed'];assert wait.get_attribute('aria-pressed')=='true';assert page.locator('[data-composer-markdown]').inner_text()==''
 page.evaluate('''()=>{window.gateReady=true;const el=document.querySelector('[data-composer-markdown]');new MutationObserver(()=>{if(el.textContent&&!document.querySelector('[aria-label="Send"]')){const button=document.createElement('button');button.type='button';button.setAttribute('aria-label','Send');button.textContent='Send';button.onclick=()=>{sent.push(el.innerText);el.textContent='';button.remove();};document.querySelector('form>div:last-child').append(button);}}).observe(el,{childList:true,characterData:true,subtree:true});}''');page.wait_for_function('sent.length===2',timeout=8000);assert page.evaluate('sent')==['Build failed','queued text']
 # Real intercepted Send path, with mock backend bindings.
 page2=b.new_page();page2.set_content(html.replace('Start Voice','Send').replace('>Voice<','>Send<'))
 page2.evaluate('''()=>{window.requests=[];window.sent=[];window.__chatgptCtlListCodeOutputs=async()=>[];window.__chatgptCtlPrepareCodeOutputs=async()=>({});window.__chatgptCtlBrowserZip=async req=>{requests.push(req);return req.action==='prepare'?{previous:'old-user'}:{busy:false};};const editor=document.querySelector('[data-composer-markdown]');editor.textContent='request';document.querySelector('[aria-label="Send"]').onclick=()=>{sent.push(editor.innerText);editor.textContent='';};}''')
 page2.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+runner+'\ninstallCodeRunnerButtons({monaco:false});})()')
 zip2=page2.locator('[data-ctl-zip-toggle]');zip2.wait_for();zip2.hover();page2.keyboard.press('2');assert 'ZIP 2' in zip2.inner_text()
 zip2.click();page2.get_by_role('checkbox',name='Force all ZIP retries').check();page2.keyboard.press('Escape')
 page2.locator('[aria-label="Send"]').click();page2.wait_for_function("requests.some(r=>r.action==='start')")
 assert page2.evaluate("requests.find(r=>r.action==='start')")=={'action':'start','previous':'old-user','retries':2,'forceRetries':True}
 assert page2.evaluate('sent')==['request'];assert 'ZIP 0' in zip2.inner_text()
 # Typing away from the ZIP control does not adjust it.
 editor=page2.locator('[data-composer-markdown]');editor.hover();editor.press('8');assert 'ZIP 0' in zip2.inner_text();assert '8' in editor.inner_text()
 b.close()
 print('Deferred hook gate, diagnostic priority, floating ZIP slider, digit shortcuts and forced-retry payload passed')
