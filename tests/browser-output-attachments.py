from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
source=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
url='https://chatgpt.com/c/'+chat
html='''<main><div data-code-block="true" data-language="bash"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>echo test</code></pre></div><form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div><div id="files"></div><button type="button" aria-label="Select ChatGPT model">Medium</button><button type="button" aria-label="Send message">Send</button></form></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content(html)
 page.evaluate('''()=>{window.calls=[];window.rows=[{runId:'run_test',code:'echo test',language:'bash',finishedAt:'2026-12-05T00:00:00Z',exitCode:0,includeStdout:true,includeStderr:true,stdout:{bytes:20},stderr:{bytes:10}}];window.__chatgptCtlListCodeOutputs=async()=>structuredClone(rows);window.__chatgptCtlReadCodeOutputPreview=async()=> 'test';window.__chatgptCtlSetCodeOutputSelection=async(id,s,v)=>{for(const k of ['stdout','stderr'])if(s===k||s==='both')rows[0][k==='stdout'?'includeStdout':'includeStderr']=v};window.__chatgptCtlPrepareCodeOutputs=async req=>{calls.push(req);await new Promise(r=>setTimeout(r,80));const host=document.querySelector('#files');host.replaceChildren();for(const r of req.selection)for(const k of (r.stdout&&r.stderr?['output']:['stdout','stderr'].filter(k=>r[k]))){const n=r.runId+'-'+k+'.txt';const card=document.createElement('span');card.className='group/composer-attachment';card.style.cssText='position:relative;display:inline-block;width:140px;height:120px';const surface=document.createElement('span');surface.className='composer-attachment-surface';surface.style.cssText='display:block;width:100%;height:100%;border-radius:12px';const footer=document.createElement('span');footer.textContent=n;surface.append(footer);const btn=document.createElement('button');btn.type='button';btn.setAttribute('aria-label',n);btn.style.cssText='position:absolute;inset:0';btn.onclick=()=>window.preview=true;const remove=document.createElement('button');remove.type='button';remove.setAttribute('aria-label','Remove '+n);remove.textContent='x';remove.style.cssText='position:absolute;top:0;right:0';remove.onclick=()=>card.remove();surface.append(btn);card.append(surface,remove);host.append(card);}return {text:'',attachments:[]}};window.__chatgptCtlConsumeCodeOutputs=async()=>{};}''')
 page.evaluate('(()=>{const location='+json.dumps({'href':url,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'})+';'+source+'\ninstallCodeRunnerButtons({monaco:false,always_attach_files:true,prepare_on_selection:true,open_previews:false});})()')
 page.wait_for_selector('button[aria-label="run_test-output.txt"]');page.wait_for_selector('.ctl-attachment-meta');assert page.locator('.ctl-attachment-meta').first.inner_text().find('echo test')>=0
 assert page.locator('[data-ctl-output-stream=output]').count()==1
 # Historical resource card uses the button's parent, rather than a composer surface.
 page.evaluate("""()=>{const host=document.createElement('div');host.id='historical';host.innerHTML='<span class="group/resource-card" style="display:inline-block;width:240px"><button aria-label="run_test-output.txt" aria-busy="false"></button><span style="position:relative;z-index:10"><svg class="text-file-document"></svg><span title="run_test-output.txt">run_test-output.txt</span><span>Document</span></span></span><span id="ordinary"><button aria-label="ordinary.txt"></button><span>Document</span></span>';document.querySelector('main').append(host);} """)
 page.wait_for_selector('#historical .ctl-attachment-meta')
 assert page.locator('#historical .ctl-attachment-native-hidden').evaluate('(e)=>getComputedStyle(e).display')=='none'
 assert page.locator('#historical .ctl-attachment-time').evaluate('(e)=>getComputedStyle(e).color')=='rgb(86, 212, 139)'
 assert 'JetBrainsMono Nerd Font' in page.locator('#historical .ctl-attachment-time').evaluate('(e)=>getComputedStyle(e).fontFamily')
 assert page.locator('#ordinary span').is_visible()
 assert page.locator('.ctl-run-history-nav button').first.evaluate('(e)=>getComputedStyle(e).color')=='rgb(86, 212, 139)'
 page.locator('#historical').evaluate('(e)=>e.remove()')
 assert page.locator('.ctl-attachment-time span').evaluate('(e)=>getComputedStyle(e).color')=='rgb(86, 212, 139)'
 assert page.locator('button[aria-label="Remove run_test-output.txt"]').evaluate('(e)=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}')
 page.locator('button[aria-label="run_test-output.txt"]').click();page.wait_for_timeout(250);assert not page.evaluate('Boolean(window.preview)')
 page.locator('.stream-share').last.click();page.wait_for_function("!document.querySelector('button[aria-label=\"run_test-output.txt\"]')");page.wait_for_selector('button[aria-label="run_test-stdout.txt"]')
 page.locator('.stream-share').first.click();page.wait_for_function("!document.querySelector('button[aria-label=\"run_test-stdout.txt\"]')");assert page.evaluate('calls').__len__()>=3
 print('draft attachment creation, stream removal, command metadata and preview interception passed');b.close()
