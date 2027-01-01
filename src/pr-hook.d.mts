export function githubRepo(remote:string): string | undefined;
export function pullLinks(message:{role:string;pullLinks?:string[]}): string[];
export function buildAndMerge(pr:string, folder:string, run:(args:string[], cwd:string, restoring?:boolean)=>Promise<string>, stage:(label:string)=>void, build:(dir:string)=>Promise<void>, observe?:(info:PrRevision)=>void, afterMerge?:(dir:string)=>Promise<void>):Promise<void>;
export type PrRevision = {headRefOid:string;isDraft:boolean};
export function failedPrRevision(progress: {status:string;pr?:string;started_at:string;revision?:PrRevision}|undefined, events: {run_started_at?:string;stage?:string;label:string;detail:string}[]): PrRevision|undefined;
export function changedPrRevision(previous:PrRevision|undefined, current?:PrRevision & {state:string}):boolean;

export type PrTurnEvidence = {streaming:boolean;tail:boolean;questionId:string|null;assistantId:string|null};
export type PrTurnEligibility = {questionId:string;live:boolean;assistantId:string|null};
export function prTurnEligibility(previous:PrTurnEligibility|undefined,evidence:PrTurnEvidence,completed:boolean,newlyCompleted?:boolean):PrTurnEligibility|undefined;
export function selectOpenPr(candidates:{url:string;state:string}[]):{url:string;reason?:undefined}|{url?:undefined;reason:string};
