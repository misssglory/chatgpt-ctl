from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os

source=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
owner='11111111-2222-4333-8444-555555555555'
url='https://chatgpt.com/c/'+chat
raw='{"name":"example","values":[1,2,3]}'
html=f'''<main><form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div>
<span class="group/composer-attachment" id="draft-json" style="display:inline-block;width:180px;height:120px;position:relative">
<span class="composer-attachment-surface" style="display:block;width:100%;height:100%;border-radius:12px">
<span>Native JSON label</span><button type="button" aria-label="data.json" style="position:absolute;inset:0"></button>
<button type="button" aria-label="Remove data.json" style="position:absolute;top:0;right:0" onclick="this.closest('#draft-json').remove()">x</button></span></span>
<button type="button" aria-label="Send message">Send</button></form>
<div data-message-id="{owner}" data-message-author-role="user">
<span class="group/resource-card" id="sent-json" style="display:inline-block;width:180px;height:120px">
<button type="button" title="old.json" style="width:100%;height:100%"></button><span>JSON file</span></span></div></main>'''
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page()
    page.set_content(html)
    page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+source+'\ninstallCodeRunnerButtons({opacity:0.3,monaco:false});})()')
    page.evaluate('(raw)=>window.__ctlRememberJsonFiles([new File([raw],"data.json",{type:"application/json"})])',raw)
    page.wait_for_function('(raw)=>document.querySelector("#draft-json .ctl-attachment-command")?.textContent===raw',arg=raw)
    assert page.locator('#draft-json .ctl-attachment-meta').count()==1
    assert 'C ' in page.locator('#draft-json .ctl-attachment-size').inner_text()
    assert page.locator('#draft-json [data-ctl-json-attachment]').evaluate('(e)=>getComputedStyle(e).minHeight')=='110px'
    page.wait_for_selector('#sent-json .ctl-attachment-meta')
    page.evaluate('(raw)=>window.__chatgptCtlReadJsonFile=async(req)=>{window.jsonRequest=req;return raw;}',raw)
    page.locator('#sent-json button').click()
    page.wait_for_selector('.ctl-json-overlay[open]')
    page.wait_for_function('(raw)=>document.querySelector("#sent-json .ctl-attachment-command")?.textContent===raw',arg=raw)
    assert page.evaluate('window.jsonRequest.messageId')==owner
    page.get_by_role('button',name='Close',exact=True).click()
    page.locator('#draft-json button[aria-label="Remove data.json"]').click()
    assert page.locator('#draft-json').count()==0
    # Simulate the native long-paste conversion after the composer receives clipboard text.
    large='{"values":['+','.join(['1']*5000)+']}'
    page.evaluate('''(raw)=>{
      window.__ctlJsonNativeTransfer=true;
      const editor=document.querySelector('[data-composer-markdown]');
      const data=new DataTransfer();data.setData('text/plain',raw);
      editor.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true}));
      window.__ctlJsonNativeTransfer=false;
      const card=document.createElement('span');card.id='pasted-json';card.className='group/composer-attachment';
      card.style.cssText='display:inline-block;width:180px;height:120px';
      card.innerHTML='<span class="composer-attachment-surface" style="display:block;width:100%;height:100%"><button type="button" aria-label="Pasted text(20270102-125136).txt"></button><button type="button" aria-label="Remove Pasted text(20270102-125136).txt">x</button></span>';
      editor.after(card);
    }''',large)
    page.wait_for_function('(raw)=>document.querySelector("#pasted-json .ctl-attachment-command")?.textContent===raw.slice(0,4096)',arg=large)
    assert page.locator('#pasted-json .ctl-attachment-size').inner_text().find(str(len(large)))>=0
    browser.close()
print('JSON attachment shape, raw preview, exact sent-file identity and native Remove passed')
