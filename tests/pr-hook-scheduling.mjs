import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prTurnEligibility,selectOpenPr} from '../src/pr-hook.mjs';

const q='question', a='assistant';
const idle={tail:true,streaming:false,questionId:q,assistantId:a};
const streaming={...idle,streaming:true,assistantId:null};
let state=prTurnEligibility(undefined,idle,true);
assert.equal(state.assistantId,null,'opening a historical completed answer never arms PRs');
state=prTurnEligibility(undefined,streaming,false);
assert.equal(state.live,true);
state=prTurnEligibility(state,idle,true);
assert.equal(state.assistantId,a,'live generation before hydration baseline is eligible');
state=prTurnEligibility(state,idle,true);
assert.equal(state.assistantId,a,'late status and late link remain eligible without ZIP timers');
assert.equal(prTurnEligibility(state,{...idle,tail:false},true),state,'unmounted history cannot change the pending turn');
state=prTurnEligibility(state,{...idle,questionId:'new-question',assistantId:null},false);
assert.equal(state.assistantId,null,'a newer verified question supersedes pending detection');
assert.equal(prTurnEligibility(undefined,idle,true,true).assistantId,a,'new completion in initialized chat is eligible');
assert.equal(prTurnEligibility(undefined,{...idle,tail:false},true,true),undefined);
assert.equal(prTurnEligibility(undefined,{...idle,assistantId:'ABC'},true,true).assistantId,'abc');
const pr=n=>'https://github.com/example/project/pull/'+n;
assert.deepEqual(selectOpenPr([{url:pr(34),state:'UNKNOWN'}]),{reason:'Waiting for GitHub PR status verification'});
assert.deepEqual(selectOpenPr([{url:pr(34),state:'OPEN'}]),{url:pr(34)});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'MERGED'},{url:pr(34),state:'OPEN'}]),{url:pr(34)});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'UNKNOWN'},{url:pr(34),state:'OPEN'}]),{reason:'Waiting for GitHub PR status verification'});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'OPEN'},{url:pr(34),state:'OPEN'}]),{reason:'Multiple unclaimed open PRs; select a PR manually'});
assert.deepEqual(selectOpenPr([{url:pr(33),state:'CLOSED'}]),{reason:'No unclaimed open PR'});

// Exercise the actual browser Play policy, including when a ZIP is running.
const header=readFileSync(new URL('../src/browser-hook-header.mjs',import.meta.url),'utf8');
const start=header.indexOf('    const playPr=linked;');
const end=header.indexOf("    runButton.addEventListener('click'",start);
assert.ok(start>=0&&end>start);
const play=new Function('snapshot','linked','pending','g','runButton',header.slice(start,end)+'\nreturn {disabled:runButton.disabled,title:runButton.title,url:playPr?.url};');
const test=(state,extra={})=>{
  const linked={url:pr(34),state};
  return play({configured:true,pr_enabled:true,...extra},linked,false,{__chatgptCtlRunHook(){}},{});
};
assert.equal(test('UNKNOWN').disabled,false);
assert.equal(test('OPEN').disabled,false);
assert.equal(test('MERGED').disabled,true);
assert.equal(test('CLOSED').disabled,true);
assert.equal(test('UNKNOWN',{pr_enabled:false}).disabled,true);
assert.equal(test('UNKNOWN').url,pr(34));
assert.match(test('UNKNOWN').title,/Verify and run/);

const index=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const automatic=index.slice(index.indexOf('  async function pollPullRequest('),index.indexOf('  const runningHooks = new Map<string, RunningHook>();'));
assert.ok(!automatic.includes('pendingHookMessages'));
assert.ok(automatic.indexOf('execution=await acquireHook')<automatic.indexOf('SET claimed=true'));
assert.ok(automatic.indexOf('await refreshPrState(sql,id,pr)')<automatic.indexOf('SET claimed=true'));
assert.match(automatic,/state='OPEN' AND NOT EXISTS/);
assert.match(index,/ORDER BY m.sequence DESC, CASE WHEN p.state IN \('MERGED','CLOSED'\) THEN 1 ELSE 0 END/);
console.log('PR live eligibility, delayed status, ambiguity, Play policy and claim ordering passed');
