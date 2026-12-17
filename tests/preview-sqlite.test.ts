import initSqlJs from 'sql.js';
import {sqliteReader} from '../ui/sqlite-reader.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,realpathSync,rmSync,statSync,truncateSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readLocalFile} from '../src/preview-local-html.js';
import {fixture} from './web-service-fixture.js';

test('SQLite preview checks local journals without changing files and preserves message scope and fixed bytes',async()=>{
  const f=fixture(),path=join(realpathSync(f.base),'需求.sqlite'),destination=pathToFileURL(path).href;
  const input={threadId:'synthetic-main',messageId:'db',destination};
  const db=new DatabaseSync(path);
  try{
    await f.app.start();
    db.exec("PRAGMA journal_mode=WAL; CREATE TABLE items(id); PRAGMA wal_checkpoint(TRUNCATE)");
    assert.throws(()=>f.app.readMessageFile(input),/message_file_scope_denied/);
    f.app.history.record(input.messageId,input.threadId,'[打开](<'+destination+'>)');
    const bytes=readFileSync(path);
    assert.equal(f.app.readMessageFile(input).mime,'application/vnd.sqlite3');
    const [fixed]=await f.attach('db-fixed',[{filename:'copy.sqlite3',content:bytes}]);
    db.exec('INSERT INTO items VALUES(1)');
    const files=[path,path+'-wal',path+'-shm'];
    const state=()=>files.map(file=>[statSync(file).mtimeMs,readFileSync(file)]);
    const before=state();
    assert.equal((await readLocalFile(destination)).mime,'application/x-sqlite-journal');
    assert.equal(f.app.readMessageFile(input).mime,'application/x-sqlite-journal');
    assert.deepEqual(state(),before);
    const attachment=f.app.readAttachment(fixed!);
    assert.equal(attachment.mime,'application/vnd.sqlite3');
    assert.deepEqual(Buffer.from(attachment.data,'base64'),bytes);
    f.app.history.revokeMessage(input.threadId,input.messageId);
    assert.throws(()=>f.app.readMessageFile(input),/message_file_scope_denied/);
  }finally{db.close();await f.app.close();rmSync(f.base,{recursive:true,force:true});}
});

test('SQLite needs a matching header and extension and respects file checks',async()=>{
  const f=fixture(),file=join(realpathSync(f.base),'demo.DB');
  try{
    const db=new DatabaseSync(file);
    db.exec('CREATE TABLE items(id)');db.close();
    assert.equal((await readLocalFile(file)).mime,'application/vnd.sqlite3');
    await assert.rejects(readLocalFile(file,()=>{throw Error('denied');}),/denied/);
    writeFileSync(file+'-journal','pending');
    assert.equal((await readLocalFile(file)).mime,'application/x-sqlite-journal');
    writeFileSync(file+'.bin',readFileSync(file));
    await assert.rejects(readLocalFile(file+'.bin'),/file_preview_unsupported/);
    writeFileSync(file,Buffer.alloc(256));
    await assert.rejects(readLocalFile(file),/file_preview_unsupported/);
    truncateSync(file,50*1024*1024+1);
    await assert.rejects(readLocalFile(file),/file_type_or_size_denied/);
  }finally{await f.app.close();rmSync(f.base,{recursive:true,force:true});}
});

test('wide tables shrink the page without hiding other tables',async()=>{
  const SQL=await initSqlJs(),db=new SQL.Database();
  try{
    const columns=Array.from({length:601},(_,i)=>'f'+i);
    db.run('CREATE TABLE a('+columns.join(',')+'); CREATE TABLE b(id); INSERT INTO b VALUES(42)');
    for(let i=0;i<20;i++)db.run('INSERT INTO a(f0) VALUES(?)',[i]);
    const page=sqliteReader(db);
    const first=page({offset:0,size:20});
    assert.equal(first.fields.length,601);
    assert.deepEqual(first.sizes,[10]);
    assert.equal(first.rows.length,10);
    assert.equal(page({offset:first.size,size:first.size}).rows[0]![0],10n);
    assert.deepEqual(page({table:'b',offset:0,size:20}).rows,[[42n]]);
  }finally{db.close();}
});

test('a generated column exceeding the SQLite heap budget leaves fields and other tables readable',async()=>{
  const SQL=await initSqlJs(),db=new SQL.Database();
  try{
    // Add the expression after insertion so the fixture never materializes the value.
    db.run(`CREATE TABLE a(n); INSERT INTO a VALUES(80000000);
      ALTER TABLE a ADD COLUMN expanded TEXT AS (printf('%.*c',n,'a')) VIRTUAL;
      CREATE TABLE b(id); INSERT INTO b VALUES(42)`);
    const page=sqliteReader(db);
    assert.equal(db.exec('PRAGMA hard_heap_limit')[0]!.values[0]![0],64*1024*1024);
    assert.throws(()=>db.exec('PRAGMA quick_check(1)'),/out of memory/);
    assert.throws(()=>db.exec('SELECT * FROM a'),/out of memory/);
    const result=page({offset:0,size:20});
    assert.ok(result.problem);
    assert.deepEqual(result.fields.map(f=>f.name),['n','expanded']);
    assert.deepEqual(page({table:'b',offset:0,size:20}).rows,[[42n]]);
  }finally{db.close();}
});
