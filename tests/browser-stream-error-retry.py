"""Offline current-turn detection and prompt retry status/countdown."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os

root=Path(__file__).resolve().parents[1]
runner=(root/'src/browser-code-runner.mjs').read_text().replace('export function','function')
header=(root/'src/browser-hook-header.mjs').read_text().replace('export function','function')
policy=(root/'src/stream-error-retry.mjs').read_text().replace('export ','')
chat='6b0ec74e-de40-83eb-8de6-086941872515'
question='4b0ec74e-de40-83eb-8de6-086941872515'
other='7b0ec74e-de40-83eb-8de6-086941872515'
html=f'''<main>
<div data-mcp-app-scroll-host="true" style="height:100px;overflow:auto">
<div data-rail-chat-transcript="true" data-chatgpt-conversation-selection-target="{chat}">
<div data-virtualized-turn><div role="alert">Error in message stream <button>Retry</button></div></div>
<div data-virtualized-turn data-content-search-unit-key="{question}:0:assistant">
<div role="alert">Error in message stream <button>Retry</button></div></div>
<div id="spacer" aria-hidden="true" style="height:0px"></div>
</div></div>
<form data-chatgpt-composer><div contenteditable="true" data-composer-markdown>draft</div>
<button type="button" aria-label="Select ChatGPT model">Medium</button></form>
</main>'''
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=browser.new_page()
    page.set_content(html)
    route={'href':'https://chatgpt.com/c/'+chat,'pathname':'/c/'+chat,'origin':'https://chatgpt.com'}
    source='(()=>{const location='+json.dumps(route)+';'+policy+'\n'+runner+'\n'+header+'''
      window.__testStreamPanel=(node,id)=>terminalStreamErrorEvidence(node,id);
      window.__testRoute=id=>{location.pathname='/c/'+id;location.href=location.origin+location.pathname;};
      installCodeRunnerButtons({monaco:false});installBrowserHookHeader();
    })()'''
    page.evaluate(source)
    alerts=page.locator('[role="alert"]')
    assert alerts.first.evaluate('(e,id)=>window.__testStreamPanel(e,id)',chat) is None
    assert alerts.last.evaluate('(e,id)=>window.__testStreamPanel(e,id)',chat)=={'questionId':question}
    page.locator('#spacer').evaluate("e=>e.style.height='500px'")
    assert alerts.last.evaluate('(e,id)=>window.__testStreamPanel(e,id)',chat) is None
    page.locator('#spacer').evaluate("e=>e.style.height='0px'")
    alerts.last.get_by_role('button',name='Retry').evaluate('e=>e.disabled=true')
    assert alerts.last.evaluate('(e,id)=>window.__testStreamPanel(e,id)',chat)=={'questionId':question}
    next_at=page.evaluate('Date.now()+60000')
    retry=dict(attempts=1,phase='waiting',next_attempt_at=next_at,available=True)
    def update(state):
        page.evaluate('([id,state])=>window.__chatgptCtlHookHeaderUpdate(id,{stream_retry:state})',[chat,state])
    update(retry)
    badge=page.locator('#ctl-stream-retry-status')
    badge.wait_for()
    assert badge.inner_text().startswith('Retries: 1 · next in ')
    assert badge.evaluate("e=>!!e.closest('[data-chatgpt-composer]')")
    initial=badge.inner_text()
    page.wait_for_function("(old)=>document.querySelector('#ctl-stream-retry-status').textContent!==old",arg=initial)
    update(dict(retry,attempts=2,phase='regenerating'))
    assert badge.inner_text()=='Retries: 2 · regenerating'
    update(dict(retry,attempts=2,phase='recovered'))
    assert badge.inner_text()=='Retries: 2 · recovered'
    page.locator('[aria-label="Select ChatGPT model"]').evaluate('e=>e.remove()')
    update(retry)
    assert badge.is_visible()
    page.evaluate('id=>window.__testRoute(id)',other)
    badge.wait_for(state='detached')
    browser.close()
print('terminal-only error detection, disabled Retry gating, countdown, regeneration and route cleanup passed')
