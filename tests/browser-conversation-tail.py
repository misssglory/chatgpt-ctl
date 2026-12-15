"""Exercise the actual scrapeCurrentChat callback, including native tail proof."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, subprocess
root=Path(__file__).resolve().parents[1]
env=os.environ.copy(); env.setdefault('NODE_PATH', subprocess.check_output(['npm','root','-g'],text=True).strip())
source=subprocess.check_output(['node','-e',r'''
const fs=require('fs'),ts=require('typescript');
const src=ts.createSourceFile('index.ts',fs.readFileSync('src/index.ts','utf8'),ts.ScriptTarget.Latest,true);
const fn=src.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='scrapeCurrentChat');
if(!fn)throw Error('Missing scraper');
process.stdout.write(ts.transpileModule(fn.getText(src),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText);
'''],cwd=root,env=env,text=True)
chat='11111111-1111-4111-8111-111111111111'; q1='22222222-2222-4222-8222-222222222222'; a1='33333333-3333-4333-8333-333333333333'; q2='44444444-4444-4444-8444-444444444444'; a2='55555555-5555-4555-8555-555555555555'
def user(q,text): return f'<div data-chatgpt-search-message-ids="{q}" data-chatgpt-search-unit-key="{q}:0:user"><div data-user-message-bubble="true">{text}</div></div>'
def answer(q,a,text): return f'<div data-chatgpt-search-message-ids="{a} {a}" data-content-search-unit-key="{q}:2:assistant" data-final-response><div data-markdown-text-style="assistant-message">{text}</div></div>'
html=f'''<main style="display:block"><div class="thread-scroll-container" style="height:120px;overflow:auto">
<div data-chatgpt-conversation-selection-target="{chat}">
<div data-virtualized-turn style="height:400px">{user(q1,'old question')}{answer(q1,a1,'old answer')}</div>
<div data-virtualized-turn style="height:400px" id="tail">{user(q2,'last question')}{answer(q2,a2,'last answer')}</div>
<div aria-hidden="true" style="height:0px" id="spacer"></div></div></div><form><textarea id="prompt-textarea"></textarea></form></main>'''
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox']);page=b.new_page()
 # Use a synthetic routed page; no authentication or external navigation.
 page.set_content(html)
 script='async()=>{const location='+json.dumps({'pathname':'/c/'+chat,'href':'https://chatgpt.test/c/'+chat})+';'+source+'''\nreturn scrapeCurrentChat({evaluate:fn=>eval('('+fn.toString()+')')()});}'''
 result=page.evaluate(script);assert result['tailMounted'],result
 assert [m['id'] for m in result['messages']]==[q1,a1,q2,a2]
 assert result['messages'][-1]['questionId']==q2
 assert page.locator('.thread-scroll-container').evaluate('(e)=>e.scrollTop')==0
 # A positive virtual spacer is a historical window, even at geometric bottom.
 page.locator('#spacer').evaluate('(e)=>e.style.height="500px"'); page.locator('.thread-scroll-container').evaluate('(e)=>e.scrollTop=e.scrollHeight')
 assert not page.evaluate(script)['tailMounted']
 page.locator('#spacer').evaluate('(e)=>e.style.height="0px"')
 # A latest unanswered question must not be replaced with an older answer.
 page.locator('[data-chatgpt-search-message-ids^="'+a2+'"]').evaluate('(e)=>e.remove()'); result=page.evaluate(script)
 assert result['tailMounted'] and result['messages'][-1]['id']==q2
 # A streaming tail remains identifiable without claiming completion.
 page.locator('#tail').evaluate('(e,html)=>e.insertAdjacentHTML("beforeend",html)',answer(q2,a2,'partial'))
 page.locator('form').evaluate('(e)=>e.insertAdjacentHTML("beforeend",\'<button aria-label="Stop generating">Stop</button>\')')
 result=page.evaluate(script);assert result['tailMounted'] and result['isStreaming'] and not result['messages'][-1]['completed']
 b.close()
print('Native transcript tail, historical spacer, streaming/unanswered states, parent question and no-scroll tests passed')
