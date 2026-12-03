import test from 'node:test';
import assert from 'node:assert/strict';
import {messageLinks} from '../src/message-links.js';
import {Store} from '../src/store.js';
import {ConversationHistory} from '../src/web-history.js';

// These two existing enrichment contracts were previously checked from an
// untracked fixture. Keep the relevant contracts reproducible in this commit.
test('reply links preserve first-seen identity/order and destinations without treating code as links',()=>{
 const links=messageLinks('[Docs](https://example.com/docs) [same](https://example.com/docs) `https://code.invalid`\n\n```md\n[hidden](https://code.invalid)\n```\n\n[bad](javascript:alert) [secret](https://user:password@example.com) [ref][one]\n\n[one]: https://example.org/reference');
 assert.deepEqual(links.map(x=>[x.id,x.title,x.url,x.kind]),[
  ['link-1','Docs','https://example.com/docs','reply-link'],
  ['link-2','ref','https://example.org/reference','reply-link'],
 ]);
});

test('new history omits legacy tools and recovery preserves existing legacy rows',()=>{
 const store=new Store(':memory:'),db=store.db;
 try{
  const history=new ConversationHistory(db),receipt=history.accept('thread-a',{requestId:'q',text:'Synthetic question'});
  const legacySchema=()=>db.prepare("SELECT name,sql FROM sqlite_schema WHERE tbl_name='conversation_tools' ORDER BY name").all();
  assert.deepEqual(legacySchema(),[]);
  history.append(receipt.replyId,'See [docs](https://example.com)');
  db.exec(`CREATE TABLE conversation_tools(
    messageId TEXT NOT NULL REFERENCES conversation_messages(id),
    id TEXT NOT NULL,label TEXT NOT NULL,status TEXT NOT NULL,PRIMARY KEY(messageId,id)
  )`);
  const insert=db.prepare("INSERT INTO conversation_tools VALUES(?,?,?,?)");
  insert.run(receipt.replyId,'a','同名检查','completed');
  insert.run(receipt.replyId,'b','同名检查','blocked');
  insert.run(receipt.replyId,'c','创建任务','running');
  const schema=legacySchema();
  const legacyRows=()=>db.prepare("SELECT rowid,* FROM conversation_tools ORDER BY rowid").all();
  const rows=legacyRows();
  new ConversationHistory(db).reconcile();
  const next=new ConversationHistory(db);next.reconcile();
  const reply=next.list('thread-a')[1]!;
  assert.equal(reply.status,'interrupted');
  assert.equal(reply.text,'See [docs](https://example.com)');
  assert.equal(reply.sources?.[0]?.url,'https://example.com/');
  assert.ok(!('toolActivities' in reply));
  assert.deepEqual(next.byIds('thread-a',[receipt.replyId]),[reply]);
  assert.deepEqual(next.list('thread-b'),[]);
  assert.deepEqual(next.byIds('thread-b',[receipt.replyId]),[]);
  assert.deepEqual(legacySchema(),schema);
  assert.deepEqual(legacyRows(),rows);
 }finally{store.close();}
});
