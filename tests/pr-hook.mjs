import assert from 'node:assert/strict';
import { buildAndMerge, githubRepo, pullLinks } from '../src/pr-hook.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';

const pr='https://github.com/example/project/pull/5';
assert.deepEqual(pullLinks({role:'assistant',pullLinks:[pr+'?utm_source=chatgpt.com',pr,'https://evil.example/pull/4']}),[pr]);
assert.deepEqual(pullLinks({role:'user',pullLinks:[pr]}),[]);
assert.equal(githubRepo('git@github.com:example/project.git'),'example/project');
assert.equal(githubRepo('https://github.com.example.com/example/project'),undefined);

const project=await mkdtemp(path.join(os.tmpdir(),'pr-test-'));
try {
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  const remote='https://github.com/example/project.git';
  git(project,'init','-q');
  git(project,'remote','add','origin',remote);
  await writeFile(path.join(project,'source'),'verified');
  git(project,'add','source');
  git(project,'-c','user.name=test','-c','user.email=test@example.com','commit','-qm','PR head');
  const sha=git(project,'rev-parse','HEAD');
  git(project,'update-ref','refs/pull/5/head',sha);
  await writeFile(path.join(project,'source'),'local changes');
  for(const scenario of ['fail','changed','fork','success']){
    let built=false,merged=false,checkout;
    const run=async (args,cwd)=>{
      if(args[0]==='git'){
        const local=args.slice(1);
        if(local[0]==='fetch'){
          assert.equal(local[2],remote);
          local[2]=project;
        }
        return git(cwd,...local);
      }
      if(args[2]==='view'){
        assert.equal(args[3],pr);
        return JSON.stringify({state:merged?'MERGED':'OPEN',isDraft:false,isCrossRepository:scenario==='fork',
          headRefOid:built&&scenario==='changed'?'a'.repeat(40):sha});
      }
      assert.equal(built,true);
      assert.deepEqual(args,['gh','pr','merge','5','--repo','example/project','--match-head-commit',sha,'--squash','--delete-branch']);
      merged=true;
      return '';
    };
    const attempt=buildAndMerge(pr,project,run,()=>{},async dir=>{
      checkout=dir;
      assert.equal(await readFile(path.join(dir,'source'),'utf8'),'verified');
      if(scenario==='fail')throw new Error('compiler error');
      built=true;
    });
    if(scenario==='success')await attempt;
    else await assert.rejects(attempt, {fail:/compiler error/,changed:/changed during build/,fork:/non-draft/}[scenario]);
    assert.equal(merged,scenario==='success');
    if(checkout)await assert.rejects(lstat(checkout),{code:'ENOENT'});
    assert.equal(await readFile(path.join(project,'source'),'utf8'),'local changes');
  }
} finally { await rm(project,{recursive:true,force:true}); }

// Exercise the actual pipeline without invoking GitHub, Git, or a shell.
import ts from 'typescript';
import path from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
const pipeline = source.slice(source.indexOf('async function runHookPipeline('),
  source.indexOf('async function waitForHookDownloadReady('));
const commands = [], events = [];
const reports=[];
const mocks = {
  hookProgressByChat:new Map([['chat',{pr}]]),
  sendInPage:async (_,report)=>{reports.push(report);return 'confirmed';},
  path, lstat, resolveFromConfig:()=>process.cwd(), loadConfig:async()=>({}),
  assertHookActive:signal=>signal?.throwIfAborted(), log:{info(){}},
  recordHookTrace:(_,label,detail)=>events.push([label,detail]),
  setHookStage:(_,stage)=>events.push(['stage',stage]),
  finishHookProgress:(_,state)=>events.push(['finish',state]),
  hookStateWrites:new Map(), hookStateDirty:new Set(), MAX_HOOK_TRACE_CHARS:30000,
  commandOutput:async (argv,cwd)=>{
    commands.push([argv,cwd]);
    return {code:argv.at(-1)==='fail'?1:0,stdout:'merged #4',stderr:'Fast-forward'};
  }
};
const js=ts.transpile(pipeline,{target:ts.ScriptTarget.ESNext});
const run=Function(...Object.keys(mocks),js+';return runHookPipeline;')(...Object.values(mocks));
const invoke=(...steps)=>run(null,'chat',{stages:[{type:'git-add'}],prStages:steps.map(command=>({type:'custom',command}))},null,'config');
await invoke('gh-merge-latest -y');
assert.deepEqual(commands,[[['sh','-lc','gh-merge-latest -y'],process.cwd()]]);
assert.deepEqual(events.filter(([label])=>['stdout','stderr','finish'].includes(label)),
  [['stdout','merged #4'],['stderr','Fast-forward'],['finish','completed']]);
await assert.rejects(invoke('fail','unreachable'),/exit 1/);
assert.equal(commands.length,2);

await assert.rejects(run(null,'chat',{child_folder:'.',build_command:'fail',prStages:[{type:'build'}]},null,'config',undefined,process.cwd()),/exit 1/);
assert.equal(reports.length,1);
assert.ok(reports[0].includes(pr) && reports[0].includes('merged #4') && reports[0].includes('Fast-forward'));
