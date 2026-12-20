import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const bundled = fileURLToPath(new URL('../sounds/', import.meta.url));
export const soundEvents = ['answer_complete','answer_hook_transition','hook_complete','hook_failed','code_complete','code_failed'];
const volumes = [.6,.7,.8,.8,.4,.6];
export function normalizeSounds(raw = {}, configPath = './config.toml') {
  const enabled = raw.enabled ?? true;
  if (typeof enabled !== 'boolean') throw new Error('sounds.enabled must be boolean');
  const player = raw.player ?? 'paplay';
  if (typeof player !== 'string' || !player.trim()) throw new Error('sounds.player must be a paplay-compatible executable');
  const events = {};
  for (const [i,event] of soundEvents.entries()) {
    const item = raw[event] ?? {};
    const volume = item.volume ?? volumes[i];
    const active = item.enabled ?? true;
    if (typeof active !== 'boolean' || !Number.isFinite(volume) || volume < 0 || volume > 1) throw new Error(`sounds.${event}: enabled must be boolean and volume must be 0..1`);
    if (item.file !== undefined && (typeof item.file !== 'string' || !item.file.trim())) throw new Error(`sounds.${event}.file must be a path`);
    events[event] = {enabled:active,volume,file:item.file === undefined ? path.join(bundled,event+'.wav') : path.resolve(path.dirname(configPath),item.file)};
  }
  return {enabled,player,events};
}
export function createSoundPlayer(raw, configPath, logger = () => {}, spawnProcess = spawn) {
  const cfg = normalizeSounds(raw,configPath);
  const warned = new Set();
  const warn = msg => {if(!warned.has(msg)){warned.add(msg);logger(msg);}};
  return event => {
    const item = cfg.events[event];
    if(!cfg.enabled || !item?.enabled || !item.volume)return;
    try {
      const child = spawnProcess(cfg.player,[`--volume=${Math.round(item.volume*65536)}`,'--',item.file],{stdio:'ignore'});
      child.once('error', error => warn(`[sounds] ${cfg.player}: ${error.message}`));
      child.once('exit', code => {if(code!==0 && code!==null)warn(`[sounds] ${event}: player exit ${code}`);});
      child.unref();
    } catch(error){warn(`[sounds] ${String(error)}`);}
  };
}
// Only live, persisted completions are registered. Hook-enabled answers wait
// for the same late-attachment interval as the shell gate. Classification is
// evaluated AFTER automatic ZIP detection, not by an independent timer.
export function createAnswerSounds(play, graceMs = 8000) {
  const pending = new Map(), announced = new Map();
  const remember = (chat,id,kind) => {
    announced.set(chat+':'+id,kind);
    if(announced.size>4096)announced.delete(announced.keys().next().value);
  };
  return {
    observe(chat,id,hook,now=Date.now()) {
      if(!id || announced.has(chat+':'+id) || pending.get(chat)?.id===id)return;
      if(!hook){pending.delete(chat);remember(chat,id,'plain');play('answer_complete');return;}
      pending.set(chat,{id,at:now});
    },
    transition(chat,id) {
      const item=pending.get(chat);
      if(!id)id=item?.id;
      if(!id || announced.get(chat+':'+id)==='hook')return;
      if(item?.id===id)pending.delete(chat);
      // A late ZIP may arrive after a plain chime. Still announce real hook start.
      remember(chat,id,'hook');play('answer_hook_transition');
    },
    settled(chat,id,now=Date.now()) {
      const item=pending.get(chat);
      if(!item || item.id!==id || now-item.at<graceMs)return;
      pending.delete(chat);remember(chat,id,'plain');play('answer_complete');
    },
    discard(chat){pending.delete(chat);}
  };
}
