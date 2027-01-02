import path from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, stat, rm } from 'node:fs/promises';

export function driveShareConfig(value = {}, configPath, home=homedir()) {
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') throw new Error('drive_share.enabled must be boolean');
  if (value.directory !== undefined && (typeof value.directory !== 'string' || !value.directory.trim())) throw new Error('drive_share.directory must be a nonempty path');
  const raw=value.directory??'~/GoogleDrive';
  const directory=raw==='~'?home:raw.startsWith('~/')?path.join(home,raw.slice(2)):path.resolve(path.dirname(configPath),raw);
  const maxBytes=value.max_browser_file_bytes??128*1024*1024, waitMs=value.send_wait_ms??45000;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>1024*1024*1024)throw new Error('drive_share.max_browser_file_bytes must be 1..1073741824');
  if(!Number.isSafeInteger(waitMs)||waitMs<1000||waitMs>120000)throw new Error('drive_share.send_wait_ms must be 1000..120000');
  return {enabled:value.enabled===true,directory,maxBytes,waitMs};
}
export function driveLeaf(name) {
  const leaf=path.basename(String(name).replace(/\\/g,'/')).replace(/[\x00-\x1f\x7f]/g,'_').trim();
  if(!leaf||leaf==='.'||leaf==='..'||Buffer.byteLength(leaf)>240)throw new Error('Invalid Drive file name');
  return leaf;
}
export function parseGshare(stdout,now=Date.now()) {
  const links=new Set();
  for(const line of String(stdout).split(/\r?\n/)){
    const candidate=line.trim();
    if(!/^https:\/\/drive\.google\.com\/(?:file\/d\/[A-Za-z0-9_-]+\/view(?:[?#][^\s]*)?|open\?id=[A-Za-z0-9_-]+(?:&[^\s]*)?)$/.test(candidate))continue;
    links.add(candidate);
  }
  if(links.size!==1)throw new Error('gshare did not return exactly one Google Drive file URL');
  const until=String(stdout).match(/Public read-only access until\s+(\S+)/i)?.[1];
  const expiresAt=until?Date.parse(until):null;
  if(expiresAt!==null&&(!Number.isFinite(expiresAt)||expiresAt<=now))throw new Error('gshare reported invalid or expired access');
  return {url:[...links][0],expiresAt};
}
/** Bounded asynchronous queue. Reuse an in-flight or unexpired share.
 * Refresh on the same saved copy, never silently overwrite another file. */
export function createDriveShare(config,invoke,onError=()=>{}) {
  const records=new Map(),queue=[];let active=0;
  function pump(){
    while(active<3&&queue.length){
      const job=queue.shift();active++;
      Promise.resolve().then(job.work).then(job.resolve,job.reject).finally(()=>{active--;pump();});
    }
  }
  const enqueue=work=>new Promise((resolve,reject)=>{
    if(queue.length>=128){reject(new Error('Drive sharing queue is full'));return;}
    queue.push({work,resolve,reject});pump();
  });
  const share=(scope,key,name,write)=>{
    if(!config.enabled)return Promise.reject(new Error('Drive sharing disabled'));
    let leaf;try{leaf=driveLeaf(name);}catch(error){return Promise.reject(error);}
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(scope))return Promise.reject(new Error('Invalid Drive scope'));
    const id=scope+'\0'+key;
    let record=records.get(id);if(!record){record={};records.set(id,record);}
    if(record.pending)return record.pending;
    if(record.result&&record.result.expiresAt!==null&&record.result.expiresAt-Date.now()>30000)return Promise.resolve(record.result);
    record.pending=enqueue(async()=>{
      // Never create a missing configured mount root.
      if(!(await stat(config.directory)).isDirectory())throw new Error('Google Drive directory unavailable');
      if(!record.file){
        const dir=path.join(config.directory,'chatgpt-ctl',scope,randomUUID());
        await mkdir(dir,{recursive:true});
        const file=path.join(dir,leaf);
        try{await write(file);if(!(await stat(file)).isFile())throw new Error('Invalid Drive copy');record.file=file;}
        catch(error){await rm(dir,{recursive:true,force:true}).catch(()=>{});throw error;}
      }
      const result=await invoke(['gshare',record.file]);
      if(result.code!==0)throw new Error('gshare failed (exit '+result.code+')');
      record.result={name:leaf,...parseGshare(result.stdout+"\n"+(result.stderr??""))};
      return record.result;
    }).catch(error=>{onError(leaf,error);throw error;}).finally(()=>{record.pending=null;});
    return record.pending;
  };
  return {share,shareFile:(scope,key,filename)=>share(scope,key,path.basename(filename),destination=>copyFile(filename,destination))};
}
// Names are obtained from active draft cards, not old messages.
export function driveDraftResults(names,entries){
  const count=new Map();for(const name of names)count.set(name,(count.get(name)??0)+1);
  return entries.filter(entry=>count.get(entry.name)===1);
}
