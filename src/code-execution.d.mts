export function codeExecution(language: 'bash' | 'sql' | 'python', source: string): {language: 'bash' | 'sql'; source: string};

export function sqlSessionCommand(command: string[], source: string, marker: string): string;

export function wccOutputTranscript(command: string, stdout: string, stderr: string, exitCode: number, stdoutTruncated?: boolean, stderrTruncated?: boolean): string;
