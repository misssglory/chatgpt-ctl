export interface HistoryViewport {
  valid:boolean; top:number; height:number; viewport:number; head:boolean; loading:boolean; gap:number; covered:boolean; keys:string[]; kind:string;
}
export function historyViewport(args:{chatId:string;move?:'up'|'bottom'|number|null}):HistoryViewport;
export function scanHistoryWindows(args:{sample:()=>Promise<HistoryViewport>;capture:()=>Promise<string[]>;accept?:()=>Promise<void>;initialIds?:string[];move:(direction:'up'|number)=>Promise<unknown>;wait:(ms:number)=>Promise<unknown>;now?:()=>number;progress?:(data:{steps:number;count:number;state:HistoryViewport})=>void;headMs?:number;stallMs?:number}):Promise<{steps:number;count:number}>;
export function historyWindowIds(messages: {id:string;role:string;questionId?:string}[]):string[];
