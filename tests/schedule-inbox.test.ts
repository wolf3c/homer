import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {Store} from '../src/store.js';
import {Files} from '../src/files.js';
import {RecursiveTasks} from '../src/recursive-tasks.js';
import {ConversationHistory} from '../src/web-history.js';
import {MainInputs,MAIN_INBOX_CAPACITY} from '../src/recursive-main-inputs.js';
import {DatabaseSync} from 'node:sqlite';
function fixture(){
  const base=resolve('.codex/scratch/schedule-inbox');mkdirSync(base,{recursive:true});
  const root=mkdtempSync(join(base,'case-')),path=join(root,'homer.sqlite');
  let store=new Store(path);
  const files=new Files(join(root,'workspace')),tasks=new RecursiveTasks(store,files);tasks.migrate();
  store.setMeta('mainThread','original-main');store.setMeta('mainAgentId','main:synthetic');
  const history=new ConversationHistory(store.db),inputs=new MainInputs(tasks,history);
  return {root,path,store,tasks,history,inputs,close(){store.close();rmSync(root,{recursive:true,force:true});}};
}
const delivery=(id:string)=>({deliveryId:id,scheduleId:'schedule-a',scheduledAt:1,text:'Inspect at the intended time',sourceRef:'opaque-original-source'});
test('an older schema is refused before schedule DDL or metadata writes',()=>{
  const f=fixture();
  f.store.setMeta('recursiveSchemaVersion','6');f.store.db.exec('DROP TABLE schedules');f.store.close();
  assert.throws(()=>new Store(f.path),/recursive_schema_unsupported/);
  const db=new DatabaseSync(f.path,{readOnly:true});
  try{
    assert.equal(db.prepare("SELECT value FROM meta WHERE key='recursiveSchemaVersion'").get()!.value,'6');
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='schedules'").get(),undefined);
    assert.equal(db.prepare('PRAGMA quick_check').get()!.quick_check,'ok');
  }finally{db.close();rmSync(f.root,{recursive:true,force:true});}
});
test('background capacity rejects atomically while receipts, queue pages and foreground input remain usable',()=>{
  const f=fixture();
  try{
    f.store.transaction(()=>{for(let index=0;index<MAIN_INBOX_CAPACITY.backgroundMessages;index++)f.inputs.enqueueScheduled(delivery('capacity-'+index));});
    assert.throws(()=>f.store.transaction(()=>f.inputs.enqueueScheduled(delivery('over-capacity'))),/main_inbox_capacity/);
    const before=Number(f.store.db.prepare('SELECT count(*) n FROM agent_messages').get()!.n);
    assert.equal(f.store.transaction(()=>f.inputs.enqueueScheduled(delivery('capacity-0'))),'scheduled-message:capacity-0');
    assert.equal(f.store.db.prepare('SELECT count(*) n FROM agent_messages').get()!.n,before);
    const page=f.inputs.dispatchPage(undefined,'test-epoch','all');assert.equal(page.items.length,80);assert.ok(page.nextCursor);
    assert.ok(f.inputs.dispatchPage(page.nextCursor!,'test-epoch','all').items.length);
    assert.equal(f.inputs.accept({requestId:'foreground-reserve',text:'Inspect and cancel the backlog'}).fresh,true);
  }finally{f.close();}
});
test('same-instance unclaimed scheduled input survives desktop pause and claimed input is never replayed',()=>{
  const f=fixture();
  try{
    const enqueue=(f.inputs as any).enqueueScheduled;
    assert.equal(typeof enqueue,'function');
    const id=f.store.transaction(()=>enqueue.call(f.inputs,{...delivery('due-a'),title:'Original title'}));
    assert.equal(f.store.transaction(()=>enqueue.call(f.inputs,{...delivery('due-a'),title:'Changed name'})),id);
    assert.throws(()=>f.store.transaction(()=>enqueue.call(f.inputs,{...delivery('due-a'),text:'Different body'})),/schedule_delivery_conflict/);
    const cutoff=Number(f.store.db.prepare('SELECT max(seq) n FROM agent_messages').get()!.n);
    assert.equal(new MainInputs(f.tasks,f.history,undefined,undefined,{pausedThroughSeq:cutoff,resumeScheduled:false}).claim([],'all'),undefined);
    const resumed=new MainInputs(f.tasks,f.history,undefined,undefined,{pausedThroughSeq:cutoff});
    const claimed=resumed.claim([],'all')!;
    assert.equal(claimed.origin,'scheduled');assert.equal(claimed.messageId,id);
    assert.equal((claimed.payload as {title?:string}).title,'Original title');
    resumed.reconcile();
    assert.equal(resumed.claim([],'all'),undefined);
    assert.equal(f.store.db.prepare('SELECT state FROM agent_receipts WHERE messageId=?').get(id)!.state,'uncertain');
  }finally{f.close();}
});

test('new scheduled messages take the waiting head and respect later manual moves',()=>{
  const f=fixture();
  try{
    const user=f.inputs.accept({requestId:'before-schedule',text:'User before'}).queueMessageId!;
    const enqueue=(id:string)=>f.store.transaction(()=>f.inputs.enqueueScheduled(delivery(id)));
    const a=enqueue('schedule-a');
    const page=()=>f.inputs.dispatchPage(undefined,'mixed-epoch','all');
    const move={messageId:a,operationId:'move-a',expectedRevision:0,threadId:'original-main',readEpoch:'mixed-epoch',expectedOrderVersion:page().orderVersion,beforeMessageId:null};
    const b=enqueue('schedule-b');
    assert.deepEqual(page().items.map(item=>item.messageId),[b,a,user]);
    assert.equal(page().items[0]!.editable,false);
    assert.equal(f.inputs.runnableHead('all')?.messageId,b);
    assert.throws(()=>f.inputs.move(move),/queue_order_conflict/);
    const confirmedMove={...move,expectedOrderVersion:page().orderVersion};
    const receipt=f.inputs.move(confirmedMove);
    assert.equal(enqueue('schedule-a'),a);
    assert.deepEqual(f.inputs.move(confirmedMove),receipt);
    assert.deepEqual(page().items.map(item=>item.messageId),[b,user,a]);
    const reopened=new Store(f.path);
    try{
      const inputs=new MainInputs(new RecursiveTasks(reopened,new Files(join(f.root,'workspace'))),new ConversationHistory(reopened.db));
      assert.deepEqual(inputs.dispatchPage(undefined,'mixed-epoch','all').items.map(item=>item.messageId),[b,user,a]);
      assert.equal(inputs.claim([],'all')?.messageId,b);
    }finally{reopened.close();}
  }finally{f.close();}
});

test('a scheduled message keeps its new head place if an earlier claim returns to waiting',()=>{
  const f=fixture();
  try{
    const enqueue=(id:string)=>f.store.transaction(()=>f.inputs.enqueueScheduled(delivery(id)));
    const older=enqueue('older');
    const active=f.inputs.claim([],'all');
    if(active?.origin!=='scheduled')throw Error('expected a scheduled claim');
    assert.equal(active.messageId,older);
    const newer=enqueue('newer');
    const page=()=>f.inputs.dispatchPage(undefined,'active-epoch','all').items;
    assert.equal(page().find(item=>item.messageId===newer)!.position,1);
    assert.equal(f.inputs.claim([],'all'),undefined);
    f.inputs.settleUnstartedScheduled(active,'pending');
    assert.deepEqual(page().map(item=>item.messageId),[newer,older]);
    assert.equal(f.inputs.claim([],'all')?.messageId,newer);
  }finally{f.close();}
});

test('an old periodic schedule remains paused when it gets a new inbox sequence',()=>{
  const f=fixture();
  try{
    const sourceRef=JSON.stringify({instanceId:'main:synthetic',threadId:'original-main',creatorAgentId:'main:synthetic'});
    const create=(id:string)=>f.store.db.prepare("INSERT INTO schedules(id,text,trigger,timeZone,sourceRef,enabled,nextFireAt,revision,createdAt,updatedAt) VALUES(?,?,'{}',NULL,?,1,NULL,1,1,1)").run(id,id,sourceRef);
    create('schedule-a');
    const adopted=new MainInputs(f.tasks,f.history,undefined,undefined,{pausedThroughSeq:0,resumeScheduled:false});
    f.store.transaction(()=>adopted.enqueueScheduled({...delivery('hit-from-old-schedule'),sourceRef}));
    assert.equal(adopted.claim([],'all'),undefined);
    create('schedule-new');
    f.store.transaction(()=>adopted.enqueueScheduled({...delivery('hit-from-new-schedule'),scheduleId:'schedule-new',sourceRef}));
    assert.equal(adopted.claim([],'all')!.messageId,'scheduled-message:hit-from-new-schedule');
  }finally{f.close();}
});
