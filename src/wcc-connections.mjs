// wcc persists the connection history and the default connection. Treat the
// returned order as MRU, and never expose credentials or arbitrary JSON fields.
const validName = s => typeof s === 'string' && s.length > 0 && s.length <= 1024 && !s.startsWith('-') && !/[\x00-\x1f\x7f]/.test(s);
export function parseWccConnections(raw) {
  const data = JSON.parse(raw);
  if (!data || !Array.isArray(data.connections) || typeof data.folder !== 'string' || !data.folder) throw new Error('Invalid wcc connection list');
  const connections = [], seen = new Set();
  for (const c of data.connections) {
    if (!c || !validName(c.user) || !validName(c.database)) throw new Error('Invalid saved wcc connection');
    const key = JSON.stringify([c.user,c.database]);
    if (seen.has(key)) continue;
    seen.add(key); connections.push({user:c.user,database:c.database,last_used:typeof c.last_used==='string'?c.last_used:''});
  }
  return {folder:data.folder,connections};
}
export function wccConnectionChoice(list, selection) {
  if(!selection || !validName(selection.user) || !validName(selection.database)) throw new Error('Invalid SQL connection selection');
  const choice=list.connections.find(c=>c.user===selection.user&&c.database===selection.database);
  if(!choice)throw new Error('Selected SQL connection is no longer saved in the hook folder; refresh the selector');
  return {user:choice.user,database:choice.database};
}
// Do not interpolate a selected database into shell source. Reassert the
// captured choice immediately before opening SQL; a failed set skips the SQL.
export function wccSqlCommand(choice) {
  if(!choice||!validName(choice.user)||!validName(choice.database))throw new Error('Invalid SQL connection selection');
  return ['bash','-c','wcc connection set "$1" "$2" </dev/null >/dev/null && exec wcc -t sql -o --stream','ctl-wcc-sql',choice.user,choice.database];
}
// The wcc default may be shared across folders. Serialize watcher-owned
// default mutations and SQL execution (but not read-only list requests).
export function createWccConnectionQueue() {
  let tail=Promise.resolve();
  return (work,signal)=>{
    let entered=false;
    const task=tail.then(()=>{if(signal?.aborted)throw new Error('Queued SQL execution cancelled');entered=true;return work();});
    tail=task.catch(()=>{});
    if(!signal)return task;
    let cancel;
    const waiting=new Promise((_,reject)=>{cancel=()=>{if(!entered)reject(new Error('Queued SQL execution cancelled'));};signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel();});
    return Promise.race([task,waiting]).finally(()=>signal.removeEventListener('abort',cancel));
  };
}
