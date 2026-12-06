export class PersistentShell {
  constructor(cwd:string,nix?:boolean);
  readonly cwd:string;
  readonly nix:boolean;
  alive:boolean;
  initialized:boolean;
  pending:number;
  ready:Promise<number>;
  close():void;
  run(source:string):Promise<{code:number;cwd:string;startedAt:string;stdout:Buffer;stderr:Buffer}>;
}
