import assert from 'node:assert/strict';
import path from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { executionTarget, checkedExecutionTarget, shellMatchesExecutionTarget } from '../src/execution-target.mjs';
import { PersistentShell } from '../src/persistent-shell.mjs';
import ts from 'typescript';

const home='/home/test-user', config='/var/ctl/config.toml';
const fallback=executionTarget(null,config,home);
assert.deepEqual(fallback,{cwd:home,projectDir:home,nix:false,source:'home'});
assert.equal(executionTarget(undefined,config).cwd,path.resolve(homedir()));
assert.throws(()=>executionTarget(null,config,'relative/home'),/home directory is unavailable/);
const hook={folder:'projects/example',child_folder:'ctl',nix_flake:true,stages:[{type:'build',nix_flake:false}]};
const project=executionTarget(hook,config,home);
assert.deepEqual(project,{cwd:'/var/ctl/projects/example/ctl',projectDir:'/var/ctl/projects/example',nix:false,source:'hook'});
assert.equal(executionTarget({...hook,stages:[]},config,home).nix,true);
assert.equal(executionTarget({...hook,enabled:false},config,home).cwd,project.cwd);
assert.throws(()=>executionTarget({...hook,child_folder:'../escape'},config,home),/escapes/);
assert.throws(()=>executionTarget({...hook,child_folder:'/tmp'},config,home),/escapes/);
assert.throws(()=>executionTarget({...hook,folder:''},config,home),/Invalid configured hook folder/);
assert.equal(shellMatchesExecutionTarget({cwd:home,nix:false},fallback),true);
assert.equal(shellMatchesExecutionTarget({cwd:home,nix:false},project),false);
assert.equal(shellMatchesExecutionTarget({cwd:project.cwd,nix:true},project),false);

const index=await readFile(new URL('../src/index.ts',import.meta.url),'utf8');
// Use the actual serialized shell factory with doubles to verify reuse and
// safe home -> hook -> home rotation without spawning a real session here.
const start=index.indexOf('  const ensureShell = async (chatId: string)');
const end=index.indexOf('  const waitShellReady =',start);
assert.ok(start>=0&&end>start);
const compiled=ts.transpileModule(index.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
let current=fallback, spawned=0;
class MockShell {
  constructor(cwd,nix){this.cwd=cwd;this.nix=nix;this.alive=true;this.ready=Promise.resolve();spawned++;}
  close(){this.alive=false;}
}
const shells=new Map(), shellCounts=new Map(), shellErrors=new Map(), shellStarting=new Map(), shellRetryAfter=new Map();
const ensureShell=new Function('resolveExecutionTarget','shellMatchesExecutionTarget','shellContextClosed','shells','shellCounts','shellErrors','shellStarting','shellRetryAfter','PersistentShell',
  compiled+'\nreturn ensureShell;')(
  async()=>current,shellMatchesExecutionTarget,false,shells,shellCounts,shellErrors,shellStarting,shellRetryAfter,MockShell);
const [first,same]=await Promise.all([ensureShell('chat'),ensureShell('chat')]);
assert.equal(first,same);assert.equal(spawned,1);
assert.equal(first.cwd,home);assert.equal(first.nix,false);
current=project;shellCounts.set(first,1);
await assert.rejects(ensureShell('chat'),/Execution directory changed/);
assert.equal(first.alive,true);assert.equal(spawned,1);
shellCounts.set(first,0);
const second=await ensureShell('chat');
assert.equal(first.alive,false);assert.equal(second.cwd,project.cwd);assert.equal(spawned,2);
current=fallback;
const third=await ensureShell('chat');
assert.equal(second.alive,false);assert.equal(third.cwd,home);assert.equal(spawned,3);

// Check all bindings route through the same resolver and use the real hook
// configuration only for independent ZIP/PR hook and project auto-start logic.
const sql=index.slice(index.indexOf('  await runtime.context.exposeBinding("__chatgptCtlSqlConnections"'),index.indexOf('  // UI execution is explicitly triggered'));
assert.match(sql,/const target=await resolveExecutionTarget\(chatId\)/);
assert.match(sql,/listWccConnections\(cwd\)/);
const runner=index.slice(index.indexOf('  await runtime.context.exposeBinding("__chatgptCtlRunCodeBlock"'),index.indexOf('  const navigation = '));
assert.match(runner,/const target=await resolveExecutionTarget\(chatId\)/);
assert.match(runner,/let cwd=target.cwd/);
assert.match(runner,/const useNixFlake=target.nix/);
assert.match(runner,/shellMatchesExecutionTarget\(selectedShell,target\)/);
assert.match(index,/configured:!!hook,available:!!target,fallback:target\?\.source==="home"/);
assert.match(index,/action==="status" && hook && target/);

// Browser Session Run is available with a home target even if no hook exists.
const browser=await readFile(new URL('../src/browser-code-runner.mjs',import.meta.url),'utf8');
const selector=browser.slice(browser.indexOf('  const refreshShellButton='),browser.indexOf('  const originalCodeOf'));
const state={configured:false,available:true,nix:false,targetCwd:home};
const refresh=new Function('shellState',selector+'\nreturn refreshShellButton;')(()=>state);
const button={dataset:{},hidden:true,textContent:''};
refresh({querySelector:()=>button});
assert.equal(button.hidden,false);assert.equal(button.textContent,'$_');
assert.match(button.title,/\/home\/test-user/);
state.available=false;refresh({querySelector:()=>button});assert.equal(button.hidden,true);

// The header shell toggle uses execution availability, not hook existence.
const header=await readFile(new URL('../src/browser-hook-header.mjs',import.meta.url),'utf8');
const hs=header.indexOf("    const session=document.createElement('button');");
const he=header.indexOf('    session.onclick=',hs);
assert.ok(hs>=0&&he>hs);
const makeToggle=new Function('document','shell','shellPending',header.slice(hs,he)+'\nreturn session;');
const fakeDocument={createElement:()=>({dataset:{},setAttribute(){}})};
const toggle=makeToggle(fakeDocument,{configured:false,available:true,nix:false,targetCwd:home},false);
assert.equal(toggle.disabled,false);assert.match(toggle.title,/in \/home\/test-user/);
assert.equal(makeToggle(fakeDocument,{configured:false,available:false},false).disabled,true);
assert.equal(makeToggle(fakeDocument,{configured:false,available:false,active:true},false).disabled,false);

// Offline integration: a validated temporary home directory and real Bash
// shell have the correct starting directory and preserve an explicit cd.
const dir=await mkdtemp(path.join(tmpdir(),'ctl-execution-target-'));
let shell;
try{
  const fakeHome=path.join(dir,'home');await mkdir(fakeHome);
  await mkdir(path.join(fakeHome,'child'));
  const validated=await checkedExecutionTarget(null,path.join(dir,'ctl.toml'),fakeHome);
  assert.equal(validated.cwd,fakeHome);
  await assert.rejects(checkedExecutionTarget(null,config,path.join(dir,'missing')),/home directory not found/);
  const file=path.join(dir,'file');await writeFile(file,'not a directory');
  await assert.rejects(checkedExecutionTarget({folder:file},config,fakeHome),/Hook working directory not found/);
  shell=new PersistentShell(validated.cwd,validated.nix);
  const out=await shell.run('pwd');
  assert.equal(out.code,0);assert.equal(out.stdout.toString().trim(),fakeHome);
  await shell.run('cd child');
  assert.equal((await shell.run('pwd')).stdout.toString().trim(),path.join(fakeHome,'child'));
}finally{
  shell?.close();if(shell)await shell.exited;
  await rm(dir,{recursive:true,force:true});
}
console.log('home execution fallback, hook override, shell reuse/rotation, UI and Bash cwd passed');
