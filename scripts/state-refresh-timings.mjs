// Both IPC peers read the same machine monotonic clock. Only the gateway writes.
import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open, rename} from 'node:fs/promises';
import {join} from 'node:path';

import {loopSample, monotonicMs as now, sendSample} from './state-refresh-probe.mjs';
const errors=new Set(['web_receipt_unconfirmed','service_upgrading','service_generation_changed',
  'service_not_ready','history_protocol_required','desktop_chat_not_ready','engine_protocol_error',
  'web_server_closed','sqlite_busy','sqlite_locked','sqlite_error']);
const safeError=code=>errors.has(code)?code:'state_refresh_failed';

export class StateRefreshTimings {
  pending=new Map();
  late=new Map();
  writes=Promise.resolve();
  queued=0;
  dropped=0;
  session=randomUUID();
  constructor(directory){this.path=join(directory,'state-refresh.jsonl');}
  start(){return {id:randomUUID(),at:Date.now(),startedMs:now()};}
  sent(trace,generation,ipc){trace.sentMs=now();trace.generation=generation;trace.ipc=ipc;this.pending.set(trace.id,trace);}
  sendCompleted(id,side,value){
    const trace=this.pending.get(id)??this.late.get(id);
    if(trace){trace[side]=sendSample(value,trace.sentMs);return;}
    const recent=this.recent.get(id);
    if(recent)this.write({event:'send_completed',id,generation:recent.generation,side,
      sample:sendSample(value,recent.sentMs)});
  }
  recent=new Map();
  remember(trace){
    if(trace.sentMs===undefined)return;
    if(this.recent.size>=128)this.recent.delete(this.recent.keys().next().value);
    this.recent.set(trace.id,{generation:trace.generation,sentMs:trace.sentMs});
  }
  loop(side,generation,value){
    const sample=loopSample(value);
    if(sample)this.write({event:'loop_lag',side,generation,...sample});
  }
  hostReceived(id,ms){
    const trace=this.pending.get(id)??this.late.get(id);
    if(trace&&Number.isSafeInteger(ms))trace.hostReceived=ms;
  }
  received(id,result,ms=now()){
    const trace=this.pending.get(id)??this.late.get(id);
    if(!trace)return;
    this.hostReceived(id,result.hostReceivedMs);
    if(Number.isSafeInteger(result.hostFinishedMs))trace.hostFinished=result.hostFinishedMs;
    trace.gatewayReceived=ms;
    if(Number.isSafeInteger(result.hostPendingSends)&&result.hostPendingSends>=0)trace.hostPendingSends=result.hostPendingSends;
    if(Number.isSafeInteger(result.hostPressure)&&result.hostPressure>=0)trace.hostPressure=result.hostPressure;
    if(result.error)trace.hostError=safeError(result.stateError??result.error);
    if(this.late.delete(id)){this.remember(trace);this.record(trace,'late');}
  }
  success(trace){this.pending.delete(trace.id);this.remember(trace);this.record(trace,'success');}
  failure(trace,code,awaitLate=false){
    this.pending.delete(trace.id);
    trace.error=trace.hostError??safeError(code);
    trace.failedMs=now();
    if(awaitLate){
      if(this.late.size>=128)this.late.delete(this.late.keys().next().value);
      this.late.set(trace.id,trace);
    }
    if(!awaitLate)this.remember(trace);
    this.record(trace,'failure');
  }
  record(trace,outcome){
    const offset=value=>value===undefined||trace.sentMs===undefined?null:value-trace.sentMs;
    this.write({event:'refresh',outcome,at:trace.at,id:trace.id,generation:trace.generation,
      monotonicMs:trace.sentMs??trace.startedMs,pendingSends:trace.ipc?.pending,
      lastBackpressureMs:offset(trace.ipc?.pressure),gatewaySend:trace.gatewaySend,hostSend:trace.hostSend,
      hostPendingSends:trace.hostPendingSends,hostLastBackpressureMs:offset(trace.hostPressure),gatewaySentMs:offset(trace.sentMs),
      hostReceivedMs:offset(trace.hostReceived),hostFinishedMs:offset(trace.hostFinished),
      gatewayReceivedMs:offset(trace.gatewayReceived),failedAfterMs:trace.failedMs===undefined?null:trace.failedMs-(trace.sentMs??trace.startedMs),
      error:trace.error??null,hostError:trace.hostError??null});
  }
  write(record){
    // Disk trouble must never stall refreshes or grow the write queue indefinitely.
    if(this.queued>=128){this.dropped++;return;}
    const line=JSON.stringify({version:2,session:this.session,at:Date.now(),monotonicMs:now(),
      ...(this.dropped?{dropped:this.dropped}:{}),...record})+'\n';
    this.dropped=0;
    this.queued++;
    this.writes=this.writes.then(async()=>{
      const flags=constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK;
      let file=await open(this.path,flags,0o600);
      try{
        const info=await file.stat();
        if(!info.isFile()||info.nlink!==1)return;
        if(info.size+Buffer.byteLength(line)>1024*1024){
          await file.close();
          await rename(this.path,this.path+'.1');
          file=await open(this.path,flags|constants.O_EXCL,0o600);
        }
        await file.writeFile(line);
      }finally{await file.close();}
    }).catch(()=>{}).finally(()=>{this.queued--;});
  }
  drain(){return this.writes;}
}
