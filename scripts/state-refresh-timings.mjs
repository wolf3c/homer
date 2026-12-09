// Gateway and host use the same monotonic clock.
import {randomUUID} from 'node:crypto';

const now=()=>Number(process.hrtime.bigint()/1000000n);
const errors=new Set(['web_receipt_unconfirmed','state_refresh_delayed','service_disconnected','service_upgrading','service_generation_changed',
  'service_not_ready','history_protocol_required','desktop_chat_not_ready','engine_protocol_error',
  'web_server_closed','sqlite_busy','sqlite_locked','sqlite_error']);
const safeError=code=>errors.has(code)?code:'state_refresh_failed';

export class StateRefreshTimings {
  session=randomUUID();
  constructor(write){this.write=write;}
  event(event,fields){
    this.write({v:1,event,session:this.session,at:Date.now(),...fields});
  }
  phase(id,phase,monotonicMs,details){
    if(!Number.isSafeInteger(monotonicMs)||monotonicMs<0)return;
    this.event('state_refresh',{id,phase,monotonicMs,...details});
  }
  start(){
    const id=randomUUID();
    this.phase(id,'start',now());
    return {id};
  }
  sent({id}){this.phase(id,'dispatch',now());}
  complete({id}){this.phase(id,'complete',now());}
  hostReceived(id,ms){this.phase(id,'host_received',ms);}
  received(id,result,ms=now()){
    if(!Number.isSafeInteger(result.hostFinishedMs))return;
    const {user,system}=result.hostCpu??{};
    const hostCpu=Number.isSafeInteger(user)&&Number.isSafeInteger(system)?{user,system}:undefined;
    const {hostPid,hostReceivedMs,hostSequence,hostLoopMaxMs}=result;
    this.phase(id,'reply',ms,{hostFinishedMs:result.hostFinishedMs,hostCpu,
      ...(Number.isSafeInteger(hostPid)?{hostPid}:{}),
      ...(Number.isSafeInteger(hostReceivedMs)?{hostReceivedMs}:{}),
      ...(Number.isSafeInteger(hostSequence)?{hostSequence}:{}),
      ...(Number.isFinite(hostLoopMaxMs)?{hostLoopMaxMs}:{}),
      ...(result.error?{error:safeError(result.stateError??result.error)}:{})});
  }
  hostSend(id,{returnedMs,callbackMs}){
    if(Number.isSafeInteger(returnedMs)&&Number.isSafeInteger(callbackMs)&&returnedMs<=callbackMs)this.phase(id,'host_sent',returnedMs,{callbackMs});
  }
  failure({id},error){this.phase(id,'failed',now(),{error:safeError(error)});}
}
