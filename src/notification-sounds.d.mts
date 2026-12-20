export type SoundEvent = 'answer_complete'|'answer_hook_transition'|'hook_complete'|'hook_failed'|'code_complete'|'code_failed';
export type SoundConfig = {enabled?:boolean;player?:string} & Partial<Record<SoundEvent,{enabled?:boolean;file?:string;volume?:number}>>;
export const soundEvents: SoundEvent[];
export function normalizeSounds(raw?:SoundConfig,configPath?:string): unknown;
export function createSoundPlayer(raw:SoundConfig|undefined,configPath:string,logger?:(message:string)=>void): (event:SoundEvent)=>void;
export function createAnswerSounds(play:(event:SoundEvent)=>void,graceMs?:number): {observe(chat:string,id:string,hook:boolean,now?:number):void;transition(chat:string,id?:string):void;settled(chat:string,id:string,now?:number):void;discard(chat:string):void};
