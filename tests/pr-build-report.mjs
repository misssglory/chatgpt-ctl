import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import ts from 'typescript';

// Run the watcher's actual PR stage resolution, reporting and browser send.
const source = await readFile(new URL('../src/index.ts', import.meta.url),'utf8');
const js = ts.transpile(source.slice(source.indexOf('async function sendInPage('),
  source.indexOf('async function waitForHookDownloadReady(')),{target:ts.ScriptTarget.ESNext});
const id='12345678-1234-1234-1234-123456789abc';
const pr='https://github.com/example/project/pull/6';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium'});
const folder=await mkdtemp(path.join(os.tmpdir(),'pr-report-'));
try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`
    <main><div id="messages"></div><form>
      <input type="file" aria-label="Attach files">
      <textarea id="prompt-textarea"></textarea>
      <button data-testid="send-button">Send</button>
    </form></main>
    <script>
      document.querySelector('form').onsubmit=async e=>{
        e.preventDefault();
        const editor=document.querySelector('textarea');
        const file=document.querySelector('input').files[0];
        window.upload=file ? await file.text() : null;
        const turn=document.createElement('div');
        turn.dataset.messageAuthorRole='user';
        turn.dataset.messageId=crypto.randomUUID();
        turn.textContent=editor.value;
        document.querySelector('#messages').append(turn);
        e.target.reset();
      };
    </script>`}));
  await page.goto('https://chatgpt.com/c/'+id);
  const commands=[], events=[];
  let success=false, merged=false;
  let output='compiler output', failBuild=false;
  const mocks={
    path,lstat,mkdir,writeFile,formatError:String,normalizeUuid:url=>url.split('/').pop(),
    resolveFromConfig:(_,name)=>path.resolve(folder,name),
    loadConfig:async()=>({hooks:{default_build_command:'wcc build -o'}}),
    hookProgressByChat:new Map([[id,{pr}]]),log:{info(){},warn(){},error(){}},
    recordHookTrace:(_,label,detail)=>events.push([label,detail]),
    setHookStage(){}, assertHookActive:signal=>signal?.throwIfAborted(),
    MAX_HOOK_TRACE_CHARS:30000,
    buildAndMerge:async (_,dir,run,stage,build)=>{await build(dir);assert.ok(success);merged=true;},
    loadChatHook:async()=>hook, finishHookProgress(){},
    commandOutput:async argv=>{
      commands.push(argv);
      if(argv.at(-1)==='wcc build -o')
        return {code:failBuild?1:0,stdout:output,stderr:'compiler stderr'};
      if(success && argv.at(-1)==='hydra-zellij reset') return {code:0,stdout:'reset',stderr:''};
      return {code:127,stdout:'',stderr:'sh: check: command not found'};
    }
  };
  const run=Function(...Object.keys(mocks),js+';return runLinkedPr;')(...Object.values(mocks));
  const hook={enabled:true,folder:'.',child_folder:'.',build_command:'wcc build',
    stages:[{type:'build',nix_flake:true}],
    prStages:['gh-merge-latest -y','build','check','unreachable'].map(command=>({type:'custom',command,nix_flake:false}))};
  const invoke=()=>run(async()=>[],page,id,hook,pr,'config',new AbortController().signal);
  await assert.rejects(invoke(),/exit 127/);
  assert.deepEqual(commands.map(a=>a.at(-1)),['wcc build -o','check']);
  assert.equal(commands[0][0],'nix');
  const message=await page.locator('#messages').textContent();
  assert.doesNotMatch(message,/Build failed/);
  assert.match(message,/PR custom stage failed.*build command exited 0/);
  for(const part of [pr,'2/3 PR custom',output,'compiler stderr','check: command not found']) assert.ok(message.includes(part),part);
  assert.equal(await page.locator('#messages > div').count(),1);
  success=true;
  commands.length=0;
  hook.prStages=['gh-merge-latest -y','build','hydra-zellij reset'].map(command=>({type:'custom',command,nix_flake:false}));
  await invoke();
  assert.ok(merged);
  assert.deepEqual(commands.map(a=>a.at(-1)),['wcc build -o','hydra-zellij reset']);
  assert.deepEqual(commands.map(a=>a[0]),['nix','sh']);
  assert.equal(await page.locator('#messages > div').count(),1);
  success=false;
  failBuild=true;
  output='first line\n'+'x'.repeat(40000)+'\nfinal compiler error';
  await assert.rejects(invoke(),/exit 1/);
  const uploaded=await page.evaluate(()=>window.upload);
  assert.match(uploaded,/Build failed/);
  assert.ok(uploaded.includes(output) && uploaded.includes('compiler stderr'));
  assert.ok(!uploaded.includes('check: command not found'));
  assert.equal(await page.locator('#messages > div').count(),2);
  output='short diagnostic';
  await page.evaluate(()=>{window.__chatgptCtlFlushPendingCodeOutputs=async()=>{throw new Error('upload interrupted');};});
  await assert.rejects(invoke(),/exit 1/);
  const error=events.findLast(([label])=>label==='build report delivery error');
  const saved=error[1].split('Log: ')[1].split('\n')[0];
  assert.ok((await readFile(saved,'utf8')).includes(output));
} finally {
  await browser.close();
  await rm(folder,{recursive:true,force:true});
}
