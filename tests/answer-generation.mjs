import assert from 'node:assert/strict';
import {generationEvidence, generationTransition, idleGenerationSample, GENERATION_SCHEMA} from '../src/answer-generation.mjs';

const user = id => ({id, role:'user'});
const assistant = (id,questionId) => ({id,role:'assistant',questionId});
const chat = (isStreaming, messages, tailMounted=true) => ({isStreaming,messages,tailMounted});
const active = {question_id:'q1',assistant_id:'a1',started_at:'2026-12-27T00:00:00Z'};

let evidence = generationEvidence(chat(true,[user('q1')]));
assert.deepEqual(evidence,{streaming:true,tail:true,questionId:'q1',assistantId:null});
assert.equal(generationTransition(null,evidence),'start');
assert.equal(generationTransition(active,evidence),'continue');

// Tab closure, watcher restart or offscreen history cannot conclude a run.
assert.equal(generationTransition(active,generationEvidence(chat(false,[],false)),true),'none');
assert.equal(generationTransition(active,generationEvidence(chat(true,[user('old')],false))),'continue');
assert.equal(generationTransition(active,generationEvidence(chat(true,[user('q1'),assistant('a1','q1')]))),'continue');

// The true end requires repeated idle observations with an attributable tail.
evidence=generationEvidence(chat(false,[user('q1'),assistant('a1','q1')]));
const first=idleGenerationSample(null,'chat',evidence,'t1');
assert.equal(first.count,1);
assert.equal(generationTransition(active,evidence,false),'none');
const second=idleGenerationSample(first,'chat',evidence,'t2');
assert.equal(second.count,2);
assert.equal(second.firstAt,'t1');
assert.equal(generationTransition(active,evidence,true),'finish');
assert.equal(idleGenerationSample(second,'chat',generationEvidence(chat(true,[])),'t3'),null);
assert.equal(idleGenerationSample(second,'other-chat',evidence,'t3').count,1);

// A different user question while unobserved is not a fabricated completion.
assert.equal(generationTransition(active,generationEvidence(chat(false,[user('q2'),assistant('a2','q2')])),true),'unobserved');
assert.equal(generationTransition(active,generationEvidence(chat(true,[user('q2')]))),'replace');
assert.equal(generationTransition(active,generationEvidence(chat(false,[assistant('a1','q1')])),true),'finish');
assert.equal(generationTransition({question_id:null,assistant_id:null},evidence,true),'unobserved');
assert.equal(generationEvidence(chat(true,[user('q1'),assistant('a1','q1'),user('q2')])).assistantId,null);
assert.equal(generationTransition(null,evidence,true),'none');
assert.match(GENERATION_SCHEMA,/WHERE status='running'/);
console.log('answer generation lifecycle, tab absence, tail reconciliation and per-question identity passed');
