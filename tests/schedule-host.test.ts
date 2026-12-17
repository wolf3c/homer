import {openTaskWorker} from './fixtures/open-task-worker.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {mcpCall} from './fixtures/host-mcp-call.js';
import {scheduleMessageText} from '../src/schedule-reference.js';
import {homerWebBridge} from '../src/web-homer.js';
import {ChannelPlugin} from '../src/channel-plugin.js';
import {renameSync} from 'node:fs';
import {join} from 'node:path';
import {migrateDesktopBaseline} from '../src/desktop-baseline-migration.js';
import {recursiveHash} from '../src/recursive-tasks.js';
import {MAIN_TOOLS_HASH,toolOperationId} from '../src/recursive-tools.js';

async function call(peer:any,name:string,args:unknown,id:string){
  const role=peer.options.role==='worker'?'worker':'main';
  const socket=peer.options.interactionMcp.args[peer.options.interactionMcp.args.indexOf(role)-1];
  peer.emit('hostMcpToolStarted',{threadId:peer.threadId,turnId:peer.turnId,itemId:id,tool:name,arguments:args});
  return mcpCall(socket,name,args,{callId:id,'x-codex-turn-metadata':{turn_id:peer.turnId}});
}

test('Main four schedule tools authenticate calls and recover committed receipts without IDs',async()=>{
  const f=fixture();
  try{
    f.setScript(async main=>{
      const args={title:'Report check',text:'Inspect the report',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}};
      const {title,...untitled}=args;
      assert.equal((await call(main,'schedule_create',untitled,'missing-title')).error,'invalid_tool_arguments');
      const first=await call(main,'schedule_create',args,'scheduled-create');
      assert.equal(first.error,undefined);
      const result=first.result as any;
      assert.ok(result.scheduleId);
      assert.equal(result.title,title);
      assert.deepEqual((await call(main,'schedule_create',args,'scheduled-create')).result,result);
      const other=(await call(main,'schedule_create',args,'independent-create')).result as any;
      assert.notEqual(other.scheduleId,result.scheduleId);
      const receipts=(await call(main,'schedule_list',{receipts:true},'recover-receipts')).result as any;
      assert.equal(receipts.items.length,2);
      assert.ok(receipts.items.some((item:any)=>item.response.scheduleId===result.scheduleId));
      const updated=(await call(main,'schedule_update',{scheduleId:result.scheduleId,expectedRevision:result.revision,text:'Inspect updated report'},'update-schedule')).result as any;
      assert.equal(updated.text,'Inspect updated report');
      assert.equal(updated.title,title);
      const cancelled=(await call(main,'schedule_cancel',{scheduleId:updated.scheduleId,expectedRevision:updated.revision},'cancel-schedule')).result as any;
      assert.equal(cancelled.enabled,false);
      return {status:'completed',text:'Scheduled'};
    });
    await f.app.start();assert.equal(await f.app.message('Set up the ongoing report','schedule-source'),'Scheduled');
    assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM schedules').get()!.n,2);
  }finally{await f.close();}
});

test('an authenticated legacy create can recover the matching confirmed receipt',async()=>{
  const f=fixture();
  let observations:unknown;
  let originalResponse:unknown;
  try{
    f.setScript(async main=>{
      const name='schedule_create',callId='legacy-create',operationKey='legacy-operation';
      const args={text:'Original reminder',trigger:{cron:'0 9 * * *',timeZone:'UTC'}};
      const {threadId,turnId}=main,agentId=f.app.store.meta('mainAgentId')!;
      const sourceRef=JSON.stringify({instanceId:agentId,threadId,creatorAgentId:agentId});
      const {id:scheduleId,title:_,sourceRef:__,...schedule}=f.app.schedules.create({...args,title:'Reminder',sourceRef});
      const response={...schedule,scheduleId,operationKey};
      originalResponse=response;
      const db=f.app.store.db;
      db.prepare('UPDATE schedules SET title=NULL WHERE id=?').run(scheduleId);
      db.prepare(`INSERT INTO operations (id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
        VALUES(?,?,'schedules',?,?,?,'confirmed',?,?)`).run(operationKey,agentId,toolOperationId({agentId,threadId,turnId},callId),
          name,recursiveHash([name,args]),JSON.stringify({sourceRef,threadId,turnId,callId}),JSON.stringify(response));

      const retried=await call(main,name,args,callId);
      db.prepare("UPDATE operations SET state='accepted' WHERE id=?").run(operationKey);
      const unconfirmed=(await call(main,name,args,callId)).error;
      db.prepare("UPDATE operations SET state='confirmed' WHERE id=?").run(operationKey);
      db.prepare('UPDATE operations SET payloadHash=? WHERE id=?').run(recursiveHash([name,{...args,text:'Different reminder'}]),operationKey);
      const conflict=(await call(main,name,args,callId)).error;
      db.prepare('UPDATE operations SET payloadHash=?,detailsJson=? WHERE id=?').run(recursiveHash([name,args]),
        JSON.stringify({sourceRef:JSON.stringify({instanceId:'another-instance',threadId,creatorAgentId:agentId})}),operationKey);
      const denied=(await call(main,name,args,callId)).error;
      observations={error:retried.error,result:retried.result,unconfirmed,conflict,denied};
      db.prepare("UPDATE operations SET state='accepted',detailsJson=? WHERE id=?").run(JSON.stringify({sourceRef,threadId,turnId,callId}),operationKey);
      return {status:'completed',text:'Recovered'};
    });
    await f.app.start();
    assert.equal(await f.app.message('Recover the original reminder','legacy-create-recovery'),'Recovered');
    assert.deepEqual(observations,{error:undefined,result:originalResponse,unconfirmed:'operation_uncertain',conflict:'operation_payload_conflict',denied:'schedule_scope_denied'});
    assert.equal(f.app.schedules.list().length,1);
    assert.equal(f.app.schedules.list()[0]?.title,null);
    const {messages}=await homerWebBridge(f.app).history!.state();
    const reply=messages.find(message=>message.requestId==='legacy-create-recovery'&&message.role==='assistant'&&message.receipts);
    assert.deepEqual(reply?.receipts?.map(receipt=>receipt.status),['结果待核对']);
  }finally{await f.close();}
});

test('schedule receipts are projected on the originating Main turn across history reads',async()=>{
  const f=fixture();
  let id:string;
  try{
    const bridge=homerWebBridge(f.app);
    f.setScript(async(main,text)=>{
      if(text==='Create'){
        const result=await call(main,'schedule_create',{title:'Original schedule',text:'Original instructions',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},'create');
        assert.equal(result.error,undefined);
        id=result.result.scheduleId;
        const state=await bridge.history!.state();
        assert.ok(state.messages.some(message=>message.receipts?.some(row=>row.targetId===id&&row.status==='已创建')));
      }else{
        assert.equal((await call(main,'schedule_update',{scheduleId:id,expectedRevision:1,title:'Updated schedule'},'update')).error,undefined);
        assert.equal((await call(main,'schedule_update',{scheduleId:id,expectedRevision:1,text:'Stale'},'stale')).error,'schedule_revision_conflict');
        const tools=f.app['scheduleTools'],handle=tools.handle;
        tools.handle=()=>{throw Error('operation_uncertain');};
        try{
          assert.equal((await call(main,'schedule_update',{scheduleId:id,expectedRevision:2,text:'Unconfirmed'},'uncertain')).error,'operation_uncertain');
        }finally{tools.handle=handle;}
      }
      return {status:'completed',text:'Synthetic reply'};
    });
    await f.app.start();
    await f.app.message('Create','create-request');
    await f.app.message('Update','update-request');
    const {history,messages}=await bridge.history!.state();
    const created=messages.find(message=>message.requestId==='create-request'&&message.role==='assistant'&&message.receipts)!;
    assert.deepEqual(created.receipts?.map(({status,title})=>({status,title})),[{status:'已创建',title:'Original schedule'}]);
    assert.ok(history);
    const prior=await bridge.history!.page({readEpoch:history.readEpoch,request:{around:created.id,limit:1}});
    assert.deepEqual(prior.messages.find(message=>message.id===created.id)?.receipts,created.receipts);
    const updated=messages.find(message=>message.requestId==='update-request'&&message.role==='assistant'&&message.receipts)!;
    assert.deepEqual(updated.receipts?.map(({status,title})=>({status,title})),[{status:'已更新',title:'Updated schedule'},{status:'更新失败',title:undefined},{status:'结果待核对',title:undefined}]);
    assert.doesNotMatch(JSON.stringify(messages),/schedule_revision_conflict/);
  }finally{await f.close();}
});

test('ordinary task updates attach to the exact Main turn and appear in task history',async()=>{
  const f=fixture();
  let taskId:string,otherTaskId:string;
  try{
    f.setScript(async(main,text)=>{
      if(text==='Create work'){
        ({taskId}=await main.call('task_create',{title:'Review notes',goal:'Review'}));
        ({taskId:otherTaskId}=await main.call('task_create',{title:'Other work',goal:'Inspect'}));
      }else{
        await main.call('task_update',{taskId,notes:'Only in task details'});
        const trigger={cron:'0 9 * * *',timeZone:'Asia/Shanghai'};
        assert.equal((await call(main,'schedule_create',{title:'Other reminder',text:'Other reminder',trigger,taskId:otherTaskId},'other-schedule')).error,undefined);
        assert.equal((await call(main,'schedule_create',{title:'Own reminder',text:'Own reminder',trigger,taskId},'own-schedule')).error,undefined);
        assert.equal((await call(main,'schedule_create',{title:'Missing task',text:'Missing task',trigger,taskId:'task-00000000-0000-4000-8000-000000000001'},'missing-task')).error,'task_not_found');
      }
      const reply='Mixed operation reply';
      main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,itemId:'mixed-final',phase:'final_answer',text:reply,completed:true});
      return {status:'completed',text:reply,messages:[{itemId:'mixed-final',phase:'final_answer',text:reply}]};
    });
    await f.app.start();
    await f.app.message('Create work','work-create');
    await f.app.message('Update work','work-update');
    const bridge=homerWebBridge(f.app);
    const {messages,history}=await bridge.history!.state();
    const row=messages.find(message=>message.receipts?.some(receipt=>receipt.kind==='task'))!;
    assert.equal(row.requestId,'work-update');
    assert.deepEqual(row.receipts?.filter(receipt=>receipt.kind==='task').map(({kind,status,title,targetId})=>({kind,status,title,targetId})),
      [{kind:'task',status:'已更新',title:'Review notes',targetId:taskId!}]);
    assert.ok(history);
    const taskPage=await bridge.history!.page({readEpoch:history.readEpoch,request:{taskId:taskId!,around:row.id}});
    assert.deepEqual(row.receipts?.filter(receipt=>receipt.kind==='schedule').map(({status,title})=>({status,title})),[
      {status:'已创建',title:'Other reminder'},{status:'已创建',title:'Own reminder'},{status:'创建失败',title:undefined},
    ]);
    assert.deepEqual(taskPage.messages.find(message=>message.id===row.id)?.receipts?.map(receipt=>receipt.title),['Own reminder','Review notes']);
    const otherPage=await bridge.history!.page({readEpoch:history.readEpoch,request:{taskId:otherTaskId!,around:row.id}});
    const otherRow=otherPage.messages.find(message=>message.id===row.id)!;
    assert.deepEqual(otherRow.receipts?.map(receipt=>receipt.title),['Other reminder']);
    assert.equal(otherRow.text,'');
    assert.equal(otherRow.finalAnswers,undefined);
    assert.doesNotMatch(JSON.stringify(row.receipts),/Only in task details/);
  }finally{await f.close();}
});

test('Worker shares all four tools and its completed turn does not revoke a reminder',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture();let firstId='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='Delegate reminder')await openTaskWorker(main,'Arrange the authorized reminder');
      return {status:'completed',text:'Delegated'};
    });
    await f.app.start();await f.app.message('Delegate reminder','worker-reminder-source');
    await until(()=>f.engines.some(peer=>peer.options.role==='worker'&&peer.finish));
    const worker=f.engines.find(peer=>peer.options.role==='worker')!;
    const created=(await call(worker,'schedule_create',{title:'Worker future reminder',text:'Worker future reminder',trigger:{at:new Date(Date.now()+60000).toISOString()}},'worker-create')).result as any;
    assert.ok(created.scheduleId);firstId=created.scheduleId;
    const changed=(await call(worker,'schedule_update',{scheduleId:firstId,expectedRevision:created.revision,text:'Worker updated reminder'},'worker-update')).result as any;
    assert.equal(changed.text,'Worker updated reminder');
    const list=(await call(worker,'schedule_list',{receipts:true},'worker-receipts')).result as any;
    assert.equal(list.items.length,2);
    const other=(await call(worker,'schedule_create',{title:'Cancel this reminder',text:'Cancel this reminder',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},'worker-second')).result as any;
    assert.equal(((await call(worker,'schedule_cancel',{scheduleId:other.scheduleId,expectedRevision:other.revision},'worker-cancel')).result as any).enabled,false);
    worker.finish!({status:'completed',text:'Reminder set',messages:[]});await f.app.idle();
    const bridge=homerWebBridge(f.app);
    const {messages,history}=await bridge.history!.state();
    const workerReceipt=messages.find(message=>message.receipts?.some(row=>row.targetId===firstId));
    assert.equal(workerReceipt?.process?.sourceKind,'worker');
    assert.deepEqual(workerReceipt?.receipts?.filter(row=>row.targetId===firstId).map(row=>row.status),['已创建','已更新']);
    const taskId=f.app.tasks.run(f.app.store.runs()[0]!.workerId).taskId;
    assert.ok(history);
    const taskPage=await bridge.history!.page({readEpoch:history.readEpoch,request:{taskId,around:workerReceipt!.id}});
    assert.deepEqual(taskPage.messages.find(message=>message.id===workerReceipt!.id)?.receipts,workerReceipt!.receipts);
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    const reminder=f.inputs.find(text=>text.includes('[定时消息正文]\nWorker updated reminder'));
    assert.ok(reminder);
    assert.equal(Object.hasOwn(JSON.parse(reminder.split('\n')[1]!),'currentTask'),false);
    assert.equal(f.app.schedules.get(firstId).enabled,false);
  }finally{await f.close();}
});

for(const route of ['open','steer'] as const)test(`scheduled Worker ${route} can target its existing task`,async t=>{
  let now=Date.now(),taskId='',dispatched=false;
  t.mock.method(Date,'now',()=>now);
  const f=fixture(),trigger={cron:'0 9 * * *',timeZone:'Asia/Shanghai'};
  try{
    f.setScript(async(main,text)=>{
      if(text==='Authorize a task and a reminder'){
        const work=await openTaskWorker(main,'Prepare report') as {taskId:string};
        taskId=work.taskId;
        await call(main,'schedule_create',{title:'Continue the report',text:'Continue the report',trigger:{at:new Date(now+60000).toISOString()}},'timed-dispatch');
      }else if(text.includes('[定时消息正文]\nContinue the report')){
        if(route==='open')await main.call('worker_open',{taskId,message:'Continue the report'});
        else await main.call('worker_message',{workerId:f.app.store.runs()[0]!.workerId,message:'Continue the report'});
        dispatched=true;
      }
      return {status:'completed',text:'Ready'};
    });
    await f.app.start();
    assert.equal(await f.app.message('Authorize a task and a reminder','worker-binding-source'),'Ready');
    const workers=()=>f.engines.filter(peer=>peer.options.role==='worker'&&peer.finish);
    await until(()=>workers().length===1);
    const direct=workers()[0]!;
    assert.equal((await call(direct,'schedule_create',{title:'Authorized delivery',text:'Authorized delivery',trigger,taskId},'direct-binding')).error,undefined);
    if(route==='open'){
      direct.finish!({status:'completed',text:'Complete',messages:[]});
      await f.app.idle();
    }else direct.steer=async turnId=>({turnId});
    now+=60000;f.app.recheckScheduledMessages();
    await until(()=>dispatched&&workers().length===1);
    const worker=workers()[0]!;
    assert.equal(worker===direct,route==='steer');
    assert.equal((await call(worker,'schedule_create',{title:'Binding from timer',text:'Binding from timer',trigger,taskId},'timed-binding')).error,undefined);
    const unbound=await call(worker,'schedule_create',{title:'Unbound timer',text:'Unbound timer',trigger},'timed-unbound');
    assert.equal(unbound.error,undefined);
    const {scheduleId,revision}=unbound.result as {scheduleId:string;revision:number};
    assert.equal((await call(worker,'schedule_update',{scheduleId,expectedRevision:revision,taskId},'timed-rebinding')).error,undefined);
  }finally{await f.close();}
});

test('Main can associate a schedule after either a direct or scheduled Worker dispatch',async t=>{
  let now=Date.now(),taskId='';
  t.mock.method(Date,'now',()=>now);
  const f=fixture(),bindingErrors:unknown[]=[];
  try{
    f.setScript(async(main,text)=>{
      if(text==='Authorize the report'){
        ({taskId}=await openTaskWorker(main,'Prepare report') as {taskId:string});
        await call(main,'schedule_create',{title:'Dispatch report',text:'Dispatch report',trigger:{at:new Date(now+60000).toISOString()}},'timed-report');
      }else if(text.includes('[定时消息正文]\nDispatch report')){
        await main.call('worker_open',{taskId,message:'Prepare report'});
      }else if(text.includes('Worker report is ready')){
        const result=await call(main,'schedule_create',{title:'Follow up',text:'Follow up',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'},taskId},'bound-follow-up');
        bindingErrors.push(result.error);
      }
      return {status:'completed',text:'Ready'};
    });
    const active=()=>f.engines.find(peer=>peer.options.role==='worker'&&peer.finish);
    const finish=async()=>{
      await until(()=>!!active());
      const text='Worker report is ready';
      active()!.finish!({status:'completed',text,messages:[{itemId:'final',phase:'final_answer',text}]});
      await f.app.idle();
    };
    await f.app.start();
    assert.equal(await f.app.message('Authorize the report','report-source'),'Ready');
    await finish();
    assert.deepEqual(bindingErrors,[undefined]);
    now+=60000;f.app.recheckScheduledMessages();
    await finish();
    assert.deepEqual(bindingErrors,[undefined,undefined]);
  }finally{await f.close();}
});

test('Worker cannot read receipts or change schedules owned by another delegation',async()=>{
  const f=fixture();
  try{
    f.setScript(async main=>{await openTaskWorker(main,'First delegation');await openTaskWorker(main,'Second delegation');return {status:'completed',text:'Delegated'};});
    await f.app.start();await f.app.message('Delegate two independent scopes','scope-source');
    await until(()=>f.engines.filter(peer=>peer.options.role==='worker'&&peer.finish).length===2);
    const [first,second]=f.engines.filter(peer=>peer.options.role==='worker');
    const created=(await call(first,'schedule_create',{title:'Only first delegate can change this',text:'Only first delegate can change this',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},'own-create')).result as any;
    assert.ok(created.scheduleId);
    assert.deepEqual(((await call(second,'schedule_list',{receipts:true},'other-receipts')).result as any).items,[]);
    assert.deepEqual(((await call(second,'schedule_list',{scheduleId:created.scheduleId},'other-list')).result as any).items,[]);
    assert.equal((await call(second,'schedule_update',{scheduleId:created.scheduleId,expectedRevision:created.revision,text:'Unrelated scope'},'other-update')).error,'schedule_scope_denied');
  }finally{await f.close();}
});

test('a later user can edit schedule text while model-supplied source fields are rejected',async()=>{
  const f=fixture();let record:any;
  try{
    f.setScript(async(main,text)=>{
      if(text==='Original recurring task')record=(await call(main,'schedule_create',{title:'Original authorized body',text:'Original authorized body',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},'body-create')).result;
      else{
        assert.equal((await call(main,'schedule_update',{scheduleId:record.scheduleId,expectedRevision:record.revision,text:'Injected body',sourceRef:'forged'},'forged-source')).error,'invalid_tool_arguments');
        record=(await call(main,'schedule_update',{scheduleId:record.scheduleId,expectedRevision:record.revision,text:'Newly authorized body'},'new-user-body')).result;
      }
      return {status:'completed',text:'Updated'};
    });
    await f.app.start();assert.equal(await f.app.message('Original recurring task','original-body-source'),'Updated');
    assert.equal(await f.app.message('Change body within this new request','new-body-source'),'Updated');
    const ref=JSON.parse(f.app.schedules.get(record.scheduleId).sourceRef);
    assert.equal(ref.authority,undefined);
  }finally{await f.close();}
});

test('startup failure closes the scheduler before closing its storage',async()=>{
  const f=fixture(undefined,async()=>{throw Error('synthetic_engine_unavailable');});
  try{
    await assert.rejects(f.app.start(),/synthetic_engine_unavailable/);
    assert.throws(()=>f.app.schedules.create({title:'No timer after close',text:'No timer after close',trigger:{at:new Date(Date.now()+60000).toISOString()},sourceRef:'unused'}),/schedules_closed/);
  }finally{await f.close();}
});

test('desktop source switches resume valid inputs without a new user round',async()=>{
  const f=fixture(),consumed:string[]=[];
  try{
    Object.assign(f.app.config,{pauseOldDesktopWork:true,desktopModelSource:'codex',desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)}});
    await f.restart();
    f.setScript(async(_main,text)=>{
      consumed.push(text.split('[定时消息正文]\n').at(-1)!);
      return {status:'completed',text:'Recorded'};
    });
    const sourceRef=JSON.stringify({instanceId:f.app.store.meta('mainAgentId'),threadId:f.app.store.meta('mainThread'),creatorAgentId:f.app.store.meta('mainAgentId')});
    const schedule=f.app.schedules.create({title:'Reminder',text:'Reminder',trigger:{cron:'0 9 * * *',timeZone:'UTC'},sourceRef});
    const enqueue=(id:string)=>f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:id,scheduleId:schedule.id,scheduledAt:Date.now(),text:id,sourceRef}));
    const unknown=enqueue('Unknown reminder');
    const skipped=enqueue('Skipped reminder');
    f.app.store.db.prepare("UPDATE agent_receipts SET state='offered',revision=1 WHERE messageId=?").run(unknown);
    f.app.store.db.prepare("UPDATE agent_receipts SET state='rejected',revision=1 WHERE messageId=?").run(skipped);
    f.app.store.setMeta('desktopUserQueueBoundary',JSON.stringify({source:'codex',adopted:false,seq:1,scheduleRow:1}));

    for(const desktopModelSource of ['website','codex'] as const){
      f.app.inputs.accept({requestId:desktopModelSource,text:'User input for '+desktopModelSource});
      enqueue('Reminder for '+desktopModelSource);
      Object.assign(f.app.config,{desktopModelSource});
      await f.restart();await f.app.idle();
    }
    await f.restart();await f.app.idle();
    assert.deepEqual(consumed,['Reminder for website','User input for website','Reminder for codex','User input for codex']);
    const receipt=(id:string)=>f.app.store.db.prepare('SELECT state,revision FROM agent_receipts WHERE messageId=?').get(id);
    assert.deepEqual({...receipt(unknown)},{state:'uncertain',revision:2});
    assert.deepEqual({...receipt(skipped)},{state:'rejected',revision:1});
  }finally{await f.close();}
});

test('a legacy enabled plan generates its next delivery after switching sources without releasing a rejected receipt',async t=>{
  let now=Date.parse('2026-11-12T00:00:00Z');t.mock.method(Date,'now',()=>now);
  const f=fixture();
  try{
    await f.app.start();
    const instanceId=f.app.store.meta('mainAgentId'),threadId=f.app.store.meta('mainThread');
    const sourceRef=JSON.stringify({instanceId,threadId,creatorAgentId:instanceId});
    const schedule=f.app.schedules.create({title:'Legacy plan',text:'Next occurrence',trigger:{cron:'* * * * *',timeZone:'UTC'},sourceRef});
    const skipped=f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:'skipped',scheduleId:schedule.id,scheduledAt:now,text:'Skipped occurrence',sourceRef}));
    f.app.store.db.prepare("UPDATE agent_receipts SET state='rejected',revision=1 WHERE messageId=?").run(skipped);
    f.app.store.setMeta('desktopUserQueueBoundary',JSON.stringify({source:'codex',adopted:false,seq:1,scheduleRow:1}));
    Object.assign(f.app.config,{pauseOldDesktopWork:true,desktopModelSource:'website',desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)}});
    await f.restart();await f.app.idle();
    assert.deepEqual(f.inputs,[]);
    now+=60000;
    f.app.recheckScheduledMessages();await f.app.idle();
    assert.equal(f.inputs.length,1);
    assert.ok(f.inputs[0]?.endsWith('[定时消息正文]\nNext occurrence'));
    assert.equal(f.app.schedules.get(schedule.id).nextFireAt,now+60000);
    assert.deepEqual({...f.app.store.db.prepare('SELECT state,revision FROM agent_receipts WHERE messageId=?').get(skipped)},{state:'rejected',revision:1});
  }finally{await f.close();}
});

test('a previous member-model failure does not block a currently valid configuration',async()=>{
  const f=fixture();
  try{
    const selection={model:'gpt-6.1-terra',effort:'medium'};
    const role={...selection,baseUrl:'https://member.example/v1',fast:false};
    Object.assign(f.app.config,{dailyDeepSeek:true,pauseOldDesktopWork:true,desktopModelSource:'website',
      desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)},member:{subject:'test',overrides:{}},
      desktopConnection:{main:role,worker:role}});
    await f.restart();
    f.engines.at(-1)!.emit('memberModelUnavailable',selection);
    const receipt=f.app.submitMessage({requestId:'member-next',text:'New input after a previous model failure'});
    await f.app.idle();
    assert.deepEqual(f.inputs,['New input after a previous model failure']);
    assert.equal(f.app.inputs.byRequestIds(['member-next'])[0]?.messageId,receipt.queueMessageId);
  }finally{await f.close();}
});

test('desktop adoption still holds work inherited from the previous owner',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const instanceId=f.app.store.meta('mainAgentId')!,threadId=f.app.store.meta('mainThread')!;
    const sourceRef=JSON.stringify({instanceId,threadId,creatorAgentId:instanceId});
    const schedule=f.app.schedules.create({title:'Inherited reminder',text:'Inherited reminder',trigger:{cron:'0 9 * * *',timeZone:'UTC'},sourceRef});
    const id=f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:'inherited',scheduleId:schedule.id,scheduledAt:Date.now(),text:schedule.text,sourceRef}));
    Object.assign(f.app.config,{pauseOldDesktopWork:true,desktopAdopted:true,desktopModelSource:'codex',desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)}});
    await f.restart();await f.app.idle();
    assert.deepEqual(f.inputs,[]);
    assert.equal(f.app.inputs.dispatchPage(undefined,'epoch','all').items.find(item=>item.messageId===id)?.state,'queued');
  }finally{await f.close();}
});

test('desktop v9 upgrade resumes both existing and new schedules on the same source',async()=>{
 const f=fixture(),consumed:string[]=[];
 try{
  f.setScript(async(_main,text)=>{
   const body=text.split('[定时消息正文]\n')[1];
   if(body)consumed.push(body);
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();
  await f.app.message('Before the source switch','before-switch');
  const seq=Number(f.app.store.db.prepare('SELECT max(seq) n FROM agent_messages').get()!.n);
  await f.app.message('After the source switch','after-switch');
  const instanceId=f.app.store.meta('mainAgentId')!,threadId=f.app.store.meta('mainThread')!;
  const create=(text:string,requestId?:string)=>f.app.schedules.create({title:text,text,trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'},sourceRef:JSON.stringify({instanceId,threadId,creatorAgentId:instanceId,
   ...(requestId?{authority:{sourceRequestId:requestId,description:text}}:{})})});
  const before=create('Before switch','before-switch'),after=create('After switch','after-switch');
  f.app.store.setMeta('desktopUserQueueBoundary',JSON.stringify({source:'website',adopted:false,seq}));
  f.app.store.db.exec(`ALTER TABLE schedules DROP COLUMN title;
   DROP TABLE conversation_message_tasks;
   ALTER TABLE conversation_messages ADD COLUMN taskId TEXT;
   ALTER TABLE conversation_messages ADD COLUMN taskVersion INTEGER;`);
  f.app.store.setMeta('recursiveSchemaVersion','9');
  const config=f.app.config;
  await f.app.close();
  await migrateDesktopBaseline(config.runtime,config.codexHome!);
  Object.assign(config,{pauseOldDesktopWork:true,desktopModelSource:'website',desktopResources:{bundleRoot:config.runtime,manifestSha256:'a'.repeat(64)}});
  await f.restart();
  assert.equal(f.app.schedules.get(before.id).title,null);
  const fresh=create('New schedule after migration');
  await f.restart();
  for(const schedule of [before,after,fresh])f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:schedule.id,scheduleId:schedule.id,scheduledAt:Date.now(),text:schedule.text,sourceRef:schedule.sourceRef}));
  f.app.recheckScheduledMessages();await f.app.idle();
  assert.deepEqual(consumed,['New schedule after migration','After switch','Before switch']);
 }finally{await f.close();}
});

test('lost complete create response is recovered after restart without knowing schedule or native IDs',async()=>{
  const f=fixture();let oldMeta:unknown;
  try{
    f.setScript(async(main,text)=>{
      if(text==='Create then lose response'){
        oldMeta={callId:'lost-create','x-codex-turn-metadata':{turn_id:main.turnId}};
        await call(main,'schedule_create',{title:'Durable future reminder',text:'Durable future reminder',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},'lost-create');
      }else if(text==='Recover original receipt'){
        const recovered=(await call(main,'schedule_list',{receipts:true},'new-recovery-call')).result as any;
        assert.equal(recovered.items.length,1);assert.equal(recovered.items[0].callId,'lost-create');
        assert.ok(recovered.items[0].response.scheduleId);
        const socket=main.options.interactionMcp!.args[main.options.interactionMcp!.args.indexOf('main')-1]!;
        assert.equal((await mcpCall(socket,'schedule_create',{title:'Durable future reminder',text:'Durable future reminder',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'}},oldMeta)).error,'schedule_call_scope_denied');
      }
      return {status:'completed',text:'Verified'};
    });
    await f.app.start();assert.equal(await f.app.message('Create then lose response','lost-create-source'),'Verified');
    await f.restart();assert.equal(await f.app.message('Recover original receipt','recovery-source'),'Verified');
    assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM schedules').get()!.n,1);
  }finally{await f.close();}
});

test('an existing schedule is consumed after its original message is withdrawn',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture();
  try{
    f.setScript(async(main,text)=>{
      if(text==='Reminder with revocable source')await call(main,'schedule_create',{title:'Existing reminder',text:'Existing reminder',trigger:{at:new Date(Date.now()+60000).toISOString()}},'revoke-create');
      return {status:'completed',text:'Set'};
    });
    await f.app.start();await f.app.message('Reminder with revocable source','revocable-source');
    const message=f.app.store.db.prepare("SELECT id FROM conversation_messages WHERE requestId='revocable-source' AND role='user'").get()!;
    f.app.history.revokeMessage(f.app.store.meta('mainThread')!,String(message.id));
    await f.app.message('New source does not restore old permissions','unrelated-confirmation');
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    assert.ok(f.app.store.db.prepare("SELECT 1 FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='scheduled_message' AND r.state='received'").get());
    assert.equal(f.inputs.length,3);
  }finally{await f.close();}
});

test('scheduled and user inputs remain pending until Main finishes initialization',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  let waiting=false,release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  const f=fixture(undefined,async()=>{if(waiting)await gate;});const resumed:string[]=[];let restarting:Promise<void>|undefined;
  try{
    f.setScript(async(main,text)=>{
      if(text.includes('[定时消息正文]'))resumed.push('schedule');
      else if(text==='Queued during startup')resumed.push('user');
      else assert.equal((await call(main,'schedule_create',{title:'Wait for initialized Main',text:'Wait for initialized Main',trigger:{at:new Date(now+60000).toISOString()}},'initialize-reminder')).error,undefined);
      return {status:'completed',text:'Set'};
    });
    await f.app.start();await f.app.message('Remind me after recovery','initializing-source');
    waiting=true;now+=60000;restarting=f.restart();await until(()=>f.engines.length===2);
    f.app.submitMessage({requestId:'startup-user',text:'Queued during startup'});
    f.app.recheckScheduledMessages();await new Promise<void>(resolve=>setImmediate(resolve));
    assert.deepEqual(resumed,[]);
    assert.equal(f.app.inputs.byRequestIds(['startup-user'])[0]?.state,'queued');
    assert.equal(f.app.store.db.prepare("SELECT state FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE m.kind='scheduled_message'").get()!.state,'pending');
    release();await restarting;await f.app.idle();assert.deepEqual(resumed,['schedule','user']);
  }finally{release();await restarting?.catch(()=>{});await f.close();}
});

for(const state of ['preparing','offline','revoked','storage','before-turn','wake'] as const)test('a reminder created in a Telegram group consumes once in Homer: '+state,async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture([{id:'telegram',send:async()=>({state:'sent'}),...(state==='wake'?{
    offlineReplayMs:86_400_000,
    connect:async(_address,_receive,signal)=>{if(!signal.aborted)await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));}
  }:{})}]);let consumed=0,storeMoved=false;
  const channelPath=join(f.app.config.runtime,'channels.sqlite'),unavailablePath=channelPath+'.unavailable';
  const receipt=()=>f.app.store.db.prepare("SELECT m.id,r.state,r.revision FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='scheduled_message'").get()!;
  try{
    f.setScript(async(main,text)=>{
      if(text.includes('[定时消息正文]'))consumed++;
      else if(text.includes('Schedule this group reminder')){
        const result=await call(main,'schedule_create',{title:'Delayed group reminder',text:'Delayed group reminder',trigger:{at:new Date(now+60000).toISOString()}},'group-reminder');
        assert.equal(result.error,undefined);
      }
      else if(state==='offline'&&text==='Unrelated local chat')await openTaskWorker(main,'Unrelated background work');
      else if(state==='storage'&&text==='Unrelated local chat')
        assert.equal((await call(main,'schedule_list',{receipts:true},'temporary-read')).error,undefined);
      return {status:'completed',text:'Set'};
    });
    await f.app.start();
    const plugin=f.app.channels!,groups=plugin.telegramGroups(),binding=plugin.bind({adapterId:'telegram',accountKey:'account',senderKey:'sender',conversationKey:'chat'}),date=Math.floor(now/1000);
    groups.membership(binding,-100001,true,date-10,1);groups.caughtUp(binding);
    groups.submit(binding,-100001,date,2,10,null,'Schedule this group reminder');await f.app.idle();
    if(state==='offline')groups.disconnected(binding);
    else if(state==='storage'){
      renameSync(channelPath,unavailablePath);storeMoved=true;
    }else if(state==='before-turn'){
      const app=f.app as unknown as {refreshMainCapabilities():Promise<void>};
      const refresh=app.refreshMainCapabilities.bind(app);
      let drop=true;
      t.mock.method(app,'refreshMainCapabilities',async()=>{
        await refresh();
        if(drop){drop=false;groups.disconnected(binding);}
      });
    }else if(state!=='wake')groups.polled(binding,true);
    if(state==='revoked')plugin.revokeBinding(binding);
    now+=60000;f.app.recheckScheduledMessages(state==='wake');await f.app.idle();
    const completed=receipt();
    assert.equal(completed.state,'received');assert.equal(consumed,1);
    const schedules=f.app.readSchedules({view:'list',readEpoch:f.app.webReadEpoch});
    assert.ok('items' in schedules);assert.equal(schedules.items.length,1);
    assert.equal(f.app.store.db.prepare('SELECT enabled FROM schedules').get()!.enabled,0);
    f.app.submitMessage({requestId:'unrelated-chat',text:'Unrelated local chat'});
    await until(()=>f.inputs.includes('Unrelated local chat'));
    if(state==='offline'){
      const worker=()=>f.engines.find(peer=>peer.options.role==='worker'&&peer.finish);
      await until(()=>!!worker());
      worker()!.finish!({status:'completed',text:'Unrelated Worker finished',messages:[]});
      await until(()=>f.inputs.some(text=>text.includes('Unrelated Worker finished')));
    }
    await f.app.idle();
    if(storeMoved){renameSync(unavailablePath,channelPath);storeMoved=false;}
    if(state==='offline')await f.restart();
    f.app.channels!.telegramGroups().caughtUp(binding);f.app.recheckScheduledMessages();await f.app.idle();
    assert.deepEqual(receipt(),completed);
    assert.equal(consumed,1);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='scheduled_message'").get()!.n,1);
  }finally{if(storeMoved)renameSync(unavailablePath,channelPath);await f.close();}
});

test('a scheduled native start with unknown outcome is not offered again after restart',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture();let attempts=0;
  try{
    f.setScript(async(main,text)=>{
      if(text.includes('[定时消息正文]'))attempts++;
      else assert.equal((await call(main,'schedule_create',{title:'Only attempt once',text:'Only attempt once',trigger:{at:new Date(now+60000).toISOString()}},'unknown-start')).error,undefined);
      return {status:'completed',text:'Set'};
    });
    await f.app.start();await f.app.message('Schedule a reminder','unknown-start-source');
    const peer=f.engines[0]!;
    t.mock.method(peer,'turn',async(_text:string,options?:Parameters<typeof peer.turn>[1])=>{options?.beforeStart?.();attempts++;throw Error('synthetic_native_start_outcome_unknown');});
    const receipt=()=>f.app.store.db.prepare("SELECT m.id,r.state,r.revision FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='scheduled_message'").get()!;
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    const uncertain=receipt();
    assert.equal(uncertain.state,'uncertain');
    assert.equal(attempts,1);
    await f.restart();f.app.recheckScheduledMessages();await f.app.idle();
    assert.deepEqual(receipt(),uncertain);
    assert.equal(attempts,1);
  }finally{await f.close();}
});

test('a revoked channel binding does not receive a scheduled result',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const sent:unknown[]=[];
  const f=fixture(),plugin=new ChannelPlugin(f.app,[{id:'simulation',send:async packet=>{sent.push(packet);return {state:'sent'};}}]);
  const address={adapterId:'simulation',accountKey:'account',senderKey:'sender',conversationKey:'chat'};
  try{
    const binding=plugin.bind(address);
    f.setScript(async (main,text)=>{
      if(text.includes('[定时消息正文]'))return {status:'completed',text:'Private scheduled result'};
      const result=await call(main,'schedule_create',{title:'Delayed channel task',text:'Delayed channel task',trigger:{at:new Date(Date.now()+60000).toISOString()}},'channel-schedule');
      assert.equal(result.error,undefined);return {status:'completed',text:'Set'};
    });
    await f.app.start();plugin.receiveText({...address,eventId:'original-channel-event',text:'Schedule in this chat'});await f.app.idle();
    assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM schedules').get()!.n,1);
    await plugin.synchronize();const previous=sent.length;
    plugin.revokeBinding(binding);
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    assert.equal(f.inputs.length,2);
    await plugin.synchronize();assert.equal(sent.length,previous);
    assert.ok(f.app.store.db.prepare("SELECT 1 FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='scheduled_message' AND r.state='received'").get());
  }finally{await plugin.close();await f.close();}
});

test('revoking a channel during delayed consumption preserves local delegation and final delivery',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const sent:unknown[]=[];
  const f=fixture(),plugin=new ChannelPlugin(f.app,[{id:'simulation',send:async packet=>{sent.push(packet);return {state:'sent'};}}]);
  const address={adapterId:'simulation',accountKey:'account',senderKey:'sender',conversationKey:'chat'};
  let checked=false,failure:unknown;
  const final='Final text for the now revoked reminder';
  try{
    const binding=plugin.bind(address);
    f.setScript(async(main,text)=>{
      if(text.includes('[定时消息正文]')){
        try{
          plugin.revokeBinding(binding);
          const work=await openTaskWorker(main,'Continue local work');
          await until(()=>f.engines.some(worker=>worker.options.role==='worker'&&worker.finish));
          f.engines.find(worker=>worker.options.role==='worker'&&worker.finish)!.finish!({status:'completed',text:''});
          assert.equal(f.app.tasks.run(work.runId).sourceRequestId,null);
          checked=true;
          return {status:'completed',text:final,messages:[{itemId:'final',phase:'final_answer',text:final}]};
        }catch(error){failure=error;throw error;}
      }else if(text.includes('Schedule in this chat'))await call(main,'schedule_create',{title:'Recheck delayed source',text:'Recheck delayed source',trigger:{at:new Date(now+60000).toISOString()}},'recheck-live-channel');
      return {status:'completed',text:'Set'};
    });
    await f.app.start();plugin.receiveText({...address,eventId:'original-channel-event',text:'Schedule in this chat'});await f.app.idle();
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    assert.ifError(failure);assert.equal(checked,true);assert.equal(f.app.store.runs().length,1);
    assert.equal(f.app.history.list(f.app.store.meta('mainThread')!).some(message=>message.text===final),true);
    const reply=f.app.webHistoryPages().read(f.app.store.meta('mainThread')!).messages.find(message=>message.process?.sourceKind==='scheduled');
    assert.equal(reply?.status,'completed');
    assert.equal(reply?.text,final);
  }finally{await plugin.close();await f.close();}
});

test('a scheduled final is saved in the main chat once without a send call',async t=>{
  let now=Date.now(),runs=0;
  t.mock.method(Date,'now',()=>now);
  const f=fixture(),final='Scheduled report is ready.',commentary='Private schedule commentary';
  try{
    f.setScript(async(main,text)=>{
      if(!text.startsWith('[定时消息；')){
        const created=await call(main,'schedule_create',{title:'Monthly report',text:'Prepare the timed report',trigger:{at:new Date(now+60000).toISOString()}},'schedule-final');
        assert.equal(created.error,undefined);
        return {status:'completed',text:'Scheduled'};
      }
      runs++;
      assert.ok(text.endsWith('[定时消息正文]\nPrepare the timed report'));
      assert.doesNotMatch(text,/Monthly report/);
      main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,itemId:'final',phase:'final_answer',text:'Scheduled report',completed:false});
      assert.equal((await homerWebBridge(f.app).history!.state()).mainActivity?.finalText,'Scheduled report');
      return {status:'completed',text:commentary+'\n'+final,messages:[
        {itemId:'progress',phase:'commentary',text:commentary},{itemId:'final',phase:'final_answer',text:final},
      ]};
    });
    await f.app.start();
    await f.app.message('Schedule a plain report','scheduled-final-source');
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    const thread=f.app.store.meta('mainThread')!;
    const visible=()=>f.app.webHistoryPages().read(thread).messages.filter(message=>message.text===final);
    const [message]=visible();
    assert.equal(visible().length,1);
    assert.equal(message?.process?.sourceKind,'scheduled');
    const schedule=f.app.schedules.list()[0]!;
    assert.deepEqual(message?.scheduledSource,{scheduleId:schedule.id,title:'Monthly report'});
    f.app.schedules.update({scheduleId:schedule.id,expectedRevision:schedule.revision,title:'New monthly report'});
    assert.equal(visible()[0]?.scheduledSource?.title,'Monthly report');
    assert.equal(message?.requestId,null);
    assert.equal(f.app.history.message(message!.id)?.audience,'user');
    assert.ok(!f.app.webHistoryPages().read(thread).messages.some(message=>message.text.includes(commentary)));
    assert.equal(f.app.listCommittedMessages({requestId:'scheduled-final-source'}).items.some(item=>item.messageId===message!.id),false);
    assert.equal(f.app.store.db.prepare("SELECT count(*) AS n FROM operations WHERE kind='send_user_message'").get()!.n,0);
    await f.restart();await f.app.idle();
    assert.deepEqual(visible().map(item=>item.id),[message!.id]);
    assert.equal(visible()[0]?.scheduledSource?.title,'Monthly report');
    assert.equal(runs,1);
  }finally{await f.close();}
});

test('due delivery is a scheduled source, dispatches with a nullable source, and stops at inbox',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  const f=fixture();let consumptionError:unknown;
  try{
    f.setScript(async (main,text)=>{
      if(text==='Set a reminder'){
        const result=await call(main,'schedule_create',{title:'Future report',text:'Future report',trigger:{at:new Date(Date.now()+60000).toISOString()}},'once-create');
        assert.equal(result.error,undefined);
      }else if(text.includes('Future report')){
        try{
          assert.match(text,/定时/);
          const task=await openTaskWorker(main,'Handle the reminder');
          assert.ok(task.taskId);
          assert.equal(f.app.tasks.version(task.taskId,1).sourceRequestId,null);
          await until(()=>f.engines.some(peer=>peer.options.role==='worker'&&peer.finish));
          f.engines.find(peer=>peer.options.role==='worker'&&peer.finish)!.finish!({status:'completed',text:'Delegated reminder handled',messages:[]});
          return {status:'completed',text:'Delayed result',messages:[{itemId:'final',phase:'final_answer',text:'Delayed result'}]};
        }catch(error){consumptionError=error;throw error;}
      }
      return {status:'completed',text:''};
    });
    await f.app.start();await f.app.message('Set a reminder','reminder-source');
    now+=60000;f.app.recheckScheduledMessages();await f.app.idle();
    assert.ifError(consumptionError);
    assert.ok(f.inputs.some(text=>text.includes('Future report')));
    const row=f.app.store.db.prepare("SELECT * FROM agent_messages WHERE kind='scheduled_message'").get()!;
    assert.equal(row.senderAgentId,'host');assert.equal(row.taskId,null);
    assert.equal(f.app.store.db.prepare('SELECT enabled FROM schedules').get()!.enabled,0);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='scheduled_message'").get()!.n,1);
    const delivered=f.app.store.db.prepare(`SELECT m.requestId,r.taskId FROM conversation_messages m
      LEFT JOIN conversation_message_tasks r ON r.messageId=m.id
      WHERE m.text='Delayed result' AND m.role='assistant'`).get()!;
    assert.equal(delivered.requestId,null);assert.equal(delivered.taskId,null);
    assert.equal(f.app.webHistoryPages().read(f.app.store.meta('mainThread')!).messages.filter(message=>message.text==='Delayed result').length,1);
  }finally{await f.close();}
});

test('due messages enter the inbox while Homer is busy without waiting for business completion',async t=>{
  let now=Date.now();t.mock.method(Date,'now',()=>now);
  let release!:()=>void,created=false;
  const gate=new Promise<void>(resolve=>{release=resolve;}),f=fixture();
  try{
    f.setScript(async(main,text)=>{
      if(text==='Hold current work'){
        for(const id of ['busy-first','busy-second']){
          assert.equal((await call(main,'schedule_create',{title:id,text:id,trigger:{at:new Date(now+60000).toISOString()}},id)).error,undefined);
        }
        created=true;await gate;
      }
      return {status:'completed',text:''};
    });
    await f.app.start();const request=f.app.message('Hold current work','busy-source');
    await until(()=>created);now+=60000;f.app.recheckScheduledMessages();
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='scheduled_message' AND r.state='pending'").get()!.n,2);
    assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM schedules WHERE enabled=1').get()!.n,0);
    assert.equal(f.inputs.length,1);
    release();await request;await f.app.idle();
    assert.equal(f.inputs.length,3);
  }finally{release();await f.close();}
});

test('text edits keep schedule ownership and a queued hit keeps its delivery task across rebinding',async()=>{
 const f=fixture();
 let oldTaskId='',newTaskId='',schedule:any,hitId='';
 const errors:unknown[]=[];
 f.setScript(async(main,body)=>{
  try{
   if(body==='Set up delivery'){
    oldTaskId=(await main.call('task_create',{title:'Old target',goal:'Original version'})).taskId;
    newTaskId=(await main.call('task_create',{title:'New target',goal:'Next destination'})).taskId;
    const created=await call(main,'schedule_create',{title:'Original body',text:'Original body',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'},taskId:oldTaskId},'configure');
    assert.equal(created.error,undefined);schedule=created.result;
    const owner=f.app.schedules.get(schedule.scheduleId).sourceRef;
    const edited=await call(main,'schedule_update',{scheduleId:schedule.scheduleId,expectedRevision:schedule.revision,text:'Updated body'},'edit-body');
    assert.equal(edited.error,undefined);schedule=edited.result;
    assert.equal(f.app.schedules.get(schedule.scheduleId).sourceRef,owner);
    f.app.store.transaction(()=>{hitId=f.app.inputs.enqueueScheduled({deliveryId:'snapshot-before-rebind',scheduleId:schedule.scheduleId,scheduledAt:Date.now(),text:schedule.text,sourceRef:owner});});
    const rebound=await call(main,'schedule_update',{scheduleId:schedule.scheduleId,expectedRevision:schedule.revision,taskId:newTaskId},'rebind');
    assert.equal(rebound.error,undefined);
    assert.equal(rebound.result.taskId,newTaskId);
    await main.call('task_update',{taskId:oldTaskId,goal:'New version after the hit'});
    return {status:'completed',text:'Ready'};
   }
   assert.match(body,/\[定时消息正文\]\nUpdated body/);
   return {status:'completed',text:'Result from the original hit',messages:[{itemId:'scheduled-final',phase:'final_answer',text:'Result from the original hit'}]};
  }catch(error){errors.push(error);throw error;}
 });
 try{
  await f.app.start();
  assert.equal(await f.app.message('Set up delivery','schedule-snapshot-origin'),'Ready');
  await f.app.idle();
  assert.deepEqual(errors,[]);
  const results=f.app.listCommittedMessages({taskId:oldTaskId}).items;
  assert.equal(results.length,1);
  assert.equal(results[0]?.text,'Result from the original hit');
  assert.equal(f.app.listCommittedMessages({taskId:newTaskId}).items.length,0);
  const outcome=f.app.store.db.prepare("SELECT scopeId,detailsJson FROM operations WHERE id=?").get('scheduled-final:'+hitId)!;
  assert.equal(outcome.scopeId,oldTaskId);
  assert.equal(JSON.parse(String(outcome.detailsJson)).taskVersion,1);
  await f.restart();
  await f.app.idle();
  assert.equal(f.app.listCommittedMessages({taskId:oldTaskId}).items.length,1);
 }finally{await f.close();}
});

test('selected schedule references are validated and durable without changing model or legacy text',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const instanceId=f.app.store.meta('mainAgentId')!,threadId=f.app.store.meta('mainThread')!;
  const create=(owner:string)=>f.app.schedules.create({title:'每周报告',text:'整理周报。附上核对清单。',trigger:{cron:'0 9 * * *',timeZone:'Asia/Shanghai'},
   sourceRef:JSON.stringify({instanceId:owner,threadId,creatorAgentId:owner})});
  const ref={scheduleId:create(instanceId).id,label:'每周报告'};
  const denied={...ref,scheduleId:create('another-instance').id};
  const body='明天执行。',text=scheduleMessageText(body,ref),requestId='selected-schedule';
  const input={requestId,text,scheduleReference:ref};
  assert.throws(()=>f.app.inputs.accept({...input,text:body}),/invalid_schedule_reference/);
  assert.throws(()=>f.app.inputs.accept({...input,text:scheduleMessageText(body,denied),scheduleReference:denied}),/schedule_reference_unavailable/);
  const wrongTitle={...ref,label:'假标题'};
  assert.throws(()=>f.app.inputs.accept({...input,text:scheduleMessageText(body,wrongTitle),scheduleReference:wrongTitle}),/schedule_reference_unavailable/);
  assert.throws(()=>f.app.inputs.accept(input,{source:'telegram',persist(){}}),/schedule_reference_unavailable/);
  const accepted=f.app.inputs.accept(input);
  assert.equal(accepted.fresh,true);
  assert.equal(f.app.inputs.accept(input).fresh,false);
  assert.equal(f.app.inputs.accept({requestId,text}).fresh,false);
  assert.deepEqual(f.app.history.inputs(threadId,[requestId]).get(requestId)?.scheduleReference,ref);
  assert.deepEqual(f.app.inputs.list().find(item=>item.input.requestId===requestId)?.input,input);
  const edit=(body:string,revision:number,operationId:string)=>f.app.inputs.edit({requestId,expectedRevision:revision,operationId,input:{requestId,text:body}});
  const updated=edit(scheduleMessageText('后天执行。',ref),accepted.revision!,'keep-schedule');
  assert.deepEqual(f.app.history.inputs(threadId,[requestId]).get(requestId)?.scheduleReference,ref);
  edit('改成普通消息。',updated.revision,'remove-schedule');
  assert.equal(f.app.history.inputs(threadId,[requestId]).get(requestId)?.scheduleReference,undefined);
  f.app.inputs.accept({requestId:'legacy-prefix',text});
  const legacy=f.app.history.inputs(threadId,['legacy-prefix']).get('legacy-prefix');
  assert.equal(legacy?.text,text);
  assert.equal(legacy?.scheduleReference,undefined);
 }finally{await f.close();}
});

for(const clear of [true,false])test('ordinary shutdown from unavailable management preserves scheduled and user receipts once, clear='+clear,async()=>{
 const f=fixture(),calls:string[]=[];
 const {NativeThreadBindings}=await import('../src/native-thread-bindings.js');
 const {memberRuntimeConfig,resolveMemberSelection}=await import('../src/member-models.js');
 const {serviceRows,catalogVersion,engineVersion}=await import('../src/custom-service.js');
 const prior={version:'old',invalid:true as const};
 try{
  Object.assign(f.app.config,{desktopModelSource:'website',pauseOldDesktopWork:true,dailyDeepSeek:true,
    desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)},member:{subject:'test',overrides:{}},
    desktopConnection:memberRuntimeConfig(resolveMemberSelection(null),'https://member.invalid'),customModels:prior});
  f.setScript(async(_main,text)=>{calls.push(text.split('[定时消息正文]\n').at(-1)!);return {status:'completed',text:'OK'};});
  const threadId='synthetic-thread',instanceId=f.app.store.meta('mainAgentId')!;
  f.app.store.setMeta('mainThread',threadId);
  f.app.store.setMeta('mainToolsHash',MAIN_TOOLS_HASH);
  new NativeThreadBindings(f.app.store).publish(threadId,threadId,{nativeId:threadId,provider:'homer',parentNativeId:null},()=>true);
  await assert.rejects(f.app.start({keepManagementOnFailure:true}),/engine_model_unavailable/);
  assert.equal(f.engines.length,0);
  assert.deepEqual(f.app.memberModels().custom,prior);
  const sourceRef=JSON.stringify({instanceId,threadId,creatorAgentId:instanceId});
  const schedule=f.app.schedules.create({title:'Tick',text:'Tick',trigger:{cron:'0 9 * * *',timeZone:'UTC'},sourceRef});
  const message=f.app.inputs.accept({requestId:'local',text:'Queued'});
  const delivery={scheduleId:schedule.id,deliveryId:'tick',scheduledAt:Date.now(),text:'Tick',sourceRef};
  const id=f.app.inputs.enqueueScheduled(delivery);
  await f.app.idle();assert.deepEqual(calls,[]);
  await f.restart(app=>{
    assert.equal(app.upgradeStatus().safe,false);
    assert.equal(app.inputs.enqueueScheduled(delivery),id);
    app.config.customModels=clear?undefined:serviceRows('https://synthetic.invalid','fixture',{available:['gpt-6-luna'],compatible:[],catalog:catalogVersion(),engine:engineVersion},{});
  });
  await f.app.idle();await f.restart();await f.app.idle();
  assert.deepEqual(calls,['Tick','Queued']);
  assert.equal(f.app.store.meta('mainThread'),threadId);
  for(const key of [id,message.queueMessageId!])assert.equal(f.app.store.db.prepare('SELECT state FROM agent_receipts WHERE messageId=?').get(key)?.state,'received');
 }finally{await f.close();}
});
