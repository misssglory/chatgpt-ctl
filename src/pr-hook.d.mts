export function githubRepo(remote:string): string | undefined;
export function pullLinks(message:{role:string;pullLinks?:string[]}): string[];
export function buildAndMerge(pr:string, folder:string, run:(args:string[], cwd:string, restoring?:boolean)=>Promise<string>, stage:(label:string)=>void, build:(dir:string)=>Promise<void>):Promise<void>;
