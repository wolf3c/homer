// Raw observation points in the local host clock. No protocol payload or business IDs.
type NativeRole = 'main' | 'worker';
type NativeKind = 'notification' | 'reply' | 'request';
type Category = `${NativeRole}_native_${NativeKind}` | 'main_text' | 'host_ipc';

let write: ((row:object)=>void)|undefined;
let sequence=0;

export function startHostStateTiming(sink:(row:object)=>void){write=sink;}
export function hostWorkStart(){return write?Number(process.hrtime.bigint())/1e6:0;}
export function hostTraceSequence(){return sequence;}

export function recordHostTrace(event:string,fields:object){
  if(write)write({event,at:Date.now(),pid:process.pid,hostSequence:++sequence,...fields});
}

export function recordHostWork(category:Category,start:number,decoded=start,fields?:object){
  if(start)recordHostTrace('host_work',{category,startedMs:start,decodedMs:decoded,handledMs:hostWorkStart(),...fields});
}
