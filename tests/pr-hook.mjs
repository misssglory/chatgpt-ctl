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
  git(project,'init','-q','-b','main');
  git(project,'remote','add','origin',remote);
  const commit=async text=>{
    await writeFile(path.join(project,'source'),text);
    git(project,'add','source');
    git(project,'-c','user.name=test','-c','user.email=test@example.com','commit','-qm',text);
    return git(project,'rev-parse','HEAD');
  };
  const base=await commit('base');
  git(project,'checkout','-qb','feature');
  const sha=await commit('verified');
  git(project,'update-ref','refs/pull/5/head',sha);
  git(project,'checkout','-q','main');
  await writeFile(path.join(project,'.local-settings'),'preserve');
  for(const scenario of ['fail','changed','fork','dirty','cancel','other','syncFailure','success','resetFailure']){
    let post=false,built=false,merged=false,draft=true,cancelled=false,synced=false;
    const branch=scenario==='other'?'work':'main';
    if(branch==='work')git(project,'checkout','-qb','work');
    if(scenario==='dirty')await writeFile(path.join(project,'source'),'local changes');
    const run=async (args,cwd,restoring)=>{
      assert.equal(cwd,project);
      if(cancelled&&!restoring)throw new Error('cancelled');
      if(args[0]==='git'){
        const local=args.slice(1);
        if(local[0]==='fetch'&&local[1]==='--no-tags'){
          assert.equal(local[2],'origin');
          local[2]=project;
        }else if(['pull','fetch'].includes(local[0])){
          assert.ok(merged);
          assert.deepEqual(local,branch==='main'?['pull','--ff-only','--no-rebase','origin','main']:['fetch','origin','main']);
          if(scenario==='syncFailure')throw new Error('pull failed');
          if(scenario==='resetFailure')git(project,'merge','--ff-only',sha);
          synced=true;
          return '';
        }
        return git(cwd,...local);
      }
      if(args[2]==='view'){
        assert.equal(args[3],pr);
        return JSON.stringify({state:merged?'MERGED':'OPEN',baseRefName:'main',isDraft:draft,isCrossRepository:scenario==='fork',
          headRefOid:built&&scenario==='changed'?'a'.repeat(40):sha});
      }
      assert.equal(built,true);
      assert.equal(git(project,'branch','--show-current'),branch);
      if(args[2]==='ready'){
        assert.deepEqual(args,['gh','pr','ready',pr]);
        draft=false;
        return '';
      }
      assert.equal(draft,false);
      assert.deepEqual(args,['gh','pr','merge','5','--repo','example/project','--match-head-commit',sha,'--squash','--delete-branch']);
      merged=true;
      return '';
    };
    const attempt=buildAndMerge(pr,project,run,()=>{},async dir=>{
      assert.equal(dir,project);
      assert.equal(git(dir,'rev-parse','HEAD'),sha);
      assert.equal(await readFile(path.join(dir,'source'),'utf8'),'verified');
      assert.equal(await readFile(path.join(dir,'.local-settings'),'utf8'),'preserve');
      if(scenario==='fail')throw new Error('compiler error');
      if(scenario==='cancel'){cancelled=true;throw new Error('cancelled');}
      built=true;
    },undefined,scenario==='other'?undefined:async dir=>{
      assert.equal(dir,project);
      assert.ok(merged && synced);
      post=true;
      if(scenario==='resetFailure')throw new Error('hydra-zellij reset exited 1');
    });
    const success=['success','other'].includes(scenario);
    if(scenario==='resetFailure'){
      await assert.rejects(attempt,/merged, but post-merge command failed: .*hydra-zellij reset/);
      assert.ok(merged && synced && post);
      assert.equal(git(project,'branch','--show-current'),'main');
      assert.equal(git(project,'rev-parse','main'),sha);
      assert.equal(await readFile(path.join(project,'source'),'utf8'),'verified');
      continue;
    }
    if(success)await attempt;
    else await assert.rejects(attempt, {syncFailure:/main sync failed/,fail:/compiler error/,changed:/changed during build/,fork:/configured repository/,dirty:/stash/,cancel:/cancelled/}[scenario]);
    assert.equal(post,scenario==='success');
    assert.equal(merged,success || scenario==='syncFailure');
    assert.equal(synced,success);
    assert.equal(draft,!merged);
    assert.equal(git(project,'branch','--show-current'),branch);
    assert.equal(git(project,'rev-parse','HEAD'),base);
    if(scenario==='dirty'){
      assert.equal(await readFile(path.join(project,'source'),'utf8'),'local changes');
      await writeFile(path.join(project,'source'),'base');
    }
    if(branch==='work')git(project,'checkout','-q','main');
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
