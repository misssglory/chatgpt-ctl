import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../src/browser-code-runner.mjs',import.meta.url),'utf8');
const start=source.indexOf('  const isJsonFile='),end=source.indexOf('  const rememberJsonFiles=',start);
assert.ok(start>=0&&end>start);
const owner='11111111-2222-4333-8444-555555555555';
function fixture({draft=true,labels=['payload.json','Remove payload.json'],known=true}={}){
  const root={getAttribute:key=>!draft&&key==='data-message-id'?owner:null,parentElement:null};
  const card={parentElement:root,getAttribute:()=>null,getClientRects:()=>[{}],matches:()=>false,querySelector:()=>null,
    closest:sel=>sel.includes('composer-attachment')&&known?card:null,querySelectorAll:()=>controls};
  const makeControls=labels=>labels.map(label=>({parentElement:card,textContent:label,
    getAttribute:key=>key==='aria-label'?label:null,
    matches:sel=>sel.includes('Remove ') ? label.startsWith('Remove '):sel.includes('button'),
    closest:sel=>sel.includes('local-ui')?null:sel.includes('composer-attachment')?(known?card:null):sel.includes('button')?controls.find(c=>c.getAttribute('aria-label')===label):null}));
  let controls=makeControls(labels);
  const document={querySelectorAll:()=>controls};
  const scope={contains:el=>draft&&el===card};
  const api=new Function('location','document','draftScope','words','lines','theme',source.slice(start,end)+'\nreturn {jsonCardOf,collectJsonCards,uniqueJsonDraft,jsonCounts,validPastedJson,captureJsonPaste,resolvePendingJsonPaste,jsonStats,regularStats,draftFileBytes,jsonContentFormat,rememberFilePreview};')({href:'https://chatgpt.com/c/test'},document,()=>scope,text=>(text.match(/\S+/g)||[]).length,text=>text.split('\n').length,{drive_share_enabled:false});
  return {api,get controls(){return controls;},setLabels(labels){controls=makeControls(labels);}};
}
const normal=fixture();
assert.equal(normal.api.collectJsonCards().length,1,'remove and open buttons represent one file');
assert.equal(normal.api.jsonCardOf(normal.controls[1]).label,'payload.json');
assert.equal(normal.api.uniqueJsonDraft('payload.json'),true);
const onlyRemove=fixture({labels:['Remove payload.json']});
assert.equal(onlyRemove.api.collectJsonCards().length,1,'remove-only native card still recognized');
const multi=fixture({labels:['a.json','b.json']});
assert.equal(multi.api.collectJsonCards().length,0,'ambiguous parent must not be decorated');
const sent=fixture({draft:false,labels:['Open preview of payload.json']});
assert.equal(sent.api.collectJsonCards()[0].messageId,owner);
assert.equal(sent.api.collectJsonCards()[0].label,'payload.json');
const stats=normal.api.jsonCounts('{"hello": "world"}\n');
assert.equal(stats.preview,'{"hello": "world"}\n');
assert.equal(stats.characters,19);
assert.equal(normal.api.jsonCounts('x'.repeat(5000)).preview.length,4096);
assert.match(source,/className='ctl-attachment-command';body.textContent=preview/);
assert.match(source,/jsonRemove\(target.closest\('button'\)\)/);
console.log('JSON attachment identity and raw-preview regression tests passed');

const pastedLabel='Pasted text(20270102-125136).txt';
const clipboard='{"items":['+Array(5000).fill('1').join(',')+']}';
const paste=fixture({labels:[]});
paste.api.captureJsonPaste(clipboard);
paste.setLabels([pastedLabel,'Remove '+pastedLabel]);
assert.equal(paste.api.collectJsonCards().length,0,'unverified text is not considered JSON');
paste.api.resolvePendingJsonPaste();
assert.equal(paste.api.collectJsonCards()[0].label,pastedLabel);
assert.equal(paste.api.jsonStats.get('draft|'+pastedLabel).preview,clipboard.slice(0,4096));
const plain=fixture({labels:[]});
plain.api.captureJsonPaste('ordinary large text '.repeat(500));
plain.setLabels([pastedLabel]);
plain.api.resolvePendingJsonPaste();
assert.equal(plain.api.collectJsonCards().length,0);
const existing=fixture({labels:[pastedLabel]});
existing.api.captureJsonPaste(clipboard);
existing.api.resolvePendingJsonPaste();
assert.equal(existing.api.collectJsonCards().length,0,'never associate clipboard text with pre-existing card');
const ambiguous=fixture({labels:[]});
ambiguous.api.captureJsonPaste(clipboard);
ambiguous.api.captureJsonPaste('{"other":true}');
ambiguous.setLabels([pastedLabel]);
ambiguous.api.resolvePendingJsonPaste();
assert.equal(ambiguous.api.collectJsonCards().length,0,'two unresolved pastes are ambiguous');
assert.equal(paste.api.validPastedJson('{"bad":}'),false);
assert.equal(paste.api.validPastedJson('[1,2,3]'),true);
assert.equal(paste.api.validPastedJson('123'),false);
assert.equal(paste.api.validPastedJson('{"text":"'+ 'x'.repeat(8*1024*1024)+'"}'),false);
assert.match(source,/\.monaco-editor,\.overflow-guard,\.view-lines,\.inputarea\) \{outline:none!important;box-shadow:none!important;border-color:transparent!important/);
console.log('Pasted JSON recognition and command focus-ring rule passed');

assert.ok(plain.api.draftFileBytes.get(pastedLabel),'plain pasted file is captured for excerpts and Drive without JSON classification');
const ordinary=fixture({labels:['report.txt','Remove report.txt']});
assert.equal(ordinary.api.collectJsonCards().length,0);
assert.equal(ordinary.api.collectJsonCards(true,true)[0].label,'report.txt');
const excerptStart=source.indexOf('  const decodeFileExcerpt='),excerptEnd=source.indexOf('  const draftFileFor=',excerptStart);
const decode=new Function(source.slice(excerptStart,excerptEnd)+'\nreturn decodeFileExcerpt;')();
const utf8=new TextEncoder().encode('aéz');
assert.equal(decode(utf8.slice(0,2),'head',true),'a');
assert.equal(decode(utf8.slice(2),'tail',true),'z');
assert.throws(()=>decode(new Uint8Array([0,1,2]),'head',false),/Binary file/);
console.log('regular file identity and UTF-8 excerpt boundaries passed');

const ndjson='{"schema":"hydra_pool_page_diagnostic_v1","exported_rows":4}\n'+[1,2,3,4].map(row_number=>JSON.stringify({row_number,row:{pool:'sample',swap_fee_stats:{86400:{gross_fee_usd:0}}}})).join('\n');
const pastedSequence=fixture({labels:[]});
pastedSequence.api.captureJsonPaste(ndjson);
pastedSequence.setLabels([pastedLabel,'Remove '+pastedLabel]);
pastedSequence.api.resolvePendingJsonPaste();
assert.equal(pastedSequence.api.collectJsonCards().length,1,'newline-separated objects are recognized as pasted JSONL');
assert.equal(pastedSequence.api.jsonContentFormat(ndjson),'jsonl');
assert.equal(pastedSequence.api.jsonStats.get('draft|'+pastedLabel).preview,ndjson);
assert.equal(fixture({labels:['records.jsonl','Remove records.jsonl']}).api.collectJsonCards().length,1);
assert.equal(fixture({labels:['records.ndjson','Remove records.ndjson']}).api.collectJsonCards().length,1);
assert.equal(pastedSequence.api.validPastedJson('{"a":1}\ninvalid text'),false);
assert.match(source,/openJsonInspector\(file,!!probe\)/);
assert.match(source,/projection\.insertText\?\?projection\.text/);
console.log('NDJSON native attachment detection and inspector dispatch passed');

assert.equal(plain.api.regularStats.get('draft|'+pastedLabel).preview,'ordinary large text '.repeat(500).slice(0,4096));
const remount=fixture({draft:false,labels:['Open preview of '+pastedLabel]});
const first=remount.api.collectJsonCards(true,true)[0];
remount.api.rememberFilePreview(first,remount.api.jsonCounts(ndjson),true);
remount.setLabels(['Open preview of '+pastedLabel]);
assert.equal(remount.api.collectJsonCards()[0].label,pastedLabel,'JSON identity survives replacing native control');
assert.match(source,/\[data-ctl-file-card\]\{[^}]*width:180px!important;[^}]*height:110px!important/);
assert.match(source,/\[data-ctl-regular-attachment\]\{border:1px solid #777777/);
console.log('unified file metadata and sent remount regression passed');

assert.match(source,/const sentFileBytes=new Map\(\)/);
assert.match(source,/rememberSentBytes\(matches\[0\],entry.local\)/);
assert.match(source,/mode:'metadata',includeMetadata:true/);
assert.match(source,/event.key==='Escape'&&!outputMenuBusy/);
assert.match(source,/\[data-ctl-file-primary\]\{visibility:visible!important;opacity:0!important/);
console.log('captured-file retention, metadata and overlay layering source regressions passed');
