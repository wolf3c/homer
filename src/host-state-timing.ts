import type {WebState} from './web-contract.js';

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

// Native IDs stay in memory. The existing engine PID and turn ordinal join
// the two observed boundaries to the gateway's anonymous refresh ID.
const mainTurns=new Map<string,{enginePid:number;turn:number;text?:true;terminal?:true}>();
export function trackMainNativeTurn(turnId:string,enginePid:number|undefined,turn:number){
 if(!write||!enginePid)return;
 mainTurns.set(turnId,{enginePid,turn});
 if(mainTurns.size>4)mainTurns.delete(mainTurns.keys().next().value!);
}

export function recordHistoryTurnBoundaries(state:WebState,refreshId:string){
 if(!write||!mainTurns.size)return false;
 let important=false;
 for(const message of state.messages){
  const process=message.process;
  if(!process||process.sourceKind!=='user'||message.revokedAt!=null)continue;
  for(const turnId of process.turnIds){
   const trace=mainTurns.get(turnId);
   if(!trace)continue;
   const record=(boundary:'text'|'terminal')=>{
    trace[boundary]=true;
    recordHostTrace('history_turn_boundary',{refreshId,enginePid:trace.enginePid,turn:trace.turn,boundary,monotonicMs:hostWorkStart()});
    important=true;
   };
   if(!trace.text&&(message.finalAnswers?.some(part=>part.turnId===turnId&&part.text.trim())||
     process.items.some(part=>part.kind==='commentary'&&part.turnId===turnId&&part.text.trim())))record('text');
   if(!trace.terminal&&process.state==='worked'&&process.endEventId?.startsWith('turn:'+turnId+':terminal:'))record('terminal');
   if(trace.text&&trace.terminal)mainTurns.delete(turnId);
  }
 }
 return important;
}
