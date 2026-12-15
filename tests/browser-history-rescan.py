"""Exercise native scroller ownership and genesis evidence in real Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os, json
root=Path(__file__).resolve().parents[1]
source=(root/'src/history-rescan.mjs').read_text().split('/** No maximum step count')[0].replace('export function','function')
chat='11111111-1111-4111-8111-111111111111'
html=f'''<main style="display:none"><div class="thread-scroll-container" style="height:80px;overflow:auto"><div data-chatgpt-search-message-ids="hidden">hidden</div></div></main>
<main><div class="thread-scroll-container" style="height:100px;overflow:auto;scroll-behavior:auto">
<div data-chatgpt-conversation-selection-target="{chat}">
<div role="status" id="loading"><span style="position:absolute;clip-path:inset(50%);width:1px;height:1px">Loading older messages…</span></div>
<div class="contents"><div style="height:1000px" class="relative shrink-0"><div id="leading" style="margin-top:500px" class="flex flex-col"><div data-virtualized-turn style="height:200px"><div data-chatgpt-search-message-ids="first">First</div></div><div data-virtualized-turn style="height:200px"><div data-chatgpt-search-message-ids="second">Second</div></div></div></div></div>
<div aria-hidden="true" style="height:0px"></div></div></div></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page()
 page.set_content(html)
 def probe(move=None):
  script='(args)=>{const location='+json.dumps({'pathname':'/c/'+chat})+';'+source+';return historyViewport(args);}'
  return page.evaluate(script,{'chatId':chat,'move':move})
 result=probe(); assert result['valid'] and result['loading'] and result['gap']==500 and not result['head'],result
 assert result['keys']==['first','second']
 page.locator('#loading').evaluate('(e)=>e.remove()'); result=probe();assert not result['loading'] and not result['head']
 page.locator('#leading').evaluate('(e)=>e.style.marginTop="0px"');result=probe();assert result['head'],result
 page.locator('#leading').evaluate('(e)=>e.insertAdjacentHTML("beforebegin",\'<div aria-hidden="true" style="height:100px"></div>\')');assert not probe()['head']
 page.locator('div[aria-hidden=true][style="height:100px"]').evaluate('(e)=>e.remove()')
 result=probe('bottom'); assert result['top']>0 and not result['head']
 after=probe('up'); assert 0<result['top']-after['top']<=65,after
 assert probe(0)['head']
 b.close()
print('Chromium active scroller, loading indicator, leading virtual margin/spacer and overlapping scroll tests passed')
