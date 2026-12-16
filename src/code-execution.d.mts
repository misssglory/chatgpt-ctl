export function codeExecution(language: 'bash' | 'sql' | 'python', source: string): {language: 'bash' | 'sql'; source: string};

export function sqlSessionCommand(command: string[], source: string, marker: string): string;
