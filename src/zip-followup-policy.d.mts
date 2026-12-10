export interface ZipWorkflowMessage {id: string; role: string; turnOrder?: number | null}
export interface ZipWorkflowFile {messageId?: string | null; message_id?: string | null; messageOrder?: number | null; role?: string; label?: string; explicitZip?: boolean}
export interface ZipWorkflowDownload {assistantId?: string; targetIdentity?: string}
export function zipProvidedForMessages(messages: ZipWorkflowMessage[], targets?: ZipWorkflowFile[], files?: ZipWorkflowFile[], indexed?: ZipWorkflowFile[], downloaded?: ZipWorkflowDownload | null): boolean;
export function zipFollowupDecision(options: {attempt: number; retries?: number; verifiedZip: boolean; forceRetries?: boolean; gateReason?: string | null}): 'wait' | 'done' | 'exhausted' | 'send';
