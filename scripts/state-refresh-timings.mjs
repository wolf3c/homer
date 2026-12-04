// Both IPC peers read the same machine monotonic clock. Only the gateway writes.
import {randomUUID} from 'node:crypto';
import {appendFile, rename, stat} from 'node:fs/promises';
import {join} from 'node:path';

const now=()=>Number(process.hrtime.bigint()/1000000n);
const errors=new Set(['web_receipt_unconfirmed','service_upgrading','service_generation_changed',
  'service_not_ready','history_protocol_required','desktop_chat_not_ready','engine_protocol_error',
  'web_server_closed','sqlite_busy','sqlite_locked','sqlite_error']);
const safeError=code=>errors.has(code)?code:'state_refresh_failed';

export class StateRefreshTimings {
  session=randomUUID();
  pending=new Map();
  late=new Map();
  writes=Promise.resolve();
  queued=0;
  constructor(directory){this.path=join(directory,'state-refresh.jsonl');}
  start(){return {id:randomUUID(),at:Date.now(),startedMs:now()};}
  sent(trace){trace.sentMs=now();this.pending.set(trace.id,trace);}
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
    if(Number.isSafeInteger(result.hostLoopMaxMs))trace.hostLoopMaxMs=result.hostLoopMaxMs;
    if(Number.isSafeInteger(result.streamThrough)&&result.streamThrough>=0)trace.streamThrough=result.streamThrough;
    if(result.error)trace.hostError=safeError(result.stateError??result.error);
    if(this.late.delete(id))this.record(trace);
  }
  success(trace){this.pending.delete(trace.id);this.record(trace);}
  failure(trace,code,awaitLate=false){
    this.pending.delete(trace.id);
    trace.error=trace.hostError??safeError(code);
    trace.failedMs=now();
    if(awaitLate){
      if(this.late.size>=128)this.late.delete(this.late.keys().next().value);
      this.late.set(trace.id,trace);
    }
    this.record(trace);
  }
  record(trace){
    const offset=value=>value===undefined||trace.sentMs===undefined?null:value-trace.sentMs;
    this.write({event:'state_refresh',at:trace.at,id:trace.id,gatewaySentMs:offset(trace.sentMs),
      hostReceivedMs:offset(trace.hostReceived),hostFinishedMs:offset(trace.hostFinished),
      gatewayReceivedMs:offset(trace.gatewayReceived),failedAfterMs:trace.failedMs===undefined?null:trace.failedMs-(trace.sentMs??trace.startedMs),
      error:trace.error??null,hostError:trace.hostError??null,hostLoopMaxMs:trace.hostLoopMaxMs,streamThrough:trace.streamThrough});
  }
  write(event){
    const line=JSON.stringify({...event,session:this.session})+'\n';
    // Disk trouble must never stall refreshes or grow the write queue indefinitely.
    if(this.queued>=128)return;
    this.queued++;
    this.writes=this.writes.then(async()=>{
      let size;
      try{size=(await stat(this.path)).size;}catch(error){if(error.code!=='ENOENT')throw error;size=0;}
      if(size+Buffer.byteLength(line)>1024*1024)await rename(this.path,this.path+'.1');
      await appendFile(this.path,line,{mode:0o600});
    }).catch(()=>{}).finally(()=>{this.queued--;});
  }
  drain(){return this.writes;}
}
