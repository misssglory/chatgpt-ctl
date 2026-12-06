"""Offline Chromium integration fixture with a Monaco-compatible model stub."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
src=Path(__file__).resolve().parents[1].joinpath('src/browser-code-runner.mjs').read_text().replace('export function','function')
html='''<main><div data-code-block="true" data-language="bash"><div data-code-block-controls="true"><button aria-label="Copy code">Copy</button></div><div class="empty" style="height:24px"></div><div class="native-content"><div><pre><code>echo original</code></pre></div><button aria-label="Scroll to bottom"></button></div></div><div data-code-block="true" data-language="json"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>{"a":1}</code></pre></div><div data-code-block="true" data-language="python"><div data-code-block-controls="true"><button>Copy</button></div><pre><code>print(1)</code></pre></div></main>'''
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page();page.set_content(html)
    page.evaluate('''()=>{window.runs=[];window.models=[];window.__ctlMonaco={editor:{createModel(value,language){const listeners=new Set();const model={language,getValue:()=>value,getLineCount:()=>value.split('\\n').length,setValue(v){value=v;listeners.forEach(f=>f());},onDidChangeContent(f){listeners.add(f);return{dispose(){listeners.delete(f)}}},dispose(){}};models.push(model);return model;},create(host,options){const field=document.createElement('textarea');field.value=options.model.getValue();field.readOnly=options.readOnly;host.append(field);field.addEventListener('input',()=>options.model.setValue(field.value));options.model.onDidChangeContent(()=>field.value=options.model.getValue());return{getValue:()=>options.model.getValue(),updateOptions(){},dispose(){},focus(){field.focus()}}}}};window.__chatgptCtlRunCodeBlock=async payload=>{runs.push(payload);return{exit_code:0,streams:{stdout:{},stderr:{}}}}}''')
    page.evaluate('(()=>{const location={href:"https://chatgpt.com/c/6b0ec74e-de40-83eb-8de6-086941872515",pathname:"/c/6b0ec74e-de40-83eb-8de6-086941872515"};'+src+'\ninstallCodeRunnerButtons({monaco:true,monaco_other:true});})()')
    bash=page.locator('[data-ctl-code-language=bash]'); generic=page.locator('[data-ctl-code-language=json]'); python=page.locator('[data-ctl-code-language=python]')
    assert bash.get_attribute('data-ctl-renderer')=='monaco'
    assert generic.get_attribute('data-ctl-renderer')=='monaco'
    assert generic.locator('[data-chatgpt-ctl-run]').count()==0
    assert generic.evaluate('(e)=>getComputedStyle(e).borderColor')=='rgb(102, 102, 102)'
    assert not bash.locator('.native-content').is_visible();assert not bash.locator('.empty').is_visible()
    bash.locator('textarea').fill('echo edited');assert bash.locator('[data-ctl-copy-edited]').count()==0
    page.evaluate('''()=>{window.copied=[];Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>copied.push(text)},configurable:true})}''')
    bash.get_by_role('button',name='Copy code',exact=True).click();assert page.evaluate('copied.at(-1)')=='echo edited' 
    bash.locator('[data-chatgpt-ctl-run]').click();page.wait_for_function('runs.length===1');assert page.evaluate('runs[0].code')=='echo edited'
    assert bash.locator('code').text_content()=='echo original'
    page.wait_for_function('!document.querySelector("[data-chatgpt-ctl-run]").dataset.ctlRunning')
    assert bash.locator('.ctl-run-history').count()==1
    assert 'exit [0]' in bash.locator('.ctl-run-history-nav button').inner_text()
    assert bash.locator('.ctl-run-history').evaluate('(e)=>getComputedStyle(e).borderBottomWidth')=='0px'
    assert page.locator('.chatgpt-ctl-stream').evaluate('(e)=>getComputedStyle(e).borderBottomWidth')=='0px'
    bash.locator('[data-chatgpt-ctl-edit]').click();assert bash.locator('textarea').input_value()=='echo original';assert bash.locator('[data-ctl-copy-edited]').count()==0;bash.get_by_role('button',name='Copy code',exact=True).click();assert page.evaluate('copied.at(-1)')=='echo original'
    python.locator('textarea').fill('print(42)');python.locator('[data-chatgpt-ctl-run]').click();page.wait_for_function('runs.length===2');assert page.evaluate('runs[1].code')=='print(42)'
    page.evaluate('''()=>{window.__ctlShellState={url:"https://chatgpt.com/c/6b0ec74e-de40-83eb-8de6-086941872515",active:true,nix:true};window.__chatgptCtlRunCodeBlock=async payload=>{runs.push(payload);await new Promise(r=>setTimeout(r,500));return{exit_code:0,streams:{stdout:{},stderr:{}}}}}''')
    session=bash.locator('[data-ctl-session-run]');session.wait_for(state='visible');assert session.inner_text()=='❄';session.click();assert session.get_attribute("data-ctl-running");assert bash.locator('[data-chatgpt-ctl-run]').is_enabled();bash.locator('[data-chatgpt-ctl-run]').click();page.wait_for_function('runs.length===4');assert page.evaluate('runs[2].session===true && runs[3].session===false');page.wait_for_function('!document.querySelector("[data-ctl-session-run]").dataset.ctlRunning');
    # Shortcut dispatch uses current source and prioritizes the active session.
    bash.locator('textarea').fill('export var=test');bash.locator('textarea').press('Control+Enter');page.wait_for_function('runs.length===5');assert page.evaluate('runs[4].session===true && runs[4].code==="export var=test"')
    bash.locator('textarea').press('Control+Enter');assert page.evaluate('runs.length')==5
    page.wait_for_function('!document.querySelector("[data-ctl-session-run]").dataset.ctlRunning')
    page.evaluate('window.__ctlShellState.active=false')
    python.locator('textarea').fill('print(99)');python.locator('textarea').press('Control+Enter');page.wait_for_function('runs.length===6');assert page.evaluate('runs[5].session===false && runs[5].code==="print(99)"')
    generic.locator('textarea').press('Control+Enter');assert page.evaluate('runs.length')==6
    page.evaluate("()=>{const el=document.createElement('textarea');el.id='prompt-textarea';document.querySelector('main').append(el);}");page.locator('#prompt-textarea').press('Control+Enter');assert page.evaluate('runs.length')==6
    generic.locator('textarea').fill('{"a":2}');generic.locator('[data-chatgpt-ctl-edit]').click();assert generic.locator('textarea').input_value()=='{"a":1}'
    page2=browser.new_page();page2.set_content(html);page2.evaluate('(()=>{const location={href:"https://chatgpt.com/c/6b0ec74e-de40-83eb-8de6-086941872515",pathname:"/c/6b0ec74e-de40-83eb-8de6-086941872515"};'+src+'\ninstallCodeRunnerButtons({monaco:false,monaco_other:false});})()');assert page2.locator('[data-language=json]').get_attribute('data-ctl-renderer') is None;assert page2.locator('[data-language=bash]').get_attribute('data-ctl-renderer')=='native'
    browser.close();print('Editable Monaco, live execution, restore, generic block, native fallback and border fixture passed')
