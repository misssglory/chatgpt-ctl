export function isConversationMounted(chatId: string): boolean;
export function isThreadNearEnd(recover?: boolean | "mounted"): boolean;
export interface InitialReadySample { chatId: string; signature: string; count: number }
export function nextInitialReadySample(previous: InitialReadySample | undefined, chat: { id: string; isStreaming: boolean; messages: Array<{id: string; role: string; content: string; completed: boolean; turnOrder?: number}> }, nearEnd: boolean, routeId: string | null | undefined): InitialReadySample | null;
