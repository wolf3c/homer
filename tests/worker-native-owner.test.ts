// Synthetic protocol/user receipts only, no real permission or model calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Homer} from '../src/service.js';
import {CodexEngine} from '../src/engine.js';
import {WorkerInteractions} from '../src/worker-interactions.js';
import {approvalDecision, MainNativeApprovals} from '../src/main-native-approvals.js';
import {ConversationHistory} from '../src/web-history.js';
import {fixture,openWorker,running,main} from './recursive-fixture.js';
function setup(){
 const f=fixture('.codex/scratch/worker-native-subagent-convergence-implementation-20261024/native-owner'),worker=openWorker(f),actor=running(f,worker.runId),host:any=Object.create(Homer.prototype);
 const config={workspace:f.files.workspace,runtime:f.dir,codexHome:f.dir,nativeCodexHome:f.dir,codexBin:'/usr/bin/false',model:'synthetic',requiresOpenaiAuth:false,stopGraceMs:100};
 const engine=new CodexEngine(config,{cwd:f.files.workspace,readRoots:[],instructions:'Synthetic',role:'worker',tools:[],onInteraction:r=>host.openInteraction({runId:actor.runId!,threadId:r.threadId,turnId:r.turnId,requestId:r.requestId,source:'native',kind:r.kind,details:{method:r.method,params:r.details}},r).response},async()=>{throw Error('dynamic_child_tool_must_not_run');});
 engine.threadId=actor.threadId;engine.turnId=actor.turnId;engine['active']={} as any;
 const sent:any[]=[],slot={id:actor.runId!,epoch:actor.epoch!,engine,requests:new Map()},workers=new Map([[slot.id,slot]]),history=new ConversationHistory(f.store.db);
 const interactions=new WorkerInteractions(f.store.db,{waiting:()=>host.syncInteractionWaiting(slot)}),approvals=new MainNativeApprovals(interactions,history);
 Object.assign(host,{config,store:f.store,tasks:f.tasks,files:f.files,inputs:f.inputs,history,workers,interactions,mainApprovals:approvals,hostActors:new WeakSet(),protectedExecutionPaths:()=>[],invalidateState(){}});
 engine['send']=m=>{sent.push(m);};
 engine.on('interactionWaiting',()=>host.syncInteractionWaiting(slot));
 engine.on('interactionDelivered',id=>interactions.markDelivered(slot.requests.get(JSON.stringify(['native',id]))));
 engine.on('interactionInvalidated',(id,code)=>{const key=slot.requests.get(JSON.stringify(['native',id]));if(key)interactions.expire(key,code);});
 const respond=(id:string,input:{requestId:string;text:string})=>{
  const item=interactions.inspect(id);
  if(item.state==='pending_main')interactions.escalate(id,'Review operation','Requires a user decision');
  const decision=approvalDecision(item,input);
  f.store.transaction(()=>interactions.recordUserDecision(id,decision,input.requestId,input.text));
  assert.equal(sent.some(message=>message.id===item.requestId),false);
  return interactions.respond(id,decision,{userMessageId:input.requestId,userText:input.text});
 };
 const receive=(m:unknown)=>engine['receive'](JSON.stringify(m));
 const request=(id:number,threadId='native-child-'+id,turnId='child-turn-'+id,refusal='decline')=>receive({id,method:'item/commandExecution/requestApproval',params:{threadId,turnId,itemId:'cmd-'+id,command:'node --version',cwd:f.dir,availableDecisions:['accept',refusal]}});
 return {...f,actor,engine,sent,host,slot,interactions,approvals,request,receive,respond};
}
test('same connection child approvals resolve allow/deny once; first-in last-out rpc wait',async()=>{
 const f=setup();try{
  const a=f.request(1),b=f.request(2);
  assert.equal(f.tasks.run(f.slot.id).phase,'rpc_wait');assert.equal(f.interactions.list().length,2);
  const [one,two]=f.interactions.list();assert.equal(one!.threadId,'native-child-1');
  f.interactions.escalate(one!.id,'Review operation','Requires a user decision');
  assert.throws(()=>f.interactions.respond(one!.id,{action:'approve',reason:'forged'}),/interaction_user_decision_required/);
  f.respond(one!.id,{requestId:'synthetic-user-allow',text:'允许本次操作'});await a;
  assert.equal(f.tasks.run(f.slot.id).phase,'rpc_wait');assert.deepEqual(f.sent,[{id:1,result:{decision:'accept'}}]);
  await f.receive({method:'serverRequest/resolved',params:{threadId:'native-child-1',requestId:1}});
  assert.ok(f.interactions.inspect(one!.id).deliveredAt);
  f.respond(two!.id,{requestId:'synthetic-user-deny',text:'拒绝本次操作'});await b;
  assert.equal(f.tasks.run(f.slot.id).phase,'executing');assert.deepEqual(f.sent[1],{id:2,result:{decision:'decline'}});
  await f.request(2);assert.equal(f.sent.length,2);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

test('Main directly reviews successive Worker native operations without user receipts or duplicate execution',async()=>{
 const f=setup();try{
  const requests=[
   {method:'item/commandExecution/requestApproval',details:{command:'synthetic modify about page'},decision:{action:'approve',reason:'Necessary implementation'},result:{decision:'accept'}},
   {method:'item/commandExecution/requestApproval',details:{command:'synthetic test about page'},decision:{action:'approve',reason:'Necessary verification'},result:{decision:'accept'}},
   {method:'item/commandExecution/requestApproval',details:{command:'synthetic preview --corrected'},decision:{action:'approve',reason:'Correct the preview within the same task'},result:{decision:'accept'}},
   {method:'item/fileChange/requestApproval',details:{},decision:{action:'approve',reason:'Related file change'},result:{decision:'accept'}},
   {method:'item/permissions/requestApproval',details:{permissions:{fileSystem:{read:[f.dir],write:[f.dir+'/output']}}},decision:{action:'approve',reason:'Only the necessary requested write access',permissions:{fileSystem:{write:[f.dir+'/output']}}},result:{permissions:{fileSystem:{read:null,write:[f.dir+'/output']}},scope:'turn'}},
   {method:'mcpServer/elicitation/request',details:{serverName:'synthetic',mode:'form',message:'Read synthetic task facts',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'read_task_facts',tool_params:{}}},decision:{action:'approve',reason:'Read facts required by the task'},result:{action:'accept',content:null,_meta:null}},
  ];
  for(const [index,request] of requests.entries()){
   const id=index+1,threadId='native-child',turnId='child-turn',itemId='operation-'+id;
   if(request.method==='item/fileChange/requestApproval')await f.receive({method:'item/started',params:{threadId,turnId,item:{type:'fileChange',id:itemId,changes:[{path:f.dir+'/about.ts',kind:{type:'add'},diff:'+Synthetic about page'}]}}});
   const pending=f.receive({id,method:request.method,params:{threadId,turnId,itemId,cwd:f.dir,availableDecisions:['accept','decline'],...request.details}});
   const item=f.interactions.list().at(-1)!;
   f.host.mainContext={event:true,interactionId:item.id};
   const args={interactionId:item.id,...request.decision};
   await assert.rejects(f.host.interactionTool('respond_interaction',args),/interaction_inspection_required/);
   const inspected=await f.host.interactionTool('inspect_interaction',{interactionId:item.id});
   assert.equal(inspected.state,'pending_main');assert.ok(f.interactions.inspect(item.id).details.review);
   if(request.method==='item/permissions/requestApproval'){
    await assert.rejects(f.host.interactionTool('respond_interaction',{...args,permissions:{fileSystem:{write:[f.dir+'/unrequested']}}}),/interaction_permission_scope/);
    assert.equal(f.interactions.inspect(item.id).state,'pending_main');
   }
   assert.equal((await f.host.interactionTool('respond_interaction',args)).duplicate,false);
   await pending;
   assert.equal((await f.host.interactionTool('respond_interaction',args)).duplicate,true);
   assert.deepEqual(f.sent.at(-1),{id,result:request.result});
   assert.equal(f.sent.filter(message=>message.id===id).length,1);
   const decided=f.interactions.inspect(item.id);
   assert.equal(decided.state,'approved');assert.equal(decided.userQuestion,null);assert.equal(decided.responseUserMessageId,null);
   await f.receive({method:'serverRequest/resolved',params:{threadId,requestId:id}});
   assert.ok(f.interactions.inspect(item.id).deliveredAt);
  }
  assert.equal(f.interactions.list().some(item=>item.state==='pending_user'),false);
  assert.equal(f.tasks.run(f.slot.id).phase,'executing');
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

test('escalated Worker approvals reject forged and cross-request receipts and preserve user refusals',async()=>{
 const f=setup();try{
  const a=f.request(1),b=f.request(2),[one,two]=f.interactions.list();
  for(const item of [one!,two!])f.interactions.escalate(item.id,'Review operation','Requires the user');
  const approve={action:'approve' as const,reason:'Apply the actual decision'};
  assert.throws(()=>f.interactions.respond(one!.id,approve,{userMessageId:'forged',userText:'允许本次操作'}),/interaction_user_decision_required/);
  f.store.transaction(()=>f.interactions.recordUserDecision(one!.id,approve,'actual-user-a','允许本次操作'));
  assert.equal(f.sent.length,0);
  assert.throws(()=>f.interactions.respond(two!.id,approve,{userMessageId:'actual-user-a',userText:'允许本次操作'}),/interaction_user_decision_required/);
  f.interactions.respond(one!.id,approve,{userMessageId:'actual-user-a',userText:'允许本次操作'});await a;
  const deny={action:'deny' as const,reason:'User refused'};
  f.store.transaction(()=>f.interactions.recordUserDecision(two!.id,deny,'actual-user-b','拒绝本次操作'));
  assert.throws(()=>f.interactions.respond(two!.id,approve,{userMessageId:'actual-user-b',userText:'允许本次操作'}),/interaction_user_decision_required/);
  f.interactions.respond(two!.id,deny,{userMessageId:'actual-user-b',userText:'拒绝本次操作'});await b;
  assert.deepEqual(f.sent,[{id:1,result:{decision:'accept'}},{id:2,result:{decision:'decline'}}]);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});
test('child end invalidates its own callback, parent end fences all remaining callbacks',async()=>{
 const f=setup();try{
  const a=f.request(1),b=f.request(2);
  await f.receive({method:'turn/completed',params:{threadId:'native-child-1',turn:{id:'child-turn-1',status:'completed'}}});await a;
  assert.equal(f.interactions.list()[0]!.state,'expired');assert.equal(f.tasks.run(f.slot.id).phase,'rpc_wait');
  assert.throws(()=>f.respond(f.interactions.list()[0]!.id,{requestId:'late',text:'允许本次操作'}),/not_live/);
  f.engine['nativeRequests'].endTurn(f.actor.turnId!,f.actor.threadId!);await b;
  assert.equal(f.sent.length,0);assert.equal(f.tasks.run(f.slot.id).phase,'executing');
  assert.equal(f.interactions.list()[1]!.state,'expired');
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});
test('old Worker epoch refuses child callback; dynamic child tools remain parent thread/turn scoped',async()=>{
 const f=setup();try{
  await f.receive({id:90,method:'item/tool/call',params:{threadId:'native-child',turnId:'child-turn',callId:'forged',tool:'inspect_attachment',arguments:{assetId:'synthetic',revision:1}}});
  assert.equal(f.sent[0].result.success,false);
  f.tasks.workerStop(main,{operationId:'stop',workerId:f.tasks.run(f.actor.runId!).workerId,reason:'Synthetic stop'});
  await f.request(1);assert.equal(f.interactions.list().length,0);assert.ok(f.sent[1].error);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});
test('child file approvals retain exact native item context across concurrent child threads',async()=>{
 const f=setup();try{
  const pending:Promise<void>[]=[];
  for(const id of [1,2]){
   const threadId='file-child-'+id,turnId='file-turn-'+id,path=f.dir+'/synthetic-'+id+'.txt';
   await f.receive({method:'item/started',params:{threadId,turnId,item:{type:'fileChange',id:'same-local-item',changes:[{path,kind:{type:'add'},diff:'+Synthetic'}]}}});
   pending.push(f.receive({id,method:'item/fileChange/requestApproval',params:{threadId,turnId,itemId:'same-local-item',reason:'Synthetic file change',availableDecisions:['accept','decline']}}));
  }
  const items=f.interactions.list();assert.equal(items.length,2);
  for(const [i,item] of items.entries()){
   const details=f.interactions.inspect(item.id).details as any;
   assert.equal(details.params.operation.changes[0].path,f.dir+'/synthetic-'+(i+1)+'.txt');
   f.respond(item.id,{requestId:'synthetic-file-'+i,text:i?'拒绝本次操作':'允许本次操作'});
  }
  await Promise.all(pending);assert.deepEqual(f.sent.map(m=>m.result.decision),['accept','decline']);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

test('ordinary MCP Worker child cancel preserves typed ids, actual user receipts and epoch ownership',async()=>{
 const f=setup();try{
  const method='mcpServer/elicitation/request',params={threadId:'native-child',turnId:'child-turn',serverName:'unregistered-server',mode:'form',message:'Review',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_params:{recipient:'alice',token:'SENSITIVE_SENTINEL'}}};
  const a=f.receive({id:1,method,params}),b=f.receive({id:'1',method,params});assert.equal(f.interactions.list().length,2);
  const [one,two]=f.interactions.list();assert.equal(one!.threadId,'native-child');assert.notEqual(one!.requestId,two!.requestId);
  f.respond(one!.id,{requestId:'actual-cancel',text:'取消本次请求'});await a;
  await f.receive({method:'serverRequest/resolved',params:{threadId:'native-child',requestId:1}});assert.ok(f.interactions.inspect(one!.id).deliveredAt);
  f.respond(two!.id,{requestId:'actual-deny',text:'拒绝本次操作'});await b;
  assert.deepEqual(f.sent,[{id:1,result:{action:'cancel',content:null,_meta:null}},{id:'1',result:{action:'decline',content:null,_meta:null}}]);
  assert.doesNotMatch(JSON.stringify(f.store.db.prepare('SELECT * FROM worker_interactions').all()),/SENSITIVE_SENTINEL/);
  const c=f.receive({id:3,method,params});f.slot.epoch++;
  assert.throws(()=>f.respond(f.interactions.list().at(-1)!.id,{requestId:'stale-epoch',text:'允许本次操作'}),/interaction_not_live/);
  f.engine['nativeRequests'].close();await c;assert.equal(f.sent.length,2);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});
test('MCP missing handler is a host failure, never a fabricated user denial',async()=>{
 const f=setup();try{
  f.engine.options.onInteraction=undefined;
  await f.receive({id:1,method:'mcpServer/elicitation/request',params:{threadId:'child',turnId:'turn',serverName:'any',mode:'form',message:'Review',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call'}}});
  assert.deepEqual(f.sent,[{id:1,error:{code:-32001,message:'interaction_handler_unavailable'}}]);assert.equal(f.engine.nativeInteractionPending,false);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

test('Worker ordinary MCP approve deny cancel remain request-scoped for two arbitrary servers',async()=>{
 const f=setup();try{
  let id=100;
  for(const serverName of ['arbitrary-alpha','任意服务乙'])for(const [text,want] of [['允许本次操作','accept'],['拒绝本次操作','decline'],['取消本次请求','cancel']]){
   const requestId=++id,threadId='child-'+id;
   const pending=f.receive({id:requestId,method:'mcpServer/elicitation/request',params:{threadId,turnId:'turn-'+id,serverName,mode:'form',message:'Review',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'synthetic_tool',tool_params:{},persist:true}}});
   const item=f.interactions.list().find(i=>i.state==='pending_main')!;
   f.respond(item.id,{requestId:'user-'+id,text:text!});await pending;
   assert.deepEqual(f.sent.at(-1),{id:requestId,result:{action:want,content:null,_meta:null}});
   await f.receive({method:'serverRequest/resolved',params:{threadId,requestId}});assert.ok(f.interactions.inspect(item.id).deliveredAt);
  }
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

test('writeStdin without reviewable input cannot approve the running command through an original native callback',async()=>{
 const f=setup();try{
  const threadId='stdin-child',turnId='stdin-turn',itemId='stdin-item';
  await f.receive({method:'item/started',params:{threadId,turnId,item:{type:'commandExecution',id:itemId,command:'synthetic running program',cwd:f.dir}}});
  const pending=f.receive({id:7,method:'item/commandExecution/requestApproval',params:{
   threadId,turnId,itemId,cwd:f.dir,kind:'writeStdin',approvalId:'input-request',availableDecisions:['accept','decline'],
  }});
  const [item]=f.interactions.list();
  f.host.mainContext={event:true,interactionId:item!.id};
  const info=await f.host.interactionTool('inspect_interaction',{interactionId:item!.id});
  assert.equal(info.details.params.kind,'writeStdin');
  assert.equal(info.details.approval.canApprove,false);
  await assert.rejects(f.host.interactionTool('respond_interaction',{interactionId:item!.id,action:'approve',reason:'Synthetic attempt'}),/interaction_approval_unavailable/);
  await f.host.interactionTool('respond_interaction',{interactionId:item!.id,action:'deny',reason:'Input bytes and target are unavailable'});
  await pending;
  assert.deepEqual(f.sent,[{id:7,result:{decision:'decline'}}]);
  await f.receive({method:'serverRequest/resolved',params:{threadId,requestId:7}});
  assert.ok(f.interactions.inspect(item!.id).deliveredAt);
 }finally{f.engine['active']=undefined;await f.engine.close();f.close();}
});

for(const scenario of ['command revoked','denial revoked','form revoked','form cancelled'])test('Worker does not send a stale decision after waiting for power: '+scenario,async()=>{
 const f=setup();
 let entered!:()=>void,release!:()=>void;
 const waiting=new Promise<void>(resolve=>{entered=resolve;});
 const ack=new Promise<void>(resolve=>{release=resolve;});
 try{
  const forward=f.engine.options.onInteraction!;
  f.host.requestDesktopPowerProtection=()=>{entered();return ack;};
  f.host.scheduleInputs=()=>{};
  f.engine.options.onInteraction=request=>f.host.nativeInteractionPower(f.engine,request,()=>forward(request));
  const form=scenario.startsWith('form');
  const {threadId,turnId}=f.actor;
  const deny=scenario==='denial revoked';
  const pending=form?f.receive({id:1,method:'mcpServer/elicitation/request',params:{threadId,turnId,serverName:'synthetic',mode:'form',message:'Synthetic form',requestedSchema:{type:'object',properties:{note:{type:'string'}}}}}):
    f.request(1,threadId,turnId,deny?'cancel':'decline');
  const item=f.interactions.list()[0]!;
  if(form){
   f.interactions.escalate(item.id,'Review synthetic form','Personal response');
   f.host.respondMcpElicitation(item.id,{action:'accept',content:{note:'TRANSIENT_SYNTHETIC_FORM_VALUE'}});
  }
  const accepted=f.interactions.inspect(item.id);
  f.interactions.respond(item.id,{action:deny?'deny':'approve',reason:'Verified the decision'},{
   ...(accepted.responseUserMessageId?{userMessageId:accepted.responseUserMessageId}:{}),
  });
  await waiting;
  assert.deepEqual(f.sent,[]);
  if(scenario.endsWith('cancelled'))f.interactions.cancelRun(f.slot.id,'worker_stopped');
  else{
   const thread=main.threadId!,source=f.history.inputs(thread,['user-synthetic']).get('user-synthetic')!;
   assert.equal(f.history.revokeMessage(thread,source.id),true);
  }
  release();
  await pending;
  assert.deepEqual(f.sent,[{id:1,error:{code:-32001,message:'interaction_not_live'}}]);
  const history=f.interactions.inspect(item.id);
  assert.equal(history.state,scenario.endsWith('cancelled')?'cancelled':'expired');
  assert.equal(history.deliveredAt,null);
  assert.doesNotMatch(JSON.stringify(history),/TRANSIENT_SYNTHETIC_FORM_VALUE/);
 }finally{release();f.engine['active']=undefined;await f.engine.close();f.close();}
});
