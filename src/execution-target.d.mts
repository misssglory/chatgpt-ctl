export type ExecutionTarget = {cwd:string;projectDir:string;nix:boolean;source:'home'|'hook'};
export type ExecutionHook = {folder:string;child_folder?:string;nix_flake?:boolean;stages?:{type:string;nix_flake?:boolean}[]};
export function executionTarget(hook:ExecutionHook|null|undefined,configPath:string,home?:string):ExecutionTarget;
export function checkedExecutionTarget(hook:ExecutionHook|null|undefined,configPath:string,home?:string):Promise<ExecutionTarget>;
export function shellMatchesExecutionTarget(shell:{cwd:string;nix:boolean},target:ExecutionTarget):boolean;
