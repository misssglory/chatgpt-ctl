"""Offline regression: local viewport sequences do not define chronological order."""
from pathlib import Path
import os,json
from uuid import UUID
from playwright.sync_api import sync_playwright
ids=[str(UUID(int=i+1)) for i in range(7)]
chat='6b0ec74e-de40-83eb-8de6-086941872515'
source=Path(__file__).resolve().parents[1].joinpath('src/browser-navigation.mjs').read_text().replace('export function','function').replace('location.pathname.match',json.dumps('/c/'+chat)+'.match')
html='''<!doctype html><nav aria-label="App navigation" style="position:fixed;left:0;top:0;width:52px;height:500px;display:flex;flex-direction:column"><button>Home</button><div style="flex:1"></div><button>Profile</button></nav><main style="margin-left:60px"><div id="scroll" class="thread-scroll-container" style="height:500px;overflow:auto"><div id="transcript" data-rail-chat-transcript="true"></div></div></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=None;storage={}
 # Latest question appears near the start of the database result because its
 # sequence was assigned in a different virtualized window.
 db_order=[ids[5],ids[0],ids[2],ids[1],ids[3],ids[4]]
 def load(count=6):
  global page,storage
  if page is not None:
   storage=page.evaluate('window.__ctlTestStorage');page.close()
  page=b.new_page();page.set_content(html)
  # The offline sandbox blocks even intercepted navigation and file URLs.
  # Simulate origin storage across fresh documents.
  page.evaluate('''saved=>{window.__ctlTestStorage=saved;Object.defineProperty(window,'localStorage',{configurable:true,value:{getItem:key=>saved[key]??null,setItem:(key,value)=>{saved[key]=String(value)}}});}''',storage)
  page.evaluate('''ids=>{const s=document.querySelector('#scroll'),t=document.querySelector('#transcript');for(const id of ids){const turn=document.createElement('div');turn.dataset.virtualizedTurn='';turn.style.height='800px';turn.dataset.id=id;t.append(turn)}function update(){for(const turn of t.children){const y=turn.offsetTop-s.scrollTop;if(y<1100&&y+turn.offsetHeight>-700){if(!turn.firstChild){const inner=document.createElement('div');inner.dataset.turnKey=turn.dataset.id;inner.innerHTML=`<div data-chatgpt-search-message-ids="${turn.dataset.id}"><div data-user-message-bubble="true">question</div></div><div>answer</div>`;turn.append(inner)}}else turn.replaceChildren()}}s.addEventListener('scroll',update);update();}''',ids[:count])
  page.evaluate('(()=>{'+source+'\nwindow.__ctlDbOrder='+json.dumps(db_order)+';window.__ctlNavigationMessages=async()=>window.__ctlDbOrder.map(id=>({id}));installChatNavigation(normalizedNavigation());})()')
  page.wait_for_function(f"document.querySelectorAll('.ctl-rail-dot').length==={count}")
 def rail():return page.locator('.ctl-rail-dot').evaluate_all('(dots)=>dots.map(d=>d.dataset.questionId)')
 def go(y):page.locator('#scroll').evaluate('(s,y)=>s.scrollTop=y',y);page.wait_for_timeout(450)
 load();go(99999)
 assert rail()[-1]==ids[5],rail()
 assert page.locator('.ctl-rail-count').inner_text()=='6/6'
 for y in [3200,2400,1600,800,0]:go(y)
 assert rail()==ids[:6],rail()
 # Repeated polling must not restore the bad DB sequence.
 page.wait_for_timeout(2800);assert rail()==ids[:6],rail()
 # Previously observed order survives a full document reload.
 load();assert rail()==ids[:6],rail()
 # A new final message must supersede the stored terminal endpoint.
 db_order.insert(1,ids[6]);load(7);go(99999)
 assert rail()[-1]==ids[6],rail()
 assert page.locator('.ctl-rail-count').inner_text()=='7/7'
 page.locator('.ctl-rail-dot').first.click();page.wait_for_function("document.querySelector('.ctl-rail-count').textContent==='1/7'",timeout=12000)
 assert rail()[-1]==ids[6],rail()
 print('misordered DB, virtualized ordering, terminal marker, polling, reload and newly appended question passed')
 b.close()
