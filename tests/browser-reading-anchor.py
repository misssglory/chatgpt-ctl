import json, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
css=subprocess.check_output(['node','--input-type=module','-e',"import {chatThemeCss} from './src/browser-theme.mjs';console.log(chatThemeCss({enabled:true}))"],cwd=root,text=True)
source=(root/'src/browser-theme.mjs').read_text().replace('export function ', 'function ')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':800,'height':600})
    page.set_content('''<main><div style="height:150px"></div><article data-chatgpt-assistant-response data-content-search-unit-key="a:assistant" style="font:20px monospace"><p>First line of the response.</p><p id="reading">Current reading position.</p><p>More answer text.</p><div style="height:1200px"></div></article></main>''')
    page.evaluate('(()=>{const location={href:"https://chatgpt.com/c/test"};'+source+'\ninstallChatTheme('+json.dumps(css)+');})()')
    r=page.locator('#reading').bounding_box();page.mouse.move(r['x']+45,r['y']+10);page.wait_for_timeout(300)
    glow=page.locator('[data-ctl-cursor-glow]');assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-radius')")=='85px';assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-color')")=='#e65b68'
    page.keyboard.press('Alt+Shift+A');page.wait_for_timeout(300)
    anchor=page.locator('[data-ctl-reading-anchor]');assert anchor.is_visible()
    get_y=lambda:float(anchor.evaluate("e=>e.style.getPropertyValue('--ctl-anchor-y')").removesuffix('px'))
    y=get_y();page.mouse.move(700,20);page.evaluate('window.scrollBy(0,100)');page.wait_for_timeout(300);assert abs(get_y()-(y-100))<2
    page.evaluate("document.querySelector('article').outerHTML=document.querySelector('article').outerHTML");page.wait_for_timeout(300);assert abs(get_y()-(y-100))<2
    page.evaluate('window.scrollTo(0,800)');page.wait_for_timeout(300);assert not anchor.is_visible()
    page.keyboard.press('Alt+Shift+R');page.wait_for_timeout(300);assert anchor.is_visible()
    page.keyboard.press('Alt+Shift+A');assert anchor.count()==0
    page.locator('#reading').dblclick();page.wait_for_timeout(100)
    assert anchor.is_visible()
    assert anchor.evaluate("e=>getComputedStyle(e,'::after').animationName")=='ctl-anchor-wave'
    page.locator('article').evaluate("e=>{const pre=document.createElement('pre');pre.textContent='echo test';e.prepend(pre)}")
    page.locator('pre').dblclick();assert anchor.count()==1
    page.keyboard.press('Alt+Shift+A');assert anchor.count()==0
    page.locator('html').evaluate("e=>e.style.setProperty('--ctl-anchor-double-click','0')")
    page.locator('#reading').dblclick();page.wait_for_timeout(100);assert anchor.count()==0
    browser.close()
print('answer hover, anchored reading position, scroll, DOM replacement and jump passed')
