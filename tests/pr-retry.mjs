import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { pullLinks, failedPrRevision, changedPrRevision } from '../src/pr-hook.mjs';

const source=await readFile(new URL('../src/index.ts',import.meta.url),'utf8');
const js=ts.transpile(source.slice(source.indexOf('async function pollPullRequest('),
  source.indexOf('const runningHooks = new Map')), {target:ts.ScriptTarget.ESNext});
const id='test', pr='https://github.com/example/project/pull/7';
const progress={pr,status:'failed',assistant_id:'first',started_at:new Date(0).toISOString()};
const revision={headRefOid:'a'.repeat(40),isDraft:true};
const observed={...revision,state:'OPEN',checked:Date.now()};
const events=[
  ['command','gh pr view '+pr+' --json state,headRefOid,isDraft'],
  ['stdout',JSON.stringify(observed)]
].map(([label,detail])=>({label,detail,stage:'PR',run_started_at:progress.started_at}));
assert.deepEqual(failedPrRevision(progress,events),revision);
assert.equal(failedPrRevision(progress,events.slice(1)),undefined);
let runs=0;
const claims=new Set();
const mocks={
  pullLinks, failedPrRevision, changedPrRevision, normalizeUuid:()=>id,
  activeHookChats:new Set(),rescanHookQuarantine:new Set(),pagesReadingAttachmentHistory:new Set(),
  hookProgressByChat:new Map([[id,progress]]),hookTraceByChat:new Map([[id,events]]),
  pendingHookMessages:new Map(),prObservations:new Map([[id+pr,observed]]),
  sql:async (query,key,chat,message,url)=>{
    assert.match(query.join('?'),/retry_key IS DISTINCT FROM/);
    assert.deepEqual([chat,message,url],[id,'first',pr]);
    if(claims.has(key)) return [];
    claims.add(key);
    return [{url}];
  },
  createHookExecution:()=>({controller:new AbortController(),finish(){}}),
  runningHooks:new Map(),answerSounds:{transition(){}},startHookProgress(){},
  runLinkedPr:async()=>{runs++},configPath:'',refreshPrState(){},hookStateWrites:new Map()
};
const poll=Function(...Object.keys(mocks),js+';return pollPullRequest;')(...Object.values(mocks));
const check=()=>poll({url:()=>id},{id,messages:[{role:'assistant',id:'second',completed:true,
  pullLinks:[pr+'?utm_source=chatgpt.com']}]},{prStages:[{type:'build'}]});
await check();
assert.equal(runs,0);
observed.isDraft=false;
await check();
await check();
assert.equal(runs,1);
progress.revision={...revision,isDraft:false};
observed.headRefOid='b'.repeat(40);
observed.state='MERGED';
await check();
assert.equal(runs,1);
observed.state='OPEN';
await check();
assert.equal(runs,2);
