import {spawn} from 'node:child_process';
import {mkdtemp, writeFile, readFile, rm, open} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
const quote = s => "'"+s.replaceAll("'", "'\\''")+"'";
export class PersistentShell {
  constructor(cwd,nix=false){
    this.cwd=cwd;this.nix=nix;this.alive=true;this.initialized=false;this.pending=0;this.tail=Promise.resolve();this.buffer='';
    this.proc=spawn(nix?'nix':'bash',nix?['develop',cwd,'-c','bash','--noprofile','--norc']:['--noprofile','--norc'],{cwd,detached:process.platform==='linux',stdio:['pipe','pipe','pipe'],env:{...process.env,FORCE_COLOR:'1',CLICOLOR_FORCE:'1'}});
    this.proc.stdout.on('data',data=>{this.buffer=(this.buffer+data.toString()).slice(-8192);const p=this.waiter;if(p){const m=new RegExp(p.token+':(\\d+)\\n').exec(this.buffer);if(m){this.waiter=null;this.buffer='';p.resolve(Number(m[1]));}}});
    this.startupError='';this.proc.stderr.on('data',data=>{this.startupError=(this.startupError+data.toString()).slice(-4000);});this.proc.stdin.on('error',e=>this.fail(e));this.proc.on('error',e=>this.fail(e));this.proc.on('exit',(c)=>this.fail(new Error('Shell exited: '+c+' '+this.startupError)));
    this.exited=new Promise(resolve=>{this.proc.once('close',resolve);});
    this.ready=this.send(':',0).then(code=>{this.initialized=true;return code;});this.ready.catch(()=>this.close());
  }
  fail(e){this.alive=false;const p=this.waiter;this.waiter=null;p?.reject(e);}
  close(){this.fail(new Error('Shell session closed'));try{if(this.proc.pid)process.kill(process.platform==='linux'?-this.proc.pid:this.proc.pid,'SIGKILL');}catch{}}
  send(command,timeout){return new Promise((resolve,reject)=>{if(!this.alive)return reject(new Error('Shell inactive'));const token='CTL_'+randomBytes(16).toString('hex');const timer=timeout>0?setTimeout(()=>{this.fail(new Error('Shell command timed out'));this.close();},timeout):undefined;this.waiter={token,resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}};this.proc.stdin.write(`${command}\nprintf '${token}:%s\\n' "$?"\n`);});}
  run(source,signal,onChunk){this.pending++;const task=this.tail.then(async()=>{await this.ready;if(!this.alive)throw new Error('Shell inactive');const dir=await mkdtemp(join(tmpdir(),'ctl-shell-'));try{const file=join(dir,'source.sh'),out=join(dir,'stdout'),err=join(dir,'stderr'),cwdFile=join(dir,'cwd');const startedAt=new Date().toISOString();await writeFile(file,source,{mode:0o600});let code;
      // Tail the existing per-command files without changing shell semantics.
      const offsets={stdout:0,stderr:0};
      let polling=Promise.resolve();
      const poll=async()=>{
        for(const [name,path] of [['stdout',out],['stderr',err]]){
          const remaining=160000-offsets[name];if(remaining<=0)continue;
          const handle=await open(path,'r').catch(e=>{if(e.code==='ENOENT')return null;throw e;});
          if(!handle)continue;
          try{const data=Buffer.alloc(Math.min(remaining,65536));const {bytesRead}=await handle.read(data,0,data.length,offsets[name]);if(bytesRead){offsets[name]+=bytesRead;await onChunk(name,data.subarray(0,bytesRead));}}finally{await handle.close();}
        }
      };
      let busy=false;
      const timer=onChunk?setInterval(()=>{if(busy)return;busy=true;polling=poll().catch(()=>{}).finally(()=>{busy=false;});},100):undefined;
      try{code=await this.send(`printf '%s' "$PWD" >${quote(cwdFile)}; if source ${quote(file)} </dev/null >${quote(out)} 2>${quote(err)}; then (exit 0); else (exit $?); fi`,0);}catch(error){if(!signal?.aborted)throw error;await this.exited;code=137;}finally{clearInterval(timer);await polling;if(onChunk){for(let i=0;i<4;i++)await poll().catch(()=>{});}}const read=async p=>{const f=await open(p,'r').catch(e=>{if(signal?.aborted&&e.code==='ENOENT')return null;throw e;});if(!f)return Buffer.alloc(0);try{const size=(await f.stat()).size;const data=Buffer.alloc(Math.min(size,64*1024*1024+1));let offset=0;while(offset<data.length){const {bytesRead}=await f.read(data,offset,data.length-offset,offset);if(!bytesRead)break;offset+=bytesRead;}return data.subarray(0,offset);}finally{await f.close();}};return {code,cwd:await readFile(cwdFile,'utf8').catch(e=>{if(signal?.aborted&&e.code==='ENOENT')return this.cwd;throw e;}),startedAt,stdout:await read(out),stderr:await read(err)};}finally{await rm(dir,{recursive:true,force:true});}});this.tail=task.catch(()=>{});return task.finally(()=>this.pending--);}
}
