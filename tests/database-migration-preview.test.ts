import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {Store} from '../src/store.js';
import {ConversationHistory} from '../src/web-history.js';
import {RecursiveTasks} from '../src/recursive-tasks.js';
import {Files} from '../src/files.js';
import {previewMigration} from '../scripts/database-migration-preview.js';
import {chatFixture} from './task-chat-fixture.js';
const hash=(path:string)=>createHash('sha256').update(readFileSync(path)).digest('hex');
function fixture(withOperations=false){
 const parent=resolve('.codex/scratch/seamless-migration');mkdirSync(parent,{recursive:true});
 const directory=mkdtempSync(join(parent,'migration-fixture-')),snapshot=join(directory,'old.sqlite');
 const store=new Store(snapshot),history=new ConversationHistory(store.db);
 store.setMeta('mainThread','synthetic-kept-thread');store.setMeta('mainToolsHash','synthetic-kept-tools');
 const source=history.add('synthetic-kept-thread','Synthetic facts remain unknown.');
 history.accept('synthetic-kept-thread',{requestId:'synthetic-original',text:'Synthetic input',quotes:[{messageId:source,text:'Synthetic facts',annotation:'First'},{messageId:source,text:'unknown',annotation:'Second'}]},{source:'web'});
 if(withOperations){
  new RecursiveTasks(store,new Files(join(directory,'workspace'))).migrate();
  for(let i=0;i<6;i++)store.db.prepare("INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson) VALUES(?, 'main', 'synthetic-scope', ?, 'worker_steer', 'synthetic-hash', 'uncertain', '{}')").run('synthetic-id-'+i,'synthetic-operation-'+i);
 }
 return {directory,snapshot,store};
}
test('offline schema preview preserves original facts and six unknown rows; backup restore reproduces the old database',async(t)=>{
 const f=fixture(true);t.after(()=>rmSync(f.directory,{recursive:true,force:true}));f.store.close();const before=hash(f.snapshot);
 const r=await previewMigration(f.snapshot,join(f.directory,'preview'));
 assert.equal(r.passed,true);assert.equal(hash(f.snapshot),before);assert.equal(r.mainThreadPreserved,true);
assert.deepEqual(r.allowedMetadataChanges,[]);
 assert.equal(r.tables.operations!.countAfter,6);assert.equal(r.tables.operations!.unchanged,true);assert.ok(Object.values(r.tables).every(v=>v.unchanged));
 assert.deepEqual(r.rollback,{fileBytesMatch:true,schemaUnchanged:true,factsUnchanged:true});assert.equal(r.automaticActivationAllowed,false);
 assert.deepEqual(r.permissions,{directory:0o700,before:0o600,candidate:0o600,rollback:0o600});
});
test('unversioned and future schema remain offline; recovery uses the exact pre-migration backup',async(t)=>{
 const f=fixture();t.after(()=>rmSync(f.directory,{recursive:true,force:true}));f.store.db.prepare("DELETE FROM meta WHERE key='recursiveSchemaVersion'").run();f.store.close();
 const originalHash=hash(f.snapshot),failed=await previewMigration(f.snapshot,join(f.directory,'failed'));
 assert.equal(failed.passed,false);assert.equal(failed.error,'recursive_schema_unsupported');assert.equal(hash(f.snapshot),originalHash);
 assert.equal(failed.rollback.factsUnchanged,true);assert.equal(failed.rollback.schemaUnchanged,true);assert.equal(failed.rollback.fileBytesMatch,true);
 const restored=new DatabaseSync(join(f.directory,'failed/rollback-restored.sqlite'),{readOnly:true});
 assert.equal(restored.prepare("SELECT value FROM meta WHERE key='recursiveSchemaVersion'").get(),undefined);restored.close();
 const future=new DatabaseSync(f.snapshot);future.prepare("INSERT INTO meta VALUES('recursiveSchemaVersion','999')").run();future.close();
 const futureHash=hash(f.snapshot),blocked=await previewMigration(f.snapshot,join(f.directory,'future'));
 assert.equal(blocked.passed,false);assert.equal(blocked.error,'recursive_schema_unsupported');assert.equal(hash(f.snapshot),futureHash);assert.deepEqual(blocked.stages,[]);
 await assert.rejects(previewMigration(f.snapshot,join(f.directory,'preview/../../../../../../outside')),/private_destination_required/);
});

test('offline preview includes every existing source table in preservation checks',async(t)=>{
 const f=fixture();t.after(()=>rmSync(f.directory,{recursive:true,force:true}));
 new RecursiveTasks(f.store,new Files(join(f.directory,'workspace'))).migrate();
 const db=f.store.db,thread='synthetic-kept-thread',history=new ConversationHistory(db);
 const message=history.list(thread).find(row=>row.role==='assistant'&&row.text)!;
 const attachments=[{assetId:'asset-00000000-0000-0000-0000-000000000000',revision:1}];
 assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE tbl_name='conversation_feedback'").get(),undefined);
 db.exec(`CREATE TABLE conversation_feedback(messageId TEXT PRIMARY KEY REFERENCES conversation_messages(id),value TEXT CHECK(value IN ('up','down')),updatedAt INTEGER NOT NULL);
   CREATE TABLE conversation_tools(messageId TEXT NOT NULL REFERENCES conversation_messages(id),id TEXT NOT NULL,label TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(messageId,id));`);
 db.prepare("INSERT INTO conversation_feedback VALUES(?, 'up', 1)").run(message.id);
 db.prepare("INSERT INTO conversation_tools VALUES(?, 'synthetic-tool', 'Synthetic tool', 'running')").run(message.id);
 db.prepare('INSERT INTO conversation_favorites VALUES(?)').run(message.id);
 db.prepare('INSERT INTO conversation_attachments VALUES(?,?)').run(message.id,JSON.stringify(attachments));
 const before=history.list(thread);
 const tables=f.store.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(row=>String(row.name));f.store.close();
 const r=await previewMigration(f.snapshot,join(f.directory,'source-preview'));
 assert.equal(r.passed,true);assert.ok(tables.filter(table=>table!=='meta').every(table=>table in r.tables),'all existing data owners must be checked');
 assert.deepEqual(r.removedTables,['conversation_feedback']);assert.equal(r.originalSchemaRetained,false);
 assert.equal(r.tables.conversation_feedback!.countBefore,1);assert.equal(r.tables.conversation_feedback!.countAfter,null);
 assert.ok(Object.entries(r.tables).every(([table,result])=>table==='conversation_feedback'||result.unchanged));
 const inputs=r.tables.conversation_inputs,messages=r.tables.conversation_messages;assert.ok(inputs);assert.ok(messages);
 assert.equal(inputs.countBefore,1);assert.equal(inputs.unchanged,true);assert.equal(messages.unchanged,true);
 const migrated=new DatabaseSync(join(f.directory,'source-preview/candidate.sqlite'));
 const restored=new DatabaseSync(join(f.directory,'source-preview/rollback-restored.sqlite'),{readOnly:true});
 try{
  const schema=()=>migrated.prepare("SELECT name FROM sqlite_schema WHERE tbl_name='conversation_feedback'").all();
  assert.deepEqual(schema(),[]);
  const next=new ConversationHistory(migrated);
  assert.deepEqual(schema(),[]);
  assert.deepEqual(next.list(thread),before);
  assert.deepEqual(next.byIds(thread,[message.id]),before.filter(row=>row.id===message.id));
  assert.ok(next.list(thread).every(row=>!Object.hasOwn(row,'feedback')));
  assert.deepEqual(r.rollback,{fileBytesMatch:true,schemaUnchanged:true,factsUnchanged:true});
  assert.equal(restored.prepare('SELECT value FROM conversation_feedback WHERE messageId=?').get(message.id)?.value,'up');
 }finally{migrated.close();restored.close();}
});

test('a commit failure rolls back removal of legacy ratings and releases the write lock',t=>{
 const f=fixture();t.after(()=>{f.store.close();rmSync(f.directory,{recursive:true,force:true});});
 const db=f.store.db,messageId=new ConversationHistory(db).list('synthetic-kept-thread')[0]!.id;
 db.exec("CREATE TABLE conversation_feedback(messageId TEXT PRIMARY KEY REFERENCES conversation_messages(id),value TEXT CHECK(value IN ('up','down')),updatedAt INTEGER NOT NULL)");
 db.prepare("INSERT INTO conversation_feedback VALUES(?, 'up', 1)").run(messageId);
 const schema=()=>db.prepare('SELECT type,name,sql FROM sqlite_schema ORDER BY type,name').all();
 const before=schema(),exec=db.exec.bind(db),failure=Error('synthetic_history_commit_failure');
 db.exec=sql=>{
  const commit=sql.lastIndexOf('COMMIT');
  if(commit<0)return exec(sql);
  if(commit>0)exec(sql.slice(0,commit));
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='conversation_feedback'").get(),undefined);
  throw failure;
 };
 try{assert.throws(()=>new ConversationHistory(db),error=>error===failure);}
 finally{db.exec=exec;}
 assert.equal(db.isTransaction,false);
 assert.deepEqual(schema(),before);
 assert.equal(db.prepare('SELECT value FROM conversation_feedback WHERE messageId=?').get(messageId)?.value,'up');
 const other=new DatabaseSync(f.snapshot);
 try{other.exec('BEGIN IMMEDIATE');other.exec('ROLLBACK');}
 finally{other.close();}
 new ConversationHistory(db);
 assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name='conversation_feedback'").get(),undefined);
});

function schema2Fixture(){
 const f=fixture();new RecursiveTasks(f.store,new Files(join(f.directory,'workspace'))).migrate();
 f.store.setMeta('recursiveSchemaVersion','2');return f;
}
test('offline preview refuses unsupported historical schemas without activating or changing the source',async()=>{
 const f=schema2Fixture();f.store.close();const before=hash(f.snapshot);
 try{
  const r=await previewMigration(f.snapshot,join(f.directory,'unsupported-preview'));
  assert.equal(r.passed,false);assert.equal(r.error,'recursive_schema_unsupported');
  assert.equal(hash(f.snapshot),before);assert.equal(r.mainThreadPreserved,true);
  assert.equal(r.originalMetadataPreserved,true);assert.deepEqual(r.allowedMetadataChanges,[]);
  assert.deepEqual(r.rollback,{fileBytesMatch:true,schemaUnchanged:true,factsUnchanged:true});assert.equal(r.automaticActivationAllowed,false);
 }finally{rmSync(f.directory,{recursive:true,force:true});}
});

for(const version of ['6','7','8','9'])test('offline preview rejects existing schema '+version,async()=>{
 const f=chatFixture();try{
  f.store.setMeta('recursiveSchemaVersion',version);f.store.db.prepare("UPDATE agent_receipts SET state='processed' WHERE messageId=?").run(f.actor.inputMessageId!);
  if(version==='6')f.store.db.exec('DROP TABLE schedules');
  const source=hash(f.path),result=await previewMigration(f.path,join(f.dir,'migration-preview'));
  assert.equal(result.passed,false);assert.equal(result.error,version==='8'||version==='9'?'desktop_store_migration_required':'recursive_schema_unsupported');assert.equal(result.schemaVersions.recursiveSchemaVersion,version);assert.equal(hash(f.path),source);
  assert.equal(result.tables.agent_receipts!.unchanged,true);assert.equal(result.tables.operations!.unchanged,true);
  assert.deepEqual(result.rollback,{fileBytesMatch:true,schemaUnchanged:true,factsUnchanged:true});
 }finally{f.close();}
});
