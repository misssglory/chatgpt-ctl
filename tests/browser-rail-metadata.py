from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os
root=Path(__file__).resolve().parents[1]
chat='6b0ec74e-de40-83eb-8de6-086941872515'
qid='10000000-0000-0000-0000-000000000001'
src=(root/'src/browser-navigation.mjs').read_text().replace('export function','function').replace('location.pathname.match',json.dumps('/c/'+chat)+'.match')
html=f'''<nav aria-label="App navigation" style="position:fixed;left:0;top:0;width:52px;height:500px;display:flex;flex-direction:column"><div style="flex:1;min-height:0;overflow:auto;width:100%"><button style="height:470px;width:100%">Home</button></div><button style="flex:none">Profile</button></nav><main style="margin-left:60px"><div class="thread-scroll-container" style="height:500px;overflow:auto"><div data-rail-chat-transcript="true"><div data-message-id="{qid}"><div data-user-message-bubble="true">question</div></div><div style="height:1600px"></div></div></div></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page();page.set_content(html)
 meta=[dict(id=qid,text='question',time='2026-12-09T12:00:00Z',answerMs=94000,hookStatus='completed',files=[dict(label='input.txt',role='user'),dict(label='project.zip',role='assistant')])]
 page.evaluate('(()=>{'+src+'\nwindow.__ctlNavigationMessages=async()=>'+json.dumps(meta)+';installChatNavigation(normalizedNavigation());})()')
 rail=page.locator('#ctl-question-rail');assert rail.count()==0;rail.wait_for()
 assert page.locator('[data-ctl-rail-slot]').count()==1;assert rail.bounding_box()['y']+rail.bounding_box()['height']<=page.get_by_text('Profile',exact=True).bounding_box()['y']+1
 assert rail.locator('.ctl-rail-count').evaluate('e=>getComputedStyle(e).color')=='rgb(255, 255, 255)'
 assert rail.bounding_box()['y']+rail.bounding_box()['height']<=page.get_by_text('Profile',exact=True).bounding_box()['y']-27
 page.mouse.move(20,20);page.mouse.wheel(0,200);page.wait_for_timeout(200);assert page.locator('.thread-scroll-container').evaluate('e=>e.scrollTop')>0
 page.locator('.thread-scroll-container').evaluate('e=>e.scrollTop=0');
 dot=rail.locator('.ctl-rail-dot');assert dot.get_attribute('data-hook-status')=='completed';assert rail.bounding_box()['x']+rail.bounding_box()['width']<=52
 dot.hover();preview=page.locator('#ctl-question-preview');preview.wait_for();text=preview.inner_text();assert '1m 34s' in text and 'input.txt' in text and 'project.zip' in text and 'Hook: completed' in text and 'Question indexed:' in text
 page.locator('nav').evaluate("el=>el.style.display='none'");page.wait_for_function("!document.querySelector('#ctl-question-rail')")
 b.close()
print('Stable dock, hover metadata, hook marker and no-overlap fallback passed')
