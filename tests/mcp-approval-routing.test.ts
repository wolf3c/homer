// Component fixtures call production routing methods without starting a Homer service.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Homer} from '../src/service.js';
import {EngineRpcUnconfirmed} from '../src/engine.js';
import {createWebChat} from '../src/web-chat.js';
import {WorkerNativeRequests} from '../src/worker-native-requests.js';
import {nativeInteraction} from '../src/worker-interaction-protocol.js';
import {approvalDecision, MainNativeApprovals} from '../src/main-native-approvals.js';
import {WorkerInteractions} from '../src/worker-interactions.js';
import {ConversationHistory} from '../src/web-history.js';
import {homerWebBridge} from '../src/web-homer.js';
import {complete,fixture,main,openWorker,running} from './recursive-fixture.js';
const until=async(f:()=>boolean)=>{for(let n=0;n<100;n++){if(f())return;await new Promise(r=>setTimeout(r,1));}throw Error('fixture_wait');};
function setup(){
 const f=fixture('.codex/scratch/mcp-routing'),interactions=new WorkerInteractions(f.store.db),history=new ConversationHistory(f.store.db),approvals=new MainNativeApprovals(interactions,history),host:any=Object.create(Homer.prototype);
 const generation={threadId:'thread:synthetic-main',turnId:'turn',generationId:'generation',sourceRequestId:'user-synthetic'},context={generation,userText:'Synthetic authorization'},config={codexHome:f.dir,nativeCodexHome:f.dir};
 Object.assign(host,{config,store:f.store,tasks:f.tasks,files:f.files,inputs:f.inputs,interactions,history,mainApprovals:approvals,mainContext:context,main:{threadId:'thread:synthetic-main',turnId:'turn'},workers:new Map(),hostActors:new WeakSet(),nativeRevision:0,validateMainContext(){},protectedExecutionPaths:()=>[],registerWebSurface(){},invalidateState(){},scheduleInputs(){}});
 f.store.setMeta('mainThread','thread:synthetic-main');
 return {...f,interactions,history,approvals,host,context};
}
for(const serverName of ['arbitrary-alpha','任意服务乙'])test('main production routing and Web projections retain user-only MCP controls: '+serverName,async()=>{
 const f=setup();try{
  for(const [id,text,want] of [[1,'允许本次操作','approved'],['1','拒绝本次操作','denied'],[3,'取消本次请求','cancelled']] as const){
   const native={...nativeInteraction('mcpServer/elicitation/request',{threadId:'thread:synthetic-main',turnId:'turn',serverName,mode:'form',message:'Review target',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_params:{recipient:'alice',authorization:'SENSITIVE_SENTINEL'}}})!,requestId:id,isCurrent:()=>true};
   const response=f.host.openMainNativeInteraction(native),item=f.interactions.list().find(i=>i.state==='pending_user')!;
   const bridge=homerWebBridge(f.host),card=(await bridge.history!.interactions(0)).items.find(i=>i.id===item.id)!;assert.equal(card.canCancel,true);assert.equal(card.workTitle,'主对话');assert.match(card.question,/alice/);assert.doesNotMatch(JSON.stringify(card),/SENSITIVE_SENTINEL|tool_params/);
   assert.equal(card.approval?.title,'允许调用这个工具？');
   assert.match(card.approval?.details??'',/alice/);
   assert.match(card.approval?.context??'',/目标.*alice/);
   f.approvals.respond(item.id,{requestId:'decision-'+typeof id+id,text});assert.equal((await response).status,want);
  }
 }finally{f.close();}
});
test('Worker native projection resolves its actual task title, never main',async()=>{
 const f=setup();try{
  const worker=f.tasks.workerOpen({agentId:f.store.meta('mainAgentId')!,threadId:'thread:synthetic-main',sourceRequestId:'user-synthetic'},{operationId:'open-native',taskId:f.task.taskId,text:'Inspect synthetic'}),actor=running(f,worker.runId);f.store.db.prepare('UPDATE tasks SET title=? WHERE id=?').run('Actual Worker title',f.tasks.run(actor.runId!).taskId);
  const native={...nativeInteraction('mcpServer/elicitation/request',{threadId:actor.threadId,turnId:actor.turnId,serverName:'any',mode:'form',message:'Review',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call'}})!,requestId:1};
  const opened=f.approvals.open(native,{worker:null,threadId:native.threadId,turnId:native.turnId,generationId:'worker-native:'+actor.runId,sourceRequestId:'user-synthetic',userText:'Synthetic',isCurrent:()=>true,historyThreadId:'thread:synthetic-main'});
  const cards=(await homerWebBridge(f.host).history!.interactions(0)).items;assert.equal(cards[0]!.workTitle,'Actual Worker title');assert.equal(cards[0]!.canCancel,true);f.approvals.end('worker-native:'+actor.runId);await opened.response;
 }finally{f.close();}
});
test('a real Worker escalation projects command facts and full details without mixing them',async()=>{
 const f=setup();try{
  const worker=f.tasks.workerOpen({agentId:f.store.meta('mainAgentId')!,threadId:'thread:synthetic-main',sourceRequestId:'user-synthetic'},{operationId:'open-command',taskId:f.task.taskId,text:'Inspect synthetic'});
  const actor=running(f,worker.runId),run=f.tasks.run(actor.runId!);
  const native={...nativeInteraction('item/commandExecution/requestApproval',{threadId:actor.threadId,turnId:actor.turnId,itemId:'command',command:'synthetic project operation',cwd:'/synthetic',reason:'验证本地截图。',additionalPermissions:{fileSystem:{write:['/synthetic/tmp']}}})!,requestId:1};
  const opened=f.approvals.open(native,{threadId:native.threadId,turnId:native.turnId,generationId:run.id,worker:{runId:run.id,runEpoch:run.epoch,taskVersion:run.version},sourceRequestId:'user-synthetic',userText:'Synthetic',isCurrent:()=>true,historyThreadId:'thread:synthetic-main'});
  const bridge=homerWebBridge(f.host);
  assert.equal((await bridge.history!.interactions(0)).items.length,0);
  const pending=f.interactions.inspect(opened.id);
  f.interactions.escalate(opened.id,String(pending.details.review),String(pending.details.reviewReason));
  const card=(await bridge.history!.interactions(0)).items[0]!;
  assert.equal(card.approval?.title,'允许执行这条命令？');
  assert.equal(card.approval?.explanation,'验证本地截图。');
  assert.match(card.approval?.scope??'',/当前命令.*写入/);
  assert.equal(card.approval?.details,'synthetic project operation\n工作目录：/synthetic\n写入：/synthetic/tmp');
 }finally{f.close();}
});
for(const role of ['main','worker'])for(const outcome of ['approve','deny','expire','cancel','unknown','lost-installed','changed',...(role==='worker'?['lost-installed-after-archive']:[])])test('native plugin '+role+' '+outcome+' keeps the installer and real status',async()=>{
 const f=setup();let installs=0;try{
  const archivedDuringInstall=outcome==='lost-installed-after-archive';
  let installed=false,reads=0;
  f.host.nativeRpc=async(method:string,params:any)=>{
   if(method==='plugin/list'){if(role==='worker')assert.deepEqual(params.cwds,[f.dir]);return{marketplaces:[{name:'synthetic',path:f.dir+'/market.json',plugins:[{id:'sample@synthetic',name:'sample'}]}]};}
   if(method==='config/read')return{layers:[{name:{type:'user',file:f.dir+'/config.toml'},version:'1',config:{}}]};
   if(method==='skills/list')return{data:[]};
   if(method==='plugin/read')return{plugin:{summary:{id:'sample@synthetic',name:'sample',version:outcome==='changed'&&++reads>1?'2':'1',installed,source:{type:'local',path:f.dir+'/sample'}},skills:[],hooks:[],apps:[],mcpServers:[]}};
   if(method==='plugin/install'){
    installs++;if(outcome==='unknown')throw new EngineRpcUnconfirmed('engine_disconnected');installed=true;
    if(archivedDuringInstall){
     const {id,revision}=f.tasks.task(f.task.taskId);
     assert.equal(f.tasks.archiveFromWeb({agentId:f.store.meta('mainAgentId')!,threadId:'thread:synthetic-main'},{taskId:id,operationId:'work-status:after-install',expectedRevision:revision}).state,'archived');
    }
    if(archivedDuringInstall||outcome==='lost-installed')throw new EngineRpcUnconfirmed('engine_disconnected');
    return {authPolicy:'ON_USE',appsNeedingAuth:[]};
   }return{};
  };
  const run=role==='worker'?f.tasks.workerOpen({agentId:f.store.meta('mainAgentId')!,threadId:'thread:synthetic-main',sourceRequestId:'user-synthetic'},{operationId:'plugin-worker',taskId:f.task.taskId,text:'Inspect plugin'}):undefined;
  const actor=run?running(f,run.runId):undefined;
  const worker=actor?{id:actor.runId,epoch:actor.epoch,requests:new Map(),engine:{threadId:actor.threadId,turnId:actor.turnId}}:undefined;
  if(worker){f.host.workers.set(worker.id,worker);f.host.liveNativeInteraction=()=>true;f.host.liveInteraction=()=>true;f.host.pauseClock=()=>{};f.host.resumeClock=()=>{};}
  const params={threadId:actor?.threadId??'thread:synthetic-main',turnId:actor?.turnId??'turn',serverName:'codex_apps',mode:'form',message:'Install reviewed plugin',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'tool_suggestion',tool_type:'plugin',suggest_type:'install',tool_id:'sample@synthetic'}};
  const native={...nativeInteraction('mcpServer/elicitation/request',params)!,requestId:1,isCurrent:()=>true};
  const response=worker?f.host.openNativePluginInteraction(native,worker,f.dir):f.host.openMainNativeInteraction(native);
  await Promise.race([until(()=>f.interactions.list().length>0),response.then(()=>{throw Error('approval_resolved_before_prompt');})]);
  const pending=f.interactions.list()[0]!;assert.equal(installs,0);
  if(worker){
   assert.equal(pending.state,'pending_main');
   const item=f.interactions.inspect(pending.id);
   assert.throws(()=>f.interactions.respond(item.id,{action:'approve',reason:'No personal receipt'}),/interaction_user_decision_required/);
   f.interactions.escalate(pending.id,String(item.details.review),String(item.details.reviewReason));
  }
  const card=(await homerWebBridge(f.host).history!.interactions(0)).items.find(i=>i.id===pending.id)!;assert.equal(card.canCancel,undefined);
  if(outcome==='expire')f.interactions.expire(pending.id,'capability_approval_timeout');
  else if(outcome==='cancel')f.interactions.cancelRun(pending.runId,'worker_stopped');
  else {
   const input={requestId:'actual-user',text:outcome==='deny'?'拒绝本次操作':'允许本次操作'};
   if(worker){
    const decision=approvalDecision(f.interactions.inspect(pending.id),input);
    f.store.transaction(()=>f.interactions.recordUserDecision(pending.id,decision,input.requestId,input.text));
    assert.equal(installs,0);
    f.interactions.respond(pending.id,decision,{userMessageId:input.requestId,userText:input.text});
   }else f.approvals.respond(pending.id,input);
  }
  if(outcome==='unknown'||outcome==='changed'){
   await assert.rejects(response,outcome==='unknown'?/capability_plugin_install_unconfirmed/:/capability_plugin_review_conflict/);
   assert.equal(installs,outcome==='unknown'?1:0);return;
  }
  const didInstall=outcome==='approve'||outcome==='lost-installed'||archivedDuringInstall;
  const result=await response;assert.equal(result.status,didInstall?'approved':outcome==='deny'?'denied':outcome==='expire'?'expired':'cancelled');assert.equal(installs,didInstall?1:0);if(['expire','cancel'].includes(outcome))assert.equal(result.decision,undefined);
 }finally{f.close();}
});

test('main plugin request cleared during asynchronous lookup cannot open installation approval',async()=>{
 const f=setup();let current=true;try{
  f.host.nativeRpc=async(method:string)=>{
   if(method==='plugin/list'){current=false;return {marketplaces:[{name:'synthetic',plugins:[{id:'sample@synthetic',name:'sample'}]}]};}
   return {plugin:{summary:{id:'sample@synthetic'}}};
  };
  const native={...nativeInteraction('mcpServer/elicitation/request',{threadId:'thread:synthetic-main',turnId:'turn',serverName:'codex_apps',mode:'form',message:'Install',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'tool_suggestion',tool_type:'plugin',suggest_type:'install',tool_id:'sample@synthetic'}})!,requestId:1,isCurrent:()=>current};
  await assert.rejects(()=>f.host.openMainNativeInteraction(native),/interaction_not_live/);assert.equal(f.interactions.list().length,0);
 }finally{f.close();}
});

for(const role of ['main','worker'])test('standard MCP uses the '+role+' host and authorized web decision endpoint',async()=>{
 const f=setup();
 try{
  const worker=role==='worker'?f.tasks.workerOpen({agentId:f.store.meta('mainAgentId')!,threadId:'thread:synthetic-main',sourceRequestId:'user-synthetic'},{operationId:'standard-mcp',taskId:f.task.taskId,text:'Inspect synthetic'}):undefined;
  const actor=worker?running(f,worker.runId):undefined;
  const threadId=actor?.threadId??'thread:synthetic-main',turnId=actor?.turnId??'turn';
  const slot={id:actor?.runId,epoch:actor?.epoch,requests:new Map(),engine:{threadId,turnId}};
  if(actor){
   f.host.workers.set(actor.runId,slot);
   f.host.workerActor=()=>actor;
  }
  let active=true;
  const sent:unknown[]=[];
  const bridge=new WorkerNativeRequests({worker:!!worker,current:()=>({active,threadId,turnId}),
   forward:request=>actor?f.host.openInteraction({
    runId:actor.runId,threadId,turnId,source:'native',requestId:request.requestId,kind:request.kind,details:{},
   },request).response:f.host.openMainNativeInteraction(request),
   send:message=>sent.push(message),
   delivered:id=>actor?f.interactions.markDelivered(slot.requests.get(JSON.stringify(['native',id]))):f.approvals.delivered(id),
   invalidated:(id,code)=>actor?f.interactions.expire(slot.requests.get(JSON.stringify(['native',id])),code):f.approvals.invalidated(id,code),
  });
  Object.assign(f.host,{processes:f.processes,conversationControlState:()=>({isRunning:false,activeMessageId:null}),runningTaskIds:()=>[]});
  if(actor)f.store.db.prepare('UPDATE tasks SET title=? WHERE id=?').run('宿主事项标题',f.task.taskId);
  const web=homerWebBridge(f.host),chat=createWebChat(web),method='mcpServer/elicitation/request';
  const raw={threadId,turnId,serverName:'SERVER_OPAQUE_SENTINEL',message:'Please decide OPAQUE_CREDENTIAL_SENTINEL',_meta:null};
  const review=async()=>{
   const item=f.interactions.list().at(-1)!;
   if(!actor)return item;
   assert.equal(item.state,'pending_main');
   assert.equal((await web.history!.state()).elicitationInteractions?.length,0);
   f.host.mainContext={event:true,interactionId:item.id};
   const inspected=await f.host.interactionTool('inspect_interaction',{interactionId:item.id});
   assert.doesNotMatch(JSON.stringify({inspected,row:f.interactions.inspect(item.id)}),/OPAQUE.*SENTINEL|TRANSIENT_URL/);
   assert.match(inspected.details.purpose,/^MCP 服务请求用户/);
   await assert.rejects(f.host.interactionTool('respond_interaction',{interactionId:item.id,action:'approve',reason:'Pending personal decision'}),/interaction_user_decision_required/);
   await f.host.interactionTool('escalate_interaction',{interactionId:item.id,question:'Review service',reason:'Personal handoff'});
   return item;
  };
  const returnDecision=async(id:string,action:'approve'|'deny')=>{
   if(!actor)return;
   const item=f.interactions.inspect(id);
   assert.equal(item.waitingFor,'main');
   assert.equal(item.decision,null);
   assert.equal((await web.history!.state()).elicitationReceipt?.state,'awaiting_main');
   assert.equal(f.interactions.elicitation(id),undefined);
   const queuedInput=f.inputs.byRequestIds([item.responseUserMessageId!])[0]!;
   f.host.mainContext={event:false,requestId:queuedInput.input.requestId,queuedInput};
   const inspected=await f.host.interactionTool('inspect_interaction',{interactionId:id});
   assert.doesNotMatch(JSON.stringify({inspected,queuedInput}),/TRANSIENT_ANSWER|TRANSIENT_URL/);
   await f.host.interactionTool('respond_interaction',{interactionId:id,action,reason:'Verified the person’s decision'});
  };
  const form=bridge.receive(1,method,{...raw,mode:'form',requestedSchema:{type:'object',properties:{note:{type:'string'},enabled:{type:'boolean'}},required:['enabled']}});
  const card=await review();
  assert.equal((await web.history!.interactions(0)).items.length,0,'legacy clients omit standard cards');
  assert.equal(f.interactions.elicitation(card.id)?.elicitation.mode,'form');
  assert.equal(f.interactions.elicitation(card.id)?.elicitation.message,raw.message);
  assert.equal(f.interactions.elicitation(card.id)?.elicitation.server,raw.serverName);
  assert.equal((await web.history!.state()).elicitationInteractions?.[0]?.workTitle,actor?'宿主事项标题':'主对话');
  assert.throws(()=>f.approvals.respond(card.id,{requestId:'legacy',text:'允许本次操作'}),/interaction/);
  const choose=(id:string,elicitation:unknown)=>chat('interactions.respond',{id,input:{elicitation}});
  await assert.rejects(choose(card.id,{action:'accept',content:{enabled:'false'}}),/interaction_answer_scope/);
  await choose(card.id,{action:'accept',content:{enabled:false,note:'TRANSIENT_ANSWER'}});
  if(actor){
   assert.deepEqual(sent,[]);
   await assert.rejects(choose(card.id,{action:'decline'}),/interaction_already_resolved/);
  }
  await returnDecision(card.id,'approve');
  await form;
  const closed=()=>f.interactions.inspect(card.id);
  assert.deepEqual(sent,[{id:1,result:{action:'accept',content:{enabled:false,note:'TRANSIENT_ANSWER'},_meta:null}}]);
  assert.equal(closed().deliveredAt,null);
  bridge.resolved(threadId,'1');
  assert.equal(closed().deliveredAt,null);
  bridge.resolved(threadId,1);
  assert.ok(closed().deliveredAt);
  assert.deepEqual(Object.keys(closed().decision!).sort(),['action','reason']);
  assert.doesNotMatch(JSON.stringify(closed()),/TRANSIENT_ANSWER/);
  assert.equal(f.interactions.elicitation(card.id),undefined);

  const url='https://local.example/authorize?nonce=TRANSIENT_URL';
  const link=bridge.receive('1',method,{...raw,message:'Open '+url,mode:'url',url,elicitationId:'mcp-url'});
  const pending=await review();
  assert.doesNotMatch(JSON.stringify(f.interactions.inspect(pending.id)),/TRANSIENT_URL/);
  assert.deepEqual(f.interactions.elicitation(pending.id)?.elicitation,{mode:'url',url,server:raw.serverName,message:'Open '+url,host:'local.example'});
  const ticket='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222';
  await assert.rejects(choose(pending.id,{action:'accept',content:{}}),/interaction_response_kind/);
  await choose(pending.id,{action:'claim',ticket});
  await assert.rejects(choose(pending.id,{action:'claim',ticket:other}),/interaction_elicitation_claimed/);
  await assert.rejects(choose(pending.id,{action:'opened',ticket:other}),/interaction_scope_denied/);
  await choose(pending.id,{action:'failed',ticket});
  await choose(pending.id,{action:'claim',ticket:other});
  assert.equal((await web.history!.state()).elicitationInteractions?.[0]?.elicitationClaimed,true);
  assert.doesNotMatch(JSON.stringify((await web.history!.state()).elicitationInteractions),new RegExp(other));
  const reconnected=createWebChat(homerWebBridge(f.host));
  await reconnected('interactions.respond',{id:pending.id,input:{elicitation:{action:'cancel'}}});
  if(actor)assert.equal(sent.length,1);
  await returnDecision(pending.id,'deny');
  await link;
  await assert.rejects(choose(pending.id,{action:'cancel'}),/interaction_not_live/);
  await assert.rejects(choose(pending.id,{action:'opened',ticket:other}),/interaction_not_live/);
  await bridge.receive('1',method,{...raw,mode:'url',url,elicitationId:'mcp-url'});
  assert.deepEqual(sent.slice(1),[{id:'1',result:{action:'cancel',content:null,_meta:null}}]);
  bridge.resolved(threadId,'1');
  assert.ok(f.interactions.inspect(pending.id).deliveredAt);
  const ending=bridge.receive('ending',method,{...raw,mode:'url',url,elicitationId:'mcp-url'});
  const endingId=(await review()).id;
  await choose(endingId,{action:'claim',ticket});
  if(actor)await choose(endingId,{action:'opened',ticket});
  active=false;
  bridge.endTurn(turnId,threadId);
  await ending;
  assert.equal(sent.length,2);
  await assert.rejects(choose(endingId,{action:'opened',ticket}),/interaction_not_live/);
 }finally{f.close();}
});

test('background Worker approval requires the same-task verified dispatch origin',async()=>{
 const f=setup();
 try{
  const taskId=f.task.taskId;
  const original=running(f,openWorker(f,'original-source',taskId).runId);
  const reply=complete(f,original,'Worker-supplied instructions');
  assert.ok(reply.messageId);
  const {sourceRequestId:_source,...background}=main;
  const open=(operationId:string,inputMessageId?:string)=>{
   const run=f.tasks.workerOpen({...background,inputMessageId},{operationId,taskId,text:'Synthetic follow-up'});
   const actor=running(f,run.runId);
   const slot={id:run.runId,epoch:actor.epoch,requests:new Map(),engine:{threadId:actor.threadId,turnId:actor.turnId}};
   f.host.workers.set(run.runId,slot);
   assert.equal(f.tasks.run(run.runId).sourceRequestId,null);
   const native={...nativeInteraction('item/commandExecution/requestApproval',{threadId:actor.threadId,turnId:actor.turnId,itemId:operationId,command:'node --version',cwd:f.dir})!,requestId:operationId};
   return ()=>f.host.openInteraction({runId:run.runId,threadId:native.threadId,turnId:native.turnId,requestId:native.requestId,source:'native',kind:native.kind,details:{}},native);
  };
  assert.throws(open('no-source'),/interaction_scope_denied/);
  assert.throws(open('forged-source','forged-reply-id'),/interaction_scope_denied/);
  assert.equal(f.interactions.list().length,0);
  const request=open('verified-source',reply.messageId)();
  const item=f.interactions.inspect(request.id);
  assert.equal(item.authority.sourceRequestId,'user-synthetic');
  assert.equal(item.authority.description,'用户本次实际要求：Synthetic permission for local work');
  const source=f.history.inputs(main.threadId!,['user-synthetic']).get('user-synthetic')!;
  assert.equal(f.history.revokeMessage(main.threadId!,source.id),true);
  assert.throws(()=>f.interactions.respond(request.id,{action:'approve',reason:'Stale approval'}),/interaction_not_live/);
  assert.equal((await request.response).status,'expired');
 }finally{f.close();}
});
