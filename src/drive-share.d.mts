export interface DriveShareSettings { enabled?:boolean; directory?:string; max_browser_file_bytes?:number; send_wait_ms?:number }
export interface DriveShareConfig { enabled:boolean; directory:string; maxBytes:number; waitMs:number }
export interface DriveResult { name:string; url:string; expiresAt:number|null }
export function driveShareConfig(value:DriveShareSettings|undefined,configPath:string,home?:string):DriveShareConfig;
export function driveLeaf(name:string):string;
export function parseGshare(stdout:string,now?:number):Omit<DriveResult,'name'>;
export function createDriveShare(config:DriveShareConfig,invoke:(args:string[])=>Promise<{code:number;stdout:string;stderr?:string}>,onError?:(name:string,error:unknown)=>void):{
 share(scope:string,key:string,name:string,write:(destination:string)=>Promise<void>):Promise<DriveResult>;
 shareFile(scope:string,key:string,filename:string):Promise<DriveResult>;
};
export function driveDraftResults<T extends {name:string}>(names:string[],entries:T[]):T[];
