import {conversationInput} from './web-history.js';
import {webUpload} from './web-upload.js';
import {WEB_CHAT_POST,type WebBridge,type WebPairedRequest} from './web-contract.js';

// Shared chat operations. Device access is checked by its transport before entry.
export function createWebChat(bridge:WebBridge,desktop=false){
 let reading=0,uploading=0;
 const boundedRead=async<T,>(read:()=>Promise<T>)=>{if(reading>=4)throw Error('history_read_busy');reading++;try{return await read();}finally{reading--;}};
 const id=(value:unknown)=>typeof value==='string'&&/^[\w:-]{1,100}$/.test(value);
 return async(op:string,input:any={},paired?:WebPairedRequest):Promise<unknown>=>{
  paired?.signal.throwIfAborted();
  if(op==='composer.skills'){
   if(!bridge.composerSkills)throw Error('skill_candidates_unavailable');
   if(!id(input?.threadId)||!id(input.readEpoch)||input.id!==undefined&&!/^[a-f0-9]{64}$/.test(input.id)||
      Object.keys(input).some(key=>!['threadId','readEpoch','id'].includes(key)))throw Error('skill_candidates_invalid');
   return boundedRead(()=>bridge.composerSkills!(input));
  }
  if(op==='preview.open'){if(!bridge.openPreview)throw Error('preview_unavailable');return bridge.openPreview(input);}
  if(['messages.submit','messages.edit','messages.interrupt','main.control'].includes(op)&&Buffer.byteLength(JSON.stringify(input))>96*1024)throw Error('request_too_large');
  if(op.startsWith('favorites.')){
   if(!bridge.favorites)throw Error('favorites_unavailable');
   if(!id(input?.threadId)||!id(input.readEpoch))throw Error('favorite_request_invalid');
   if(op==='favorites.status'&&Array.isArray(input.ids)&&input.ids.length<=80&&input.ids.every(id))
     return boundedRead(()=>bridge.favorites!.status(input));
   if(op==='favorites.page'){
     const {after,before}=input;
     const cursor=(value:typeof after)=>value&&Number.isSafeInteger(value.position)&&value.position>=1&&['user','assistant'].includes(value.role)&&id(value.messageId);
     if(before===undefined?(after===undefined||cursor(after)):(after===undefined&&(before===null||cursor(before))))
       return boundedRead(()=>bridge.favorites!.page(input,desktop));
   }
   if(op==='favorites.set'&&id(input.messageId)&&typeof input.favorite==='boolean')return bridge.favorites.set(input);
   throw Error('favorite_request_invalid');
  }
  if(op==='schedules.read'){if(!bridge.schedules)throw Error('schedule_unavailable');return boundedRead(()=>bridge.schedules!(input));}
  if(op==='history.state'){if(!bridge.history)throw Error('history_protocol_required');return boundedRead(()=>bridge.history!.state(desktop));}
  if(op==='media.upload'){
   if(!bridge.media?.upload)throw Error('web_upload_unavailable');if(uploading>=2)throw Error('web_upload_busy');
   webUpload(input);uploading++;try{return await bridge.media.upload(input);}finally{uploading--;}
  }
  if(op==='media.preview'){
   if(!bridge.media?.previewDraft)throw Error('web_upload_unavailable');
   const preview=await bridge.media.previewDraft(input);
   if(!['image/png','image/jpeg','image/gif','image/webp'].includes(preview.mime))throw Error('media_preview_unavailable');
   return preview;
  }
  if(op==='media.file'){
   if(!bridge.readPairedFile)throw Error('media_unavailable');
   return boundedRead(async()=>bridge.readPairedFile!(input));
  }
  if(op==='media.read'||op==='media.origin'){
   const read=op==='media.read';
   if(!id(input?.messageId)||typeof input.assetId!=='string'||!/^asset-[a-f0-9-]{36}$/.test(input.assetId)||!Number.isSafeInteger(input.revision)||input.revision<1||input.revision>99999999||Object.keys(input).some(key=>!['messageId','assetId','revision'].includes(key)&&!(read&&(key==='preview'&&input.preview==='voice'||key==='resource'&&typeof input.resource==='string'&&!!input.resource&&!input.preview))))throw Error('media_request_invalid');
   if(!bridge.media)throw Error('media_unavailable');
   if(read)return bridge.media.read(input);
   if(!bridge.media.origin)throw Error('media_unavailable');
   return bridge.media.origin(input);
  }
  if(op.startsWith('tasks.')){
   const owner=bridge.taskOverview;if(!owner)throw Error('task_overview_unavailable');
   if(op==='tasks.archive'||op==='tasks.archiveRequest'){
    if(!id(input?.taskId)||!id(input.operationId)||!id(input.threadId)||!id(input.readEpoch)||
       !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||
       Object.keys(input).some(key=>!['taskId','operationId','expectedRevision','threadId','readEpoch'].includes(key)))throw Error('task_archive_invalid');
    if(op==='tasks.archiveRequest'){
      if(!owner.archiveRequest)throw Error('task_archive_unavailable');
      return owner.archiveRequest(input);
    }
    if(!owner.archive)throw Error('task_archive_unavailable');
    return owner.archive(input);
   }
   if(op==='tasks.list'){
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('task_overview_invalid');
    const keys=Object.keys(input);
    const valid=input.around!==undefined?id(input.around)&&keys.length===1
     :input.recent===true?keys.every(key=>key==='recent'||key==='cursor')&&
       (input.cursor===undefined||typeof input.cursor==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(input.cursor))
     :keys.every(key=>key==='view'||key==='before')&&
       (input.view===undefined||['visible','archived'].includes(input.view))&&
       (input.before===undefined||Number.isSafeInteger(input.before)&&input.before>=1);
    if(!valid)throw Error('task_overview_invalid');
    return boundedRead(()=>owner.list(input));
   }
   if(op==='tasks.execution'||op==='tasks.call'){
    if(!id(input?.taskId)||!id(input.runId)||Object.keys(input).some(key=>!['taskId','runId',op==='tasks.call'?'callKey':'before'].includes(key))||input.before!==undefined&&(typeof input.before!=='string'||! /^[A-Za-z0-9_-]{1,256}$/.test(input.before)))throw Error('task_execution_invalid');
    if(!owner.execution||!owner.call)throw Error('task_execution_unavailable');
    const selector={taskId:input.taskId,runId:input.runId};
    if(op==='tasks.call'){if(typeof input.callKey!=='string'||! /^[A-Za-z0-9_-]{1,256}$/.test(input.callKey))throw Error('task_execution_invalid');return boundedRead(()=>owner.call!(selector,input.callKey));}
    return boundedRead(()=>owner.execution!(selector,input.before));
   }
   if(!id(input?.id))throw Error('task_overview_invalid');
   if(op==='tasks.detail'){
    if(Object.keys(input).some(key=>!['id','workerId','after','messageId','offset'].includes(key)))throw Error('task_overview_invalid');
    const {workerId,after,messageId,offset}=input;
    if(workerId===undefined){if(after!==undefined||messageId!==undefined||offset!==undefined)throw Error('worker_query_invalid');return boundedRead(()=>owner.detail(input.id));}
    if(!id(workerId)||after!==undefined&&(!Number.isSafeInteger(after)||after<0)||offset!==undefined&&(!Number.isSafeInteger(offset)||offset<0)||messageId!==undefined&&!id(messageId)||offset!==undefined&&messageId===undefined||messageId!==undefined&&after!==undefined)throw Error('worker_query_invalid');
    return boundedRead(()=>owner.detail(input.id,{workerId,...(after!==undefined?{after}:{}),...(messageId!==undefined?{messageId}:{}),...(offset!==undefined?{offset}:{})}));
   }
   if(op==='tasks.summary'&&owner.summary)return owner.summary(input.id);
   if(op==='tasks.progress'&&owner.progress)return owner.progress(input.id);
   if(op==='tasks.origin'&&owner.origin&&id(input.messageId))return owner.origin(input.id,input.messageId);
   throw Error('task_overview_unavailable');
  }
  let path=Object.keys(WEB_CHAT_POST).find(path=>WEB_CHAT_POST[path]!.op===op);
  if(op==='interactions.respond'){
   if(typeof input?.id!=='string'||! /^[\w-]{1,100}$/.test(input.id))throw Error('invalid_interaction_id');
   path='/api/interactions/'+input.id;input=input.input;
  }
  if(!path)throw Error('route_not_found');
  if(path.startsWith('/api/history/')){
    if(!bridge.history)throw Error('history_protocol_required');
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('history_request_invalid');
    if(path==='/api/history/page'){
      const r=input.request;
      if(typeof input.readEpoch!=='string'||input.readEpoch.length>100||!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).some(key=>!['limit','before','after','around','taskId','range','favoriteOrigin','messageLink'].includes(key))||['favoriteOrigin','messageLink'].some(key=>r[key]!==undefined&&(r[key]!==true||!r.around||r.taskId!==undefined))||r.taskId!==undefined&&!id(r.taskId)||r.range!==undefined&&(!r.taskId||typeof r.range!=='string'||r.range.length>600)||['before','after','around'].some(key=>r[key]!==undefined&&(typeof r[key]!=='string'||r[key].length>600)))throw Error('history_request_invalid');
      return (await boundedRead(()=>bridge.history!.page(input,desktop)));
    }
    if(path==='/api/history/process'||path==='/api/history/resolve'){
      if(typeof input.readEpoch!=='string'||input.readEpoch.length>100||typeof input.id!=='string'||!/^[\w:-]{1,100}$/.test(input.id))throw Error('history_request_invalid');
      if(input.itemId!==undefined&&(path!=='/api/history/process'||typeof input.itemId!=='string'||!/^[\w:-]{1,300}$/.test(input.itemId)))throw Error('history_request_invalid');
      return (await boundedRead<unknown>(()=>path==='/api/history/resolve'?bridge.history!.resolve(input):bridge.history!.process(input)));
    }
    if(path==='/api/history/receipts')return (await boundedRead(()=>bridge.history!.receipts(input)));
    if(path==='/api/history/queue'){
      if(input.view!==undefined){
        if(input.view!=='dispatch-v1'||typeof input.readEpoch!=='string'||input.readEpoch.length>100||(input.cursor!==undefined&&(typeof input.cursor!=='string'||input.cursor.length>1000)))throw Error('history_request_invalid');
        if(!bridge.history.dispatchQueue)throw Error('queue_dispatch_unavailable');
        if(input.sources!==undefined&&input.sources!=='all'&&input.sources!=='business'||input.sources==='business'&&!id(input.threadId))throw Error('history_request_invalid');
        return (await boundedRead(()=>bridge.history!.dispatchQueue!({readEpoch:input.readEpoch,cursor:input.cursor,...(input.sources==='business'?{sources:'business' as const,threadId:input.threadId}:input.sources==='all'?{sources:'all' as const}:{})})));
      }
      return (await boundedRead(()=>bridge.history!.queue(input.after??0,input.readEpoch)));
    }
    if(path==='/api/history/interactions'){
      if(input.id!==undefined&&(!id(input.id)||typeof input.readEpoch!=='string'))throw Error('history_request_invalid');
      return await boundedRead(()=>bridge.history!.interactions(input.after??0,input.readEpoch,input.id));
    }
  }
  if(path==='/api/uploads/discard'){
    if(!bridge.media?.discard)throw Error('web_upload_unavailable');
    return (await bridge.media.discard(input));
  }
  if(path==='/api/main/control'){
    if(!bridge.mainControl)throw Error('main_control_unavailable');
    if(!id(input?.threadId)||!id(input.readEpoch))throw Error('main_control_invalid');
    const scope={threadId:input.threadId,readEpoch:input.readEpoch};
    if(input.action==='pause'&&id(input.processId)&&(input.turnId===undefined||typeof input.turnId==='string'&&/^[\w:.-]{1,150}$/.test(input.turnId)))
      return bridge.mainControl({...scope,action:'pause',processId:input.processId,turnId:input.turnId},paired);
    if(input.action==='resume'&&id(input.pauseId))
      return bridge.mainControl({...scope,action:'resume',pauseId:input.pauseId,...(input.input===undefined?{}:{input:conversationInput(input.input)})},paired);
    throw Error('main_control_invalid');
  }
  if(path==='/api/messages'){
    if(!input||typeof input!=='object'||!Object.hasOwn(input,'scope'))return bridge.submit(conversationInput(input),undefined,paired);
    const scope=input.scope,message=conversationInput(input.input);
    if(message.taskReferences?.length!==1||message.scheduleReference||message.interactionId||!id(scope?.threadId)||!id(scope.readEpoch)||
       Object.keys(scope).some(key=>!['threadId','readEpoch'].includes(key))||
       Object.keys(input).some(key=>!['input','scope'].includes(key)))throw Error('task_reference_scope_denied');
    return bridge.submit(message,scope,paired);
  }
  if(path==='/api/messages/interrupt'){
    if(!bridge.queue)throw Error('queue_unavailable');
    const target=input?.target;
    if(typeof target?.messageId!=='string'||typeof target?.generationId!=='string'||! /^[\w:-]{1,100}$/.test(target.messageId)||! /^[\w:-]{1,100}$/.test(target.generationId))throw Error('queue_interrupt_target_invalid');
    return (await bridge.queue.interrupt(conversationInput(input.input),{messageId:target.messageId,generationId:target.generationId},paired));
  }
  if(path==='/api/messages/edit'||path==='/api/messages/cancel'||path==='/api/messages/move'){
    if(!bridge.queue)throw Error('queue_unavailable');
    const messageMove=path.endsWith('/move')&&typeof input?.messageId==='string';
    if((!messageMove&&(typeof input?.requestId!=='string'||! /^[\w:.-]{1,150}$/.test(input.requestId)))||typeof input?.operationId!=='string'||! /^[\w:.-]{1,150}$/.test(input.operationId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)throw Error('queue_mutation_invalid');
    const scoped=input.threadId!==undefined||input.readEpoch!==undefined;
    if(scoped&&(typeof input.threadId!=='string'||!input.threadId||input.threadId.length>150||typeof input.readEpoch!=='string'||!input.readEpoch||input.readEpoch.length>100))throw Error('queue_scope_invalid');
    const change={requestId:input.requestId,operationId:input.operationId,expectedRevision:input.expectedRevision,...(scoped?{threadId:input.threadId,readEpoch:input.readEpoch}:{})};
    if(input.view!==undefined&&(!messageMove||input.view!=='business'))throw Error('queue_mutation_invalid');
    if(path.endsWith('/move')){
      if(!bridge.queue.move)throw Error('queue_move_unavailable');
      if(messageMove){
        if(input.requestId!==undefined||! /^[\w:-]{1,100}$/.test(input.messageId)||!scoped||typeof input.expectedOrderVersion!=='string'||! /^[a-f0-9]{64}$/.test(input.expectedOrderVersion)||(input.beforeMessageId!==null&&(typeof input.beforeMessageId!=='string'||! /^[\w:-]{1,100}$/.test(input.beforeMessageId))))throw Error('queue_move_invalid');
        return (await bridge.queue.move({messageId:input.messageId,beforeMessageId:input.beforeMessageId,operationId:input.operationId,expectedRevision:input.expectedRevision,threadId:input.threadId,readEpoch:input.readEpoch,expectedOrderVersion:input.expectedOrderVersion,...(input.view==='business'?{view:'business' as const}:{})}));
      }
      if(!scoped||typeof input.expectedOrderVersion!=='string'||! /^[a-f0-9]{64}$/.test(input.expectedOrderVersion)||(input.beforeRequestId!==null&&(typeof input.beforeRequestId!=='string'||! /^[\w:-]{1,100}$/.test(input.beforeRequestId))))throw Error('queue_move_invalid');
      return (await bridge.queue.move({...change,threadId:input.threadId,readEpoch:input.readEpoch,expectedOrderVersion:input.expectedOrderVersion,beforeRequestId:input.beforeRequestId}));
    }
    return (path.endsWith('/edit')?await bridge.queue.edit({...change,input:conversationInput(input.input)}):await bridge.queue.cancel(change));
  }
  const interaction = path.match(/^\/api\/interactions\/([\w-]{1,100})$/);
  if (interaction) {
    if (input?.elicitation !== undefined) {
      if (!bridge.respondElicitation || Object.keys(input).length !== 1) throw Error('interaction_response_kind');
      const decision = input.elicitation;
      if (!decision || typeof decision !== 'object' || Array.isArray(decision) || Buffer.byteLength(JSON.stringify(decision)) > 64000)
        throw Error('interaction_response_kind');
      const {action} = decision;
      const extra = action === 'accept' ? 'content' : ['claim','opened','failed'].includes(action) ? 'ticket' : undefined;
      if (!['accept','decline','cancel','claim','opened','failed'].includes(action) ||
          Object.keys(decision).length !== (extra ? 2 : 1) || extra && !Object.hasOwn(decision, extra) ||
          extra === 'ticket' && (typeof decision.ticket !== 'string' || !/^[a-f0-9-]{36}$/.test(decision.ticket)))
        throw Error('interaction_response_kind');
      return bridge.respondElicitation(interaction[1]!, decision);
    }
    if(input&&typeof input==='object'&&Object.hasOwn(input,'optionId')){
      if(!id(input.requestId)||typeof input.optionId!=='string'||!/^[\w-]{1,64}$/.test(input.optionId)||
        Object.keys(input).some(key=>key!=='requestId'&&key!=='optionId'))throw Error('interaction_answer_scope');
      return bridge.respond(interaction[1]!,{requestId:input.requestId,optionId:input.optionId});
    }
    const valid = conversationInput({...input,interactionId:interaction[1]!});
    return (await bridge.respond(interaction[1]!, { requestId: valid.requestId, text: valid.text,...(valid.questionAnswers?{questionAnswers:valid.questionAnswers}:{}) },paired));
  }
  throw Error('route_not_found');
 };
}
