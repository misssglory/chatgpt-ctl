export function waitForShellHook(options: {check:()=>Promise<string|null>;valid:()=>boolean;signal?:AbortSignal;pause?:()=>Promise<void>}):Promise<void>;
