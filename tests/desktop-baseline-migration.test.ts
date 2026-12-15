import assert from 'node:assert/strict';
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {Store} from '../src/store.js';
import {ConversationHistory} from '../src/web-history.js';
import {MAIN_TOOLS_HASH} from '../src/recursive-tools.js';
import {migrateDesktopBaseline} from '../src/desktop-baseline-migration.js';
import {recordInteractionTaskRelations} from '../src/web-homer.js';

const main='01982000-0000-7000-8000-000000000001',worker='01982000-0000-7000-8000-000000000002';
const toolHash='f579ad37daedcef8a429e13a0511668b2ef954abbc180e47b408475c5395cffe';
const legacyTools=['archive_work','list_work','restore_work','send_user_message','task_create','task_update','work_inspect','worker_interrupt','worker_open','worker_read','worker_send'];
const facts={type:'response_item',payload:{type:'message',role:'user',content:[{type:'input_text',text:'合成记录 dynamic_tools'}]}};
function fixture(){
 const root=mkdtempSync(join(tmpdir(),'homer-desktop-baseline-')),runtime=join(root,'runtime'),codexHome=join(root,'codex'),sessions=join(codexHome,'sessions'),database=join(runtime,'homer.sqlite');
 mkdirSync(runtime);mkdirSync(sessions,{recursive:true});
 const store=new Store(database);store.close();
 const db=new DatabaseSync(database,{enableForeignKeyConstraints:false});
 db.exec(`DROP TABLE tasks;
 CREATE TABLE tasks(id TEXT PRIMARY KEY,title TEXT NOT NULL,headVersion INTEGER NOT NULL,notes TEXT NOT NULL,state TEXT NOT NULL CHECK(state IN ('open','paused','settled')),outcome TEXT,revision INTEGER NOT NULL,controlState TEXT NOT NULL,historyState TEXT NOT NULL,createdAt INTEGER NOT NULL,updatedAt INTEGER NOT NULL,settledAt INTEGER);
 DROP INDEX uncertain_operations_scope; DROP INDEX pending_archive_inputs;
 INSERT INTO tasks VALUES('task','Synthetic',1,'kept','settled','succeeded',3,'normal','archived',4,5,6);
 INSERT INTO runs(id,taskId,workerId,version,sourceRequestId,goal,prompt,status,phase,threadId,workingDirectory,createdAt)
 VALUES('run','task','run',1,'synthetic','goal','prompt','succeeded','ended','${worker}','${root.replaceAll("'","''")}',1);
 INSERT INTO meta VALUES('mainThread','${main}'),('mainToolsHash','${toolHash}');
 ALTER TABLE schedules DROP COLUMN title;
 UPDATE meta SET value='8' WHERE key='recursiveSchemaVersion';`);
 db.close();
 const native=new DatabaseSync(join(codexHome,'state_5.sqlite'));native.exec('CREATE TABLE thread_dynamic_tools(thread_id TEXT,name TEXT)');native.close();
 const paths=[main,worker].map(id=>join(sessions,'rollout-'+id+'.jsonl'));
 function seed(path:string,id:string,names:string[]){
  const tools=names.map(name=>({type:'function',name,description:'工具',inputSchema:{type:'object'}}));
  const text=[{type:'session_meta',payload:{id,dynamic_tools:tools}},facts,{type:'compacted',payload:{resume_metadata:{dynamic_tools:{thread_id:id,tools}},replacement_history:[facts.payload]}}].map(line=>JSON.stringify(line)).join('\n')+'\n';
  writeFileSync(path,text);return text;
 }
 const originals=[seed(paths[0]!,main,legacyTools),seed(paths[1]!,worker,['ask_main','stage_file_result'])];
 return {runtime,codexHome,database,paths,originals,seed,close:()=>rmSync(root,{recursive:true,force:true})};
}

test('desktop migration preserves native rollout offsets and historical data while pausing settled work',async()=>{
 const f=fixture();try{
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  const store=new Store(f.database);try{
   assert.equal(store.meta('mainThread'),main);assert.equal(store.meta('mainToolsHash'),MAIN_TOOLS_HASH);
   assert.deepEqual({...store.db.prepare('SELECT rowid,id,state,historyState,notes,revision FROM tasks').get()},{rowid:1,id:'task',state:'paused',historyState:'archived',notes:'kept',revision:3});
   assert.equal(store.run('run')!.threadId,worker);
   assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{store.close();}
  for(const [i,path] of f.paths.entries()){
   const out=readFileSync(path,'utf8'),previous=f.originals[i]!;
   assert.equal(Buffer.byteLength(out),Buffer.byteLength(previous));
   assert.equal(out.split('\n')[1],previous.split('\n')[1]);
   assert.deepEqual(JSON.parse(out.split('\n')[0]!).payload.dynamic_tools,[]);
   const checkpoint=JSON.parse(out.split('\n')[2]!).payload;
   assert.deepEqual(checkpoint.resume_metadata.dynamic_tools.tools,[]);
   assert.deepEqual(checkpoint.replacement_history,[facts.payload]);
  }
  const backup=new DatabaseSync(join(f.codexHome,'homer-baseline-v8-backup','homer.sqlite'),{readOnly:true});
  try{assert.equal(backup.prepare('SELECT outcome FROM tasks').get()?.outcome,'succeeded');}finally{backup.close();}
  await migrateDesktopBaseline(f.runtime,f.codexHome);
 }finally{f.close();}
});

test('unknown Worker declarations are rejected before any migration writes',async()=>{
 const f=fixture();try{
  f.seed(f.paths[1]!,worker,['unknown_tool']);
  await assert.rejects(migrateDesktopBaseline(f.runtime,f.codexHome),/main_tools_migration_required/);
  assert.equal(readFileSync(f.paths[0]!,'utf8'),f.originals[0]);
  assert.equal(existsSync(join(f.codexHome,'homer-baseline-v8-backup')),false);
 }finally{f.close();}
});

test('the desktop resumes a partially published migration without replacing its original backup',async()=>{
 const f=fixture();try{
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  const backup=join(f.codexHome,'homer-baseline-v8-backup');
  const mainAfter=readFileSync(f.paths[0]!);
  // Power loss can leave a rewritten native thread before the Homer transaction commits.
  copyFileSync(join(backup,'homer.sqlite'),f.database);
  writeFileSync(f.paths[1]!,f.originals[1]!);
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  assert.deepEqual(readFileSync(f.paths[0]!),mainAfter);
  assert.equal(readFileSync(join(backup,worker+'.jsonl'),'utf8'),f.originals[1]);
  assert.deepEqual(JSON.parse(readFileSync(f.paths[1]!,'utf8').split('\n')[0]!).payload.dynamic_tools,[]);
  const store=new Store(f.database);try{assert.equal(store.meta('mainToolsHash'),MAIN_TOOLS_HASH);}finally{store.close();}
 }finally{f.close();}
});

test('v9 migration rolls back on a copy error and preserves Run rowids, references and queue order on retry',async()=>{
 const f=fixture();try{
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  const db=new DatabaseSync(f.database,{enableForeignKeyConstraints:false});
  try{
   db.exec(`ALTER TABLE schedules DROP COLUMN title;
    UPDATE meta SET value='9' WHERE key='recursiveSchemaVersion';
    UPDATE tasks SET state='open',historyState='visible';
    UPDATE runs SET rowid=13;
    INSERT INTO runs(rowid,id,taskId,workerId,version,sourceRequestId,goal,prompt,status,phase,workingDirectory,createdAt,replacesRunId)
      SELECT 20,'next',taskId,id,version,sourceRequestId,goal,prompt,'queued','ready',workingDirectory,1,id FROM runs WHERE id='run';
    INSERT INTO runs(rowid,id,taskId,workerId,version,sourceRequestId,goal,prompt,status,phase,workingDirectory,createdAt)
      SELECT 25,'peer',taskId,'peer',version,sourceRequestId,goal,prompt,'queued','ready',workingDirectory,1 FROM runs WHERE id='run';
    INSERT INTO events(runId,type,at) VALUES('next','synthetic',1);
    ALTER TABLE runs ADD COLUMN unrecognized TEXT;`);
   assert.throws(()=>new Store(f.database),/desktop_store_migration_required/);
   await assert.rejects(migrateDesktopBaseline(f.runtime,f.codexHome),/unrecognized/);
   assert.equal(db.prepare("SELECT value FROM meta WHERE key='recursiveSchemaVersion'").get()?.value,'9');
   assert.equal(db.prepare("SELECT rowid FROM runs WHERE id='next'").get()?.rowid,20);
   assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='runs_v10'").get(),undefined);
   db.exec('ALTER TABLE runs DROP COLUMN unrecognized;');
   const before=db.prepare('SELECT rowid,* FROM runs ORDER BY rowid').all();
   const indexes=db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='runs' ORDER BY name").all();
   await migrateDesktopBaseline(f.runtime,f.codexHome);
   assert.deepEqual(db.prepare('SELECT rowid,* FROM runs ORDER BY rowid').all(),before);
   assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='index' AND tbl_name='runs' ORDER BY name").all(),indexes);
   assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
   assert.equal(db.prepare('SELECT runId FROM events').get()?.runId,'next');
   const store=new Store(f.database);try{
    assert.deepEqual(store.runs().map(run=>run.id),['run','next','peer']);
    assert.equal(store.run('next')!.replacesRunId,'run');
    assert.equal(store.db.prepare("SELECT \"notnull\" AS required FROM pragma_table_info('runs') WHERE name='sourceRequestId'").get()?.required,0);
   }finally{store.close();}
  }finally{db.close();}
 }finally{f.close();}
});

test('v10 title migration preserves schedule rowids and delivery facts on retry',async()=>{
 const f=fixture();try{
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  const db=new DatabaseSync(f.database);
  try{
   db.exec(`ALTER TABLE schedules DROP COLUMN title;
    UPDATE meta SET value='10' WHERE key='recursiveSchemaVersion';
    INSERT INTO schedules(rowid,id,text,trigger,timeZone,enabled,nextFireAt,revision,sourceRef,createdAt,updatedAt)
     VALUES(27,'schedule-original','Original body','* * * * *','UTC',1,123,4,'original-source',1,2);`);
   const before={...db.prepare('SELECT rowid,* FROM schedules').get()};
   assert.throws(()=>new Store(f.database),/desktop_store_migration_required/);
   await migrateDesktopBaseline(f.runtime,f.codexHome);
   await migrateDesktopBaseline(f.runtime,f.codexHome);
   const after=new Store(f.database);
   try{assert.deepEqual({...after.db.prepare('SELECT rowid,* FROM schedules').get()},{...before,title:null});}
   finally{after.close();}
  }finally{db.close();}
 }finally{f.close();}
});

test('desktop migration preserves message position and formal delivery scope in the relation', async () => {
 const f=fixture();
 try {
  const old=new DatabaseSync(f.database);
  old.exec(`ALTER TABLE schedules ADD COLUMN title TEXT;
    UPDATE meta SET value='11' WHERE key='recursiveSchemaVersion';
    CREATE TABLE conversation_inputs(requestId TEXT PRIMARY KEY,threadId TEXT NOT NULL,hash TEXT NOT NULL,replyId TEXT NOT NULL);
    CREATE TABLE conversation_messages(id TEXT PRIMARY KEY,requestId TEXT,taskId TEXT,taskVersion INTEGER,
     threadId TEXT NOT NULL DEFAULT 'thread',role TEXT NOT NULL DEFAULT 'assistant',quote TEXT,
     operationKey TEXT,audience TEXT NOT NULL DEFAULT 'user',status TEXT NOT NULL DEFAULT 'completed',revokedAt INTEGER);
    CREATE INDEX conversation_task_message ON conversation_messages(taskId);
    INSERT INTO conversation_messages(rowid,id,requestId,taskId,taskVersion)
      VALUES(42,'formal',NULL,'task',1),(72,'direct','request','task',1);
    CREATE INDEX old_version_dependency ON conversation_messages(taskVersion);`);
  old.close();
  await assert.rejects(migrateDesktopBaseline(f.runtime,f.codexHome),/old_version_dependency/);
  const unchanged=new DatabaseSync(f.database);
  try {
   assert.equal(unchanged.prepare("SELECT value FROM meta WHERE key='recursiveSchemaVersion'").get()?.value,'11');
   assert.equal(unchanged.prepare("SELECT taskVersion FROM conversation_messages WHERE id='formal'").get()?.taskVersion,1);
   assert.equal(unchanged.prepare("SELECT name FROM sqlite_schema WHERE name='conversation_message_tasks'").get(),undefined);
   unchanged.exec('DROP INDEX old_version_dependency');
  } finally {unchanged.close();}
  await migrateDesktopBaseline(f.runtime,f.codexHome);
  const db=new DatabaseSync(f.database);
  try {
   assert.deepEqual(db.prepare('SELECT rowid,id FROM conversation_messages ORDER BY rowid').all().map(row=>({...row})),
    [{rowid:42,id:'formal'},{rowid:72,id:'direct'}]);
   assert.deepEqual(db.prepare('SELECT * FROM conversation_message_tasks ORDER BY messageId').all().map(row=>({...row})),
    [{taskId:'task',messageId:'direct',deliveryTaskVersion:1},{taskId:'task',messageId:'formal',deliveryTaskVersion:1}]);
   assert.ok(db.prepare('PRAGMA table_info(conversation_messages)').all().every(row=>row.name!=='taskId'&&row.name!=='taskVersion'));
  } finally {db.close();}
 } finally {f.close();}
});

for(const legacy of [true,false])test('the v11 backfill retains a quote and reply through explicit task associations (legacy='+legacy+')',async()=>{
 const root=mkdtempSync(join(tmpdir(),'homer-task-migration-'));
 const path=join(root,'homer.sqlite'),store=new Store(path);
 let original:string,followup:string,replyId:string;
 try{
  const history=new ConversationHistory(store.db);
  store.setMeta('mainThread','thread');
  store.db.exec("INSERT INTO tasks(id,title,headVersion,state,revision,createdAt,updatedAt) VALUES('A','A',1,'open',1,0,0)");
  store.db.exec("INSERT INTO tasks(id,title,headVersion,state,revision,createdAt,updatedAt) VALUES('B','B',1,'open',1,0,0)");
  const a={taskId:'A',version:1,title:'A'};
  history.accept('thread',{requestId:'first',text:'原用户消息',taskReferences:legacy?[a]:[a,{taskId:'B',version:1,title:'B'}]});
  if(legacy)store.db.prepare("UPDATE conversation_messages SET quote=? WHERE role='user'").run(JSON.stringify({taskReference:a}));
  original=history.inputs('thread',['first']).get('first')!.id;
  ({replyId}=history.accept('thread',{requestId:'second',text:'补充',quote:{messageId:original,text:'原用户消息'}}));
  followup=history.inputs('thread',['second']).get('second')!.id;
  history.finish(replyId,'已有答复','failed');
  history.record('input-outcome:'+replyId,'thread','旧版提交结果','failed','second');
  store.db.exec(`DROP TABLE conversation_message_tasks;
   ALTER TABLE conversation_messages ADD COLUMN taskId TEXT;
   ALTER TABLE conversation_messages ADD COLUMN taskVersion INTEGER;
   UPDATE meta SET value='11' WHERE key='recursiveSchemaVersion';`);
 } finally {store.close();}
 try{
  await migrateDesktopBaseline(root,join(root,'unused-codex'));
  const db=new Store(path);
  try{
   for(const id of legacy?['A']:['A','B']){
    const rows=db.db.prepare('SELECT messageId FROM conversation_message_tasks WHERE taskId=?').all(id).map(row=>row.messageId);
    assert.deepEqual(new Set(rows),new Set([original,followup,replyId,'input-outcome:'+replyId]));
   }
   assert.deepEqual(db.db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close();}
 }finally{rmSync(root,{recursive:true,force:true});}
});

for(const revoked of [false,true])test('schema 12 repairs implicit membership and preserves independent evidence (revoked='+revoked+')',async()=>{
 const root=mkdtempSync(join(tmpdir(),'homer-question-migration-'));
 try{
  const path=join(root,'homer.sqlite'),store=new Store(path);
  let invalid:string,derived:string,independent:string,output:string,original:string,unrelated:unknown[];
  let approvalOnly:string[],approvalOverlap:string[],approvalRecords:unknown[],approvalMessages:unknown[];
  try{
   const history=new ConversationHistory(store.db);
   const {WorkerInteractions}=await import('../src/worker-interactions.js');
   const interactions=new WorkerInteractions(store.db);
   store.setMeta('mainThread','thread');
   store.db.exec("INSERT INTO tasks(id,title,headVersion,state,revision,createdAt,updatedAt) VALUES('A','A',1,'open',1,0,0)");
   const reference={taskId:'A',version:1,title:'A'};
   const send=(requestId:string,text:string,extra={})=>{
    const result=history.accept('thread',{requestId,text,...extra});
    return {...result,id:history.inputs('thread',[requestId]).get(requestId)!.id};
   };
   original=send('source','正式任务',{taskReference:reference}).id;
   invalid=send('implicit','普通补充').id;
   const item=interactions.open({runId:'worker',threadId:'worker-thread',turnId:'turn',requestId:'ask',source:'ask_main',kind:'question',
    details:{question:'旧问题'},authority:{sourceRequestId:'source',description:'合成',nativeApprovals:false}},()=>true);
   store.db.prepare("UPDATE worker_interactions SET responseUserMessageId='implicit',responseUserText='普通补充',state='answered' WHERE id=?").run(item.id);
   store.db.prepare("INSERT INTO conversation_message_tasks(taskId,messageId) VALUES('A',?)").run(invalid);
   const quote={messageId:invalid,text:'普通补充'};
   const followup=send('derived','后续引用',{quote});
   derived=followup.id;
   output=followup.replyId;
   history.finish(output,'合成输出','completed');
   store.db.prepare("INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES('A',?)").run(output);
   independent=send('independent','有独立归属',{quote:{messageId:derived,text:'后续引用'},taskReference:reference}).id;
   const approve=(requestId:string,overlap:boolean)=>{
    const approval=interactions.open({runId:'main-native:'+requestId,threadId:'thread',turnId:'native-turn',
     requestId:'approval-'+requestId,source:'native',kind:'authorization',details:{approval:{title:'合成原生审批'}},
     authority:{sourceRequestId:'implicit',description:'仅合成测试',nativeApprovals:true}},()=>true);
    const accepted=send(requestId,'允许本次操作',{interactionId:approval.id,
     ...(overlap?{quote:{messageId:original,text:'正式任务'}}:{})});
    interactions.respond(approval.id,{action:'approve',reason:'收到合成批准'},{userMessageId:requestId,userText:'允许本次操作'});
    history.finish(accepted.replyId,'合成审批回执','completed');
    const outcomeId='input-outcome:'+accepted.replyId;
    history.record(outcomeId,'thread','合成接收结果','completed',requestId);
    recordInteractionTaskRelations(store.db,'thread',[requestId]);
    const ids=[accepted.id,accepted.replyId,outcomeId];
    for(const id of ids)assert.ok(store.db.prepare("SELECT 1 FROM conversation_message_tasks WHERE taskId='A' AND messageId=?").get(id));
    return ids;
   };
   approvalOnly=approve('approval-only',false);
   approvalOverlap=approve('approval-overlap',true);
   approvalOnly.push(send('after-approval','引用审批回执',{quote:{messageId:approvalOnly[1],text:'合成审批回执'}}).id);
   approvalRecords=store.db.prepare("SELECT * FROM worker_interactions WHERE kind='authorization' ORDER BY id").all();
   approvalMessages=store.db.prepare("SELECT * FROM conversation_messages WHERE requestId IN ('approval-only','approval-overlap') ORDER BY id").all();
   if(revoked){
    store.db.prepare('UPDATE conversation_messages SET revokedAt=1 WHERE id=?').run(invalid);
    store.db.prepare("DELETE FROM conversation_message_tasks WHERE taskId='A' AND messageId=?").run(invalid);
   }
   store.db.exec("INSERT INTO tasks(id,title,headVersion,state,revision,createdAt,updatedAt) VALUES('B','B',1,'open',1,0,0)");
   const laterOwner=send('later-owner','后来才归入其他事项').id;
   send('old-unrelated-quote','其他事项的旧引用',{quote:{messageId:laterOwner,text:'后来才归入其他事项'}});
   store.db.prepare("INSERT INTO conversation_message_tasks(taskId,messageId) VALUES('B',?)").run(laterOwner);
   unrelated=store.db.prepare("SELECT * FROM conversation_message_tasks WHERE taskId='B' ORDER BY messageId").all();
   store.setMeta('recursiveSchemaVersion','12');
  }finally{store.close();}
  for(let attempt=0;attempt<2;attempt++){
   await migrateDesktopBaseline(root,join(root,'unused-codex'));
   const result=new Store(path);
   try{
    const members=result.db.prepare("SELECT messageId FROM conversation_message_tasks WHERE taskId='A'").all().map(row=>row.messageId);
    assert.ok(members.includes(original)&&members.includes(independent));
    assert.ok([invalid,derived,output,...approvalOnly].every(id=>!members.includes(id)));
    assert.ok(approvalOverlap.every(id=>members.includes(id)));
    assert.deepEqual(result.db.prepare("SELECT * FROM worker_interactions WHERE kind='authorization' ORDER BY id").all(),approvalRecords);
    assert.deepEqual(result.db.prepare("SELECT * FROM conversation_messages WHERE requestId IN ('approval-only','approval-overlap') ORDER BY id").all(),approvalMessages);
    assert.deepEqual(result.db.prepare("SELECT * FROM conversation_message_tasks WHERE taskId='B' ORDER BY messageId").all(),unrelated);
    assert.equal(result.db.prepare("SELECT responseUserMessageId FROM worker_interactions WHERE kind='question'").get()?.responseUserMessageId,'implicit');
    assert.deepEqual(result.db.prepare('PRAGMA foreign_key_check').all(),[]);
   }finally{result.close();}
  }
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('schema 13 gains a nullable Waiting column without migrating existing notes or task versions',async()=>{
 const root=mkdtempSync(join(tmpdir(),'homer-waiting-migration-'));
 try{
  const path=join(root,'homer.sqlite'),store=new Store(path);
  try{
   store.db.exec(`INSERT INTO tasks(id,title,headVersion,notes,state,revision,createdAt,updatedAt)
    VALUES('A','Synthetic A',1,'Await B','open',1,0,0);
    DROP INDEX tasks_active_waiting;
    ALTER TABLE tasks DROP COLUMN waitingJson;`);
   store.setMeta('recursiveSchemaVersion','13');
  }finally{store.close();}
  assert.throws(()=>new Store(path),/desktop_store_migration_required/);
  await migrateDesktopBaseline(root,join(root,'unused-codex'));
  const migrated=new Store(path);
  try{
   assert.deepEqual({...migrated.db.prepare('SELECT notes,waitingJson FROM tasks WHERE id=?').get('A')},{notes:'Await B',waitingJson:null});
   assert.ok(migrated.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='tasks_active_waiting'").get());
   assert.deepEqual(migrated.db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{migrated.close();}
 }finally{rmSync(root,{recursive:true,force:true});}
});
