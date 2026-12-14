interface Message { id: string; role: string; content: string; completed: boolean }
export function lastExchange(messages: Message[]): {question: Message; answers: Message[]} | null;
export function continuationHandoff(options: {chatId:string;url:string;title:string;messages:Message[];indexed:Message[];nearEnd:boolean}): string;
