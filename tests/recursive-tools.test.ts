// Real isolated SQLite and public tool adapter; no engine, model or channel.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {Store} from '../src/store.js';
import {Files} from '../src/files.js';
import {RecursiveTasks, type Actor} from '../src/recursive-tasks.js';
import {RecursiveTools, RECURSIVE_TOOLS, toolOperationId, validateToolArguments} from '../src/recursive-tools.js';
import {fixture as hostFixture, until} from './fixtures/worker-chat-host.js';

function fixture() {
  const base = resolve('.codex/scratch/chat-architecture-implementation-20261105');
  mkdirSync(base, {recursive: true});
  const dir = mkdtempSync(join(base, 'tools-')), path = join(dir, 'synthetic.sqlite');
  const store = new Store(path), tasks = new RecursiveTasks(store, new Files(join(dir, 'workspace')));
  tasks.migrate();
  store.setMeta('mainAgentId', 'main:tools'); store.setMeta('mainThread', 'thread:main');
  store.startRequest('source:tools', 'synthetic');
  const actor: Actor = {agentId: 'main:tools', threadId: 'thread:main', turnId: 'turn:main', sourceRequestId: 'source:tools', inputMessageId: 'input:tools'};
  const stopped: Record<string, unknown>[] = []; let authorityReads = 0, wakes = 0;
  const effects = {
    rootAuthority: (a: Actor) => { authorityReads++; return {sourceRequestId: a.sourceRequestId!, description: 'Only investigate the synthetic project'}; },
    rootWorkingDirectory: () => tasks.files.workspace,
    wake: () => { wakes++; },
    stop: async (receipt: Record<string, unknown>) => { stopped.push(receipt); return receipt; },
    steer: async (receipt: Record<string, unknown>) => receipt,
  };
  const tools = new RecursiveTools(tasks, effects);
  const create = async () => tasks.createTask(actor,{operationId:'setup',goal:'Investigate without edits'});
  const counts = () => ['tasks', 'runs', 'operations'].map(table => Number(store.db.prepare('SELECT count(*) n FROM ' + table).get()!.n));
  return {dir, path, store, tasks, actor, effects, tools, create, stopped, counts, reads: () => ({authorityReads, wakes}), close() {store.close(); rmSync(dir, {recursive: true, force: true});}};
}

test('v1 to v2 archival inspection retains readable source history through archival', async () => {
  const f = hostFixture(), errors: string[] = [];
  const initial = 'Inspect the original synthetic report.', revised = 'Inspect only the revised synthetic report.';
  let taskId = '', checked = false;
  try {
    f.setScript(async (main, text) => {
      try {
        if (text === initial) taskId = (await main.call('task_create', {title:"Synthetic task",goal: initial})).taskId;
        else if (text === revised) {
          await assert.rejects(main.call('task_update', {taskId, goal: revised, sourceRequestIds: ['source:initial', 'source:revised']}), /invalid_tool_arguments/);
          await main.call('task_update', {taskId, goal: revised});
        } else if (text === 'Archive the completed synthetic review.') {
          assert.equal((await main.call('archive_work', {taskId})).state, 'archived');
        } else if (text.includes('"kind":"task_archived"')) {
          const details = await main.call('work_inspect', {taskId});
          assert.equal(details.task.historyState, 'archived');
          assert.equal(details.version.version, 2);
          assert.equal(details.version.sourceRequestId, 'source:revised');
          assert.equal(details.version.authority,null);
          assert.deepEqual(new Set(details.sourceHistoryIds), new Set(['source:initial', 'source:revised']));
          assert.equal(Object.hasOwn(details, 'sourceRequestIds'), false);
          assert.equal(Object.hasOwn(details.version, 'authorityJson'), false);
          assert.equal(f.app.tasks.version(taskId, 2).authorityJson, null);
          for (const [sourceRequestId, expected] of [['source:initial', initial], ['source:revised', revised]]) {
            const original = await main.call('work_inspect', {taskId, sourceRequestId});
            assert.equal(original.source.text, expected);
            assert.deepEqual(original.version.authority, details.version.authority);
            assert.deepEqual(original.sourceHistoryIds, details.sourceHistoryIds);
            assert.equal(Object.hasOwn(original, 'sourceRequestIds'), false);
            assert.equal(Object.hasOwn(original.version, 'authorityJson'), false);
          }
          await assert.rejects(main.call('work_inspect', {taskId, sourceRequestId: 'source:unrelated'}), /task_authority_source_denied/);
          const counts = () => ['tasks', 'runs', 'operations'].map(table => Number(f.app.store.db.prepare('SELECT count(*) n FROM ' + table).get()!.n));
          for (const sourceRequestIds of [['source:initial'], ['source:initial', 'source:revised'], ['source:revised'], ['source:unrelated'], ['source:archive']]) {
            const before = counts();
            await assert.rejects(main.call('task_create', {title: "Inspect remaining synthetic facts", goal: 'Inspect remaining synthetic facts', sourceRequestIds}), /invalid_tool_arguments/);
            assert.deepEqual(counts(), before, 'rejected source selection cannot create work');
          }
          const note = await main.call('task_create', {title:'Remaining facts',goal:'Read remaining facts within the revised source only'});
          assert.equal(f.app.tasks.version(note.taskId,1).sourceRequestId,null);
          checked = true;
        }
        return {status: 'completed', text: 'Synthetic review recorded.'};
      } catch (error) {errors.push(String(error)); throw error;}
    });
    await f.app.start();
    await f.app.message('Unrelated synthetic request.', 'source:unrelated');
    await f.app.message(initial, 'source:initial');
    await f.app.message(revised, 'source:revised');
    await f.app.message('Archive the completed synthetic review.', 'source:archive');
    await until(() => checked || errors.length > 0);
    assert.deepEqual(errors, []);
    assert.equal(f.app.tasks.task(taskId).historyState,'archived');
    assert.equal(f.app.store.runs().length,0);
    await f.app.idle();
    assert.deepEqual(errors, []);
  } finally {await f.close();}
});

test('record-only and first-dispatch tools have separate effects', async () => {
  const f = fixture(); try {
    const root = await f.tools.call(f.actor,'task_create',{title:"Possible later work",goal:'Possible later work'},'create') as {taskId:string};
    assert.equal(f.tasks.task(root.taskId).notes,'');
    assert.equal(f.tasks.runs().length,0);
    assert.equal(f.tasks.version(root.taskId,1).authorityJson,null);
    assert.deepEqual(f.reads(),{authorityReads:0,wakes:1});
    await assert.rejects(f.tools.call(f.actor,'worker_open',{message:'No task'},'blocked'),/invalid_tool_arguments/);
    const args={taskId:root.taskId,message:'Read the build files'};
    const [opened,replay]=await Promise.all([f.tools.call(f.actor,'worker_open',args,'open'),f.tools.call(f.actor,'worker_open',args,'open')]) as {taskId:string;workerId:string;runId:string}[];
    assert.ok(opened);
    assert.deepEqual(replay,opened);
    assert.equal(f.reads().authorityReads,0);
    assert.equal(opened.taskId,root.taskId);
    assert.equal(opened.workerId,opened.runId);
    assert.equal(f.tasks.run(opened.runId).workingDirectory,f.tasks.files.workspace);
    assert.deepEqual(await f.tools.call(f.actor,'worker_open',args,'open'),opened);
    assert.equal(f.tasks.runs().length,1);
    assert.equal(f.reads().authorityReads,0);
  } finally {f.close();}
});

test('Worker tool passes paths in the original body and rejects the retired attachment field',async()=>{
 const f=fixture();try{
  const {taskId}=await f.create(),args={taskId,message:'Read the original at /tmp/synthetic.txt'};
  const opened=await f.tools.call(f.actor,'worker_open',args,'open') as {runId:string};
  assert.equal(f.tasks.run(opened.runId).prompt,args.message);
  assert.deepEqual(await f.tools.call(f.actor,'worker_open',args,'open'),opened);
  const before=f.counts();
  await assert.rejects(f.tools.call(f.actor,'worker_open',{...args,attachments:[{path:'/tmp/synthetic.txt'}]},'invalid'),/invalid_tool_arguments/);
  assert.deepEqual(f.counts(),before);
 }finally{f.close();}
});

test('forged host fields, malformed collections and missing native identity fail before side effects', async () => {
  const f = fixture(); try {
    const before = f.counts();
    for (const extra of [{operationId: 'forged'}, {version: 9}, {epoch: 9}, {expectedTaskRevision: 9}, {agentId: 'host'}, {contract: {goal: 'forged'}}]) {
      await assert.rejects(f.tools.call(f.actor, 'task_create', {title:'Synthetic task', goal: 'Synthetic', ...extra}, 'forged'), /invalid_tool_arguments/);
    }
    await assert.rejects(f.tools.call(f.actor, 'worker_open', {taskId: 'any', message: 'Synthetic', resultIds: {}}, 'bad-array'), /invalid_tool_arguments/);
    await assert.rejects(f.tools.call(f.actor, 'task_create', {title:"Synthetic",goal: 'Synthetic'}), /tool_call_identity_required/);
    await assert.rejects(f.tools.call({...f.actor, turnId: undefined}, 'task_create', {title:"Synthetic",goal: 'Synthetic'}, 'missing-turn'), /tool_call_identity_required/);
    assert.deepEqual(f.counts(), before); assert.deepEqual(f.reads(), {authorityReads: 0, wakes: 0});
  } finally {f.close();}
});

test('Workers cannot invoke task or business session management before argument interpretation', async () => {
  const f = fixture(); try {
    const before = f.counts();
    for (const name of RECURSIVE_TOOLS.map(tool => tool.name)) await assert.rejects(f.tools.call({...f.actor, runId: 'run:forged'}, name, {}, 'forged'), /task_main_required/);
    assert.deepEqual(f.counts(), before); assert.deepEqual(f.reads(), {authorityReads: 0, wakes: 0});
  } finally {f.close();}
});

test('native-call replay returns one open receipt; another call with identical text is a distinct session', async () => {
  const f = fixture(); try {
    const root = await f.create(), args = {taskId: root.taskId, message: 'Read the same files'};
    const opened = await f.tools.call(f.actor, 'worker_open', args, 'open') as any;
    const replacement = new RecursiveTools(f.tasks, f.effects);
    assert.deepEqual(await replacement.call(f.actor, 'worker_open', args, 'open'), opened);
    await assert.rejects(replacement.call(f.actor, 'worker_open', {...args, message: 'Different assignment'}, 'open'), /operation_payload_conflict/);
    assert.equal(f.tasks.workers(root.taskId).length, 1);
    const prior = f.tasks.operationsForInput(f.actor, 'input:tools').find(op => op.kind === 'worker_open')!;
    assert.deepEqual(prior.response, opened); assert.equal(prior.details.threadId, 'thread:main');
    await replacement.call(f.actor, 'worker_open', args, 'independent-open');
    assert.equal(f.tasks.workers(root.taskId).length, 2);
  } finally {f.close();}
});

test('a retried notes edit uses the original native receipt after the hidden revision advances', async () => {
  const f = fixture(); try {
    const root = await f.create(), args = {taskId: root.taskId, notes: 'Check both reports'};
    const edited = await f.tools.call(f.actor, 'task_update', args, 'notes');
    assert.deepEqual(await f.tools.call(f.actor, 'task_update', args, 'notes'), edited);
    assert.equal(f.tasks.task(root.taskId).revision, 2);
    await assert.rejects(f.tools.call(f.actor, 'task_update', {...args, notes: 'Different'}, 'notes'), /operation_payload_conflict/);
    assert.equal(f.tasks.task(root.taskId).notes, 'Check both reports');
  } finally {f.close();}
});

test('editing a running task leaves both Workers and host stop effects untouched', async () => {
  const f = fixture(); try {
    const root = await f.create();
    const a = await f.tools.call(f.actor, 'worker_open', {taskId:root.taskId,message: 'Inspect page'}, 'page') as any;
    const b = await f.tools.call(f.actor, 'worker_open', {taskId:root.taskId,message: 'Inspect build'}, 'build') as any;
    for (const opened of [a, b]) {const run = f.tasks.claim(opened.runId)!; f.tasks.bind(run.id, run.epoch, 'thread:' + run.id, 'turn:' + run.id);}
    await f.tools.call(f.actor, 'task_update', {taskId: root.taskId, goal: 'Stop the old investigation; only explain existing evidence'}, 'changed-goal');
    assert.deepEqual(f.stopped,[]);
    assert.equal(f.tasks.run(a.runId).stopRequestedAt,null);assert.equal(f.tasks.run(b.runId).stopRequestedAt,null);
    assert.equal(f.tasks.task(root.taskId).state,'open');
  } finally {f.close();}
});

test('task controls reject goal edits with pause or resume and reopen from a background input', async () => {
  const f = fixture(); try {
    const root = await f.create(), before = f.counts();
    for (const args of [
      {action: 'pause', goal: 'also change'}, {action:'resume',goal:'also change'},
      {action: 'settle'}, {action:'cancel'},
      {action: 'settle', outcome: 'succeeded', reason: 'User asked to settle'},
      {outcome: 'succeeded'},
      {sourceRequestIds: ['source:tools'], notes: 'no goal'},
    ]) await assert.rejects(f.tools.call(f.actor, 'task_update', {taskId: root.taskId, ...args}, 'invalid'), /invalid_tool_arguments/);
    assert.deepEqual(f.counts(), before);
    const paused = await f.tools.call(f.actor, 'task_update', {taskId: root.taskId, action: 'pause'}, 'pause') as any;
    assert.equal(paused.state, 'paused'); assert.equal(f.stopped.length, 0);
    await f.tools.call({...f.actor,sourceRequestId:undefined}, 'task_update', {taskId: root.taskId, action: 'resume'}, 'resume');
    assert.equal(f.tasks.task(root.taskId).headVersion,1);
    assert.equal(f.tasks.task(root.taskId).state, 'open');
    const notes = 'Only the available evidence was reviewed';
    await f.tools.call(f.actor,'task_update',{taskId:root.taskId,notes},'record-limitations');
    assert.equal(f.tasks.task(root.taskId).notes,notes);
  } finally {f.close();}
});

test('pause identifies only each blocking run’s own initial assignment', async () => {
  const f = fixture(); try {
    const {taskId} = await f.create();
    const call = (name: string, args: object, id: string) => f.tools.call(f.actor, name, args, id) as Promise<any>;
    const open = (message: string, workTitle?: string) =>
      call('worker_open', {taskId, message, ...(workTitle ? {workTitle} : {})}, message);
    const start = (runId: string) => {
      const run = f.tasks.claim(runId)!;
      f.tasks.bind(runId, run.epoch, 'thread:' + run.workerId, 'turn:' + runId);
      return run;
    };
    const implementation = await open('Integrate candidate', 'Integrate');
    const investigation = await open('Inspect only', 'Inspect');
    const previous = await open('Earlier assignment', 'Earlier title');
    const missing = await open('Legacy assignment');
    const previousRun = start(previous.runId);
    f.tasks.endSegment(previousRun.id, previousRun.epoch, {status:'completed', text:'Done'}, true);
    const followup = await call('worker_message', {workerId:previous.workerId, message:'Continue checking'}, 'followup');
    start(implementation.runId);
    start(investigation.runId);
    start(followup.runId);
    const steer = await call('worker_message', {workerId:implementation.workerId, message:'Additional detail'}, 'steer');
    f.tasks.markSteer(steer.operationKey, 'dispatching');
    f.tasks.markSteer(steer.operationKey, 'received');
    f.store.db.prepare('UPDATE agent_messages SET targetRunId=NULL WHERE id=?').run(missing.messageId);
    await call('task_update', {taskId, goal:'Revised synthetic goal'}, 'revise-before-pause');
    const args = {taskId, action:'pause'};
    const receipt = await call('task_update', args, 'pause-with-assignments');
    assert.equal(receipt.state, 'paused');
    assert.equal(receipt.version, 2);
    assert.deepEqual(receipt.targets, []);
    assert.deepEqual(f.stopped, []);
    assert.equal(f.tasks.nextQueuedRun(), undefined);
    assert.deepEqual(receipt.blockers.map(({runId, workTitle, assignmentMessageId}: any) =>
      [runId, workTitle, assignmentMessageId]), [
      [implementation.runId, 'Integrate', implementation.messageId],
      [investigation.runId, 'Inspect', investigation.messageId],
      [missing.runId, undefined, undefined],
      [followup.runId, undefined, followup.messageId],
    ]);
    const original = await call('worker_read', {workerId:followup.workerId, messageId:followup.messageId}, 'original');
    assert.equal(original.messages[0].text, 'Continue checking');
    assert.deepEqual(await call('task_update', args, 'pause-with-assignments'), receipt);

    const oldArgs = {taskId, action:'pause', reason:'Legacy receipt'};
    const oldReceipt = await call('task_update', oldArgs, 'old-pause');
    oldReceipt.blockers = oldReceipt.blockers.map(({workTitle, assignmentMessageId, ...facts}: any) => facts);
    f.store.db.prepare('UPDATE operations SET responseJson=? WHERE id=?').run(JSON.stringify(oldReceipt), oldReceipt.operationKey);
    assert.deepEqual(await call('task_update', oldArgs, 'old-pause'), oldReceipt);

    const stop = await call('worker_interrupt', {workerId:implementation.workerId}, 'stop-implementation');
    assert.deepEqual(stop.targets, [implementation.runId]);
    assert.equal(f.tasks.run(investigation.runId).stopRequestedAt, null);
    assert.deepEqual(await call('task_update', args, 'pause-with-assignments'), receipt);
  } finally {f.close();}
});

test('raw replies remain readable and legacy publication entry points reject calls', async () => {
  const f = fixture(); try {
    const root = await f.create(), opened = await f.tools.call(f.actor, 'worker_open', {taskId:root.taskId,message: 'Inspect'}, 'open') as any;
    const run = f.tasks.claim(opened.runId)!; f.tasks.bind(run.id, run.epoch, 'thread:worker', 'turn:worker');
    const body = 'First paragraph.\n\n' + '证据'.repeat(15000);
    f.tasks.endSegment(run.id, run.epoch, {status: 'completed', text: body, messages: [{itemId: 'native:reply', phase: 'final_answer', text: body}]}, true);
    const reply = f.tasks.inbox(f.actor).find(message => message.kind === 'worker_reply')!;
    const page = await f.tools.call(f.actor, 'worker_read', {workerId: opened.workerId, messageId: reply.id}) as any;
    assert.ok(page.messages[0].text === body.slice(0, 24000), 'first chunk keeps original text'); assert.equal(page.messages[0].nextOffset, 24000);
    const tail = await f.tools.call(f.actor, 'worker_read', {workerId: opened.workerId, messageId: reply.id, offset: 24000}) as any;
    assert.ok(page.messages[0].text + tail.messages[0].text === body, 'chunks preserve the complete original');
    assert.equal(f.tasks.task(root.taskId).state,'open');
    const before=f.counts();
    for(const name of ['accept_result','publish_delivery','read_material','pending_add','write_markdown']){
      await assert.rejects(f.tools.call(f.actor,name,{},'obsolete'),/tool_denied/);
    }
    assert.deepEqual(f.counts(),before);
    await assert.rejects(f.tools.call(f.actor,'work_inspect',{taskId:root.taskId,resultId:'removed'}),/invalid_tool_arguments/);
    await assert.rejects(f.tools.call(f.actor, 'work_inspect', {taskId: root.taskId, sourceRequestId: 'source:foreign'}), /task_authority_source_denied/);
  } finally {f.close();}
});

test('worker_read selects and pages one original native public item through the model interface', async () => {
  const f = fixture(); try {
    const root=await f.create();
    const opened = await f.tools.call(f.actor, 'worker_open', {taskId:root.taskId,message: 'Inspect exact public items'}, 'open') as any;
    const run = f.tasks.claim(opened.runId)!; f.tasks.bind(run.id, run.epoch, 'thread:worker', 'turn:worker');
    const body = '原始公开证据'.repeat(6000);
    f.tasks.endSegment(run.id, run.epoch, {status: 'completed', text: 'Aggregate reply', messages: [
      {itemId: 'native:note', phase: 'commentary', text: 'Earlier public note'},
      {itemId: 'native:report', phase: 'final_answer', text: body},
    ]}, true);
    const reply = f.tasks.inbox(f.actor).find(message => message.kind === 'worker_reply')!;
    const query = {workerId: opened.workerId, messageId: reply.id, itemId: 'native:report'};
    const page = await f.tools.call(f.actor, 'worker_read', query) as any;
    assert.equal(page.messages[0].itemId, 'native:report');assert.equal(page.messages[0].text, body.slice(0, 24000));
    assert.equal(page.messages[0].nextOffset, 24000);
    const tail = await f.tools.call(f.actor, 'worker_read', {...query, offset: page.messages[0].nextOffset}) as any;
    assert.equal(page.messages[0].text + tail.messages[0].text, body);assert.equal(tail.messages[0].nextOffset, null);
    const note = await f.tools.call(f.actor, 'worker_read', {...query, itemId: 'native:note'}) as any;
    assert.equal(note.messages[0].text, 'Earlier public note');
    await assert.rejects(f.tools.call(f.actor, 'worker_read', {...query, itemId: 'native:missing'}), /message_not_found/);
    await assert.rejects(f.tools.call(f.actor, 'worker_read', {workerId: opened.workerId, itemId: 'native:report'}), /worker_query_invalid/);
  } finally {f.close();}
});

test('the current collaboration tool dispatcher has no message writer',async()=>{
 const f=fixture();try{
  const ref={assetId:'asset-00000000-0000-0000-0000-000000000001',revision:1};
  await assert.rejects(f.tools.call(f.actor,'send_user_message',{attachments:[ref]},'send'),/tool_denied/);
 }finally{f.close();}
});

test('schema validation reports trusted paths without copying unknown field names or values', () => {
  const schema = RECURSIVE_TOOLS.find(tool => tool.name === 'worker_message')!.inputSchema;
  assert.equal(RECURSIVE_TOOLS.some(tool=>String(tool.name)==='worker_send'),false);
  assert.throws(()=>validateToolArguments({workerId:'synthetic',message:'ok',immediate:true},schema),/invalid_tool_arguments/);
  let error: unknown;
  try {validateToolArguments({workerId: 'synthetic', message: 'ok', privateSecret: 'do-not-echo'}, schema);} catch (caught) {error = caught;}
  assert.ok(error instanceof Error);
  assert.doesNotMatch(JSON.stringify(error), /privateSecret|do-not-echo/);
  assert.notEqual(toolOperationId({agentId: 'main', threadId: 'a', turnId: 'b'}, 'c'), toolOperationId({agentId: 'main', threadId: 'a', turnId: 'other'}, 'c'));
});

test('a later user dispatches whole and split assignments with exact Worker inputs and original reply routing',async()=>{
 const f=hostFixture(),goal='Inspect the synthetic report and its build log.',part='Check only the build log.',start='Start the two requested reviews now.';
 let taskId='';
 const errors:string[]=[],notices:string[]=[];
 f.setScript(async(main,text)=>{
  try{
   if(text==='Record the review for later.'){
    taskId=(await main.call('task_create',{title:'Report review',goal})).taskId;
   }else if(text===start){
    await main.call('worker_open',{taskId});
    await main.call('worker_open',{taskId,message:part});
   }else{
    const notice=JSON.parse(text.split('\n')[1]!);
    assert.equal(notice.kind,'worker_reply');
    assert.equal(notice.taskId,taskId);
    notices.push(notice.workerId);
    const answer='Finished '+notice.workerId;
    return {status:'completed',text:answer,messages:[{itemId:'final',phase:'final_answer',text:answer}]};
   }
   return {status:'completed',text:'Recorded.'};
  }catch(error){errors.push(String(error));throw error;}
 });
 try{
  await f.app.start();
  await f.app.message('Record the review for later.','source:record');
  assert.equal(f.app.tasks.runs(taskId).length,0);
  await f.app.message(start,'source:dispatch');
  await until(()=>f.engines.filter(peer=>peer.options.role==='worker'&&peer.input).length===2||errors.length>0);
  assert.deepEqual(errors,[]);
  const workers=f.engines.filter(peer=>peer.options.role==='worker');
  const assignments=workers.map(peer=>{
   const [facts,assignment]=peer.input!.split('\n\n[主 Agent 本次消息原文]\n');
   const body=JSON.parse(facts!.split('\n')[1]!);
   assert.ok(body.trigger.text.endsWith(start));
   assert.equal(peer.input!.split(goal).length,2);
   return {assignment,goal:body.goal};
  });
  assert.deepEqual(assignments.find(item=>item.assignment===goal),{assignment:goal,goal:undefined});
  assert.deepEqual(assignments.find(item=>item.assignment===part),{assignment:part,goal});
  assert.equal(f.app.tasks.version(taskId,1).sourceRequestId,'source:record');
  for(const worker of workers)worker.finish!({status:'completed',text:'Synthetic findings'});
  await f.app.idle();
  assert.deepEqual(errors,[]);
  assert.equal(new Set(notices).size,2);
  const replies=f.events.filter(message=>message.type==='coordination'&&message.text?.startsWith('Finished '));
  assert.deepEqual(replies.map(message=>message.requestId),['source:record','source:record']);
 }finally{await f.close();}
});

test('a Worker return can edit and dispatch a different task without a user request',async()=>{
 const f=hostFixture();
 let taskId='',origin='',opened:any;
 const errors:unknown[]=[];
 f.setScript(async(main,body)=>{
  try{
   if(body==='Set up synthetic work'){
    taskId=(await main.call('task_create',{title:'Target',goal:'First goal'})).taskId;
    origin=(await main.call('task_create',{title:'Origin',goal:'Return a finding'})).taskId;
    await main.call('worker_open',{taskId:origin});
    return {status:'completed',text:'Recorded'};
   }
   if(!body.includes(origin))return {status:'completed',text:''};
   const output=JSON.parse(body.split('\n')[1]!);
   const before=await main.call('work_inspect',{taskId});
   const updated=await main.call('task_update',{taskId,goal:'Target uses the finding'},'background-edit');
   assert.equal(updated.version,before.version.version+1);
   assert.deepEqual(await main.call('task_update',{taskId,goal:'Target uses the finding'},'background-edit'),updated);
   const details=await main.call('work_inspect',{taskId});
   assert.equal(details.version.sourceRequestId,null);
   assert.equal(details.trigger.inputMessageId,output.messageId);
   opened=await main.call('worker_open',{taskId,workTitle:'Apply the finding'},'background-open');
   assert.deepEqual(await main.call('worker_open',{taskId,workTitle:'Apply the finding'},'background-open'),opened);
   return {status:'completed',text:''};
  }catch(error){errors.push(error);throw error;}
 });
 try{
  await f.app.start();
  await f.app.message('Set up synthetic work','collaboration-setup');
  await until(()=>f.engines.some(peer=>peer.options.role==='worker'&&peer.finish));
  f.engines.find(peer=>peer.options.role==='worker')!.finish!({status:'completed',text:'Synthetic finding'});
  await until(()=>!!opened||errors.length>0);
  assert.deepEqual(errors,[]);
  await until(()=>f.engines.filter(peer=>peer.options.role==='worker'&&peer.input).length===2);
  const target=f.app.tasks.run(opened.runId);
  const worker=f.engines.filter(peer=>peer.options.role==='worker').at(-1)!;
  assert.equal(target.sourceRequestId,null);
  assert.equal(target.taskId,taskId);
  assert.equal(target.goal,'Target uses the finding');
  assert.match(worker.input!,/Synthetic finding/);
  assert.match(worker.input!,/Target uses the finding/);
  assert.deepEqual(f.app.tasks.readTask({agentId:f.app.store.meta('mainAgentId')!},taskId).workers[0]!.assignments.map(item=>item.title),['Apply the finding']);
  const path=join(target.workingDirectory,'report.txt');
  writeFileSync(path,'Synthetic report contents');
  const result='[Report]('+path+')';
  f.setScript(async(_main,body)=>{
   if(body.includes('"kind":"worker_reply"'))return {status:'completed',text:result,messages:[{itemId:'result',phase:'final_answer',text:result}]};
   return {status:'completed',text:''};
  });
  const actor={agentId:f.app.store.meta('mainAgentId')!,threadId:f.app.store.meta('mainThread')!};
  const archived=f.app.tasks.archiveHistory(actor,{taskId,expectedRevision:f.app.tasks.task(taskId).revision,operationId:'archive-background-target'},true);
  assert.equal(archived.state,'archived');
  worker.finish!({status:'completed',text:result});
  await f.app.idle();
  const published=f.app.history.list(actor.threadId).find(message=>
    message.role==='assistant'&&message.audience==='user'&&message.taskId===taskId);
  assert.ok(published);
  assert.equal(published.text,result);
  assert.equal(published.taskVersion,target.version);
  assert.equal(f.app.readMessageFile({threadId:actor.threadId,messageId:published.id,destination:path}).bytes.toString(),
    'Synthetic report contents');
  assert.deepEqual(f.app.listCommittedMessages({taskId}).items,[]);

 }finally{await f.close();}
});

test('the first turn after resuming a Main thread receives the new collaboration tool catalog',async()=>{
 const f=hostFixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread');
  const schema=(tools:readonly {name:string;inputSchema:Record<string,unknown>}[])=>tools.find(tool=>tool.name==='worker_open')?.inputSchema;
  await f.restart();
  let checked=false;
  f.setScript(async main=>{
   assert.equal(main.threadId,threadId);
   const activeCatalog=main.options.interactionMcp!.catalog!;
   assert.ok((schema(activeCatalog)?.properties as Record<string,unknown>).workTitle);
   const task=await main.call('task_create',{title:'Catalog check',goal:'Record this check'});
   assert.equal((await main.call('work_inspect',{taskId:task.taskId})).task.id,task.taskId);
   checked=true;
   return {status:'completed',text:'Checked'};
  });
  assert.equal(await f.app.message('Check the resumed tool catalog','catalog-restart-check'),'Checked');
  assert.equal(checked,true);
 }finally{await f.close();}
});
