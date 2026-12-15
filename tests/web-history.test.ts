import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {createHash} from "node:crypto";
import { ConversationHistory,conversationInput } from "../src/web-history.js";

test("matter references survive history and bind the acceptance identity", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const history = new ConversationHistory(db);
    const taskReference = {taskId:'task-a',version:2,title:'同名事项'};
    const input = {requestId:'request-task',text:'补齐验证',taskReference};
    assert.equal(history.accept('thread-a',input).fresh,true);
    assert.deepEqual(new ConversationHistory(db).list('thread-a')[0]?.taskReferences,[taskReference]);
    const {requestId,text}=input;
    const current={requestId,text,taskReferences:[taskReference]};
    const row=db.prepare("SELECT quote FROM conversation_messages WHERE role='user'").get()!;
    assert.deepEqual(JSON.parse(String(row.quote)),{taskReferences:[taskReference]});
    assert.equal(history.accept('thread-a',current).fresh,false);
    const oldHash=createHash('sha256').update(JSON.stringify([text,null,null,{taskReference}])).digest('hex');
    db.prepare("UPDATE conversation_inputs SET hash=?").run(oldHash);
    db.prepare("UPDATE conversation_messages SET quote=? WHERE role='user'").run(JSON.stringify({taskReference}));
    assert.deepEqual(history.list('thread-a')[0]?.taskReferences,[taskReference]);
    assert.equal(history.accept('thread-a',current,{validateFresh:()=>assert.fail()}).fresh,false);
    const another={...taskReference,taskId:'task-b'};
    for(const taskReferences of [[another],[taskReference,another],[{...taskReference,title:'改名'}],[{...taskReference,version:3}]]){
      assert.throws(()=>history.accept('thread-a',{...current,taskReferences}),/request_id_conflict/);
    }
    const twenty=Array.from({length:20},(_,i)=>({...taskReference,taskId:'ref-'+i}));
    assert.deepEqual(conversationInput({requestId,text,taskReferences:twenty}).taskReferences,twenty);
    for(const taskReferences of [null,[],[null],taskReference,[taskReference,taskReference],[...twenty,another]]){
      assert.throws(()=>conversationInput({requestId,text,taskReferences}),/invalid_task_reference/);
    }
    assert.throws(()=>conversationInput({...input,...current}),/invalid_task_reference/);
    assert.equal(history.accept('thread-a',input).fresh,false);
    assert.throws(()=>history.accept('thread-a',{...input,requestId:'request-answer',interactionId:'interaction-1'}),/invalid_task_reference/);
  } finally {
    db.close();
  }
});

// Source: requirement-derived contract, synthetic content only.
test("web history accepts input atomically and survives a new history owner", () => {
  const db = new DatabaseSync(":memory:");
  const history = new ConversationHistory(db);
  const accepted = history.accept("thread-a", { requestId: "request-a", text: "合成问题" });
  assert.equal(accepted.fresh, true);
  history.append(accepted.replyId, "合成");
  assert.equal(new ConversationHistory(db).list("thread-a")[1]?.text, "合成");
  history.finish(accepted.replyId, "合成回答", "completed");
  assert.equal(history.accept("thread-a", { requestId: "request-a", text: "合成问题" }).fresh, false);
  assert.equal(history.list("thread-a").length, 2);
  assert.throws(() => history.accept("thread-a", { requestId: "request-a", text: "另一问题" }), /request_id_conflict/);
  db.close();
});

test("quote is tied to a persisted message and exact source substring", () => {
  const db = new DatabaseSync(":memory:");
  const history = new ConversationHistory(db);
  const first = history.accept("thread-a", { requestId: "first", text: "问题" });
  history.finish(first.replyId, "一段准确的合成回答", "completed");
  const quote = { messageId: first.replyId, text: "准确的合成" };
  history.accept("thread-a", { requestId: "second", text: "补充要求", quote });
  assert.deepEqual(history.list("thread-a")[2]?.quote, quote);
  assert.throws(() => history.accept("thread-a", { requestId: "bad", text: "补充", quote: { ...quote, text: "伪造" } }), /quote_source_mismatch/);
  assert.throws(() => history.accept("thread-b", { requestId: "other", text: "补充", quote }), /quote_source_mismatch/);
  assert.equal(history.list("thread-a").length, 4);
  assert.equal(history.list("thread-b").length, 0);
  db.close();
});

test("reconcile retains partial replies without replaying accepted inputs", () => {
  const db = new DatabaseSync(":memory:");
  const history = new ConversationHistory(db);
  const first = history.accept("thread-a", { requestId: "first", text: "合成输入" });
  history.append(first.replyId, "已收到的部分");
  history.reconcile();
  assert.equal(history.list("thread-a")[1]?.status, "interrupted");
  assert.equal(history.list("thread-a")[1]?.text, "已收到的部分");
  assert.equal(history.accept("thread-a", { requestId: "first", text: "合成输入" }).fresh, false);
  db.close();
});

test("explicit replies bind attachments to the committed message and protect the first reply from native completion", () => {
  const db = new DatabaseSync(":memory:"), history = new ConversationHistory(db);
  try {
    const inputRef = {assetId: "asset-00000000-0000-4000-8000-000000000001", revision: 1};
    const outputRef = {assetId: "asset-00000000-0000-4000-8000-000000000002", revision: 1};
    const {replyId} = history.accept("thread-a", {requestId: "source", text: "合成输入", attachments: [inputRef]});
    const first = {threadId: "thread-a", requestId: "source", text: "合成交付", attachments: [outputRef], operationKey: "operation-1"};
    db.exec("BEGIN");
    assert.equal(history.commitAssistant(first), replyId);
    db.exec("ROLLBACK");
    assert.equal(history.message(replyId)?.status, "running");
    assert.equal(history.message(replyId)?.attachments, undefined);
    db.exec("BEGIN");
    assert.equal(history.commitAssistant(first), replyId);
    assert.equal(history.commitAssistant(first), replyId);
    assert.throws(() => history.commitAssistant({...first, text: "不同正文"}), /message_operation_conflict/);
    const later = history.commitAssistant({...first, operationKey: "operation-2", text: "补充说明", attachments: []});
    const notification = history.commitAssistant({threadId: "thread-a", operationKey: "operation-3", text: "后台通知"});
    db.exec("COMMIT");
    assert.notEqual(later, replyId);
    assert.equal(history.message(later)?.requestId, "source");
    assert.equal(history.message(notification)?.requestId, null);
    history.append(replyId, "迟到增量");
    history.finish(replyId, "迟到的最终回答", "failed");
    const [input, output] = history.list("thread-a");
    assert.deepEqual(input?.attachments, [inputRef]);
    assert.deepEqual(output?.attachments, [outputRef]);
    assert.equal(output?.text, "合成交付");
    assert.equal(output?.status, "completed");
    assert.deepEqual(history.byIds("thread-a", [replyId])[0]?.attachments, [outputRef]);
    assert.deepEqual(history.byIds("thread-b", [replyId]), []);
    assert.equal(history.revokeMessage("thread-b", replyId), false);
    assert.equal(history.revokeMessage("thread-a", replyId), true);
    assert.equal(typeof history.message(replyId)?.revokedAt, "number");
    assert.equal(history.message(later)?.revokedAt, null);
  } finally { db.close(); }
});

test("legacy request-keyed history schema fails before creating any tables", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE conversation_attachments(requestId TEXT PRIMARY KEY,refsJson TEXT NOT NULL)");
    assert.throws(() => new ConversationHistory(db), /conversation_schema_unsupported/);
    assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name), ["conversation_attachments"]);
  } finally { db.close(); }
});

test("quotes match visible Markdown in the exact source message, including formatting, links, tables and line breaks", () => {
  const db = new DatabaseSync(":memory:"), history = new ConversationHistory(db);
  const first = history.accept("thread-a", { requestId: "markdown-source", text: "合成来源" });
  history.finish(first.replyId, "先**核对材料**，再[交付成果](https://example.com)。\n\n| 事项 | 状态 |\n| --- | --- |\n| 阅读材料 | 已完成 |\n\n保留第一行\n再补第二行", "completed");
  const selections = ["先核对材料，再交付成果。", "核对材料，再交付成果", "事项\t状态\n阅读材料\t已完成", "保留第一行 再补第二行"];
  for (const [i, text] of selections.entries()) {
    history.accept("thread-a", { requestId: "markdown-quote-" + i, text: "合成补充", quote: { messageId: first.replyId, text } });
    assert.equal(history.list("thread-a").at(-2)?.quote?.text, text);
  }
  assert.throws(() => history.accept("thread-a", { requestId: "hidden-destination", text: "补充", quote: { messageId: first.replyId, text: "https://example.com" } }), /quote_source_mismatch/);
  assert.throws(() => history.accept("thread-a", { requestId: "forged-visible", text: "补充", quote: { messageId: first.replyId, text: "先删除材料，再交付成果。" } }), /quote_source_mismatch/);
  const second = history.accept("thread-a", { requestId: "other-message", text: "另一来源" });
  history.finish(second.replyId, "只交付成果，不包含核对材料。", "completed");
  assert.throws(() => history.accept("thread-a", { requestId: "wrong-message", text: "补充", quote: { messageId: second.replyId, text: selections[0]! } }), /quote_source_mismatch/);
  assert.throws(() => history.accept("thread-b", { requestId: "wrong-thread", text: "补充", quote: { messageId: first.replyId, text: selections[0]! } }), /quote_source_mismatch/);
  db.close();
});

test("an accepted quote and its reply share the original message's multiple display associations", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const history = new ConversationHistory(db);
    const task=(taskId:string)=>({taskId,version:1,title:"事项 "+taskId});
    const a=task("A"),b=task("B"),c=task("C");
    history.accept("thread", {requestId:"source",text:"原消息",taskReferences:[b,c]});
    const source = history.list("thread").find(message=>message.role==="user")!;
    const accepted = history.accept("thread", {requestId:"followup",text:"继续处理",
      taskReferences:[a,b],quote:{messageId:source.id,text:"原消息"}});
    history.finish(accepted.replyId,"已处理","completed");
    const rows = db.prepare("SELECT taskId,deliveryTaskVersion FROM conversation_message_tasks WHERE messageId=? ORDER BY taskId").all(accepted.replyId);
    assert.deepEqual(rows.map(row=>({...row})),[
      {taskId:"A",deliveryTaskVersion:null},{taskId:"B",deliveryTaskVersion:null},{taskId:"C",deliveryTaskVersion:null},
    ]);
  } finally {db.close();}
});
