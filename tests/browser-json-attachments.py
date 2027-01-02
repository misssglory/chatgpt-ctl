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
    # Native app-generated File with no paste/input event: even a remove-only
    # draft card must be classified and inspectable before it is sent.
    generated='{"schema":"native-file"}\n{"row":1}\n{"row":2}'
    page.evaluate("""raw=>{
      const name='Pasted text(20270102-145241).txt';
      const editor=document.querySelector('[data-composer-markdown]');editor.focus();
      window.generated=new File([raw],name,{type:'text/plain'});
      const card=document.createElement('span');card.id='generated-draft';card.className='group/composer-attachment';
      card.style.cssText='display:inline-block;width:180px;height:120px;position:relative';
      card.innerHTML='<span class="composer-attachment-surface" style="display:block;width:100%;height:100%"><span>native prefix</span><button type="button" aria-label="Remove '+name+'" style="position:absolute;top:0;right:0">x</button></span>';
      editor.after(card);
    }""",generated)
    page.wait_for_function('(raw)=>document.querySelector("#generated-draft .ctl-attachment-command")?.textContent===raw',arg=generated)
    assert page.locator('#generated-draft [data-ctl-json-attachment]').count()==1
    assert 'C ' in page.locator('#generated-draft .ctl-attachment-size').inner_text()
    page.locator('#generated-draft .composer-attachment-surface').click(position={'x':40,'y':55})
    page.wait_for_selector('.ctl-json-overlay[open]')
    assert 'C ' in page.locator('.ctl-json-overlay .ctl-json-header').inner_text()
    page.get_by_role('button',name='Close',exact=True).click()
    # FormData may carry a Blob with the native filename, without constructing
    # a File in JavaScript. The same exact capture path must work.
    page.evaluate("""raw=>{
      const name='Pasted text(20270102-145242).txt';
      document.querySelector('[data-composer-markdown]').focus();
      const form=new FormData();form.append('file',new Blob([raw],{type:'text/plain'}),name);
      const card=document.createElement('span');card.id='formdata-draft';card.className='group/composer-attachment';
      card.innerHTML='<span class="composer-attachment-surface"><button aria-label="'+name+'" type="button"></button><button type="button" aria-label="Remove '+name+'">x</button></span>';
      document.querySelector('[data-composer-markdown]').after(card);
    }""",generated)
    page.wait_for_function('(raw)=>document.querySelector("#formdata-draft .ctl-attachment-command")?.textContent===raw',arg=generated)
    assert page.locator('#formdata-draft [data-ctl-json-attachment]').count()==1
    # Already-sent, previously unclassified JSONL pasted text: a normal left click
    # should probe the exact file and open the inspector, not the native preview.
    records='\n'.join(['{"schema":"hydra_pool_page_diagnostic_v1"}']+['{"row_number":'+str(i)+'}' for i in range(1,5)])
    page.evaluate('''(raw)=>{
      window.__chatgptCtlReadJsonFile=async(req)=>{window.jsonlRequest=req;return raw;};
      const card=document.createElement('span');card.id='old-jsonl';card.className='group/resource-card';
      card.style.cssText='display:inline-block;width:180px;height:120px';
      card.innerHTML='<button type="button" aria-label="Open preview of Pasted text(20270102-132846).txt" style="width:100%;height:100%">Open</button>';
      card.querySelector('button').onclick=()=>window.nativeJsonlPreview=true;
      document.querySelector('[data-message-id]').append(card);
    }''',records)
    page.locator('#old-jsonl button').click()
    page.wait_for_selector('.ctl-json-overlay[open]')
    page.wait_for_function('(raw)=>document.querySelector("#old-jsonl .ctl-attachment-command")?.textContent===raw',arg=records)
    assert page.evaluate('window.jsonlRequest.label')=='Pasted text(20270102-132846).txt'
    assert not page.evaluate('Boolean(window.nativeJsonlPreview)')
    page.get_by_role('button',name='Close',exact=True).click()
    # Replacing the complete native card must retain its classification and preview.
    page.evaluate("""() => {
      const old=document.querySelector('#old-jsonl');
      const card=document.createElement('span');card.id=old.id;card.className='group/resource-card';
      card.style.cssText='display:inline-block;width:180px;height:120px';
      card.innerHTML='<button aria-label="Open preview of Pasted text(20270102-132846).txt">Open</button>';
      old.replaceWith(card);
    }""")
    page.wait_for_function('(raw)=>document.querySelector("#old-jsonl .ctl-attachment-command")?.textContent===raw',arg=records)
    assert page.locator('#old-jsonl').evaluate('(e)=>getComputedStyle(e).borderColor')=='rgb(183, 140, 255)'
    page.evaluate("""() => {
      const card=document.createElement('span');card.id='regular-file';card.className='group/composer-attachment';
      card.innerHTML='<span class="composer-attachment-surface"><button aria-label="report.txt"></button><button aria-label="Remove report.txt">x</button></span>';
      document.querySelector('[data-composer-markdown]').after(card);
      window.__ctlRememberJsonFiles([new File(['ordinary file contents'],'report.txt',{type:'text/plain'})]);
    }""")
    page.wait_for_function('document.querySelector("#regular-file .ctl-attachment-command")?.textContent==="ordinary file contents"')
    assert page.locator('#regular-file [data-ctl-regular-attachment]').evaluate('(e)=>getComputedStyle(e).borderColor')=='rgb(119, 119, 119)'
    assert page.locator('#regular-file').evaluate('(e)=>[e.offsetWidth,e.offsetHeight]')==page.locator('#old-jsonl').evaluate('(e)=>[e.offsetWidth,e.offsetHeight]')
    # A historical ordinary file is read once, automatically, then cached.
    # Native icon and original text must not show above the common card UI.
    page.evaluate("""() => {
      const card=document.createElement('span');card.id='old-regular';card.className='group/resource-card';
      card.style.cssText='display:inline-block;width:180px;height:120px';
      card.innerHTML='<button aria-label="Open preview of log.txt" style="position:absolute;inset:0"><span id="native-icon" style="visibility:visible;z-index:99">icon</span><span id="native-text">old preview</span></button>';
      document.querySelector('[data-message-id]').append(card);
      window.metadataRequests=[];
      window.__chatgptCtlReadSentFileExcerpt=async req=>{
        window.metadataRequests.push(req.mode);
        const text='exact historical log';
        return {size:text.length,text,base64:btoa(text),format:null,characters:text.length,words:3,lines:1};
      };
      window.__chatgptCtlShareCapturedSentFile=async req=>{window.sharedBytes=atob(req.data);return {url:'https://drive.google.com/file/d/example/view'};};
      window.__chatgptCtlShareSentFile=async()=>{throw Error('native retrieval should not be needed');};
    }""")
    page.wait_for_function('document.querySelector("#old-regular .ctl-attachment-command")?.textContent==="exact historical log"')
    assert page.locator('#old-regular .ctl-attachment-size').inner_text().startswith('20 B')
    assert page.locator('#old-regular button').evaluate('(e)=>getComputedStyle(e).opacity')=='0'
    assert page.locator('#native-icon').evaluate('(e)=>getComputedStyle(e).visibility')=='hidden'
    click=page.locator('#old-regular button')
    click.click(button='right')
    page.get_by_role('menuitem',name='Insert head (8 KiB) as raw text').click()
    page.wait_for_function('document.querySelector("[data-composer-markdown]").textContent.includes("exact historical log")')
    click.click(button='right')
    page.get_by_role('menuitem',name='Insert tail (8 KiB) as raw text').click()
    page.wait_for_function('document.querySelector("[data-composer-markdown]").textContent.split("exact historical log").length===3')
    click.click(button='right')
    page.get_by_role('menuitem',name='Insert Google Drive link').click()
    page.wait_for_function('window.sharedBytes==="exact historical log" && document.querySelector("[data-composer-markdown]").textContent.includes("https://drive.google.com/file/d/example/view")')
    assert page.evaluate('window.metadataRequests.filter(x=>x!=="metadata").length')==0
    browser.close()
print('JSON attachment shape, raw preview, exact sent-file identity and native Remove passed')
