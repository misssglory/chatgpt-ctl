import assert from 'node:assert/strict';
import {PersistentShell} from '../src/persistent-shell.mjs';
const shell=new PersistentShell(process.cwd());
try {
 await shell.ready;
 const a=shell.run("sleep .1; export TEST_SESSION_VAR='test'; cd /tmp; my_fn(){ printf 'function'; }");
 const b=shell.run('printf "%s:%s:" "$TEST_SESSION_VAR" "$PWD"; my_fn; printf error >&2; false');
 const c=shell.run('echo "$TEST_SESSION_VAR"');
 assert.equal((await a).code,0);
 const result=await b;assert.equal(result.stdout.toString(),'test:/tmp:function');assert.equal(result.stderr.toString(),'error');assert.equal(result.code,1);
 assert.equal((await c).stdout.toString(),'test\n');
 assert.equal(shell.pending,0);
 console.log('Persistent Bash environment, FIFO, stdout/stderr and exit status passed');
} finally {shell.close();}

const interrupted=new PersistentShell(process.cwd());
try {
 await interrupted.ready;
 const controller=new AbortController();
 const task=interrupted.run("printf partial; sleep 60",controller.signal);
 await new Promise(resolve=>setTimeout(resolve,300));
 controller.abort();interrupted.close();
 const result=await task;
 assert.equal(result.code,137);assert.equal(result.stdout.toString(),'partial');assert.equal(interrupted.alive,false);
 console.log('Interrupted persistent shell retains partial output');
} finally {interrupted.close();}
