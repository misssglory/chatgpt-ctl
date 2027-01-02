import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {wccOutputTranscript} from '../src/code-execution.mjs';

const transcript=wccOutputTranscript('printf hi; exit 7',' hi\n\n','error without newline',7);
assert.equal(transcript,'$ printf hi; exit 7\n\n[stdout]\n hi\n\n\n[stderr]\nerror without newline\n\nexit [7]\n');
assert.equal(wccOutputTranscript('true','','',0),'$ true\n\n[stdout]\n\n[stderr]\n\nexit [0]\n');
assert.equal(wccOutputTranscript('cmd\n','out','err',1,false,true),'$ cmd\n\n[stdout]\nout\n\n[stderr]\nerr\n[output truncated by capture limit]\n\nexit [1]\n');
assert.ok(wccOutputTranscript('echo hi','\x1b[31mred\x1b[0m\r\n','',0).includes('\x1b[31mred\x1b[0m\r\n'));

// Exercise the actual self-contained browser menu with minimal DOM/bridge doubles.
const browserSource=readFileSync(new URL('../src/browser-code-runner.mjs',import.meta.url),'utf8');
const statsStart=browserSource.indexOf('  const outputStatsCache=');
const statsEnd=browserSource.indexOf('  const outputFence=',statsStart);
const menuStart=browserSource.indexOf('  let outputMenu=null,outputMenuRevision=0,outputMenuBusy=false;');
const menuEnd=browserSource.indexOf("  window.addEventListener('contextmenu'",menuStart);
assert.ok(statsStart>=0&&statsEnd>statsStart&&menuStart>=0&&menuEnd>menuStart);
const installMenu=new Function('w','document','location','navigator','insertExactOutput','innerWidth','innerHeight',
  browserSource.slice(statsStart,statsEnd)+browserSource.slice(menuStart,menuEnd)+
  '\nreturn {showOutputMenu,hideOutputMenu};');
const createElement=()=>({
  children:[],dataset:{},style:{},hidden:false,textContent:'',disabled:false,
  setAttribute(){},append(...nodes){this.children.push(...nodes);},
  replaceChildren(){this.children=[];},
  getBoundingClientRect(){return {width:330,height:300};},
  addEventListener(name,fn){this[name]=fn;},
});
const document={body:createElement(),createElement};
const location={href:'https://chatgpt.com/c/first'};
const statsCalls=[],readCalls=[],insertions=[],copies=[];
let delayedRead=null;
const streams={stdout:'hello\n',stderr:'stderr text',wcc:transcript,output:'old combined report'};
const w={
  async __chatgptCtlCodeOutputStats(id,stream){statsCalls.push([id,stream]);return stream==='stdout'?{characters:6,words:1,lines:2}:{characters:11,words:2,lines:1};},
  async __chatgptCtlReadCodeOutputExact(id,stream){readCalls.push([id,stream]);return delayedRead?await delayedRead:streams[stream];},
};
const navigator={clipboard:{async writeText(value){copies.push(value);}}};
const {showOutputMenu,hideOutputMenu}=installMenu(w,document,location,navigator,(...args)=>insertions.push(args),1000,800);
const event={clientX:10,clientY:20,preventDefault(){},stopPropagation(){}};
const run={runId:'run_test',stdout:{bytes:6},stderr:{bytes:11}};
const open=(stream='stdout')=>{showOutputMenu(event,{run,stream});return document.body.children[0];};
const click=(menu,label)=>{const button=menu.children.find(b=>b.textContent===label);assert.ok(button,label);return button.click(event);};
let menu=open();
await new Promise(resolve=>setTimeout(resolve,0));
assert.deepEqual(statsCalls,[['run_test','stdout'],['run_test','stderr']]);
assert.deepEqual(menu.children[0].children.map(x=>x.textContent),['stdout [6C 1W 2L]','stderr [11C 2W 1L]']);
await click(menu,'Insert raw stdout');
assert.deepEqual(insertions.pop(),['hello\n','']);
menu=open('stderr');
await click(menu,'Insert raw stdout');
assert.deepEqual(readCalls.at(-1),['run_test','stdout']);
assert.deepEqual(insertions.pop(),['hello\n','']);
menu=open();
await click(menu,'Insert raw stderr');
assert.deepEqual(insertions.pop(),['stderr text','']);
menu=open();
await click(menu,'Insert WCC output (full run)');
assert.deepEqual(readCalls.at(-1),['run_test','wcc']);
assert.deepEqual(insertions.pop(),[transcript,'']);
menu=open('output');
await click(menu,'Copy exact output');
assert.equal(copies.pop(),'old combined report');
menu=open('stderr');
await click(menu,'Insert attachment as SQL');
assert.deepEqual(insertions.pop(),['stderr text','sql']);
assert.equal(statsCalls.length,2,'counts are cached per run and stream');
let release;
delayedRead=new Promise(resolve=>{release=resolve;});
menu=open();
const pending=click(menu,'Insert raw stdout');
location.href='https://chatgpt.com/c/other';
release('must not insert into another chat');
await pending;
assert.equal(insertions.length,0);
hideOutputMenu();
location.href='https://chatgpt.com/c/first';
delayedRead=null;
w.__chatgptCtlShareCodeOutput=async(id,channel)=>({name:id+'-'+channel+'.txt',url:'https://drive.google.com/file/d/test/view'});
menu=open('stderr');
await click(menu,'Copy Google Drive link');
assert.equal(copies.pop(),'https://drive.google.com/file/d/test/view');
menu=open('output');
await click(menu,'Insert Google Drive link');
assert.deepEqual(insertions.pop(),['run_test-output.txt: https://drive.google.com/file/d/test/view','']);
assert.match(browserSource,/const sent=sentAttachment\(event\.target\)/);
assert.match(browserSource,/if\(info\)showOutputMenu\(event,info\);else showSentFileMenu\(event,general\|\|sent\)/);
console.log('output attachment context menu regression tests passed');
