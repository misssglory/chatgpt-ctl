import assert from 'node:assert/strict';
import { observePullRequest } from '../src/pr-hook.mjs';

const row = (number, state='OPEN') => ({number, state, url:'https://github.com/example/project/pull/'+number});
assert.deepEqual(observePullRequest(undefined, []), {cursor:0});
assert.deepEqual(observePullRequest(undefined, [row(3)]), {cursor:3});
assert.deepEqual(observePullRequest(3, [row(4)]), {cursor:4,pr:row(4).url});
assert.deepEqual(observePullRequest(4, [row(4)]), {cursor:4});
assert.deepEqual(observePullRequest(4, [row(3)]), {cursor:4});
assert.deepEqual(observePullRequest(4, [row(5,'MERGED')]), {cursor:5});
assert.throws(()=>observePullRequest(5, [{}]));

// Exercise the actual pipeline without invoking GitHub, Git, or a shell.
import ts from 'typescript';
import path from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
const pipeline = source.slice(source.indexOf('async function runHookPipeline('),
  source.indexOf('async function waitForHookDownloadReady('));
const commands = [], events = [];
const mocks = {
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
