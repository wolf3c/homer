import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ConversationHistory } from '../src/web-history.js';
import { messageLinks } from '../src/message-links.js';
import { projectQuestions } from '../src/question-schema.js';
import { createWebServer, fetch } from './web-connected-fixture.js';
import type { WebBridge } from '../src/web-contract.js';

test('links are actual markdown links, deduplicated and never extracted from code or unsafe URLs', () => {
  const links=messageLinks('[Docs](https://example.com/docs) [same](https://example.com/docs) `https://code.invalid`\n\n```md\n[hidden](https://code.invalid)\n```\n\n[bad](javascript:alert) [secret](https://user:password@example.com) [ref][one]\n\n[one]: https://example.org/reference');
  assert.deepEqual(links.map(x=>[x.title,x.url,x.kind]),[['Docs','https://example.com/docs','reply-link'],['ref','https://example.org/reference','reply-link']]);
});

test('reply sources survive history recovery and exact reads remain scoped to their thread', () => {
  const db=new DatabaseSync(':memory:');
  try {
    const history=new ConversationHistory(db), receipt=history.accept('thread-a',{requestId:'q',text:'Question'});
    history.append(receipt.replyId,'See [docs](https://example.com)');
    const next=new ConversationHistory(db);next.reconcile();
    const reply=next.list('thread-a')[1]!;
    assert.equal(reply.sources?.[0]?.url,'https://example.com/');
    assert.equal(reply.status,'interrupted');
    assert.deepEqual(next.byIds('thread-a',[receipt.replyId]),[reply]);
    assert.deepEqual(next.byIds('thread-b',[receipt.replyId]),[]);
  } finally { db.close(); }
});

test('native question wrapper projects only whitelisted choices and rejects ambiguous duplicate choices', () => {
  const q={id:'format',question:'Format?',options:[{label:'PDF'}]};
  assert.equal(projectQuestions('question',{method:'item/tool/requestUserInput',params:{questions:[q]}})?.[0]?.options[0]?.label,'PDF');
  assert.equal(projectQuestions('question',{questions:[{...q,options:[{label:'PDF'},{label:'PDF'}]}]}),undefined);
});

test('the retired message rating route is absent for an authenticated same-origin caller', async () => {
  const bridge:WebBridge={submit:async()=>{},respond:async()=>{}};
  const web=await createWebServer({bridge,port:0});
  try {
    const response=await fetch(web.url+'/api/messages/feedback',{method:'POST',headers:{'Content-Type':'application/json',Origin:web.url},body:JSON.stringify({messageId:'m',value:'up'})});
    assert.equal(response.status,404);
  } finally { await web.close(); }
});
