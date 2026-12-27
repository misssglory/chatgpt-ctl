export const GENERATION_SCHEMA: string;
export interface GenerationEvidence {streaming:boolean;tail:boolean;questionId:string|null;assistantId:string|null}
export interface AnswerIdleSample {signature:string;count:number;firstAt:string}
export function generationEvidence(chat:{isStreaming:boolean;tailMounted?:boolean;messages:{id:string;role:string;questionId?:string}[]}):GenerationEvidence;
export function generationTransition(active:Record<string, unknown>|null,evidence:GenerationEvidence,confirmedIdle?:boolean):'start'|'replace'|'continue'|'finish'|'unobserved'|'none';
export function idleGenerationSample(previous:AnswerIdleSample|undefined|null,chatId:string,evidence:GenerationEvidence,observedAt:string):AnswerIdleSample|null;
