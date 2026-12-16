export interface WccConnection {user:string;database:string}
export interface WccConnectionList {folder:string;connections:(WccConnection&{last_used:string})[]}
export function parseWccConnections(raw:string): WccConnectionList;
export function wccConnectionChoice(list:WccConnectionList,selection:unknown): WccConnection;
export function wccSqlCommand(choice:WccConnection):string[];
export function createWccConnectionQueue(): <T>(work:()=>Promise<T>,signal?:AbortSignal)=>Promise<T>;
