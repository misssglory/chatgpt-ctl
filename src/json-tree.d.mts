export function jsonTextFormat(source: string, structuredOnly?: boolean): 'json' | 'jsonl' | null;
export interface JsonTreeNode { id:number; depth:number; kind:'scalar'|'object'|'array'|'jsonl'; raw:string; bytes:number; children:Array<{key:string|null;node:JsonTreeNode}> }
export interface JsonTree { root:JsonTreeNode; source:string; count:number; bytes:number; format:'json'|'jsonl'; recordCount?:number }
export function parseJsonTree(source:string,options?:{lineDelimited?:boolean}): JsonTree;
export function projectJsonTree(tree:JsonTree,folded?:Set<number>): {text:string;insertText:string;rows:Array<{line:number;id:number;bytes:number;kind:JsonTreeNode['kind'];expandable:boolean;collapsed:boolean}>;bytes:number;characters:number;words:number;lines:number};
export function jsonFoldSet(tree:JsonTree,depth:number): Set<number>;
