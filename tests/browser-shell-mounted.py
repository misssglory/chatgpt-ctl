import pathlib, re
from playwright.sync_api import sync_playwright
root=pathlib.Path(__file__).resolve().parents[1]
source=(root/'src/browser-readiness.mjs').read_text()
source=re.sub(r'export function ', 'function ', source)
chat='6b1bdc10-8710-83ed-9175-4fb5a75fcff0'
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 page=browser.new_page()
 page.set_content(f'''<main><div class="thread-scroll-container" style="height:200px;overflow:auto"><div data-chatgpt-conversation-selection-target="{chat}"><div role="status">Loading older messages…</div><div data-virtualized-turn style="height:900px"><div data-talvt-turn-state="complete"><div data-final-response>Complete</div></div></div><div aria-hidden="true" style="height:0px"></div></div></div><form data-chatgpt-composer style="display:none"></form></main>''')
 def probe(name,arg):
  return page.evaluate("(arg)=>{const location={pathname:'/c/"+chat+"'};"+source+";return "+name+"(arg);}",arg)
 assert not probe('isConversationMounted',chat)
 assert probe('isShellConversationMounted',chat)
 assert probe('isThreadNearEnd','mounted')
 page.evaluate('document.querySelector(".thread-scroll-container").scrollTop=123')
 assert probe('isThreadNearEnd','mounted')
 assert page.evaluate('document.querySelector(".thread-scroll-container").scrollTop')==123
 page.evaluate('document.querySelector("[data-chatgpt-conversation-selection-target]").lastElementChild.style.height="500px"')
 assert not probe('isThreadNearEnd','mounted')
 page.evaluate('document.querySelector("main").setAttribute("inert", "")')
 assert not probe('isShellConversationMounted',chat)
 page.evaluate('document.querySelector("main").removeAttribute("inert");document.querySelector("[data-chatgpt-conversation-selection-target]").setAttribute("data-chatgpt-conversation-selection-target","wrong")')
 assert not probe('isShellConversationMounted',chat)
 browser.close()
print('shell mounted regression passed')
