import json, subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
css=subprocess.check_output(['node','--input-type=module','-e',"import {chatThemeCss} from './src/browser-theme.mjs';console.log(chatThemeCss({enabled:true}))"],cwd=root,text=True)
source=(root/'src/browser-theme.mjs').read_text().replace('export function ', 'function ')
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':800,'height':600})
    page.set_content('''<main data-app-shell-main-surface><div data-ctl-code-language="bash" style="width:300px;height:120px;background:black;border:1px solid green;--ctl-code-border:#56d48b"><div style="background:black;height:100%">code</div></div><div data-thread-scroll-footer="true" style="position:fixed;bottom:0;width:100%;--thread-composer-bottom-inset:24px"><div data-chatgpt-composer><div data-composer-surface-variant style="height:80px">composer</div></div></div></main><style>[data-thread-scroll-footer]::after{content:'';display:block;height:24px}</style>''')
    page.evaluate('(()=>{const location={href:"https://chatgpt.com/c/test"};'+source+'\ninstallChatTheme('+json.dumps(css)+');})()')
    page.mouse.move(80,60);page.wait_for_timeout(400)
    glow=page.locator('[data-ctl-cursor-glow]');assert glow.is_visible();assert glow.evaluate('(e)=>getComputedStyle(e).pointerEvents')=='none'
    assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-color')")=='#56d48b'
    assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-x')")=='80px'
    page.mouse.move(120,80);page.wait_for_timeout(400);assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-x')")=='120px'
    assert page.locator('[data-thread-scroll-footer]').evaluate("e=>getComputedStyle(e,'::after').display")=='none'
    page.mouse.move(700,300);page.wait_for_timeout(400);assert glow.is_visible();assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-color')")=='#e65b68'
    page.evaluate("""()=>{const main=document.querySelector('main');main.insertAdjacentHTML('beforeend','<div style="height:700px"></div><div data-user-message-bubble="true" style="height:120px">question</div><div style="height:800px"></div>');}""")
    page.mouse.move(80,300);page.wait_for_timeout(400)
    page.evaluate("window.scrollTo(0,document.querySelector('[data-user-message-bubble]').getBoundingClientRect().top-250)")
    page.wait_for_timeout(400);assert glow.is_visible();assert glow.evaluate("e=>e.style.getPropertyValue('--ctl-glow-y')")=='300px' 
    browser.close()
print('cursor glow and footer regression passed')
