import {openTaskWorker} from './fixtures/open-task-worker.js';
import {callEngineMcp,callHostMcp} from './fixtures/host-mcp-call.js';
// Real Homer and SQLite, scripted engine boundary, isolated runtime only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {createServer} from 'node:http';
import {createMembershipTools} from '../src/membership-web-tools.js';
import {homerWebBridge} from '../src/web-homer.js';

test('idle reports a paused queued Worker without starting or stopping it',async()=>{
 const f=fixture();let taskId='',workerId='',timeout:NodeJS.Timeout|undefined;
 try{
  f.setScript(async(main)=>{taskId=(await main.call('task_create',{title:'Queued',goal:'Keep until authorized'})).taskId;return {status:'completed',text:'Recorded'};});
  await f.app.start();await f.app.message('Record','source');await f.app.idle();
  const actor={agentId:f.app.store.meta('mainAgentId')!,threadId:f.app.store.meta('mainThread')!,sourceRequestId:'source'};
  workerId=f.app.tasks.workerOpen(actor,{taskId,operationId:'pre-pump'}).workerId;
  f.app.tasks.controlTask(actor,{taskId,operationId:'pause-before-claim',action:'pause',expectedRevision:f.app.tasks.task(taskId).revision});
  const result=await Promise.race([f.app.idle(),new Promise(resolve=>{timeout=setTimeout(()=>resolve('timeout'),300);})]);
  assert.equal(result,'waiting_or_blocked');assert.equal(f.app.tasks.run(workerId).status,'queued');assert.equal(f.app.tasks.run(workerId).stopRequestedAt,null);
 }finally{clearTimeout(timeout);if(workerId)await f.app.stop(workerId);await f.close();}
});

test('two Worker conversations return complete original text automatically without settling the task',async()=>{
  const f=fixture();let taskId='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        taskId=(await openTaskWorker(main,'Read A.')).taskId;
        await main.call('worker_open',{taskId,message:'Read B.'});
      }
      return {status:'completed',text:text==='start'?'Started.':'',messages:[]};
    });
    await f.app.start();await f.app.message('start','user-start');
    await until(()=>f.engines.filter(engine=>engine.options.role==='worker').length===2&&!!f.engines.at(-1)!.finish);
    const workers=f.engines.filter(engine=>engine.options.role==='worker');
    const firstInput=workers.find(worker=>worker.input?.endsWith('Read A.'))?.input??'';
    const secondInput=workers.find(worker=>worker.input?.endsWith('Read B.'))?.input??'';
    assert.equal(firstInput.match(/Read A\./g)?.length,1);
    assert.match(firstInput,/"requestId":"user-start"/);
    assert.match(secondInput,/"goal":"Read A\."/);
    const rounds=f.inputs.length;
    workers[0]!.emit('agentMessage',{threadId:workers[0]!.threadId,turnId:workers[0]!.turnId,itemId:'progress',phase:'commentary',text:'Checking.',completed:true});
    await new Promise(resolve=>setTimeout(resolve,20));assert.equal(f.inputs.length,rounds);
    const raw='  First paragraph.\n\n[file](/synthetic/report.md)\nLast line.  ';
    for(const [index,worker]of workers.entries())worker.finish!({status:'completed',text:'wrong aggregate',messages:[{itemId:'answer-'+index,phase:'final_answer',text:raw}]});
    await f.app.idle();
    const replies=f.inputs.filter(text=>text.endsWith(raw));
    assert.equal(replies.length,2);
    for(const reply of replies){
      const [header,metadata]=reply.split('\n',2);
      assert.equal(header,'[内部协作输入 · Worker 回报]');
      const facts=JSON.parse(metadata!);
      assert.ok(!Object.hasOwn(facts,'operations'));
      assert.equal(facts.taskId,taskId);assert.equal(facts.version,1);
      assert.deepEqual(facts.currentTask,{title:'Read A.',goal:'Read A.'});
      assert.equal(facts.kind,'worker_reply');assert.ok(facts.workerId&&facts.messageId);
      assert.equal(facts.execution.status,'completed');assert.equal(facts.execution.exitConfirmed,true);
      for(const key of ['runId','threadId','turnId'])assert.ok(!Object.hasOwn(facts,key),key);
    }
    assert.equal(f.app.tasks.task(taskId).state,'open');
    assert.equal(f.app.store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='results'").get(),undefined);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE m.kind='worker_reply' AND r.state='received'").get()!.n,2);
  }finally{await f.close();}
});

test('queued replies get their own current task and the full notes saved before review',async()=>{
  const f=fixture(),goal='修复导出\n并核对结果。',notes='保留观察记录。\n'.repeat(1500)+'明早核对夜间结果。';
  let exportId='',exportWorker='',docsId='',docsWorker='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='delegate'){
        ({taskId:exportId,workerId:exportWorker}=await openTaskWorker(main,'导出',goal));
        ({taskId:docsId,workerId:docsWorker}=await openTaskWorker(main,'文档','校对目录'));
      }else if(text==='record observation'){
        for(const worker of f.engines.filter(e=>e.options.role==='worker'))
          worker.finish!({status:'completed',text:worker.threadId===f.app.tasks.run(exportWorker).threadId?'导出已修复':'目录已校对'});
        await until(()=>f.app.store.db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='worker_reply'").get()!.n===2);
        await main.call('task_update',{taskId:exportId,notes});
      }
      return {status:'completed',text:'',messages:[]};
    });
    await f.app.start();await f.app.message('delegate','delegate-both');
    await until(()=>f.engines.filter(e=>e.options.role==='worker'&&e.finish).length===2);
    await f.app.message('record observation','observe-export');await f.app.idle();
    const reports=f.inputs.filter(text=>text.includes('[Worker 原文]'));
    assert.equal(reports.length,2);
    for(const [raw,id,workerId,currentTask] of [
      ['导出已修复',exportId,exportWorker,{title:'导出',goal,notes}],
      ['目录已校对',docsId,docsWorker,{title:'文档',goal:'校对目录'}],
    ] as const){
      const prompt=reports.find(text=>text.endsWith('[Worker 原文]\n'+raw))!;
      const facts=JSON.parse(prompt.split('\n')[1]!);
      assert.equal(facts.taskId,id);assert.equal(facts.workerId,workerId);
      assert.equal(facts.version,1);assert.deepEqual(facts.currentTask,currentTask);
      assert.equal(f.app.tasks.task(id).state,'open');
    }
    assert.equal(f.app.store.runs().length,2);
  }finally{await f.close();}
});

test('a missing current goal preserves the original Worker reply',async()=>{
  const f=fixture();let taskId='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='start')taskId=(await openTaskWorker(main,'Check the original goal')).taskId;
      return {status:'completed',text:'',messages:[]};
    });
    await f.app.start();await f.app.message('start','missing-head');
    await until(()=>f.engines.some(e=>e.options.role==='worker'&&e.finish));
    f.app.store.db.prepare('UPDATE tasks SET headVersion=headVersion+1 WHERE id=?').run(taskId);
    f.engines.find(e=>e.options.role==='worker')!.finish!({status:'completed',text:'Original finding'});
    await f.app.idle();
    const prompt=f.inputs.find(text=>text.endsWith('[Worker 原文]\nOriginal finding'))!;
    assert.equal(JSON.parse(prompt.split('\n')[1]!).currentTask,'当前事项详情不可用');
  }finally{await f.close();}
});

test('an idle conversation follow-up resumes its exact native thread in a new Run',async()=>{
  const f=fixture();let workerId='',followed=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        workerId=(await openTaskWorker(main,'Read A.')).workerId;
      }else if(!followed){followed=true;await main.call('worker_message',{workerId,message:'Explain the observation.'});}
      return {status:'completed',text:text==='start'?'Started.':'',messages:[]};
    });
    await f.app.start();await f.app.message('start','user-followup');
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const first=f.engines.find(engine=>engine.options.role==='worker')!;
    first.finish!({status:'completed',text:'First answer',messages:[{itemId:'first',phase:'final_answer',text:'First answer'}]});
    await until(()=>f.engines.filter(engine=>engine.options.role==='worker').length===2&&!!f.engines.filter(engine=>engine.options.role==='worker')[1]?.finish);
    const second=f.engines.filter(engine=>engine.options.role==='worker')[1]!;
    assert.equal(second.options.threadId,first.threadId);
    assert.match(second.input!,/"goal":"Read A\."/);
    assert.ok(second.input!.endsWith('Explain the observation.'));
    assert.ok(!second.options.tools.some(tool=>tool.name==='create_voice_result'));
    await assert.rejects(second.call('create_voice_result',{filename:'voice.silk',text:'Synthetic text'}),/worker_tool_denied/);
    const runs=f.app.tasks.runs(undefined,workerId);assert.equal(runs.length,2);assert.equal(runs[1]!.workerId,workerId);
    second.finish!({status:'completed',text:'Second answer',messages:[{itemId:'second',phase:'final_answer',text:'Second answer'}]});
    await f.app.idle();
  }finally{await f.close();}
});

test('a goal edit leaves both original Runs live; Homer steers just the report and reviews its original-version reply',async()=>{
  const f=fixture(),steers:string[]=[];
  let taskId='',reportId='',reviewed=false;
  const report=join(f.app.config.workspace,'report.txt');
  const link='[报告]('+pathToFileURL(report).href+')';
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        taskId=(await openTaskWorker(main,'Investigate the fault')).taskId;
        reportId=(await main.call('worker_open',{taskId,message:'Prepare the report'})).workerId;
      }else if(text==='中文报告'){
        await main.call('task_update',{taskId,goal:'Investigate the fault and deliver the report in Chinese'});
        await main.call('worker_message',{workerId:reportId,message:'用中文撰写报告'});
      }else if(text.includes('"kind":"worker_reply"')&&text.endsWith(link)){
        reviewed=true;
        const facts=JSON.parse(text.split('\n')[1]!);
        assert.equal(facts.version,1);
        assert.deepEqual(facts.currentTask,{title:'Investigate the fault',goal:'Investigate the fault and deliver the report in Chinese',version:2});
        return {status:'completed',text:link,messages:[{itemId:'reviewed-report',phase:'final_answer',text:link}]};
      }
      return {status:'completed',text:'',messages:[]};
    });
    await f.app.start();await f.app.message('start','scope-start');
    await until(()=>f.engines.filter(e=>e.options.role==='worker'&&e.finish).length===2);
    const workers=f.engines.filter(e=>e.options.role==='worker');
    const writer=workers.find(e=>e.input?.endsWith('Prepare the report'))!;
    for(const e of workers)e.steer=async(turnId,message)=>{assert.equal(e,writer);steers.push(message);return {turnId};};
    await f.app.message('中文报告','scope-change');
    assert.deepEqual(steers,['用中文撰写报告']);
    assert.equal(f.app.tasks.task(taskId).headVersion,2);
    for(const run of f.app.tasks.runs(taskId)){assert.equal(run.version,1);assert.equal(run.status,'running');assert.equal(run.stopRequestedAt,null);}
    writeFileSync(report,'中文报告');
    for(const e of workers)e.finish!({status:'completed',text:e===writer?link:'Fact checked'});
    await f.app.idle();
    assert.equal(reviewed,true);assert.equal(f.app.tasks.runs(taskId).length,2);
    const final=f.app.history.list(f.app.store.meta('mainThread')!).find(m=>m.role==='assistant'&&m.audience==='user'&&m.text===link);
    assert.equal(final?.taskVersion,1);
    assert.equal(final!.attachments,undefined);
    assert.equal(f.app.readMessageFile({threadId:final!.threadId,messageId:final!.id,destination:pathToFileURL(report).href}).bytes.toString(),'中文报告');
  }finally{await f.close();}
});

test('goal edits preserve history and resuming leaves the last requirement in place',async()=>{
 const f=fixture();let taskId='';
 const original='Inspect A without writing outside the project.';
 const expanded='Also inspect B and keep the writing restriction.';
 const revised='While paused, inspect C instead of B and keep the writing restriction.';
 try{
  f.setScript(async(main,text)=>{
   if(text===original)taskId=(await openTaskWorker(main,"Synthetic task",original)).taskId;
   else if(text===expanded||text===revised)await main.call('task_update',{taskId,goal:text});
   else if(text==='Pause'){
    const run=f.app.tasks.workers(taskId)[0]!.run;
    const paused=await main.call('task_update',{taskId,action:'pause'});
    assert.equal(paused.state,'paused');assert.equal(f.app.tasks.run(run.id).stopRequestedAt,null);
    await main.call('worker_interrupt',{workerId:run.workerId});
   }
   else if(text==='Authorize a new inspection of C')await main.call('task_update',{taskId,action:'resume'});
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();await f.app.message(original,'original-authority');
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  await f.app.message(expanded,'expanded-authority');
  await f.app.message('Pause','pause-request');
  await f.app.message(revised,'paused-authority');
  assert.equal(f.app.tasks.task(taskId).state,'paused');
  const version=f.app.tasks.version(taskId,3);
  assert.equal(version.sourceRequestId,'paused-authority');
  assert.equal(version.authorityJson,null);
  const actor={agentId:f.app.store.meta('mainAgentId')!};
  assert.deepEqual(new Set(f.app.tasks.readTask(actor,taskId).sourceRequestIds),new Set(['original-authority','expanded-authority','paused-authority']));
  assert.equal(f.app.tasks.version(taskId,3).goal,revised);
  const thread=f.app.store.meta('mainThread')!,source=f.app.history.inputs(thread,['original-authority']).get('original-authority')!;
  assert.equal(f.app.history.revokeMessage(thread,source.id),true);
  await f.app.message('Authorize a new inspection of C','renewed-authority');
  const task=f.app.tasks.task(taskId);
  assert.equal(task.state,'open');assert.equal(task.headVersion,3);
  assert.deepEqual(f.app.tasks.version(taskId,3),version);
  assert.equal(f.app.tasks.runs(taskId).length,1);
 }finally{await f.close();}
});

for(const kind of ['worker_reply','interaction_required'] as const)for(const control of ['change','pause'] as const)test(`${kind} after ${control} preserves the old report and rejects forged tool fields`,async()=>{
  const f=fixture();let taskId='',handled=false,checked=false,readText='',question:Promise<unknown>|undefined;
  const attempts:{status:string;error?:string;before:number[];after:number[]}[]=[],raw='  Original scope observation.\n\nThe date is unknown.  ';
  const counts=()=>['tasks','runs','task_versions','operations'].map(table=>Number(f.app.store.db.prepare('SELECT count(*) n FROM '+table).get()!.n));
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        taskId=(await openTaskWorker(main,'Investigate original scope')).taskId;
      }else if(text==='revoke'){
        const worker=f.engines.find(engine=>engine.options.role==='worker')!;
        worker.emit('agentMessage',{threadId:worker.threadId,turnId:worker.turnId,itemId:'old-observation',phase:'final_answer',text:raw,completed:true});
        if(kind==='interaction_required'){question=worker.call('ask_main',{question:'Continue the original scope?'});void question.catch(()=>{});await until(()=>f.app.interactions.list().length===1);}
        await main.call('worker_interrupt',{workerId:f.app.tasks.workers(taskId)[0]!.workerId});
        await main.call('task_update',control==='change'?{taskId,goal:'Only inspect the newly restricted synthetic scope'}:{taskId,action:control});
      }else if(!handled&&text.includes('"kind":"'+kind+'"')){
        handled=true;
        const worker=f.app.tasks.workers(taskId)[0]!,view=await main.call('worker_read',{workerId:worker.workerId});
        readText=view.messages.find((message:any)=>message.kind==='worker_reply')?.text;
        const record=await main.call('task_create',{title:'Related facts',goal:'Read related synthetic observations'});
        for(const explicit of [true]){
          const before=counts(),[attempt]=await Promise.allSettled([main.call('worker_open',{taskId:record.taskId,...(explicit?{sourceRequestIds:['withdrawn-source']}:{})})]);
          const after=counts();attempts.push({status:attempt!.status,...(attempt!.status==='rejected'?{error:attempt!.reason.message}:{}),before,after});
        }
        checked=true;
      }
      return {status:'completed',text:'Recorded'};
    });
    await f.app.start();await f.app.message('start','withdrawn-source');await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    await f.app.message('revoke','revoke-source');await until(()=>checked);
    assert.deepEqual(attempts.map(attempt=>attempt.status),['rejected']);
    for(const attempt of attempts){assert.equal(attempt.error,'invalid_tool_arguments');assert.deepEqual(attempt.after,attempt.before);}
    assert.equal(readText,raw);assert.equal(f.app.tasks.tasks().length,2);assert.equal(f.app.store.runs().length,1);
    if(kind==='interaction_required'){assert.equal(f.app.interactions.list()[0]!.state,'cancelled');await question;}
    const task=f.app.tasks.task(taskId);assert.equal(task.headVersion,control==='change'?2:1);assert.equal(task.state,control==='pause'?'paused':'open');
    await f.app.idle();
  }finally{await f.close();}
});

for(const hash of [
  'f579ad37daedcef8a429e13a0511668b2ef954abbc180e47b408475c5395cffe',
  'd8a4bd52a287759bcbcd4eb754a8e41e344ac6e1ab287576f4c8b2172202f150',
])test('a saved Main with a retired dispatch catalog stays closed ('+hash.slice(0,8)+')',async()=>{
  const f=fixture();
  try{
    f.app.store.setMeta('mainThread','synthetic-legacy-main');
    f.app.store.setMeta('mainToolsHash',hash);
    await assert.rejects(f.app.start({keepManagementOnFailure:true}),/main_tools_migration_required/);
    assert.equal(f.engines.length,0);
    assert.equal(f.app.store.meta('mainToolsHash'),hash);
  }finally{await f.close();}
});

for(const kind of ['worker_reply','interaction_required'] as const)test(`a current live ${kind} can create follow-up sessions within the original scope`,async()=>{
  const f=fixture();let handled=false,checked=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        await openTaskWorker(main,'Authorized inspection','Investigate original authorized scope');
      }else if(!handled&&text.includes('"kind":"'+kind+'"')){
        handled=true;
        await assert.rejects(main.call('worker_open',{message:'Missing task ID'}),/invalid_tool_arguments/);
        for(const message of ['Inspect remaining authorized fact A','Inspect remaining authorized fact B'])
          await openTaskWorker(main,'Authorized inspection',message);
        if(kind==='interaction_required'){
          assert.equal(Object.hasOwn(JSON.parse(text.split('\n')[1]!),'currentTask'),false);
          assert.doesNotMatch(text,/"(?:runId|threadId|turnId)"|\[Worker 原文\]/);
          const interactionId=text.match(/\[待答入口\] interactionId=([^；]+)/)?.[1];
          assert.equal(interactionId,f.app.interactions.list()[0]!.id);
          await callEngineMcp(main, 'inspect_interaction',{interactionId});
          await callEngineMcp(main, 'respond_interaction',{interactionId,action:'answer',answer:'Continue within the original scope',reason:'Original source remains current'});
        }
        checked=true;
      }
      return {status:'completed',text:'Recorded'};
    });
    await f.app.start();await f.app.message('start','live-source');await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const original=f.engines.find(engine=>engine.options.role==='worker')!;
    original.steer=async(turnId,text)=>{assert.equal(turnId,original.turnId);assert.match(text,/Continue within the original scope/);return {turnId};};
    const question=kind==='interaction_required'?original.call('ask_main',{question:'Continue the current authorized scope?'}):undefined;
    if(kind==='worker_reply')original.finish!({status:'completed',text:'Original current observation'});
    await until(()=>checked&&f.engines.filter(engine=>engine.options.role==='worker'&&engine.finish).length===(kind==='worker_reply'?2:3));
    if(question)await question;
    for(const worker of f.engines.filter(engine=>engine.options.role==='worker'))if(worker!==original||question)worker.finish!({status:'completed',text:'Authorized observation'});
    await f.app.idle();assert.equal(f.app.tasks.tasks().length,3);assert.equal(f.app.store.runs().length,3);
    assert.deepEqual(f.app.tasks.tasks().map(task=>f.app.tasks.version(task.id,1).sourceRequestId),['live-source',null,null]);
  }finally{await f.close();}
});

test('a later real user can reopen failed work and delegate only selected attachment bytes',async()=>{
  const f=fixture();let taskId='',followupId='',paused=false;
  try{
    const binding=()=> 'web:'+f.app.store.meta('mainThread');
    let originalRef:{assetId:string;revision:number},laterRef:{assetId:string;revision:number};
    f.setScript(async(main,text)=>{
      if(text.startsWith('start')){
        taskId=(await openTaskWorker(main,"Inspect original source",'Inspect original source',{message:'Read '+f.app.media.originalPath(originalRef)})).taskId;
      }else if(!paused&&text.includes('"kind":"worker_reply"')){
        await main.call('task_update',{taskId,action:'pause'});
        await assert.rejects(main.call('worker_open',{taskId}),/task_not_open/);
        paused=true;
      }else if(text.startsWith('continue')){
        const revised=await main.call('task_update',{taskId,goal:'Use the later assigned source'});
        await main.call('task_update',{taskId,action:'resume'});
        assert.equal(revised.version,2);assert.equal(f.app.tasks.runs(taskId).length,1);
        followupId=(await main.call('worker_open',{taskId,message:'Read '+f.app.media.originalPath(laterRef)})).workerId;
      }
      return {status:'completed',text:'Recorded'};
    });
    await f.app.start();
    originalRef=f.app.media.intent('original-primary',binding(),'file');
    f.app.media.store(originalRef,Buffer.from('Original bytes'),'text/plain');
    f.app.submitMessage({requestId:'original-primary',text:'start',attachments:[originalRef]});
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const original=f.engines.find(engine=>engine.options.role==='worker')!;
    original.finish!({status:'failed',text:'Original inspection failed',errorCode:'synthetic_failure'});
    await until(()=>paused);await f.app.idle();
    laterRef=f.app.media.intent('later-primary',binding(),'file');
    f.app.media.store(laterRef,Buffer.from('Later bytes'),'text/plain');
    f.app.submitMessage({requestId:'later-primary',text:'continue',attachments:[laterRef]});
    await until(()=>!!followupId&&f.engines.some(engine=>engine.options.role==='worker'&&engine!==original&&engine.finish));
    const worker=f.engines.find(engine=>engine.options.role==='worker'&&engine!==original)!;
    assert.equal(f.app.tasks.version(taskId,2).sourceRequestId,'later-primary');
    assert.equal((await worker.call('stage_file_result',{filename:'later.txt',path:f.app.media.originalPath(laterRef)})).bytes,Buffer.byteLength('Later bytes'));
    assert.doesNotMatch(worker.input!,new RegExp(originalRef.assetId));
    assert.equal(f.app.tasks.task(taskId).state,'open');assert.equal(f.app.tasks.tasks().length,1);
    worker.finish!({status:'completed',text:'Follow-up checked'});await f.app.idle();
  }finally{await f.close();}
});

test('a background Worker reply can delegate a selected attachment from the same Main conversation',async()=>{
 const f=fixture();let assigned:{assetId:string;revision:number},foreign:{assetId:string;revision:number},checked=false;
 try{
  f.setScript(async(main,text)=>{
   if(text.startsWith('start'))await openTaskWorker(main,"Use the assigned file",'Use the assigned file',{message:'Read '+f.app.media.originalPath(assigned)});
   else if(!checked&&text.includes('"kind":"worker_reply"')){
    const {taskId}=await main.call('task_create',{title:'Borrow unrelated evidence',goal:'Borrow unrelated evidence'});
    const before=f.app.tasks.tasks().length;
    const opened=await main.call('worker_open',{taskId,message:'Read '+f.app.media.originalPath(foreign)});
    assert.equal(opened.state,'queued');
    assert.equal(f.app.tasks.tasks().length,before);checked=true;
   }
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();
  const binding='web:'+f.app.store.meta('mainThread');
  foreign=f.app.media.intent('foreign',binding,'file');
  f.app.media.store(foreign,Buffer.from('Unrelated bytes'),'text/plain');
  f.app.submitMessage({requestId:'foreign',text:'Record foreign evidence',attachments:[foreign]});
  await f.app.idle();
  assigned=f.app.media.intent('assigned',binding,'file');
  f.app.media.store(assigned,Buffer.from('Assigned bytes'),'text/plain');
  f.app.submitMessage({requestId:'assigned',text:'start',attachments:[assigned]});
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  assert.equal((await worker.call('stage_file_result',{filename:'assigned.txt',path:f.app.media.originalPath(assigned)})).bytes,Buffer.byteLength('Assigned bytes'));
  assert.doesNotMatch(worker.input!,new RegExp(foreign.assetId));
  worker.finish!({status:'completed',text:'Checked assigned evidence'});
  await until(()=>checked&&f.engines.some(engine=>engine!==worker&&engine.options.role==='worker'&&engine.finish));
  const next=f.engines.find(engine=>engine!==worker&&engine.options.role==='worker'&&engine.finish)!;
  assert.equal((await next.call('stage_file_result',{filename:'selected.txt',path:f.app.media.originalPath(foreign)})).bytes,Buffer.byteLength('Unrelated bytes'));
  next.finish!({status:'completed',text:'Selected file checked'});
  await f.app.idle();
 }finally{await f.close();}
});

test('a failed received input retains its committed open and restart never replays it',async()=>{
  const f=fixture();let taskId='',originalWorker='',lost=false,recovered=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        taskId=(await openTaskWorker(main,'Recover an original action')).taskId;
      }else if(!lost){
        lost=true;originalWorker=(await main.call('worker_open',{taskId,message:'Inspect the returned fact'},'committed-open')).workerId;
        assert.equal((await main.call('worker_open',{taskId,message:'Inspect the returned fact'},'committed-open')).workerId,originalWorker);
        throw Error('synthetic_response_lost');
      }else if(text==='review originals'){
        recovered=true;
        const view=await main.call('work_inspect',{taskId});
        assert.equal(view.workers.filter((worker:any)=>worker.workerId===originalWorker).length,1);
      }
      return {status:'completed',text:['start','review originals'].includes(text)?'Reviewed':'',messages:[]};
    });
    await f.app.start();await f.app.message('start','recovery-start');
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const first=f.engines.find(engine=>engine.options.role==='worker')!;
    first.finish!({status:'completed',text:'Original answer',messages:[{itemId:'original',phase:'final_answer',text:'Original answer'}]});
    await until(()=>lost);await f.app['mainQueue'];
    const original=f.app.store.db.prepare("SELECT m.id FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE m.kind='worker_reply' AND r.state='received'").get()!.id as string;
    const before=f.app.tasks.workers(taskId).length;
    await f.restart();await f.app.idle();assert.equal(recovered,false);
    await f.app.message('review originals','review-originals');assert.equal(recovered,true);
    assert.equal(f.app.tasks.workers(taskId).length,before);await f.app.idle();
    assert.equal(f.app.processes.list(f.app.store.meta('mainThread')!).filter(node=>node.sourceMessageIds.includes(original)).length,1);
  }finally{await f.close();}
});

test('retry of a blocked message with a file reuses its receipt after the Worker becomes ready',async()=>{
 const f=fixture();let workerId='',checked=false;
 try{
  f.setScript(async(main,text)=>{
   if(text==='open')workerId=(await openTaskWorker(main,'Inspect the file')).workerId;
   if(text==='send file'){
    const run=f.app.tasks.run(workerId),path=join(f.app.config.workspace,'sample.txt');
    writeFileSync(path,'Synthetic file');
    const args={workerId,message:'Read '+path};
    f.app.tasks.rpc(run.id,run.epoch,true);
    const blocked=await main.call('worker_message',args,'send-file');
    assert.equal(blocked.route,'blocked');
    f.app.tasks.rpc(run.id,run.epoch,false);
    unlinkSync(path);
    assert.deepEqual(await main.call('worker_message',args,'send-file'),blocked);
    const db=f.app.store.db;
    assert.equal(db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='worker_input'").get()!.n,1);
    assert.equal(db.prepare("SELECT state FROM operations WHERE kind='attachment_stage'").get(),undefined);
    checked=true;
   }
   return {status:'completed',text:'Reviewed',messages:[]};
  });
  await f.app.start();await f.app.message('open','blocked-open');
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  await f.app.message('send file','blocked-send');assert.equal(checked,true);
 }finally{await f.close();}
});

test('a failed received Worker input cannot repeat its committed immediate message on restart',async()=>{
 const f=fixture();let workerId='',steers=0,attempted=false,recovered=false;
 try{
  f.setScript(async(main,text)=>{
   if(text==='start'){
    const first=await openTaskWorker(main,'Collect the finding');
    workerId=(await main.call('worker_open',{taskId:first.taskId,message:'Wait for the finding'})).workerId;
   }else if(text.includes('Exact synthetic finding')){
    const args={workerId,message:'Incorporate this exact finding'};
    if(!attempted){
     attempted=true;
     assert.equal((await main.call('worker_message',args,'committed-immediate')).state,'received');
     assert.equal((await main.call('worker_message',args,'committed-immediate')).state,'received');
     throw Error('synthetic_response_lost');
    }
   }else if(text==='review original steer'){
    const view=await main.call('work_inspect',{taskId:f.app.tasks.run(workerId).taskId});assert.ok(view.workers.some((worker:any)=>worker.workerId===workerId));recovered=true;
   }
   return {status:'completed',text:['start','review original steer'].includes(text)?'Reviewed':'',messages:[]};
  });
  await f.app.start();await f.app.message('start','recovery-start');
  await until(()=>f.engines.filter(engine=>engine.options.role==='worker').length===2&&!!f.engines.at(-1)!.finish);
  const [producer,receiver]=f.engines.filter(engine=>engine.options.role==='worker');
  receiver!.steer=async(turnId,message)=>{assert.equal(turnId,receiver!.turnId);assert.equal(message,'Incorporate this exact finding');steers++;return {turnId};};
  producer!.finish!({status:'completed',text:'Exact synthetic finding'});
  await until(()=>attempted);await f.app['mainQueue'];
  assert.equal(steers,1);await f.restart();await f.app.idle();assert.equal(recovered,false);
  await f.app.message('review original steer','review-steer');assert.equal(recovered,true);await f.app.idle();
  assert.equal(steers,1);assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE kind='worker_steer'").get()!.n,1);
 }finally{await f.close();}
});

for(const status of ['completed','failed'] as const)test('newly recorded Task retains the archive when its source turn ends '+status,async()=>{
 const f=fixture();let taskId='',key='',reviews=0;
 try{
  f.setScript(async(main,text)=>{
   if(text==='Record and archive'){
    taskId=(await main.call('task_create',{title:'Idea',goal:'Keep this idea'})).taskId;
    const receipt=await main.call('archive_work',{taskId});
    assert.equal(receipt.state,'archived');assert.equal(f.app.tasks.task(taskId).historyState,'archived');key=receipt.operationKey;
    return {status,text:'Recorded'};
   }
   if(text.includes('"kind":"task_archived"'))reviews++;
   return {status:'completed',text:'',messages:[]};
  });
  await f.app.start();await f.app.message('Record and archive','source');await f.app.idle();
  assert.equal(JSON.parse(f.app.tasks.operation(key).responseJson!).state,'archived');
  assert.equal(f.app.tasks.task(taskId).historyState,'archived');
  assert.equal(f.app.tasks.version(taskId,1).authorityJson,null);assert.equal(f.app.tasks.runs().length,0);
  assert.match(f.inputs.find(text=>text.includes('"kind":"task_archived"'))??'',/\n\n\[宿主归档通知\]\n\{/);
  assert.equal(reviews,1);await f.restart();await f.app.idle();assert.equal(reviews,1);
 }finally{await f.close();}
});

test('two records from one input archive independently',async()=>{
 const f=fixture();const keys:string[]=[];
 try{
  f.setScript(async(main,text)=>{
   if(text==='Record two ideas'){
    for(const title of ['A','B']){
     const {taskId}=await main.call('task_create',{goal:title,title});
     const receipt=await main.call('archive_work',{taskId});keys.push(receipt.operationKey);
     assert.equal(receipt.state,'archived');
    }
   }
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();await f.app.message('Record two ideas','two-ideas');await f.app.idle();
  assert.equal(keys.length,2);assert.deepEqual(keys.map(key=>JSON.parse(f.app.tasks.operation(key).responseJson!).state),['archived','archived']);
 }finally{await f.close();}
});

test('explicit pause withdraws future scoped publications while committed scheduled results remain readable',async()=>{
 const f=fixture();let taskId='',workerId='';
 try{
  f.setScript(async(main,text)=>{
   if(text==='Start'){
    const work=await openTaskWorker(main,'Prepare scheduled reports');taskId=work.taskId;workerId=work.workerId;
   }else if(text==='Pause')await main.call('task_update',{taskId,action:'pause'});
   else if(text==='Archive')await main.call('archive_work',{taskId});
   else if(text.startsWith('[定时消息；')){
    const final=text.split('[定时消息正文]\n').at(-1)!;
    return {status:'completed',text:final,messages:[{itemId:'final',phase:'final_answer',text:final}]};
   }
   return {status:'completed',text:'Recorded',messages:[]};
  });
  await f.app.start();await f.app.message('Start','original');await until(()=>f.engines.some(e=>e.options.role==='worker'&&e.finish));
  f.engines.find(e=>e.options.role==='worker')!.finish!({status:'completed',text:'Done'});await f.app.idle();
  const thread=f.app.store.meta('mainThread')!,agent=f.app.store.meta('mainAgentId')!;
  const scope={taskId,taskVersion:f.app.tasks.run(workerId).version};
  const sourceRef=JSON.stringify({instanceId:agent,threadId:thread,creatorAgentId:agent,deliveryTask:scope});
  const fire=async(text:string)=>{
   f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:text,scheduleId:'synthetic',scheduledAt:Date.now(),text,sourceRef}));
   f.app.recheckScheduledMessages();await f.app.idle();
   return f.app.history.list(thread).find(m=>m.text===text&&m.audience==='user')!;
  };
  const before=await fire('before');assert.equal(before.taskId,taskId);
  await f.app.message('Pause','pause');await f.app.message('Archive','archive');await f.app.idle();
  assert.equal(f.app.tasks.task(taskId).historyState,'archived');
  assert.equal((await fire('after')).taskId,null);
  assert.equal(f.app.readCommittedMessage(before.id,scope)?.text,'before');
 }finally{await f.close();}
});

test('archival follow-up records the current notification as its trigger',async()=>{
  const f=fixture();let original='',followup='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='prepare'){
        const assigned=await openTaskWorker(main,'Original completed goal');
        original=assigned.taskId;
        await main.call('worker_interrupt',{workerId:assigned.workerId});
      }else if(text==='archive'){
        const receipt=await main.call('archive_work',{taskId:original});assert.equal(receipt.state,'archived');
      }else if(text.includes('task_archived')){
        await assert.rejects(main.call('task_create',{title:"Forged source",goal:'Forged source',sourceRequestIds:['unrelated-source']}),/invalid_tool_arguments/);
        const before=f.app.tasks.tasks().length;
        await assert.rejects(main.call('worker_open',{taskId:original,sourceRequestIds:['unrelated-source']}),/invalid_tool_arguments/);
        assert.equal(f.app.tasks.tasks().length,before);
        followup=(await openTaskWorker(main,'Inspect authorized temporary resources')).taskId;
        await assert.rejects(main.call('worker_open',{taskId:original,message:'Reopen original'}),/task_history_not_visible/);
      }
      return {status:'completed',text:text==='archive'?'Archived':text==='prepare'?'Prepared':'',messages:[]};
    });
    await f.app.start();await f.app.message('unrelated','unrelated-source');await f.app.message('prepare','prepare-source');
    await f.app.message('archive','archive-source');await until(()=>!!followup&&f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    f.engines.find(engine=>engine.options.role==='worker'&&engine.finish)!.finish!({status:'completed',text:'Checked archive'});await f.app.idle();
    assert.ok(followup);assert.equal(f.app.tasks.task(original).historyState,'archived');assert.equal(f.app.tasks.task(original).state,'paused');
    assert.equal(f.app.tasks.version(followup,1).sourceRequestId,null);
    assert.ok(JSON.parse(f.app.tasks.operation(f.app.tasks.version(followup,1).triggerOpId).detailsJson).inputMessageId);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='task_archived'").get()!.n,1);
  }finally{await f.close();}
});

for(const channelSource of ['delegation','archive'] as const)test('archive review preserves the actual notification after channel revocation: '+channelSource,async()=>{
 const f=fixture([{id:'simulation',send:async()=>({state:'sent'})}]);
 const address={adapterId:'simulation',accountKey:'account',senderKey:'sender',conversationKey:'chat'};
 let taskId='',binding='',reviewMessage='',checked=false;
 try{
  f.setScript(async(main,text)=>{
   if(text.endsWith('Prepare')){
    const work=await openTaskWorker(main,'Review these records');taskId=work.taskId;
    await main.call('worker_interrupt',{workerId:work.workerId});
   }else if(text.endsWith('Archive')){
    assert.equal((await main.call('archive_work',{taskId})).state,'archived');
    f.app.channels!.revokeBinding(binding);
   }else if(text.includes('"kind":"task_archived"')){
    reviewMessage=JSON.parse(text.split('\n')[1]!).messageId;
    assert.equal((await main.call('work_inspect',{taskId})).task.id,taskId);
    const facts=await main.call('work_inspect',{operationKey:JSON.parse(text.split('\n')[1]!).archiveOperationKey});
    assert.ok(facts.operations.some((op:any)=>op.kind==='archive_work'&&op.state==='confirmed'));
    checked=true;
   }
   return {status:'completed',text:text.includes('"kind":')?'':'Recorded',messages:[]};
  });
  await f.app.start();const plugin=f.app.channels!;binding=plugin.bind(address);
  const submit=async(text:string,channel:boolean)=>{
   if(channel)plugin.receiveText({...address,eventId:text,text});else await f.app.message(text,text);
   await f.app.idle();
  };
  await submit('Prepare',channelSource==='delegation');await submit('Archive',channelSource==='archive');
  assert.equal(checked,true);assert.equal(f.app.tasks.runs().length,1);
  assert.equal(f.app.store.db.prepare("SELECT state FROM agent_receipts WHERE messageId=?").get(reviewMessage)?.state,'received');
  assert.equal(await f.app.message('Next','next'),'Recorded');
 }finally{await f.close();}
});

for(const action of ['allow','deny','stop','allow from work status'] as const)test('archive command approval can '+action+' without blocking the next message',async()=>{
  const f=fixture();let taskId='',resolution='';
  const fromWeb=action==='allow from work status';
  try{
    f.setScript(async(main,text)=>{
      if(text==='prepare'){
        const assigned=await openTaskWorker(main,'Synthetic archived task');
        taskId=assigned.taskId;
        await main.call('worker_interrupt',{workerId:assigned.workerId});
      }else if(text==='archive')await main.call('archive_work',{taskId});
      else if(text.includes('"kind":"task_archived"')){
        const reply=await Promise.resolve().then(()=>main.options.onInteraction!({requestId:1,method:'item/commandExecution/requestApproval',kind:'authorization',threadId:main.threadId,turnId:main.turnId!,itemId:'command',details:{command:'synthetic cleanup',availableDecisions:['accept','decline']}})).catch(error=>{resolution=error.message;throw error;});
        resolution=reply.status;
      }
      return {status:'completed',text:'Recorded'};
    });
    await f.app.start();await f.app.message('prepare','original-request');
    if(fromWeb){
      const threadId=f.app.store.meta('mainThread')!,task=f.app.tasks.task(taskId);
      await f.app.archiveTaskFromWeb({taskId,threadId,readEpoch:f.app.webReadEpoch,expectedRevision:task.revision,operationId:'synthetic-web-archive'});
    }else await f.app.message('archive','archive-request');
    await until(()=>f.app.interactions.list().some(item=>item.state==='pending_user')||!!resolution);
    const [card]=f.app.interactions.list();assert.ok(card,'archive command should open an approval card');
    assert.equal(f.app.interactions.inspect(card.id).authority.sourceRequestId,fromWeb?undefined:'archive-request');
    const next=f.app.message('unrelated','later-request');
    if(action==='stop'){
      const stopId=f.app.conversationControlState().activeMessageId;assert.ok(stopId);
      await f.app.stopMain(stopId);
      assert.throws(()=>f.app.submitMessage({requestId:'late',interactionId:card.id,text:'允许本次操作'}),/interaction_not_live/);
    }else f.app.submitMessage({requestId:'decision',interactionId:card.id,text:action==='deny'?'拒绝本次操作':'允许本次操作'});
    assert.equal(await next,'Recorded');
    assert.equal(resolution,{allow:'approved',deny:'denied',stop:'cancelled','allow from work status':'approved'}[action]);
    if(fromWeb){
      const page=await homerWebBridge(f.app).history!.state();
      assert.equal(page.messages.find(message=>message.requestId==='decision'&&message.role==='user')?.interaction?.id,card.id);
    }
  }finally{await f.close();}
});

for(const action of ['approve','deny'] as const)test('a desktop Worker command waits for Homer to apply the user '+action+' decision',async()=>{
  const f=fixture();let seen='',mediated=false,resolved=false,wrongDecisionRejected=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        await openTaskWorker(main,'Prepare a synthetic operation');
      }else if(text.includes('"kind":"interaction_required"')){
        const id=JSON.parse(text.split('\n')[1]!).messageId;
        const notice=f.app.store.db.prepare('SELECT payloadJson FROM agent_messages WHERE id=?').get(id)!;
        seen=JSON.parse(String(notice.payloadJson)).interactionId;
        await callEngineMcp(main, 'inspect_interaction',{interactionId:seen});
        await callEngineMcp(main, 'escalate_interaction',{interactionId:seen,question:'Confirm the operation',reason:'Needs user authorization'});
        await assert.rejects(callEngineMcp(main, 'respond_interaction',{interactionId:seen,action:'approve',reason:'No user approval'}),/user.*required/);
        const final={itemId:'approval-notice',phase:'final_answer' as const,text:'Please confirm the proposed operation.'};
        return {status:'completed',text:final.text,messages:[final]};
      }else if(text.includes('[用户答复原待答]')){
        assert.equal(resolved,false);mediated=true;
        await callEngineMcp(main, 'inspect_interaction',{interactionId:seen});
        if(action==='deny'){
          await assert.rejects(callEngineMcp(main, 'respond_interaction',{interactionId:seen,action:'approve',reason:'Cannot turn a refusal into permission'}),/user.*required/);
          wrongDecisionRejected=true;
        }
        await callEngineMcp(main, 'respond_interaction',{interactionId:seen,action,reason:'Use the actual user decision'});
      }
      return {status:'completed',text:'Recorded'};
    });
    await f.app.start();await f.app.message('start','worker-source');
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const worker=f.engines.find(engine=>engine.options.role==='worker')!;
    const result=worker.options.onInteraction!({requestId:1,method:'item/commandExecution/requestApproval',kind:'authorization',threadId:worker.threadId,turnId:worker.turnId!,itemId:'command',details:{command:'synthetic operation',cwd:worker.options.cwd,availableDecisions:['accept','decline']}}).then(value=>{resolved=true;return value;});
    await until(()=>f.app.interactions.list().some(item=>item.state==='pending_user'));
    const [card]=f.app.interactions.list();assert.equal(card?.id,seen,'Homer must inspect before a card is shown');
    await until(()=>f.events.some(message=>message.type==='coordination'&&message.text==='Please confirm the proposed operation.'));
    assert.equal(await f.app.message('unrelated','other-user-message'),'Recorded');assert.equal(resolved,false);
    const input={requestId:'user-decision',interactionId:seen,text:action==='approve'?'允许本次操作':'拒绝本次操作'};
    assert.equal(f.app.submitMessage(input).fresh,true);
    assert.equal(f.app.submitMessage(input).fresh,false);
    assert.equal((await result).status,action==='approve'?'approved':'denied');assert.ok(mediated);
    if(action==='deny')assert.ok(wrongDecisionRejected);
    worker.emit('interactionDelivered',1);worker.finish!({status:'completed',text:'Refused',messages:[]});
    await f.app.idle();
    assert.equal(f.app.interactions.inspect(seen).responseUserMessageId,'user-decision');
  }finally{await f.close();}
});

test('a received archive input cannot create another Task on restart after a lost response',async()=>{
  const f=fixture();let original='',followup='',workerId='',lost=false,recovered=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='prepare'){
        const assigned=await openTaskWorker(main,'Original completed goal');
        original=assigned.taskId;
        await main.call('worker_interrupt',{workerId:assigned.workerId});
      }else if(text==='archive')await main.call('archive_work',{taskId:original});
      else if(text.includes('"kind":"task_archived"')){
        if(!lost){
          const {taskId}=await main.call('task_create',{title:'Inspect authorized temporary resources',goal:'Inspect authorized temporary resources'});
          const opened=await main.call('worker_open',{taskId},'committed-open');
          followup=opened.taskId;workerId=opened.workerId;
          assert.equal((await main.call('worker_open',{taskId},'committed-open')).workerId,workerId);
          lost=true;throw Error('synthetic_response_lost');
        }
      }else if(text==='review archive originals'){
        const view=await main.call('work_inspect',{taskId:followup});assert.ok(view.workers.some((worker:any)=>worker.workerId===workerId));recovered=true;
      }
      return {status:'completed',text:['prepare','review archive originals'].includes(text)?'Reviewed':'',messages:[]};
    });
    await f.app.start();await f.app.message('prepare','archive-prepare');await f.app.message('archive','archive-request');
    await until(()=>lost);await f.app['mainQueue'];
    assert.equal(f.app.store.db.prepare("SELECT r.state FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE m.kind='task_archived'").get()!.state,'received');
    await f.restart();await f.app.idle();assert.equal(recovered,false);
    await f.app.message('review archive originals','review-archive');assert.equal(recovered,true);await f.app.idle();
    assert.equal(f.app.tasks.tasks().length,2);assert.equal(f.app.tasks.workers(followup).length,1);
  }finally{await f.close();}
});

test('a mismatched resumed native thread cannot replace the durable Worker binding',async()=>{
  const f=fixture();let workerId='',followed=false;
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        workerId=(await openTaskWorker(main,'First')).workerId;
      }else if(!followed){followed=true;await main.call('worker_message',{workerId,message:'Follow up'});}
      return {status:'completed',text:text==='start'?'Started':'',messages:[]};
    });
    await f.app.start();await f.app.message('start','exact-thread-source');
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const first=f.engines.find(engine=>engine.options.role==='worker')!,factory=f.app['factory']!;
    f.app['factory']=(options,handle)=>{const engine=factory(options,handle);if(options.role==='worker')engine.start=async()=>{engine.threadId='wrong-native-thread';return engine.threadId;};return engine;};
    first.finish!({status:'completed',text:'Answer',messages:[{itemId:'answer',phase:'final_answer',text:'Answer'}]});await f.app.idle();
    const runs=f.app.tasks.runs(undefined,workerId);assert.equal(runs.length,2);assert.equal(runs[1]!.threadId,first.threadId);assert.equal(runs[1]!.errorCode,'engine_resume_thread_mismatch');
    assert.equal(f.engines.filter(engine=>engine.options.role==='worker')[1]!.finish,undefined);
  }finally{await f.close();}
});

test('a Worker question wakes Main and returns the persisted answer to that exact caller',async()=>{
  const f=fixture();
  try{
    f.setScript(async(main,text)=>{
      if(text==='start'){
        await openTaskWorker(main,'Ask one question');
      }else if(text.includes('interaction_required')){
        const request=f.app.interactions.list().find(item=>item.source==='ask_main')!;
        await callEngineMcp(main, 'inspect_interaction',{interactionId:request.id});
        await callEngineMcp(main, 'respond_interaction',{interactionId:request.id,action:'answer',answer:'Use A',reason:'Within the original synthetic goal'});
      }
      return {status:'completed',text:text==='start'?'Started':'',messages:[]};
    });
    await f.app.start();await f.app.message('start','question-source');
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const worker=f.engines.find(engine=>engine.options.role==='worker')!;
    let answer='';
    worker.steer=async(turnId,text)=>{assert.equal(turnId,worker.turnId);answer=text.slice(text.indexOf('\n')+1);return {turnId};};
    const pending=await worker.call('ask_main',{question:'A or B?'});assert.equal(pending.status,'pending');
    await until(()=>!!f.app.interactions.inspect(pending.interactionId).deliveredAt);assert.equal(answer,'Use A');
    assert.ok(f.app.interactions.list().find(item=>item.source==='ask_main')!.deliveredAt);
    worker.finish!({status:'completed',text:'Used A',messages:[{itemId:'answer',phase:'final_answer',text:'Used A'}]});await f.app.idle();
    assert.equal(f.app.store.db.prepare("SELECT r.state FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE m.kind='interaction_required'").get()!.state,'received');
  }finally{await f.close();}
});

for(const route of ['steer','followup'] as const)test('media authority resolves the confirmed user answer through '+route,async()=>{
  const f=fixture();
  const original=join(f.app.config.workspace,'select-me.png');
  const userAnswer='Yes, edit '+original+' using membership credits.';
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64');
  writeFileSync(original,png);
  let posts=0;
  const server=createServer((req,res)=>{
    if(req.method==='GET'&&req.url==='/v1/models')return res.end(JSON.stringify({data:[]}));
    if(req.method!=='POST'||req.url!=='/v1/images/edits')return res.writeHead(400).end();
    posts++;
    req.resume();
    req.once('end',()=>res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]})));
  });
  await new Promise<void>(ready=>server.listen(0,'127.0.0.1',ready));
  const {port}=server.address() as {port:number};
  const member={baseUrl:'http://127.0.0.1:'+port+'/v1',model:'synthetic',effort:'medium',fast:false as const,
    context:{contextWindow:32768,autoCompactTokenLimit:29000,autoCompactTokenLimitScope:'total' as const}};
  const previousToken=process.env.HOMER_DEEPSEEK_TOKEN;
  process.env.HOMER_DEEPSEEK_TOKEN='synthetic-worker-answer-token';
  const gateway=createMembershipTools({...f.app.config,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,
    desktopResources:{bundleRoot:f.app.config.workspace,manifestSha256:'0'.repeat(64)},desktopConnection:{main:member,worker:member}});
  Object.assign(f.app,{membershipTools:gateway});
  const modelNote='Synthetic Main dispatch selected '+original+'.';
  let questionId='',workerId='',delivery='';
  try{
    f.setScript(async(main,text)=>{
      if(text==='Prepare media options.'){
        workerId=(await openTaskWorker(main,'Prepare media options')).workerId;
      }else if(text.includes('[用户答复 Homer 的待答]')){
        await callEngineMcp(main,'inspect_interaction',{interactionId:questionId});
        const result=await callEngineMcp(main,'respond_interaction',{interactionId:questionId,action:'answer',answer:modelNote,reason:'User answered'});
        delivery=result.delivery;
      }else if(text.includes('interaction_required')){
        await callEngineMcp(main,'inspect_interaction',{interactionId:questionId});
        await callEngineMcp(main,'escalate_interaction',{interactionId:questionId,question:'Which image can I edit using membership credits?',reason:'Paid editing needs a user-selected original'});
      }
      return {status:'completed',text:'Synthetic response'};
    });
    await f.app.start();await f.app.message('Prepare media options.','media-initial');
    await until(()=>!!f.engines.at(-1)?.finish);
    const first=f.engines.at(-1)!;
    const args={prompt:'Synthetic edit',image:original};
    await assert.rejects(callEngineMcp(first,'generate_image',args),/media_scope_denied/);
    assert.equal(posts,0);
    if(route==='steer'){
      const other=join(f.app.config.workspace,'next-turn');mkdirSync(other);
      assert.equal((await callEngineMcp(first,'work_directory',{path:other})).workingDirectory,other);
    }
    let steered='';
    first.steer=async(turnId,text)=>{steered=text;return {turnId};};
    questionId=(await first.call('ask_main',{question:'May I use membership credits?'})).interactionId;
    await until(()=>f.app.interactions.inspect(questionId).state==='pending_user');
    if(route==='followup'){
      first.finish!({status:'completed',text:'Waiting for your answer.'});
      await f.app.idle();
    }
    await f.app.message(userAnswer,'media-answer',undefined,questionId);
    await until(()=>!!f.app.interactions.inspect(questionId).deliveredAt);
    const run=f.app.tasks.worker(workerId).run;
    const provenance=f.app['workerMediaInput'](run);
    assert.equal(provenance?.requestId,'media-answer');
    assert.equal(provenance?.text,userAnswer);
    assert.notEqual(provenance?.text,modelNote);
    const receiver=f.engines.at(-1)!;
    assert.equal(delivery,route==='steer'?'received':'queued');
    assert.ok((route==='steer'?steered:receiver.input)?.includes(modelNote));
    const output=await callEngineMcp(receiver,'generate_image',args);
    assert.equal(posts,1);
    assert.deepEqual(readFileSync(output.path),png);
    receiver.finish!({status:'completed',text:'Answer received.'});
    await f.app.idle();
  }finally{
    try{await f.close();}
    finally{
      server.closeAllConnections();
      await new Promise<void>(done=>server.close(()=>done()));
      if(previousToken===undefined)delete process.env.HOMER_DEEPSEEK_TOKEN;else process.env.HOMER_DEEPSEEK_TOKEN=previousToken;
    }
  }
});

test('a committed staged attachment replays its native receipt after the source is revoked',async()=>{
  const f=fixture();let ref:{assetId:string;revision:number},taskId='',runId='';
  try{
    f.setScript(async(main,text)=>{
      if(text.startsWith('start'))({taskId,runId}=await openTaskWorker(main,"Stage the assigned source",'Stage the assigned source',{message:'Read '+f.app.media.originalPath(ref)}));
      return {status:'completed',text:'Started'};
    });
    await f.app.start();
    const source='stage-replay-source';ref=f.app.media.intent(source,'web:'+f.app.store.meta('mainThread'),'file');
    f.app.media.store(ref,Buffer.from('Synthetic staged bytes'),'text/plain');
    f.app.submitMessage({requestId:source,text:'start',attachments:[ref]});
    await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
    const worker=f.engines.find(engine=>engine.options.role==='worker')!,args={filename:'source.txt',path:f.app.media.originalPath(ref)};
    await assert.rejects(worker.call('stage_file_result',{filename:'legacy.txt',dataBase64:'AQ=='},'legacy'),/invalid_tool_arguments/);
    await assert.rejects(worker.call('stage_file_result',{...args,operationId:'forged'},'forged'),/invalid_tool_arguments/);
    await assert.rejects(worker.call('write_markdown',{filename:'legacy.md',content:'old'},'legacy-write'),/worker_tool_denied/);
    const output=join(f.app.files.outputs,taskId,runId);
    assert.equal(existsSync(output),false);
    const blocked=join(f.app.files.outputs,taskId);
    writeFileSync(blocked,'Synthetic path collision');
    try{await assert.rejects(worker.call('stage_file_result',args,'blocked-stage'),/EEXIST|ENOTDIR/);}
    finally{unlinkSync(blocked);}
    const receipt=await worker.call('stage_file_result',args,'original-stage');
    assert.equal(receipt.path,join(output,'source.txt'));
    assert.deepEqual(readFileSync(receipt.path),Buffer.from('Synthetic staged bytes'));
    f.app.media.revoke(source);
    assert.deepEqual(await worker.call('stage_file_result',args,'original-stage'),receipt);
    await assert.rejects(worker.call('stage_file_result',{...args,filename:'changed.txt'},'original-stage'),/operation_payload_conflict/);
    await assert.rejects(worker.call('stage_file_result',args,'new-stage'),/media_not_ready|media_scope_denied/);
    writeFileSync(receipt.path,'Changed staged bytes');
    await assert.rejects(worker.call('stage_file_result',args,'original-stage'),/result_hash_mismatch/);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE kind='write_file'").get()!.n,1);
    worker.finish!({status:'completed',text:'Staged',messages:[{itemId:'staged',phase:'final_answer',text:'Staged'}]});await f.app.idle();
  }finally{await f.close();}
});

test('selecting a broad working directory never authorizes host private files for user messages',async()=>{
  const f=fixture();
  try{
    const privatePath=join(f.app.config.runtime,'private-control.txt'),publicPath=join(f.app.config.workspace,'public-report.txt');
    writeFileSync(privatePath,'Synthetic private control');writeFileSync(publicPath,'Synthetic public report');
    f.setScript(async(main,text)=>{
      if(text==='read'){
        await main.call('task_create',{title:"Read synthetic work",goal:'Read synthetic work',workingDirectory:'/'});
        const final=`[Private](${pathToFileURL(privatePath).href}) [Report](${pathToFileURL(publicPath).href})`;
        return {status:'completed',text:final,messages:[{itemId:'linked-final',phase:'final_answer',text:final}]};
      }
      return {status:'completed',text:'Checked'};
    });
    await f.app.start();
    Object.assign(f.app,{hasChannelFileDelivery:()=>true});
    const accepted=f.app.submitMessage({requestId:'file-boundary-source',text:'read'},{source:'channel_plugin',persist:()=>{}});
    await f.app.idle();
    assert.match(f.app.history.message(accepted.replyId)!.text,/部分文件未能保存/);
    const reply=f.app.store.db.prepare("SELECT replyId FROM conversation_inputs WHERE requestId='file-boundary-source'").get()!;
    const committed=f.app.readCommittedMessage(String(reply.replyId),{requestId:'file-boundary-source'});
    assert.equal(committed?.attachments,undefined);
    assert.equal(Buffer.from(f.app.readChannelFile(publicPath).data,'base64').toString(),'Synthetic public report');
  }finally{await f.close();}
});

test('a dispatched Worker can read its exact attachment before the user turn ends',async()=>{
 const f=fixture();
 let ref:{assetId:string;revision:number},release!:()=>void;
 const mainEnd=new Promise<void>(resolve=>{release=resolve;});
 try{
  f.setScript(async(main,text)=>{
   if(text.startsWith('delegate')){
    await openTaskWorker(main,"Read the current input",'Read the current input',{message:'Read '+f.app.media.originalPath(ref)});
    await mainEnd;
   }
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();
  const source='still-processing',thread=f.app.store.meta('mainThread')!;
  ref=f.app.media.intent(source,'web:'+thread,'file');
  f.app.media.store(ref,Buffer.from('Current attachment'),'text/plain');
  f.app.submitMessage({requestId:source,text:'delegate',attachments:[ref]});
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  assert.equal(f.app.history.inputs(thread,[source]).get(source)?.status,'processing');
  const receipt=await worker.call('stage_file_result',{filename:'input.txt',path:f.app.media.originalPath(ref)});
  assert.equal(receipt.bytes,Buffer.byteLength('Current attachment'));
  worker.finish!({status:'completed',text:'Checked input'});
  release();await f.app.idle();
 }finally{release();await f.close();}
});

test('Main can finish coordination while a durable answer awaits Worker startup',async()=>{
 const f=fixture();let questionId='',attempted=false;
 try{
  f.setScript(async(main,text)=>{
   if(text==='start'){
    const w=await openTaskWorker(main,'Ask about format');
    await until(()=>f.engines.some(e=>e.options.role==='worker'&&e.finish));
    const worker=f.engines.find(e=>e.options.role==='worker')!;
    questionId=(await worker.call('ask_main',{question:'Which format?'})).interactionId;
    worker.finish!({status:'completed',text:'Awaiting format'});
    await until(()=>f.app.tasks.run(w.runId).status==='succeeded');
   }else if(text.includes('interaction_required')){
    await callEngineMcp(main,'inspect_interaction',{interactionId:questionId});
    const answer={interactionId:questionId,action:'answer',answer:'Markdown',reason:'Original request'};
    await assert.rejects(callHostMcp(main.options,'respond_interaction',answer),/schedule_call_scope_denied/);
    assert.equal(f.app.interactions.inspect(questionId).state,'pending_main');
    const result=await callEngineMcp(main,'respond_interaction',answer);
    assert.equal(result.delivery,'queued');attempted=true;
   }
   return {status:'completed',text:text==='start'?'Started':''};
  });
  await f.app.start();
  const claim=f.app.tasks.claim.bind(f.app.tasks);
  f.app.tasks.claim=(id?:string)=>questionId?undefined:claim(id);
  await f.app.message('start','queued-answer-source');
  await until(()=>attempted);
  await f.app['mainQueue'];
  assert.equal(f.app.interactions.inspect(questionId).deliveredAt,null);
  assert.equal(f.app.store.db.prepare("SELECT code FROM events WHERE type='internal_processing_failed'").get(),undefined);
  f.app.tasks.claim=claim;f.app['pump']();
  await until(()=>!!f.app.interactions.inspect(questionId).deliveredAt);
  const receiver=f.engines.at(-1)!;assert.match(receiver.input!,/Markdown/);
  receiver.finish!({status:'completed',text:'Used Markdown'});await f.app.idle();
 }finally{await f.close();}
});

test('a source-less business reply recorded during archival follows the original Worker thread after resume',async()=>{
 const f=fixture();
 let questionId='',taskId='',workerId='',originalThread='',stored=false;
 f.setScript(async(main,body)=>{
  if(body.includes('[定时消息正文]\nStart archived question')){
   const work=await openTaskWorker(main,'Ask for the output format');
   taskId=work.taskId;workerId=work.workerId;
   return {status:'completed',text:'Started'};
  }
  if(body.includes('interaction_required')){
   await callEngineMcp(main,'inspect_interaction',{interactionId:questionId});
   await callEngineMcp(main,'escalate_interaction',{interactionId:questionId,question:'Which output format?',reason:'Needed to format the report'});
   await main.call('task_update',{taskId,goal:'Updated goal with same format choice'});
   await main.call('archive_work',{taskId});
   return {status:'completed',text:'Please choose a format'};
  }
  if(body.includes('[用户答复原待答]')){
   await callEngineMcp(main,'inspect_interaction',{interactionId:questionId});
   const reply=await callEngineMcp(main,'respond_interaction',{interactionId:questionId,action:'answer',answer:'Use Markdown',reason:'User chose Markdown'});
   assert.equal(reply.delivery,'pending');
   stored=true;
   return {status:'completed',text:'Format saved'};
  }
  if(body==='Restore and resume'){
   await main.call('restore_work',{taskId});
   assert.equal(f.app.tasks.task(taskId).state,'paused');
   await main.call('task_update',{taskId,action:'resume'});
   return {status:'completed',text:'Restored'};
  }
  return {status:'completed',text:''};
 });
 try{
  await f.app.start();
  const instanceId=f.app.store.meta('mainAgentId')!,threadId=f.app.store.meta('mainThread')!;
  f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:'question-archive-origin',scheduleId:'synthetic-schedule',scheduledAt:Date.now(),text:'Start archived question',sourceRef:JSON.stringify({instanceId,threadId,creatorAgentId:instanceId})}));
  f.app.recheckScheduledMessages();
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const original=f.engines.find(engine=>engine.options.role==='worker')!;
  originalThread=original.threadId;
  questionId=(await original.call('ask_main',{question:'Which format?'})).interactionId;
  assert.equal(f.app.interactions.inspect(questionId).authority.sourceRequestId,undefined);
  await until(()=>f.app.tasks.task(taskId).historyState==='archived');
  original.finish!({status:'completed',text:'Waiting for the output format'});
  await f.app.idle();
  assert.equal(await f.app.message('Markdown','question-archive-answer',undefined,questionId),'Format saved');
  assert.equal(stored,true);
  const page=await homerWebBridge(f.app).history!.state();
  const answer=page.messages.find(message=>message.requestId==='question-archive-answer'&&message.role==='user');
  assert.deepEqual(answer?.interaction?.answers,[{text:'Markdown'}]);
  assert.equal(f.app.interactions.inspect(questionId).deliveredAt,null);
  assert.equal(await f.app.message('Restore and resume','question-archive-resume'),'Restored');
  await until(()=>f.engines.filter(engine=>engine.options.role==='worker').length===2&&!!f.engines.at(-1)!.finish);
  const successor=f.engines.at(-1)!;
  assert.equal(successor.threadId,originalThread);
  assert.equal(f.app.tasks.worker(workerId).run.version,2);
  assert.match(successor.input!,/Use Markdown/);
  assert.notEqual(f.app.interactions.inspect(questionId).deliveredAt,null);
  successor.finish!({status:'completed',text:'Used Markdown'});
  await f.app.idle();
 }finally{await f.close();}
});
