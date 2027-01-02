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
  const controls=labels.map(label=>({parentElement:card,textContent:label,
    getAttribute:key=>key==='aria-label'?label:null,
    matches:sel=>sel.includes('Remove ') ? label.startsWith('Remove '):sel.includes('button'),
    closest:sel=>sel.includes('local-ui')?null:sel.includes('composer-attachment')?(known?card:null):sel.includes('button')?controls.find(c=>c.getAttribute('aria-label')===label):null}));
  const document={querySelectorAll:()=>controls};
  const scope={contains:el=>draft&&el===card};
  const api=new Function('location','document','draftScope','words','lines',source.slice(start,end)+'\nreturn {jsonCardOf,collectJsonCards,uniqueJsonDraft,jsonCounts};')({href:'https://chatgpt.com/c/test'},document,()=>scope,text=>(text.match(/\S+/g)||[]).length,text=>text.split('\n').length);
  return {api,controls};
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
