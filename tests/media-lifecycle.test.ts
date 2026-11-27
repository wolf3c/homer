import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,mkdirSync,readdirSync,rmSync,readFileSync,writeFileSync,truncateSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {MediaStore} from '../src/media-store.js';
import {MEDIA_POLICY} from '../src/media-policy.js';

test('legacy media schema is rejected before any media tables are created',()=>{
 const db=new DatabaseSync(':memory:');
 try {
  db.exec('CREATE TABLE media_schema(version INTEGER); INSERT INTO media_schema VALUES(1)');
  assert.throws(()=>new MediaStore(db),/media_schema_unsupported/);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row=>row.name),['media_schema']);
 } finally { db.close(); }
});
test('failed first initialization rolls back media tables and allows a fresh retry',()=>{
 const db=new DatabaseSync(':memory:'),execute=db.exec.bind(db);
 try{
  db.exec=sql=>{
   const version=sql.indexOf('INSERT INTO media_schema');
   if(version<0){execute(sql);return;}
   execute(sql.slice(0,version));
   throw Error('synthetic_media_schema_interrupted');
  };
  assert.throws(()=>new MediaStore(db),/synthetic_media_schema_interrupted/);
  assert.equal(db.isTransaction,false);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'media_%'").all(),[]);
  db.exec=execute;
  new MediaStore(db);
  assert.equal(db.prepare('SELECT version FROM media_schema').get()?.version,2);
 }finally{db.close();}
});
test('upgrade drops only the pin table and keeps expired originals, old rows and derivative bytes',()=>{
 const root=resolve('.codex/scratch/media-lifecycle');mkdirSync(root,{recursive:true});
 const dir=mkdtempSync(join(root,'case-')),db=new DatabaseSync(':memory:');
 try{
  const media=new MediaStore(db,dir),a=media.intent('request','binding','image'),pending=media.intent('old-pending','binding','image');
  const bytes=Buffer.from('Original bytes');media.store(a,bytes,'image/jpeg');
  const path=media.originalPath(a);
  writeFileSync(path+'.legacy-png','Historical derivative');
  db.exec("CREATE TABLE media_pins(assetId TEXT,revision INTEGER,scope TEXT); CREATE TABLE agent_receipts(id TEXT); INSERT INTO agent_receipts VALUES('keep')");
  db.prepare("INSERT INTO media_pins VALUES(?,1,'old')").run(a.assetId);
  db.prepare("UPDATE media_assets SET state='failed',error='media_derivative_missing',expiresAt=1 WHERE id=?").run(a.assetId);
  db.prepare("UPDATE media_assets SET state='downloading',lease='old-lease' WHERE id=?").run(pending.assetId);
  const reopened=new MediaStore(db,dir);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='media_pins'").get(),undefined);
  assert.equal(db.prepare('SELECT id FROM agent_receipts').get()?.id,'keep');
  assert.deepEqual(reopened.readAttachment(a).bytes,bytes);
  assert.equal(readFileSync(path+'.legacy-png','utf8'),'Historical derivative');
  assert.equal(reopened.asset(pending).state,'failed');
  assert.equal(reopened.asset(pending).lease,null);
  rmSync(path);
  assert.equal(reopened.originalPath(a),path,'missing images still reach the native reader');
  assert.throws(()=>reopened.readAttachment(a),/media_file_missing/);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('quota reads actual bytes and a failed atomic write leaves no partial file',()=>{
 const root=resolve('.codex/scratch/media-lifecycle');mkdirSync(root,{recursive:true});
 const dir=mkdtempSync(join(root,'case-')),db=new DatabaseSync(':memory:');
 try{
  const media=new MediaStore(db,dir),a=media.intent('request','binding','file');
  const alreadyStored=join(dir,'retained.bin');
  writeFileSync(alreadyStored,'retained');
  truncateSync(alreadyStored,MEDIA_POLICY.diskBytes);
  assert.throws(()=>media.store(a,Buffer.from('too much'),'text/plain'),/media_disk_quota/);
  assert.deepEqual(readdirSync(dir),['retained.bin']);
  assert.equal(media.asset(a).state,'failed');
  truncateSync(alreadyStored,8);
  media.store(a,Buffer.from('exact'),'text/plain');
  assert.equal(media.readAttachment(a).bytes.toString(),'exact');
  assert.equal(readdirSync(dir).some(name=>name.endsWith('.part')),false);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
