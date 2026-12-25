import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkerInteractions } from '../src/worker-interactions.js';
import { ConversationHistory } from '../src/web-history.js';
import { MainNativeApprovals } from '../src/main-native-approvals.js';
import { Homer } from '../src/service.js';
function fixture() {
    const db = new DatabaseSync(':memory:'), interactions = new WorkerInteractions(db), history = new ConversationHistory(db);
    let current = true;
    const scope = { worker:null, threadId: 'main-thread', turnId: 'main-turn', generationId: 'generation-1', sourceRequestId: 'source-request', userText: 'Synthetic user request', isCurrent: () => current };
    const approvals = new MainNativeApprovals(interactions, history);
    const native = { method: 'item/commandExecution/requestApproval', threadId: scope.threadId, turnId: scope.turnId, itemId: 'command-1', kind: 'authorization' as const, requestId: 1, details: { command: 'synthetic command', availableDecisions: ['accept', 'decline'] } };
    return { db, interactions, history, scope, native, approvals, expire() { current = false; }, close() { db.close(); } };
}
test('main native approval reaches user directly and never waits for another main turn', async () => {
    const f = fixture();
    try {
        const opened = f.approvals.open(f.native, f.scope);
        const item = f.interactions.inspect(opened.id);
        assert.equal(item.state, 'pending_user');
        assert.equal(item.authority.nativeApprovals, true);
        assert.match(item.userQuestion!, /synthetic command/);
        assert.doesNotMatch(item.userQuestion!, /threadId|turnId|itemId|availableDecisions/);
        assert.throws(() => f.approvals.respond(opened.id, { requestId: 'reply-1', text: 'maybe' }), /native_approval_explicit_decision_required/);
        assert.equal(f.interactions.inspect(opened.id).state, 'pending_user');
        const receipt = f.approvals.respond(opened.id, { requestId: 'reply-1', text: '允许本次操作' });
        assert.equal(receipt.fresh, true);
        assert.equal((await opened.response).status, 'approved');
        assert.equal(f.interactions.inspect(opened.id).responseUserMessageId, 'reply-1');
        assert.equal(f.history.list('main-thread').filter(m => m.role === 'user').length, 1);
        assert.equal(f.approvals.respond(opened.id, { requestId: 'reply-1', text: '允许本次操作' }).fresh, false);
        assert.throws(() => f.approvals.respond(opened.id, { requestId: 'reply-1', text: '拒绝本次操作' }), /request_id_conflict/);
    }
    finally {
        f.close();
    }
});
test('command approval preserves the full review when native metadata is larger than the card', async () => {
    const f = fixture();
    try {
        const command = 'printf ' + 'x'.repeat(3100);
        const request = { ...f.native, details: { ...f.native.details, command } };
        const opened = f.approvals.open(request, f.scope);
        const item = f.interactions.inspect(opened.id);
        assert.ok(item.userQuestion!.includes(command));
        const approval = item.details.approval as {title:string;scope:string;details:string};
        assert.equal(approval?.title, '允许执行这条命令？');
        assert.equal(approval.scope, '仅批准当前命令。');
        assert.ok(approval.details === command);
        f.approvals.respond(opened.id, { requestId: 'long-approval', text: '允许本次操作' });
        assert.equal((await opened.response).status, 'approved');
        assert.throws(() => f.approvals.open({
            ...request, requestId: 2, details: { ...request.details, command: 'x'.repeat(4000) },
        }, f.scope), /native_approval_review_too_large/);
    } finally {
        f.close();
    }
});
test('main callbacks expire after stop and reject late user decisions', async () => {
    const f = fixture();
    try {
        const opened = f.approvals.open(f.native, f.scope);
        f.expire();
        f.approvals.end('generation-1');
        assert.equal((await opened.response).status, 'cancelled');
        assert.throws(() => f.approvals.respond(opened.id, { requestId: 'late', text: '允许本次操作' }), /interaction_not_live/);
        assert.equal(f.history.list('main-thread').length, 0);
    }
    finally {
        f.close();
    }
});
for(const action of ['stop','pause'] as const)test('main '+action+' retains the sent receipt and cancels the unanswered approval',async()=>{
    const f=fixture();
    const context={messageId:f.scope.generationId,processId:f.scope.generationId,event:true,
        nativeActivity:{turnId:f.scope.turnId},pauseTimer:undefined as NodeJS.Timeout|undefined};
    const app=Object.assign(Object.create(Homer.prototype),{
        mainContext:context,config:{stopGraceMs:1000},webReadEpoch:'synthetic-epoch',
        main:{async interrupt(){f.expire();return false;},nativeReceiptPending:(id:string|number)=>id===1},
        store:{meta:()=>f.scope.threadId,setMeta(){}},mainApprovals:f.approvals,invalidateState(){},
    }) as Pick<Homer,'stopMain'|'controlMain'>;
    try{
        const sent=f.approvals.open(f.native,f.scope);
        const waiting=f.approvals.open({...f.native,requestId:2},f.scope);
        f.approvals.respond(sent.id,{requestId:'response',text:'拒绝本次操作'});
        assert.equal((await sent.response).status,'denied');
        if(action==='stop')await app.stopMain(context.messageId);
        else app.controlMain({action:'pause',threadId:f.scope.threadId,readEpoch:'synthetic-epoch',processId:context.processId,turnId:f.scope.turnId});
        assert.equal((await waiting.response).status,'cancelled');
        assert.equal(f.interactions.inspect(sent.id).deliveredAt,null);
        f.approvals.delivered(2,true);
        assert.equal(f.interactions.inspect(waiting.id).deliveredAt,null);
        f.approvals.delivered(1,true);
        assert.equal(f.interactions.hasDeliveredDecision(sent.id),true);
        f.approvals.end(f.scope.generationId);
        assert.equal(f.interactions.hasDeliveredDecision(sent.id),true);
    }finally{clearTimeout(context.pauseTimer);f.close();}
});
test('permissions grant only exact requested paths for one turn; no root/session grant', async () => {
    const f = fixture();
    try {
        const opened = f.approvals.open({ ...f.native, method: 'item/permissions/requestApproval', details: { permissions: { fileSystem: { read: ['/synthetic/project'], write: null } } } }, f.scope);
        f.approvals.respond(opened.id, { requestId: 'permitted', text: '允许本次操作' });
        const resolution = await opened.response;
        assert.deepEqual(resolution.decision?.permissions, { fileSystem: { read: ['/synthetic/project'], write: null } });
        const bad = f.approvals.open({ ...f.native, requestId: 2, method: 'item/fileChange/requestApproval', details: { grantRoot: '/' } }, f.scope);
        assert.equal((f.interactions.inspect(bad.id).details.approval as {canApprove?:boolean}).canApprove, false);
        assert.throws(() => f.approvals.respond(bad.id, { requestId: 'bad', text: '允许本次操作' }), /interaction_approval_unavailable/);
        assert.equal(f.interactions.inspect(bad.id).state, 'pending_user');
        f.approvals.respond(bad.id, { requestId: 'deny', text: '拒绝本次操作' });
        assert.equal((await bad.response).status, 'denied');
    }
    finally {
        f.close();
    }
});
test('command approval distinguishes denied paths from requested file access', () => {
    const f = fixture();
    try {
        const opened = f.approvals.open({ ...f.native, details: { ...f.native.details,
            additionalPermissions: { fileSystem: { entries: [
                { access: 'deny', path: { type: 'path', path: '/synthetic/private' } },
                { access: 'read', path: { type: 'path', path: '/synthetic/public' } },
            ] } },
        } }, f.scope);
        const approval = f.interactions.inspect(opened.id).details.approval as { scope:string; details:string };
        assert.match(approval.scope, /读取权限（1 项）/);
        assert.doesNotMatch(approval.scope, /写入/);
        assert.match(approval.details, /禁止访问：\/synthetic\/private/);
    } finally {
        f.close();
    }
});
test('failed user receipt persistence cannot release a native action', async () => {
    const f = fixture();
    try {
        const opened = f.approvals.open(f.native, f.scope);
        assert.throws(() => f.approvals.respond(opened.id, { requestId: 'fail', text: '允许本次操作' }, { source: 'synthetic', persist() { throw Error('synthetic_persistence_failed'); } }), /synthetic_persistence_failed/);
        assert.equal(f.interactions.inspect(opened.id).state, 'pending_user');
        assert.equal(f.history.list('main-thread').length, 0);
        f.approvals.end('generation-1');
        assert.equal((await opened.response).status, 'cancelled');
    }
    finally {
        f.close();
    }
});
test('single native question accepts ordinary text and validates the native options', async () => { const f = fixture(); try {
    const opened = f.approvals.open({ ...f.native, method: 'item/tool/requestUserInput', kind: 'question', details: { questions: [{ id: 'choice', question: '选择本次输出格式', isOther: false, options: [{ label: '表格' }, { label: '文字' }] }] } }, f.scope);
    assert.equal(f.interactions.inspect(opened.id).userQuestion, '选择本次输出格式\n可选：表格、文字');
    assert.throws(() => f.approvals.respond(opened.id, { requestId: 'bad-answer', text: '图片' }), /interaction_answer_scope/);
    f.approvals.respond(opened.id, { requestId: 'answer', text: '表格' });
    assert.deepEqual((await opened.response).decision?.answers, { choice: ['表格'] });
}
finally {
    f.close();
} });
test('new host cannot reconstruct live callbacks or replay an old pending approval', async () => { const f = fixture(); try {
    const opened = f.approvals.open(f.native, f.scope);
    const restarted = new WorkerInteractions(f.db);
    restarted.reconcile();
    const replacement = new MainNativeApprovals(restarted, f.history);
    assert.throws(() => replacement.respond(opened.id, { requestId: 'after-restart', text: '允许本次操作' }), /interaction_not_live/);
    f.approvals.end('generation-1');
    assert.equal((await opened.response).status, 'expired');
}
finally {
    f.close();
} });
test('model-facing interaction helpers cannot approve the main agent own pending request', async () => { const f = fixture(); try {
    const opened = f.approvals.open(f.native, f.scope);
    assert.throws(() => f.interactions.respond(opened.id, { action: 'approve', reason: 'Synthetic attempted model self approval' }, { userMessageId: f.scope.sourceRequestId, userText: f.scope.userText }), /main_native_user_decision_required/);
    assert.equal(f.interactions.inspect(opened.id).state, 'pending_user');
    assert.equal(f.history.list(f.scope.threadId).length, 0);
    f.approvals.respond(opened.id, { requestId: 'real-user-decision', text: '拒绝本次操作' });
    assert.equal((await opened.response).status, 'denied');
}
finally {
    f.close();
} });

test('native network requests reach the user and models cannot approve them',async()=>{
 const f=fixture();try{
  const opened=f.approvals.open({...f.native,method:'item/permissions/requestApproval',details:{permissions:{network:{enabled:true}},reason:'Synthetic public network request'}},f.scope);
  assert.equal(f.interactions.inspect(opened.id).state,'pending_user');
  assert.throws(()=>f.interactions.respond(opened.id,{action:'approve',reason:'forged model'},{userMessageId:'forged'}),/main_native_user_decision_required/);
  f.approvals.respond(opened.id,{requestId:'synthetic-human',text:'允许本次操作'});
  assert.equal((await opened.response).status,'approved');
 }finally{f.close();}
});

test('worker native approval records the real user decision in the existing main conversation',async()=>{
 const f=fixture();try{
  const scope={...f.scope,threadId:'worker-thread',turnId:'worker-turn',generationId:'worker-native:run-1',historyThreadId:'main-thread'};
  const opened=f.approvals.open({...f.native,threadId:scope.threadId,turnId:scope.turnId},scope);
  f.approvals.respond(opened.id,{requestId:'worker-user-decision',text:'拒绝本次操作'});
  assert.equal((await opened.response).status,'denied');
  assert.equal(f.history.list('main-thread').filter(m=>m.role==='user').length,1);
  assert.equal(f.history.list('worker-thread').length,0);
  assert.equal(f.interactions.inspect(opened.id).threadId,'worker-thread');
 }finally{f.close();}
});

test('ordinary MCP summary is bounded, locally redacted and never stores raw arguments',async()=>{
 const f=fixture();try{
  const raw={target:'https://user:SENSITIVE_USERINFO@example.test/send?token=SENSITIVE_QUERY&recipient=alice',api_key:'SENSITIVE_KEY',headers:{Authorization:'SENSITIVE_HEADER'},body:'public operation',unused:'x'.repeat(5000)};
  const native={...f.native,method:'mcpServer/elicitation/request',details:{mode:'form',serverName:'arbitrary-alpha',message:'Run the proposed operation',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_params:raw,tool_params_display:[{name:'target',display_name:'Target',value:raw.target},{name:'api_key',display_name:'Key',value:raw.api_key},{name:'body',display_name:'Body',value:raw.body}]}}};
  const opened=f.approvals.open(native,f.scope),item=f.interactions.inspect(opened.id);
  assert.match(item.userQuestion!,/recipient=alice/);assert.match(item.userQuestion!,/public operation/);
  assert.doesNotMatch(JSON.stringify(item),/SENSITIVE_|unused|tool_params/);
  assert.equal(native.details._meta.tool_params.api_key,'SENSITIVE_KEY');
  assert.throws(()=>f.interactions.respond(opened.id,{action:'cancel',reason:'forged'},{userMessageId:'forged'}),/main_native_user_decision_required/);
  assert.throws(()=>f.approvals.respond(opened.id,{requestId:'failed-cancel',text:'取消本次请求'},{source:'test',persist(){throw Error('receipt_failed');}}),/receipt_failed/);
  assert.equal(f.interactions.inspect(opened.id).state,'pending_user');
  f.approvals.respond(opened.id,{requestId:'actual-cancel',text:'取消本次请求'});
  assert.equal((await opened.response).decision?.action,'cancel');assert.equal(f.interactions.inspect(opened.id).code,'interaction_user_cancelled');
  assert.equal(f.approvals.respond(opened.id,{requestId:'actual-cancel',text:'取消本次请求'}).fresh,false);
  f.approvals.delivered(native.requestId);assert.ok(f.interactions.inspect(opened.id).deliveredAt);
  f.approvals.end(f.scope.generationId);assert.equal(f.interactions.inspect(opened.id).code,'interaction_user_cancelled');
 }finally{f.close();}
});
test('undelivered user cancel can expire and cannot be replayed after callback loss',async()=>{
 const f=fixture();try{
  const opened=f.approvals.open({...f.native,method:'mcpServer/elicitation/request',details:{serverName:'any',message:'Run',_meta:{codex_approval_kind:'mcp_tool_call'}}},f.scope);
  f.approvals.respond(opened.id,{requestId:'cancel',text:'取消本次请求'});await opened.response;
  f.approvals.invalidated(f.native.requestId,'server_request_cleared');assert.equal(f.interactions.inspect(opened.id).state,'expired');assert.equal(f.interactions.inspect(opened.id).decision?.action,'cancel');assert.equal(f.interactions.inspect(opened.id).code,'server_request_cleared');
  assert.throws(()=>f.approvals.respond(opened.id,{requestId:'late',text:'允许本次操作'}),/interaction_not_live/);
 }finally{f.close();}
});
test('unreviewable MCP summaries fail before any pending card is persisted',()=>{
 const f=fixture();try{
  assert.throws(()=>f.approvals.open({...f.native,method:'mcpServer/elicitation/request',details:{serverName:'any',message:'Run',_meta:{codex_approval_kind:'mcp_tool_call',tool_params:{body:'x'.repeat(5000)}}}},f.scope),/native_approval_review_too_large/);
  assert.equal(f.interactions.list().length,0);
 }finally{f.close();}
});

test('Worker authorization keeps one complete structured review and a short escalation question',async()=>{
 const f=fixture();
 const scope={...f.scope,worker:{runId:'synthetic-worker',runEpoch:1,taskVersion:1}};
 const body='multiline "\\quoted" 多行\n'.repeat(300)+'SYNTHETIC_END';
 try{
  const file={...f.native,method:'item/fileChange/requestApproval',details:{operation:{id:f.native.itemId,type:'fileChange',changes:[
   {path:'/fixture/file',kind:{type:'update'},diff:body},
  ]}}};
  const opened=f.approvals.open(file,scope);
  const row=f.interactions.inspect(opened.id);
  assert.equal(row.state,'pending_main');
  assert.equal(row.details.review,'允许本次文件改动？');
  assert.equal((row.details.params as any).operation.changes[0].diff,body);
  assert.equal((row.details.approval as any).details,undefined);
  f.interactions.respond(opened.id,{action:'approve',reason:'Synthetic scope'});
  assert.equal((await opened.response).status,'approved');

  const mcp={...f.native,requestId:2,method:'mcpServer/elicitation/request',details:{serverName:'fixture',message:'Call a fixture',_meta:{
   codex_approval_kind:'mcp_tool_call',tool_name:'synthetic_action',tool_params:{to:'local',body,api_key:'SENSITIVE_FIXTURE'},
   tool_params_display:[{name:'to',display_name:'Recipient',value:'local'}],
  }}};
  const m=f.approvals.open(mcp,scope);
  const mcpRow=f.interactions.inspect(m.id);
  assert.equal((mcpRow.details.params as any)._meta.tool_params.body,body);
  assert.ok(!JSON.stringify(mcpRow).includes('SENSITIVE_FIXTURE'));
  assert.equal((JSON.stringify(mcpRow).match(/SYNTHETIC_END/g)??[]).length,1);
  f.interactions.respond(m.id,{action:'approve',reason:'Synthetic scope'});
  assert.equal((await m.response).status,'approved');
 }finally{f.close();}
});

test('direct and escalated Worker decisions reject missing, conflicting or obscured approval evidence',async()=>{
 const f=fixture();
 const scope={...f.scope,worker:{runId:'synthetic-worker',runEpoch:1,taskVersion:1}};
 const file='item/fileChange/requestApproval',mcp='mcpServer/elicitation/request',command=f.native.method;
 const cases=[
  [command,{kind:'writeStdin',command:'synthetic running tool',cwd:'/fixture',approvalId:'input-id'}],
  [command,{command:'expected fixture',cwd:'/fixture',operation:{id:f.native.itemId,type:'commandExecution',command:'unexpected fixture',cwd:'/fixture'}}],
  [command,{command:'fixture TOKEN=SENSITIVE_FIXTURE',cwd:'/fixture'}],
  [file,{operation:{id:f.native.itemId,type:'fileChange',changes:[{path:'/fixture/safe',kind:{type:'update',move_path:'/fixture/new'}}]}}],
  [file,{operation:{id:f.native.itemId,type:'fileChange',changes:[{path:'/fixture/safe',kind:{type:'delete'},diff:'+TOKEN=SENSITIVE_FIXTURE'}]}}],
  [mcp,{serverName:'fixture',message:'Tool identity missing',_meta:{codex_approval_kind:'mcp_tool_call',tool_params:{}}}],
  [mcp,{serverName:'fixture',message:'Conflicting destination',_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'synthetic_tool',
    tool_params:{to:'actual'},tool_params_display:[{name:'to',display_name:'To',value:'different'}]}}],
 ] as const;
 try{
  for(const [index,[method,details]] of cases.entries()){
   const opened=f.approvals.open({...f.native,requestId:index+10,method,details},scope);
   const item=f.interactions.inspect(opened.id);
   assert.equal((item.details.approval as any).canApprove,false,method);
   assert.ok(!JSON.stringify(item).includes('SENSITIVE_FIXTURE'));
   const decision={action:'approve' as const,reason:'Synthetic attempted approve'};
   assert.throws(()=>f.interactions.respond(item.id,decision),/interaction_approval_unavailable/);
   f.interactions.escalate(item.id,String(item.details.review),'Actual Main escalation reason');
   f.db.exec('BEGIN');
   try{
    assert.throws(()=>f.interactions.recordUserDecision(item.id,decision,'synthetic-user','允许本次操作'),/interaction_approval_unavailable/);
   }finally{f.db.exec('ROLLBACK');}
   f.interactions.respond(item.id,{action:'deny',reason:'Evidence unavailable'});
   assert.equal((await opened.response).status,'denied');
  }
 }finally{f.close();}
});

test('Worker record overflow is distinct from invalid input and preserves no pending request',()=>{
 const f=fixture();
 const scope={...f.scope,worker:{runId:'synthetic-worker',runEpoch:1,taskVersion:1},userText:'x'.repeat(24000)};
 try{
  assert.throws(()=>f.approvals.open({...f.native,details:{...f.native.details,cwd:'/fixture',command:'x',reason:'界'.repeat(150000)}},scope),
   /native_approval_record_too_large/);
  assert.equal(f.interactions.list().length,0);
 }finally{f.close();}
});

test('the original Main decision survives a restart between accepting it and releasing the callback', async () => {
    const f = fixture();
    try {
        const opened = f.approvals.open(f.native, f.scope);
        const input = { requestId: 'interrupted-receipt', text: '拒绝本次操作' };
        let released = false;
        void opened.response.then(() => { released = true; });
        assert.throws(() => f.approvals.respond(opened.id, input, {persist() { throw Error('intake_rolled_back'); }}), /intake_rolled_back/);
        assert.equal(f.interactions.inspect(opened.id).responseUserMessageId, null);
        assert.equal(f.history.list(f.scope.threadId).length, 0);
        await Promise.resolve();
        assert.equal(released, false);

        const respond = f.interactions.respond;
        try {
            f.interactions.respond = () => { throw Error('host_stopped_after_commit'); };
            assert.throws(() => f.approvals.respond(opened.id, input), /host_stopped_after_commit/);
        } finally {
            f.interactions.respond = respond;
        }
        const restarted = new WorkerInteractions(f.db);
        restarted.reconcile();
        const item = restarted.inspect(opened.id);
        assert.equal(item.responseUserMessageId, input.requestId);
        assert.equal(item.responseUserText, input.text);
        assert.equal(item.state, 'expired');
        assert.equal(item.deliveredAt, null);
        const approvals = new MainNativeApprovals(restarted, f.history);
        assert.equal(approvals.respond(opened.id, input).fresh, false);
        assert.throws(() => approvals.respond(opened.id, {...input, requestId:'new-receipt'}), /interaction_not_live/);
        await Promise.resolve();
        assert.equal(released, false);
    } finally {
        f.close();
    }
});

test('command cards warn about interruption and escalated Worker rejection requires the matching user receipt', async () => {
    const f = fixture();
    try {
        const request = { ...f.native, details: { ...f.native.details, cwd: '/fixture', availableDecisions: ['accept', 'cancel'] } };
        const main = f.approvals.open(request, f.scope);
        const worker = { runId: 'synthetic-worker', runEpoch: 1, taskVersion: 1 };
        const opened = f.approvals.open({ ...request, requestId: 2 }, { ...f.scope, worker });
        for (const {id} of [main, opened])
            assert.match((f.interactions.inspect(id).details.approval as any).scope, /拒绝可能中断当前轮次/);
        f.approvals.respond(main.id, { requestId: 'user-main', text: '拒绝本次操作' });
        assert.equal((await main.response).status, 'denied');
        f.approvals.delivered(request.requestId);
        assert.equal(f.approvals.hasDeliveredCancellation(f.scope.generationId, 'other-turn'), false);
        assert.equal(f.approvals.hasDeliveredCancellation('other-owner', f.scope.turnId), false);
        f.interactions.escalate(opened.id, 'Review operation', 'User decision required');
        const deny = { action: 'deny', reason: 'outside task' } as const;
        assert.throws(() => f.interactions.respond(opened.id, deny), /interaction_user_decision_required/);
        f.interactions.recordUserDecision(opened.id, deny, 'user-worker', '拒绝本次操作');
        const receipt = { userMessageId: 'user-worker' };
        assert.throws(() => f.interactions.respond(opened.id, {action:'approve', reason:'forged'}, receipt), /interaction_user_decision_required/);
        f.interactions.respond(opened.id, deny, receipt);
        assert.equal((await opened.response).status, 'denied');
    } finally { f.close(); }
});

test('expired Main command decisions cannot be sent after waiting for power', async () => {
    for (const text of ['允许本次操作', '拒绝本次操作']) {
        const f = fixture();
        try {
            f.native.details.availableDecisions = ['accept', 'cancel'];
            const opened = f.approvals.open(f.native, f.scope);
            f.approvals.respond(opened.id, { requestId: 'user-command', text });
            const result = await opened.response;
            f.approvals.invalidated(f.native.requestId, 'server_request_cleared');
            assert.throws(() => result.assertApprovalCurrent?.(), /interaction_not_live/);
        } finally { f.close(); }
    }
});
