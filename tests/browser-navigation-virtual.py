from pathlib import Path
import os
from playwright.sync_api import sync_playwright
import json
from uuid import UUID
ids=[str(UUID(int=i+1)) for i in range(6)]
chat='6b0ec74e-de40-83eb-8de6-086941872515'
src=Path(__file__).resolve().parents[1].joinpath('src/browser-navigation.mjs').read_text().replace('export function','function').replace('location.pathname.match',json.dumps('/c/'+chat)+'.match')
html='''<div style="zoom:.8"><nav data-app-navigation-rail="true" style="position:fixed;left:0;top:0;width:52px;height:600px;display:flex;flex-direction:column;align-items:center"><div style="position:absolute;pointer-events:none"></div><div style="flex:1">Home</div><div>Profile</div></nav><div data-app-shell-active-page="false" style="position:absolute;left:1000px"><main><div class="thread-scroll-container" style="height:600px;overflow:auto"><div data-rail-chat-transcript="true">Hidden clone</div></div></main></div><div data-app-shell-active-page="true"><main style="margin-left:60px"><div id="scroll" class="thread-scroll-container" style="height:600px;overflow:auto"><div id="transcript" data-rail-chat-transcript="true"></div></div></main></div></div>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content(html)
 page.evaluate('''ids=>{const s=document.querySelector('#scroll'),t=document.querySelector('#transcript');const heights=[1000,1000,1000,1000,1000,150];ids.forEach((id,i)=>{const turn=document.createElement('div');turn.dataset.virtualizedTurn='';turn.style.height=heights[i]+'px';turn.dataset.id=id;t.append(turn)});function update(){for(const turn of t.children){const y=turn.offsetTop-s.scrollTop;if(y<1200&&y+turn.offsetHeight>-700){if(!turn.firstChild){const inner=document.createElement('div');inner.dataset.turnKey='different-key';inner.innerHTML=`<div data-chatgpt-search-message-ids="${turn.dataset.id}" data-chatgpt-search-unit-key="${turn.dataset.id}:0:user"><div data-user-message-bubble="true">question</div></div><div>answer</div>`;turn.append(inner)}}else turn.replaceChildren()}}s.addEventListener('scroll',update);update();}''',ids)
 page.evaluate('(()=>{'+src+'\nwindow.__ctlNavigationMessages=async()=>'+json.dumps([{'id':i} for i in ids])+';installChatNavigation(normalizedNavigation());})()');page.wait_for_timeout(500)
 for i in [3,0,5,2]:
  page.locator('.ctl-rail-dot').nth(i).click();page.wait_for_function(f"document.querySelector('.ctl-rail-count').textContent==='{i+1}/6'",timeout=12000)
  page.wait_for_timeout(400);assert page.locator('.ctl-rail-count').inner_text()==f'{i+1}/6'
 page.locator('#scroll').evaluate('(s)=>s.scrollTop=2450');page.wait_for_timeout(400);assert page.locator('.ctl-rail-count').inner_text()=='3/6'
 print('virtualized remount, hidden clone, 80% zoom, last short answer, click both directions and manual scroll passed')
 b.close()
