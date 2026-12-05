import { chromium } from 'playwright-core';
import { monacoBrowserScript } from '../src/monaco-loader';

// Offline test, with no ChatGPT credentials or network requests.
const source = await monacoBrowserScript();
console.log(`[monaco] bundle ready: ${source.length} characters`);
const executablePath = process.env.CHROMIUM_PATH || Bun.which('chromium-regular') || Bun.which('chromium') || undefined;
const browser = await chromium.launch({executablePath, headless: true});
try {
  const page = await browser.newPage();
  page.on('console', m => console.log(`[browser ${m.type()}] ${m.text()}`));
  page.on('pageerror', e => console.error(`[browser error] ${e.stack||e}`));
  await page.route('**/*', route => route.fulfill({contentType:'text/html',body:'<!doctype html><html><body style="background:black"><div id="editor" style="width:700px;height:300px"></div></body></html>'}));
  await page.goto('https://chatgpt.com/ctl-monaco-test');
  await page.evaluate(source);
  const result = await page.evaluate(() => {
    const w=window as any;
    w.__ctlLoadMonaco?.();
    if (!w.__ctlMonaco) throw new Error(w.__ctlMonacoError || 'Monaco did not load');
    const m=w.__ctlMonaco;
    const cases=[['shell','echo "hello"'],['sql','SELECT 1;'],['python','print(42)'],['javascript','const x = 1;'],['rust','fn main() {}'],['json','{"x": 1}'],['toml','enabled = true']];
    return cases.map(([language,code])=>{
      const model=m.editor.createModel(code,language);
      const editor=m.editor.create(document.querySelector('#editor'),{model,theme:'ctl-black',minimap:{enabled:false}});
      try {
        const tokens=m.editor.tokenize(code,language).flat();
        if(!tokens.some((token:any)=>token.type)) throw new Error(`${language}: no syntax tokens`);
        model.setValue(code+'\n');
        if(editor.getValue()!==code+'\n') throw new Error(`${language}: editor update failed`);
        return {language,tokens:tokens.map((t:any)=>t.type)};
      } finally {editor.dispose();model.dispose();}
    });
  });
  console.log(JSON.stringify(result,null,2));
  console.log('[monaco] offline browser rendering, tokenization and editing passed');
} finally { await browser.close(); }
