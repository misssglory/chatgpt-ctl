import assert from 'node:assert/strict';
import {waitForShellHook} from '../src/shell-hook-gate.mjs';
import {PersistentShell} from '../src/persistent-shell.mjs';
const shell=new PersistentShell(process.cwd());
try {
 await shell.ready;
 let reason='hook running', ticks=0, executed=[];
 const check=async()=>reason;
 const pause=async()=>{ticks++; if(ticks===1)reason='awaiting corrective answer'; if(ticks===2)reason='corrective hook running'; if(ticks===3)reason=null;};
 let tail=Promise.resolve();
 const enqueue=(source)=>{const task=tail.then(async()=>{await waitForShellHook({check,valid:()=>shell.alive,pause});executed.push(source);return shell.run(source);});tail=task.catch(()=>{});return task;};
 const first=enqueue('export CTL_GATE_TEST=ready');const second=enqueue('printf "%s" "$CTL_GATE_TEST"');
 assert.equal((await first).code,0);assert.equal((await second).stdout.toString(),'ready');assert.equal(ticks,3);assert.equal(executed.length,2);
 const abort=new AbortController();await assert.rejects(waitForShellHook({check:async()=> 'hook running',valid:()=>true,signal:abort.signal,pause:async()=>abort.abort()}),/cancelled/);
 await assert.rejects(waitForShellHook({check:async()=>null,valid:()=>false}),/changed/);
 console.log('shell hook gate: FIFO, corrective hook wait, cancellation and target validation passed');
} finally {shell.close();}
