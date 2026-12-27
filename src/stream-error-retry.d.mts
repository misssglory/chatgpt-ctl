export const MAX_STREAM_RETRY_DELAY: number;
export const STREAM_RETRY_CLICK_RECHECK: number;
export function streamRetryDelay(attempts: number): number;
export function terminalStreamErrorEvidence(node: Element, chatId: string): {questionId: string | null} | null;
export type StreamRetryPhase = 'waiting' | 'clicking' | 'regenerating' | 'verifying' | 'recovered';
export interface StreamRetryState {
  questionId: string | null; attempts: number; nextAttemptAt: number; phase: StreamRetryPhase;
  available: boolean; errorVisible: boolean; streaming: boolean; inFlight: boolean;
  completeKey: string | null; completeSince: number;
}
export interface StreamRetryClaim {chatId: string; state: StreamRetryState; number: number}
export interface StreamRetryStatus {attempts:number; phase:StreamRetryPhase; next_attempt_at:number; available:boolean}
export function createStreamRetryTracker(): {
  observe(chatId:string, observation:{questionId?:string|null; error?:boolean; available?:boolean; streaming?:boolean; completeKey?:string|null}, now?:number):StreamRetryState|null;
  claim(chatId:string, now?:number):StreamRetryClaim|null;
  finish(claim:StreamRetryClaim, clicked:boolean, now?:number):void;
  status(chatId:string):StreamRetryStatus|null;
  pending(chatId:string):boolean;
};
