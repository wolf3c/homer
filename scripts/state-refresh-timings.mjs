// Both IPC peers read the same machine monotonic clock. Only the gateway writes.
import {randomUUID} from 'node:crypto';
import {appendFile, rename, stat} from 'node:fs/promises';
import {join} from 'node:path';

const now=()=>Number(process.hrtime.bigint()/1000000n);
const errors=new Set(['web_receipt_unconfirmed','state_refresh_delayed','service_disconnected','service_upgrading','service_generation_changed',
  'service_not_ready','history_protocol_required','desktop_chat_not_ready','engine_protocol_error',
  'web_server_closed','sqlite_busy','sqlite_locked','sqlite_error']);
const safeError=code=>errors.has(code)?code:'state_refresh_failed';

const slowMs=250;
const categories=new Set(['main_text','host_ipc','main_native_notification','main_native_reply','main_native_request',
  'worker_native_notification','worker_native_reply','worker_native_request']);
const numeric=(value,keys)=>Object.fromEntries(keys.flatMap(key=>Number.isSafeInteger(value?.[key])&&value[key]>=0?[[key,value[key]]]:[]));
function safeWork(value){
  if(!value||!Number.isSafeInteger(value.windowMs)||value.windowMs<0)return undefined;
  const window=numeric(value,['windowMs','cpuMs']);
  return categories.has(value.category)
    ? {...window,category:value.category,...numeric(value,['decodeMs','handleMs','maxMs','count'])}
    : window;
}

export class StateRefreshTimings {
  session=randomUUID();
  pending=new Map();
  late=new Map();
  awaitingSend=new Map();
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
    if(result.error)trace.hostError=safeError(result.stateError??result.error);
    trace.hostWork=safeWork(result.hostWork);
    trace.sendExpected=result.hostSendExpected===true;
    if(this.late.delete(id))this.recordReceipt(trace);
  }
  success(trace){
    this.pending.delete(trace.id);
    if(trace.gatewayReceived-trace.sentMs>=slowMs)this.recordReceipt(trace);
  }
  hostSend(id,timing){
    const waiting=this.awaitingSend.get(id);
    const trace=waiting?.trace??this.pending.get(id);
    if(!trace)return;
    const {returnedMs,callbackMs}=numeric(timing,['returnedMs','callbackMs']);
    if(returnedMs>=trace.hostFinished&&callbackMs>=returnedMs){
      trace.hostSendReturned=returnedMs;
      trace.hostSendCallback=callbackMs;
    }
    if(waiting){
      clearTimeout(waiting.timer);
      this.awaitingSend.delete(id);
      this.record(trace);
    }
  }
  recordReceipt(trace){
    if(!trace.sendExpected||trace.hostSendCallback!==undefined)return this.record(trace);
    if(this.awaitingSend.size>=128){
      const [id,waiting]=this.awaitingSend.entries().next().value;
      clearTimeout(waiting.timer);
      this.awaitingSend.delete(id);
      this.record(waiting.trace);
    }
    const timer=setTimeout(()=>{this.awaitingSend.delete(trace.id);this.record(trace);},5000);
    timer.unref();
    this.awaitingSend.set(trace.id,{trace,timer});
  }
  failure(trace,code,awaitLate=false){
    this.pending.delete(trace.id);
    trace.error=trace.hostError??safeError(code);
    trace.failedMs=now();
    if(awaitLate){
      if(this.late.size>=128)this.late.delete(this.late.keys().next().value);
      this.late.set(trace.id,trace);
    }
    if(trace.gatewayReceived!==undefined)this.recordReceipt(trace);
    else this.record(trace);
  }
  record(trace){
    const offset=value=>value===undefined||trace.sentMs===undefined?null:value-trace.sentMs;
    const line=JSON.stringify({event:'state_refresh',session:this.session,at:trace.at,id:trace.id,gatewaySentMs:offset(trace.sentMs),
      hostReceivedMs:offset(trace.hostReceived),hostFinishedMs:offset(trace.hostFinished),
      gatewayReceivedMs:offset(trace.gatewayReceived),failedAfterMs:trace.failedMs===undefined?null:trace.failedMs-(trace.sentMs??trace.startedMs),
      error:trace.error??null,hostError:trace.hostError??null,
      hostSendReturnedMs:offset(trace.hostSendReturned),hostSendCallbackMs:offset(trace.hostSendCallback),hostWork:trace.hostWork})+'\n';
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
