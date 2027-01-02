import assert from 'node:assert/strict';
import {parseJsonTree,projectJsonTree,jsonFoldSet,jsonTextFormat} from '../src/json-tree.mjs';
const source='{"a":{"x":9007199254740993123,"y":"é"},"a":[1,2],"empty":{},"flag":true}';
const tree=parseJsonTree(source);
assert.equal(tree.bytes,new TextEncoder().encode(source).length);
assert.equal(tree.root.children.length,4);
const full=projectJsonTree(tree);
assert.match(full.text,/9007199254740993123/);
assert.equal((full.text.match(/"a":/g)||[]).length,2);
assert.equal(full.bytes,new TextEncoder().encode(full.text).length);
assert.equal(full.lines,full.text.split('\n').length);
const folded=projectJsonTree(tree,jsonFoldSet(tree,1));
assert.equal(folded.rows.filter(r=>r.collapsed).length,2);
assert.match(folded.text,/\[collapsed object: \d+ bytes, 2 entries\]/);
assert.match(folded.text,/\[collapsed array: \d+ bytes, 2 entries\]/);
assert.ok(folded.bytes!==full.bytes);
assert.equal(JSON.parse(folded.text).flag,true);
assert.equal(projectJsonTree(tree,new Set()).text,full.text);
assert.equal(tree.root.children[0].node.bytes,new TextEncoder().encode('{"x":9007199254740993123,"y":"é"}').length);
assert.throws(()=>parseJsonTree('{"invalid":}'));
assert.throws(()=>parseJsonTree('['.repeat(182)+'0'+']'.repeat(182)),/complexity/);
assert.equal(projectJsonTree(parseJsonTree('null')).text,'null');
console.log('JSON tree projection tests passed');

const jsonl=[
  '{"schema":"hydra_pool_page_diagnostic_v1","exported_rows":4}',
  '{"row_number":1,"row":{"pool":"a","value":9007199254740993123,"fee":{"gross":0}}}',
  '{"row_number":2,"row":{"pool":"b","fee":{"gross":0}}}',
  '{"row_number":3,"row":{"pool":"c","fee":{"gross":0}}}',
  '{"row_number":4,"row":{"pool":"d","fee":{"gross":0}}}',
].join('\r\n')+'\r\n';
assert.equal(jsonTextFormat(jsonl,true),'jsonl');
const sequence=parseJsonTree(jsonl);
assert.equal(sequence.format,'jsonl');
assert.equal(sequence.recordCount,5);
assert.equal(sequence.root.children.length,5);
assert.equal(sequence.bytes,new TextEncoder().encode(jsonl).length);
const expanded=projectJsonTree(sequence);
assert.equal(JSON.parse(expanded.text).length,5);
assert.equal(expanded.insertText.split('\n').length,5);
assert.match(expanded.insertText,/9007199254740993123/);
assert.equal(expanded.bytes,new TextEncoder().encode(expanded.insertText).length);
assert.equal(expanded.lines,5);
assert.equal(expanded.rows.filter(row=>row.kind==='jsonl').length,1);
const record=sequence.root.children[1].node;
const nested=record.children.find(child=>child.key==='"row"').node;
const collapsed=projectJsonTree(sequence,new Set([nested.id]));
const parsedRecords=collapsed.insertText.split('\n').map(line=>JSON.parse(line));
assert.equal(parsedRecords.length,5);
assert.match(parsedRecords[1].row,/\[collapsed object:/);
assert.equal(parsedRecords[2].row.pool,'b');
assert.equal(projectJsonTree(sequence,new Set()).insertText,expanded.insertText);
assert.equal(jsonTextFormat('{"valid":true}\nnot JSON',true),null);
assert.throws(()=>parseJsonTree('{"valid":true}\nnot JSON'));
assert.equal(jsonTextFormat('1\n2\n3',true),null);
assert.equal(jsonTextFormat('1\n2\n3',false),'jsonl');
assert.equal(parseJsonTree('{"a":1}',{lineDelimited:true}).format,'jsonl');
assert.equal(projectJsonTree(parseJsonTree('{"a":1}',{lineDelimited:true})).insertText,'{"a":1}');
assert.equal(parseJsonTree('{"a":1,\n"b":2}').format,'json');
console.log('JSONL record folding, histogram sizes, and newline-preserving export passed');
