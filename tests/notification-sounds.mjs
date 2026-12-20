import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createAnswerSounds, createSoundPlayer, normalizeSounds, soundEvents } from '../src/notification-sounds.mjs';
const calls=[], spawnCalls=[];
const play=createSoundPlayer({code_complete:{volume:.5,file:'custom.wav'},code_failed:{enabled:false}},'/tmp/config/config.toml',()=>{},(cmd,args,opts)=>{
  spawnCalls.push({cmd,args,opts});const child=new EventEmitter();child.unref=()=>{};return child;
});
play('code_complete');play('code_failed');
assert.equal(spawnCalls.length,1);assert.deepEqual(spawnCalls[0].args,['--volume=32768','--','/tmp/config/custom.wav']);
assert.throws(()=>normalizeSounds({code_complete:{volume:2}}));
assert.throws(()=>normalizeSounds({enabled:'false'}));
for(const event of soundEvents){const file=normalizeSounds().events[event].file;const b=readFileSync(file);assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,12),'WAVE');assert(b.length>1000);}
const state=createAnswerSounds(event=>calls.push(event));
state.observe('A','1',false,0);state.observe('A','1',false,1);assert.deepEqual(calls,['answer_complete']);
state.observe('A','2',true,0);state.settled('A','2',7999);assert.equal(calls.length,1);
state.transition('A','2');state.transition('A','2');state.settled('A','2',9000);assert.deepEqual(calls,['answer_complete','answer_hook_transition']);
state.observe('B','2',true,0);state.settled('B','2',8000);assert.equal(calls.at(-1),'answer_complete');
state.observe('A','3',true,0);state.discard('A');state.settled('A','3',10000);assert.equal(calls.length,3);
state.transition('B','2');assert.equal(calls.at(-1),'answer_hook_transition');
console.log('sound file headers, volume/path configuration, no duplicate events, late ZIP transition, independent chat state passed');
