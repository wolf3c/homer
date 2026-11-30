import {randomUUID} from 'node:crypto';
import type {Store} from './store.js';
import {Schedules,type Schedule,type ScheduleTrigger} from './schedules.js';
import {recursiveHash,type Actor,type Authority} from './recursive-tasks.js';
import {toolOperationId} from './recursive-tools.js';

export type ScheduleSource={instanceId:string;threadId:string;creatorAgentId:string;authority?:Authority;deliveryTask?:{taskId:string;taskVersion:number;authority?:Authority}};
type Caller={actor:Actor;source:ScheduleSource};
const publicSchedule=({id,title,text,trigger,timeZone,enabled,nextFireAt,errorCode,revision,createdAt,updatedAt,sourceRef}:Schedule)=>{
  const target=(JSON.parse(sourceRef) as ScheduleSource).deliveryTask;
  return {scheduleId:id,...(title===null?{}:{title}),text,trigger,timeZone,enabled,nextFireAt,errorCode,revision,createdAt,updatedAt,...(target?{taskId:target.taskId}:{})};
};

// Host-side authorization and original tool receipts; the scheduler never interprets a source.
export class ScheduleTools{
  constructor(private store:Store,private schedules:Schedules,private validateSource:(source:ScheduleSource)=>void){}
  private allowed(actor:Actor,ref:string){
    try{
      const source=JSON.parse(ref) as ScheduleSource;
      if(actor.runId&&source.creatorAgentId!==actor.agentId)return false;
      this.validateSource(source);return true;
    }catch{
      return false;
    }
  }
  originalResponse(actor:Actor,name:string,operationId:string,hash:string):Record<string,unknown>|undefined{
    const prior=this.store.db.prepare("SELECT kind,payloadHash,state,detailsJson,responseJson FROM operations WHERE actorAgentId=? AND scopeId='schedules' AND operationId=?").get(actor.agentId,operationId);
    if(!prior)return;
    if(prior.kind!==name||prior.payloadHash!==hash)throw Error('operation_payload_conflict');
    if(!this.allowed(actor,JSON.parse(String(prior.detailsJson)).sourceRef))throw Error('schedule_scope_denied');
    if(prior.state!=='confirmed'||!prior.responseJson)throw Error('operation_uncertain');
    return JSON.parse(String(prior.responseJson));
  }
  recordFailure(actor:Actor,name:string,callId:string,code:string,beforeWrite=false){
    if(name!=='schedule_create'&&name!=='schedule_update')return;
    const failed=code!=='operation_uncertain'&&(beforeWrite||code.startsWith('schedule_')||code==='operation_payload_conflict');
    const status=failed?'failed':'unknown';
    try{
      this.store.db.prepare(`INSERT OR IGNORE INTO operations
        (id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
        VALUES(?,?,'schedule-attempts',?,?,'','failed',?,?)`)
        .run('op-'+randomUUID(),actor.agentId,toolOperationId(actor,callId),name,
          JSON.stringify({inputMessageId:actor.inputMessageId??null,threadId:actor.threadId,turnId:actor.turnId}),JSON.stringify({status}));
    }catch{/* Preserve the original error if storage is unavailable. */}
  }
  handle(caller:Caller,name:string,args:Record<string,unknown>,callId:string):unknown{
    this.validateSource(caller.source);
    if(name==='schedule_list'){
      if(args.receipts===true&&(args.scheduleId!==undefined||args.enabled!==undefined))throw Error('schedule_query_invalid');
      const offset=Number(args.offset??0),limit=Number(args.limit??20);
      if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('schedule_query_invalid');
      const items:unknown[]=[];let seen=0,more=false;
      const rows=args.receipts===true
        ?this.store.db.prepare("SELECT id,kind,detailsJson,responseJson FROM operations WHERE kind IN ('schedule_create','schedule_update','schedule_cancel') AND state='confirmed' ORDER BY rowid DESC").iterate()
        :this.store.db.prepare('SELECT id,sourceRef FROM schedules'+(args.scheduleId!==undefined?' WHERE id=?':'')+' ORDER BY createdAt DESC,rowid DESC').iterate(...(args.scheduleId!==undefined?[String(args.scheduleId)]:[]));
      for(const row of rows){
        const details=args.receipts===true?JSON.parse(String(row.detailsJson)):undefined;
        const ref=details?.sourceRef??row.sourceRef;
        const schedule=args.receipts===true?undefined:this.schedules.get(String(row.id));
        if(schedule&&args.enabled!==undefined&&schedule.enabled!==args.enabled)continue;
        if(typeof ref!=='string'||!this.allowed(caller.actor,ref))continue;
        if(seen++<offset)continue;
        if(items.length===limit){more=true;break;}
        items.push(details?{operationKey:row.id,tool:row.kind,threadId:details.threadId,turnId:details.turnId,callId:details.callId,response:JSON.parse(String(row.responseJson))}:publicSchedule(schedule!));
      }
      return {items,nextOffset:more?offset+limit:null};
    }
    const operationId=toolOperationId(caller.actor,callId),hash=recursiveHash([name,args]);
    return this.store.transaction(()=>{
      const prior=this.originalResponse(caller.actor,name,operationId,hash);
      if(prior)return prior;
      let schedule:Schedule;
      if(name==='schedule_create')schedule=this.schedules.create({title:args.title as string,text:String(args.text),trigger:args.trigger as ScheduleTrigger,sourceRef:JSON.stringify(caller.source)});
      else{
        const previous=this.schedules.get(String(args.scheduleId));
        if(!this.allowed(caller.actor,previous.sourceRef))throw Error('schedule_scope_denied');
        const change={scheduleId:previous.id,expectedRevision:Number(args.expectedRevision)};
        if(name==='schedule_cancel')schedule=this.schedules.cancel(change);
        else if(name==='schedule_update'){
          const text=args.text===undefined?undefined:String(args.text);
          const sourceRef=caller.source.deliveryTask
            ?JSON.stringify({...JSON.parse(previous.sourceRef),deliveryTask:caller.source.deliveryTask})
            :undefined;
          schedule=this.schedules.update({...change,title:args.title as string|undefined,text,trigger:args.trigger as ScheduleTrigger|undefined,enabled:args.enabled as boolean|undefined,sourceRef});
        }
        else throw Error('schedule_tool_denied');
      }
      const operationKey='op-'+randomUUID(),response={...publicSchedule(schedule),operationKey};
      const details={sourceRef:schedule.sourceRef,inputMessageId:caller.actor.inputMessageId??null,threadId:caller.actor.threadId,turnId:caller.actor.turnId,callId};
      this.store.db.prepare("INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson) VALUES(?,?,'schedules',?,?,?,'confirmed',?,?)").run(operationKey,caller.actor.agentId,operationId,name,hash,JSON.stringify(details),JSON.stringify(response));
      return response;
    });
  }
}
