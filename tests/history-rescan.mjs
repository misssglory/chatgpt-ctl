import assert from 'node:assert/strict';
import { scanHistoryWindows, historyWindowIds } from '../src/history-rescan.mjs';
// 600 overlapping windows, no artificial iteration limit. Simulate a loader
// that takes 12 seconds at the first page boundary before prepending history.
let top=39000, height=39100, clock=0;
const all=new Set();
const keys=()=>{const i=Math.floor(top/65);return [`q${i+100}`,`q${i+101}`];};
// Separate long traversal and delayed loading to keep overlap deterministic.
const result=await scanHistoryWindows({
 sample:async()=>({valid:true,top,height,viewport:100,head:top===0,loading:false,gap:top,keys:keys(),kind:'fixture'}),
 capture:async()=>keys(), accept:async()=>keys().forEach(x=>all.add(x)),
 move:async x=>{top=x}, wait:async ms=>{clock+=ms}, now:()=>clock, headMs:1000,stallMs:90000
});
assert(result.steps>180); assert.equal(all.size,602); assert.equal(top,0);
let t=0, loaded=false, pos=0, observed=[];
const delayed=await scanHistoryWindows({
 sample:async()=>{if(t>=12000&&!loaded){loaded=true;pos=65;}return {valid:true,top:pos,height:loaded?165:100,viewport:100,head:loaded&&pos===0,loading:!loaded,gap:loaded?0:500,keys:loaded?(pos?['q1','q2']:['q0','q1']):['q2'],kind:'fixture'};},
 capture:async()=>loaded?(pos?['q1','q2']:['q0','q1']):['q2'],accept:async()=>observed.push(loaded?pos?'middle':'genesis':'tail'),
 move:async x=>{pos=x},wait:async ms=>{t+=ms},now:()=>t,headMs:2000,stallMs:90000
});
assert(t>=14000); assert.deepEqual(observed,['tail','middle','genesis']);assert.equal(delayed.count,3);
let time=0;
await assert.rejects(scanHistoryWindows({sample:async()=>({valid:true,top:0,height:100,viewport:100,head:false,loading:true,gap:1000,keys:['q2'],kind:'fixture'}),capture:async()=>['q2'],move:async()=>{},wait:async ms=>{time+=ms},now:()=>time,stallMs:3000}),/history stalled/);
let gapTop=130,gapClock=0;
await assert.rejects(scanHistoryWindows({sample:async()=>({valid:true,top:gapTop,height:230,viewport:100,head:gapTop===0,loading:false,gap:gapTop,keys:[gapTop===130?'tail':'unrelated'],kind:'fixture'}),capture:async()=>[gapTop===130?'tail':'unrelated'],move:async x=>{gapTop=x},wait:async ms=>{gapClock+=ms},now:()=>gapClock,stallMs:5000}),/virtual history/);
console.log('600-step history traversal, delayed prepend, stalled loader and disconnected-window regressions passed');

assert.deepEqual(historyWindowIds([{id:'q0',role:'user'},{id:'a0',role:'assistant',questionId:'q0'},{id:'a1',role:'assistant',questionId:'q1'}]),['q0','a0','q1','a1']);
let mountTime=0,mountTop=130,moves=0;
const remount=await scanHistoryWindows({
 sample:async()=>({valid:true,top:mountTop,height:230,viewport:100,head:mountTop===0,loading:false,gap:mountTop,covered:mountTop!==65||mountTime>=6000,keys:mountTop===0?['a','b']:mountTop===65?['b','c']:['c','d'],kind:'fixture'}),
 capture:async()=>mountTop===0?['a','b']:mountTop===65?['b','c']:['c','d'],
 move:async x=>{if(moves===1)assert(mountTime>=6000);moves++;mountTop=x;},wait:async ms=>{mountTime+=ms},now:()=>mountTime,headMs:1000,stallMs:15000
});
assert.equal(remount.count,4);assert.equal(moves,2);
console.log('Native parent ordering and delayed virtual remount tests passed');
