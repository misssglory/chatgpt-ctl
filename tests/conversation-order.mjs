import assert from 'node:assert/strict';
import { mergeConversationOrder as merge, observedConversationIds } from '../src/conversation-order.mjs';
import { continuationHandoff, lastExchange } from '../src/continuation-handoff.mjs';
const q1='q1',a1='a1',q2='q2',a2='a2',q3='q3',a3='a3';
// Older versions reused zero-based sequence numbers in every viewport. The
// apparent DB tail may therefore be the first question of the real chat.
const broken=[q3,a3,q2,a2,q1,a1];
let order=merge(broken,[q2,a2,q3,a3],{tail:true});
assert.deepEqual(order,[q1,a1,q2,a2,q3,a3]);
// Repeat polls must not change anything or renumber previously seen messages.
assert.deepEqual(merge(order,[q2,a2,q3,a3],{tail:true}),order);
// An older scroll window is not a new conversation tail.
assert.deepEqual(merge(order,[q1,a1,q2]),order);
assert.deepEqual(merge(order,[q1,a1]),order);
assert.deepEqual(merge(order,['q0','a0']),['q0','a0',...order]);
// Entire viewport may be replaced at the moment a new user turn arrives.
assert.deepEqual(merge(order,['q4'],{tail:true}),[...order,'q4']);
assert.deepEqual(merge(order,[q3,a3,'q4','a4'],{tail:true}),[...order,'q4','a4']);
// Historical scan begins at the real end and walks overlapping windows back.
let scan=merge([], [q3,a3],{tail:true});
scan=merge(scan,[a2,q3]);
scan=merge(scan,[q1,a1,q2,a2]);
assert.deepEqual(scan,order);
// Native answer-only window recovers exactly the related question UUID.
const persisted=order.map(id=>({id,role:id.startsWith('q')?'user':'assistant'}));
const linked=observedConversationIds([{id:a3,role:'assistant',questionId:q3}],persisted);
assert.deepEqual(linked,[q3,a3]);
assert.deepEqual(merge(broken,linked,{tail:true}),[q2,a2,q1,a1,q3,a3]);
assert.deepEqual(observedConversationIds([{id:a3,role:'assistant',questionId:'unknown'}],persisted),[a3]);
assert.deepEqual(observedConversationIds([{id:q3,role:'user'},{id:a3,role:'assistant',questionId:q3}],persisted),[q3,a3]);
// Handoff and canonical last-exchange lookup use the same normalized order.
const messages=order.map(id=>({id,role:id.startsWith('q')?'user':'assistant',content:id,completed:true}));
assert.equal(lastExchange(messages).question.id,q3);
const text=continuationHandoff({chatId:'test',title:'test',url:'test',messages:[],indexed:messages,nearEnd:false});
assert.match(text,/LAST USER QUESTION ===\nq3\n\n=== MODEL ANSWER ===\n\[Recorded as complete\]\na3/);
assert.equal(lastExchange([...messages,{id:'q4',role:'user'}]).answers.length,0);
console.log('conversation order regression tests passed');
