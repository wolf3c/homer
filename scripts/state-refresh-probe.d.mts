type SendSample = {returned?:number; callback?:number; backpressure:boolean|null; failed:boolean};
export function monotonicMs():number;
export function ipcGroup(message:{kind?:unknown;method?:unknown}):string;
export class RefreshProbe {
  pending:number;
  lastPressure:number|null;
  send(send:(callback:(error:Error|null)=>void)=>boolean, callback:(error:Error|null)=>void, observe?:(result:SendSample)=>void):void;
  measure<T>(group:string,work:()=>T):T;
  sample(emit:(result:unknown)=>void):()=>void;
}
export let hostProbe:RefreshProbe|undefined;
export function enableHostProbe():RefreshProbe;
