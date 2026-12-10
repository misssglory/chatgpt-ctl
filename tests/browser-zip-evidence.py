"""Exercise the actual watcher attachment scanners with isolated browser callbacks."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, os, subprocess
root=Path(__file__).resolve().parents[1]
env=os.environ.copy()
# Prefer the project's TypeScript dependency; permit a global tsc for fixtures.
if 'NODE_PATH' not in env:
    env['NODE_PATH']=subprocess.check_output(['npm','root','-g'],text=True).strip()
source=subprocess.check_output(['node','-e',r'''
const fs=require('fs'),ts=require('typescript');
const source=ts.createSourceFile('index.ts',fs.readFileSync('src/index.ts','utf8'),ts.ScriptTarget.Latest,true);
const names=new Set(['findZipTargets','findChatFiles','assistantZipTargets']);
const functions=source.statements.filter(s=>ts.isFunctionDeclaration(s)&&names.has(s.name?.text));
if(functions.length!==3)throw Error('Missing scanner');
process.stdout.write(ts.transpileModule(functions.map(f=>f.getText(source)).join('\n'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText);
'''],cwd=root,env=env,text=True)
old='11111111-1111-4111-8111-111111111111'
user='22222222-2222-4222-8222-222222222222'
reply='33333333-3333-4333-8333-333333333333'
next_reply='44444444-4444-4444-8444-444444444444'
messages=[{'id':old,'role':'assistant','sequence':0,'turnOrder':0,'content':'old'}, {'id':user,'role':'user','sequence':1,'turnOrder':1,'content':'new project'}, {'id':reply,'role':'assistant','sequence':2,'turnOrder':2,'content':'ZIP provided'}, {'id':next_reply,'role':'assistant','sequence':3,'turnOrder':3,'content':'correction'}]
html=f'''<main>
<div data-chatgpt-search-message-ids="{old}" data-content-search-unit-key="turn-0:assistant"><a href="https://example.test/old.zip">old.zip</a></div>
<div data-chatgpt-search-message-ids="{user}" data-content-search-unit-key="turn-1:user"><a href="https://example.test/input.zip">input.zip</a></div>
<div data-chatgpt-search-message-ids="{reply}" data-content-search-unit-key="turn-2:assistant"><span role="link" aria-label="Open Download project-v2.zip">Download project-v2.zip</span><a href="https://example.test/other.zip">Download here</a><a href="https://example.test/notes.txt">Release notes</a></div>
<div data-message-id="{next_reply}" data-content-search-unit-key="turn-3:assistant"><span role="link" aria-label="Open Download corrected project ZIP">Download corrected project ZIP</span></div>
</main>'''
policy=(root/'src/zip-followup-policy.mjs').read_text().replace('export function','function')
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
    page=b.new_page();page.set_content(html)
    results=page.evaluate('''async()=>{'''+source+'\n'+policy+'''
      // Mimic Playwright's cross-process serialization: callback has no outer closure.
      const page={locator(query){return {evaluateAll(fn,arg){return Promise.resolve((0,eval)('('+fn.toString()+')')([...document.querySelectorAll(query)],arg))}}}};
      const messages='''+json.dumps(messages)+''';
      const targets=assistantZipTargets(await findZipTargets(page),messages);
      const files=await findChatFiles(page,messages);
      return {targets,files,initial:zipProvidedForMessages([messages[2]],targets,files),corrected:zipProvidedForMessages([messages[3]],targets,files),unrelated:zipProvidedForMessages([{id:'unrelated',role:'assistant'}],targets,files),user:zipProvidedForMessages([messages[1]],targets,files)};
    }''')
    assert results['initial'] and results['corrected']
    assert not results['unrelated'] and not results['user']
    assert any(t['messageId']==reply and t['explicitZip'] for t in results['targets'])
    assert any(t['messageId']==next_reply for t in results['targets'])
    assert all(t['messageId']!=user for t in results['targets'])
    assert any(f['messageId']==reply and f['label']=='project-v2.zip' for f in results['files'])
    b.close()
print('Actual ZIP and file scanners: isolated browser callbacks, current-response ownership and user/old-file exclusion passed')
