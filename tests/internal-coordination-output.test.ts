import {sourceMessageText} from '../src/message-quote.js';
import {openTaskWorker} from './fixtures/open-task-worker.js';
import {readTestConversation} from './fixtures/read-test-conversation.js';
// Real host, original replies and final answer projection; synthetic transport only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {homerWebBridge} from '../src/web-homer.js';
import {EngineRpcUnconfirmed,type TurnResult} from '../src/engine.js';

for(const scenario of ['final','partial','failed','unknown','blocked','published','published-final','published-extra','unlinked-same-text','no-phase-adapter','image-error'] as const)test('internal phase boundary preserves original useful output and history: '+scenario,async()=>{
 const f=fixture();let taskId='',mainCloses=0,mainInterrupts=0;
 const errors:string[]=[],finalText=scenario==='partial'?'已核对两项，一项日期缺失。':scenario==='failed'?'执行失败，已保留报告。':scenario==='unknown'?'外部结果未知，需核对。':scenario==='blocked'?'新阻塞：缺少授权材料。':'有效业务结论';
 const result=(engine:typeof f.engines[number],messages:NonNullable<TurnResult['messages']>,extra:Partial<TurnResult>={}):TurnResult=>{
  for(const message of messages)engine.emit('agentMessage',{threadId:engine.threadId,turnId:engine.turnId,...message,completed:true});
  return {status:'completed',text:messages.map(message=>message.text).join('\n').trim(),messages,...extra};
 };
 f.setScript(async(main,text)=>{
  if(text==='synthetic:independent')return result(main,[{itemId:'independent-final',phase:'final_answer',text:finalText}]);
  if(text==='synthetic:user'){
   taskId=(await openTaskWorker(main,'核对合成材料并报告缺口')).taskId;
   return result(main,[{itemId:'initial',phase:'commentary',text:'正常起始反馈'},{itemId:'arranged',phase:'final_answer',text:'已安排核对。'}]);
  }
  try{
   const notice=JSON.parse(text.split('\n')[1]!);assert.equal(notice.kind,'worker_reply');
   const read=await main.call('worker_read',{workerId:notice.workerId,messageId:notice.messageId}),original=read.messages[0];
   assert.ok(original.text.includes(finalText));assert.ok(original.nativeMessages.some((item:any)=>item.itemId==='worker-final'));
   const publishFile=['published','published-final','published-extra'].includes(scenario);
   if(['unknown','blocked'].includes(scenario))await main.call('task_update',{taskId,notes:finalText});
   if(scenario==='no-phase-adapter')return {status:'completed',text:finalText};
   if(scenario==='final'){
    main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,itemId:'business-final',phase:'final_answer',text:'有效',completed:false});
    assert.equal((await homerWebBridge(f.app).history!.state()).mainActivity?.finalText,'有效');
   }
   const answer=publishFile?original.text+(scenario==='published-extra'?'\n新增缺口：仍需补充材料。':''):finalText;
   return result(main,[{itemId:'review-comment',phase:'commentary',text:'收到成果并验收，交付已准备。'},{itemId:'business-final',phase:'final_answer',text:answer}],scenario==='image-error'?{nativeOutputError:'synthetic_image_error'}:{});
  }catch(error){errors.push(String(error));throw error;}
 });
 try{
  await f.app.start();const main=f.engines[0]!,close=main.close.bind(main),interrupt=main.interrupt.bind(main);
  main.close=async()=>{mainCloses++;return close();};main.interrupt=async()=>{mainInterrupts++;return interrupt();};
  await f.app.message('synthetic:user','coord-source');await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!,run=f.app.tasks.runs(taskId)[0]!,rounds=f.inputs.length;
  const before=readTestConversation(f.app).messages.map(message=>({id:message.id,text:sourceMessageText(message)})).filter(message=>message.text.trim());
  worker.emit('agentMessage',{threadId:worker.threadId,turnId:worker.turnId,itemId:'worker-progress',phase:'commentary',text:'普通中间处理',completed:true});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(f.inputs.length,rounds,'ordinary Worker progress adds zero Main rounds');
  assert.deepEqual(readTestConversation(f.app).messages.map(message=>({id:message.id,text:sourceMessageText(message)})).filter(message=>message.text.trim()),before,'progress adds no user message');
  assert.equal('workerProgress' in f.app,false);
  const path=join(f.app.config.workspace,'checked.md');writeFileSync(path,'# 已核对的材料');
  const raw=finalText+'\n[报告]('+path+')';
  worker.finish!({status:scenario==='failed'?'failed':'completed',text:raw,messages:[{itemId:'worker-final',phase:'final_answer',text:raw}],...(scenario==='failed'?{errorCode:'synthetic_failure'}:{})});
  await f.app.idle();assert.deepEqual(errors,[]);
  if(scenario==='unlinked-same-text'){await f.app.message('synthetic:independent','coord-independent');await f.app.idle();}
  const reply=f.app.tasks.workerRead({agentId:f.app.store.meta('mainAgentId')!},{workerId:run.workerId}).messages.find(message=>message.kind==='worker_reply')!;
  assert.equal(reply.text,raw);assert.ok(reply.nativeMessages.some(item=>item.itemId==='worker-progress'&&item.phase==='commentary'));
  const nodes=f.app.processes.list(f.app.store.meta('mainThread')!),process=nodes.find(node=>node.sourceMessageIds.includes(reply.id))!;
  assert.ok(process);assert.ok(process.items.some(item=>item.kind==='tool'),'original inspection remains in process details');
  assert.equal(f.inputs.filter(text=>text.startsWith('[内部协作输入')).length,1,'notes and publishing add no self-confirmation round');
  const projected=readTestConversation(f.app),user=projected.messages.find(message=>message.process?.sourceKind==='user')!;
  assert.equal(sourceMessageText(user),'已安排核对。');assert.ok(user.process?.items.some(item=>item.kind==='commentary'&&item.text==='正常起始反馈'));
  const copies=projected.messages.filter(message=>sourceMessageText(message).includes(finalText));
  assert.equal(copies.length,scenario==='no-phase-adapter'?0:scenario==='unlinked-same-text'?2:1);
  assert.ok(copies.every(message=>!sourceMessageText(message).includes('收到成果并验收')));
  assert.equal(f.app.tasks.task(taskId).historyState,'visible');
  if(['published','published-final','published-extra'].includes(scenario)){
   assert.equal(mainCloses,0);assert.equal(mainInterrupts,0);
   const sentId=copies[0]!.id;
   assert.equal(sentId,process.messageId);assert.ok(copies[0]!.text.includes(raw));
   const bridge=homerWebBridge(f.app),state=await bridge.history!.state(true);
   assert.equal(f.app.history.message(sentId)?.attachments,undefined);
   assert.ok(!state.artifacts?.some(artifact=>artifact.messageId===sentId));
   const file=await bridge.readMessageFile!({threadId:state.threadId,messageId:sentId,destination:path});
   assert.equal(file.bytes.toString(),'# 已核对的材料');
  }
  assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM agent_messages WHERE id=?').get(reply.id)!.n,1);
  assert.equal(f.app.store.db.prepare('SELECT state FROM agent_receipts WHERE messageId=?').get(reply.id)!.state,'received');
 }finally{await f.close();}
});

for(const revoked of [false,true])test('a current archive receipt streams its Main final after source revocation='+revoked,async()=>{
 const f=fixture(),bridge=homerWebBridge(f.app);
 let taskId='',release!:()=>void;
 const hold=new Promise<void>(resolve=>{release=resolve;});
 const final={itemId:'answer',phase:'final_answer' as const,text:'已核对归档。'};
 f.setScript(async(main,text)=>{
  if(text==='prepare'){
   taskId=(await main.call('task_create',{title:'归档示例',goal:'核对归档'})).taskId;
   await main.call('task_update',{taskId,goal:'核对归档'});
  }else if(text==='archive')await main.call('archive_work',{taskId});
  else{
   await hold;
   return {status:'completed',text:final.text,messages:[final]};
  }
  return {status:'completed',text:'完成'};
 });
 try{
  await f.app.start();await f.app.message('prepare','prepare-source');await f.app.message('archive','archive-source');
  await until(()=>f.app.conversationControlState().mainActivity?.source==='internal'&&!!f.app.conversationControlState().mainActivity?.turnId);
  const main=f.engines[0]!,id=f.app.conversationControlState().mainActivity!.processId;
  const emit=(itemId:string,patch:Record<string,unknown>)=>main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,itemId,completed:false,...patch});
  const snapshot=()=>bridge.history!.state();
  emit('private',{phase:'commentary',text:'PRIVATE_COMMENT'});emit('unknown',{delta:'UNKNOWN_PHASE'});
  emit('stale',{phase:'final_answer',turnId:'old-turn',text:'STALE_FINAL'});
  assert.doesNotMatch(JSON.stringify(await snapshot()),/PRIVATE_COMMENT|UNKNOWN_PHASE|STALE_FINAL/);
  emit('reclassified',{phase:'final_answer',text:'临时正文'});
  emit('reclassified',{phase:'commentary',text:'PRIVATE_CORRECTION',completed:true});
  assert.equal((await snapshot()).mainActivity?.finalText,undefined);
  emit('answer',{phase:'final_answer',text:''});emit('answer',{delta:'已核对'});
  assert.equal((await snapshot()).mainActivity?.finalText,'已核对');
  assert.equal(f.app.history.message(id)?.text,'');
  if(revoked){
   const source=(await snapshot()).messages.find(message=>message.role==='user'&&message.requestId==='archive-source')!;
   f.app.history.revokeMessage(main.threadId,source.id);
  }
  emit('answer',{delta:'归档。'});
  assert.equal((await snapshot()).mainActivity?.finalText,final.text);
  release();await f.app.idle();
  const end=await snapshot();assert.equal(end.mainActivity,null);
  assert.equal(end.messages.filter(message=>message.text===final.text).length,1);
  assert.equal(end.messages.find(message=>message.id===id)?.status,'completed');
 }finally{release();await f.close();}
});

test('Main receives bounded notes from the accepted task without changing dispatch receipts',async()=>{
 const f=fixture();
 let first='',other='',workerId='';
 const notices:any[]=[];
 const observedErrors:unknown[]=[];
 try{
  f.setScript(async(main,text)=>{
   try{
    if(text==='setup'){
     first=(await main.call('task_create',{title:'原事项',goal:'整理方案',notes:'仅原事项可见'})).taskId;
     other=(await main.call('task_create',{title:'前置事项',goal:'释放写入窗口'})).taskId;
     const opened=await main.call('worker_open',{taskId:other},'original-open');
     workerId=opened.workerId;
     assert.equal(opened.notes,'');
     assert.equal(f.app.tasks.operation(opened.operationKey).responseJson?.includes('"notes"'),false);
     await main.call('task_update',{taskId:other,notes:'等写入窗口释放'});
     assert.equal((await main.call('worker_open',{taskId:other},'original-open')).notes,'等写入窗口释放');
    }else if(text==='coordinate'){
     const worker=f.engines.find(engine=>engine.options.role==='worker')!;
     assert.equal((await main.call('worker_message',{workerId,message:'等窗口'})).notes,undefined);
     worker.steer=async()=>({turnId:worker.turnId!});
     const received=await main.call('worker_message',{workerId,message:'确认窗口'});
     assert.equal(received.state,'received');
     assert.equal(received.notes,'等写入窗口释放');
     assert.notEqual(received.notes,f.app.tasks.task(first).notes);
     await main.call('task_update',{taskId:other,notes:'中'.repeat(1400)});
     const oversized=await main.call('worker_message',{workerId,message:'核对最新结果'});
     assert.equal(oversized.notes,undefined);
     assert.equal(oversized.notesStatus,'not_expanded');
    }else if(text==='followup'){
     const saved=f.app.tasks.visibleTask;
     f.app.tasks.visibleTask=()=>{throw Error('synthetic_note_read_failure');};
     try{
      const receipt=await main.call('worker_message',{workerId,message:'继续核对'});
      assert.equal(receipt.state,'queued');
      assert.equal(receipt.notesStatus,'unreadable');
      assert.equal(f.app.tasks.operation(receipt.operationKey).state,'confirmed');
     }finally{f.app.tasks.visibleTask=saved;}
    }else if(text==='unknown'){
     const worker=f.engines.filter(engine=>engine.options.role==='worker').at(-1)!;
     let sends=0;
     worker.steer=async()=>{sends++;throw new EngineRpcUnconfirmed('synthetic_steer_unknown');};
     const args={workerId,message:'核对交付'};
     const unknown=await main.call('worker_message',args,'unknown-operation');
     assert.equal(unknown.state,'uncertain');
     assert.equal(unknown.notes,undefined);
     assert.equal(unknown.notesStatus,undefined);
     assert.equal((await main.call('worker_message',args,'unknown-operation')).operationKey,unknown.operationKey);
     const blocked=await main.call('worker_message',args,'another-operation');
     assert.equal(blocked.reason,'operation_uncertain');
     assert.equal(sends,1);
     assert.equal(f.app.tasks.operation(unknown.operationKey).state,'uncertain');
    }else{
     notices.push(JSON.parse(text.split('\n')[1]!));
    }
    return {status:'completed',text:'已核对。'};
   }catch(error){observedErrors.push(error);throw error;}
  });
  await f.app.start();
  await f.app.message('setup','notes-setup');
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  await f.app.message('coordinate','notes-coordinate');
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  worker.finish!({status:'completed',text:'窗口已释放。'});
  await f.app.idle();
  assert.equal(notices.length,1);
  assert.equal(notices[0].taskId,other);
  assert.equal(notices[0].currentTask.notesStatus,'not_expanded');
  assert.equal(notices[0].currentTask.notes,undefined);
  await f.app.message('followup','notes-followup');
  await until(()=>f.engines.filter(engine=>engine.options.role==='worker').at(-1)?.input?.includes('继续核对')===true);
  await f.app.message('unknown','notes-unknown');
  assert.deepEqual(observedErrors,[]);
  assert.equal(f.app.tasks.runs(other).length,2);
 }finally{await f.close();}
});

// The fixture scripts Main's tool choices. These scenarios exercise the host path,
// including what reaches the model boundary, without measuring model initiative.
for(const crossTask of [false,true])test(`notes carry the remaining deliverable through ${crossTask?'cross-task':'same-task'} follow-up`,async()=>{
 const f=fixture();
 const histories:string[]=[];
 const observedErrors:unknown[]=[];
 const artifact=join(f.app.config.workspace,crossTask?'方案.md':'一页纸.md');
 const pending=crossTask?'拟稿待实写，等另一个事项释放文档窗口':'首批用户明确后补内部差异化、创始人背景及融资里程碑';
 const userInput=crossTask?'先整理统一标题方案并更新文档。':'先明确融资一页纸的首批用户。差异化先给内部初稿，创始人背景和融资里程碑补到一页纸。';
 const releaseText=crossTask?'并行编辑已完成，窗口已释放。':'首批用户已明确。';
 const finalText=crossTask?'已把方案写入文档。':'差异化初稿和一页纸补充已交付。';
 let taskId='',gateTaskId='',workerId='',gateRunId='',noteOp='',followupOp='',reportId='';
 try{
  f.setScript(async(main,text)=>{
   try{
    if(text===userInput){
     taskId=(await main.call('task_create',{title:'用户交付',goal:userInput})).taskId;
     gateTaskId=crossTask?(await main.call('task_create',{title:'并行工作',goal:'完成并行编辑并交还窗口'})).taskId:taskId;
     const first=await main.call('worker_open',{taskId,message:crossTask?'先拟稿，暂不写入':'分析首批用户'});
     assert.equal(first.notes,'');
     workerId=first.workerId;
     gateRunId=crossTask?(await main.call('worker_open',{taskId:gateTaskId})).runId:first.runId;
     noteOp=(await main.call('task_update',{taskId,notes:pending})).operationKey;
     if(crossTask)await main.call('task_update',{taskId:gateTaskId,notes:`释放窗口后回看 ${taskId}`});
    }else{
     const notice=JSON.parse(text.split('\n')[1]!);
     histories.push(notice.messageId);
     if(text.includes(releaseText)){
      assert.equal(notice.taskId,gateTaskId);
      assert.equal(notice.currentTask.notes,crossTask?`释放窗口后回看 ${taskId}`:pending);
      if(crossTask)assert.equal((await main.call('work_inspect',{taskId})).task.notes,pending);
      assert.equal(existsSync(artifact),false);
      const args={workerId,message:'完成剩余交付'};
      const receipt=await main.call('worker_message',args,'continue-notes');
      assert.equal(receipt.state,'queued');
      assert.equal(receipt.notes,pending);
      assert.equal((await main.call('worker_message',args,'continue-notes')).operationKey,receipt.operationKey);
      followupOp=receipt.operationKey;
      reportId=notice.messageId;
     }else if(text.includes(finalText)){
      assert.equal(notice.taskId,taskId);
      assert.equal(notice.currentTask.notes,pending);
      assert.equal(readFileSync(artifact,'utf8'),finalText);
      await main.call('task_update',{taskId,notes:''});
      if(crossTask)await main.call('task_update',{taskId:gateTaskId,notes:''});
     }else{
      assert.ok(crossTask&&text.includes('拟稿已交，文档尚未更新。'));
      assert.equal(notice.currentTask.notes,pending);
     }
    }
    return {status:'completed',text:'已核对。'};
   }catch(error){observedErrors.push(error);throw error;}
  });
  await f.app.start();
  await f.app.message(userInput,'notes-case');
  assert.deepEqual(observedErrors,[]);
  assert.equal(f.app.tasks.operation(noteOp).state,'confirmed');
  await until(()=>f.engines.filter(engine=>engine.options.role==='worker'&&engine.finish).length===(crossTask?2:1));
  const peers=f.engines.filter(engine=>engine.options.role==='worker');
  if(crossTask){
   peers[0]!.finish!({status:'completed',text:'拟稿已交，文档尚未更新。'});
   await until(()=>histories.length===1);
  }
  const release={status:'completed',text:releaseText} as const;
  peers.at(-1)!.finish!(release);
  await until(()=>followupOp!==''||observedErrors.length>0);
  assert.deepEqual(observedErrors,[]);
  await until(()=>f.engines.filter(engine=>engine.options.role==='worker').at(-1)?.input?.includes('完成剩余交付')===true);
  const gateRun=f.app.tasks.run(gateRunId);
  assert.equal(f.app.tasks.endSegment(gateRunId,gateRun.epoch,release,true)?.messageId,reportId);
  assert.equal(f.app.tasks.operation(followupOp).state,'confirmed');
  assert.equal(f.app.tasks.task(taskId).notes,pending);
  writeFileSync(artifact,finalText);
  f.engines.filter(engine=>engine.options.role==='worker').at(-1)!.finish!({status:'completed',text:finalText});
  await f.app.idle();
  assert.deepEqual(observedErrors,[]);
  assert.equal(f.app.tasks.task(taskId).notes,'');
  assert.equal(f.app.tasks.task(gateTaskId).notes,'');
  assert.equal(f.app.tasks.runs(taskId).length,2);
  assert.equal(histories.filter(id=>id===reportId).length,1);
  assert.equal(histories.length,crossTask?3:2);
 }finally{await f.close();}
});
