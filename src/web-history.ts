import {MAX_TASK_REFERENCES,taskReferencesOf} from './web-contract.js';
import {isAbsolute} from "node:path";
import {CONVERSATION_MESSAGE_TASKS_SCHEMA,inheritRequestTaskRelations,recordConversationDelivery,replaceConversationReferences} from './conversation-message-tasks.js';
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {isDraftImageReference,parseResourceReference,parseResourceReferences,referencesOf,resourceHasComment,type ResourceReference} from './preview-reference.js';
import { messageQuoteText,previewQuoteText,sourceQuoteText,quoteContent } from './message-quote.js';
import type { AttachmentRef,MediaView } from './media-store.js';
import {hidesReservedReply,isHostAnswer,nativeAnswerItems} from './conversation-projection.js';
import { messageLinks, type MessageSource } from './message-links.js';
import {isScheduleId,scheduleMessageBody,type ScheduleReference} from './schedule-reference.js';

export type MessageQuote = { messageId: string; text: string; whole?:true; itemIds?:string[]; position?:import('./preview-reference.js').PreviewTextAnchor & {sourceHash:string} };
function quotePosition(value:unknown,text:string):MessageQuote['position']{
 if(value===undefined)return;
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('invalid_quote');
 const p=value as NonNullable<MessageQuote['position']>;
 if(p.format!=='preview-text-v1'||!['plain','markdown'].includes(p.representation)||!Number.isSafeInteger(p.start)||p.start<0||!Number.isSafeInteger(p.end)||p.end<=p.start||p.end-p.start!==text.length||p.exact!==text||typeof p.prefix!=='string'||p.prefix.length>64||typeof p.suffix!=='string'||p.suffix.length>64||typeof p.sourceHash!=='string'||! /^[a-f0-9]{64}$/.test(p.sourceHash))throw Error('invalid_quote');
 return {format:p.format,representation:p.representation,start:p.start,end:p.end,exact:p.exact,prefix:p.prefix,suffix:p.suffix,sourceHash:p.sourceHash};
}
export type AnnotatedQuote = MessageQuote & { annotation: string };
export type TaskReference = {taskId:string;version:number;title:string};
export type SkillReference = {name:string;path:string};
export type ConversationInput = { skills?:SkillReference[]; requestId: string; text: string; taskReferences?:TaskReference[]; scheduleReference?:ScheduleReference; quote?: MessageQuote; quotes?: AnnotatedQuote[]; resourceReference?:ResourceReference; resourceReferences?:ResourceReference[]; interactionId?: string; questionAnswers?: Record<string,string[]>; attachments?: AttachmentRef[] };
export type ConversationMessage = {
  skills?:SkillReference[];
  id: string; threadId: string; requestId: string | null;
  role: "user" | "assistant"; text: string;
  status: "queued" | "processing" | "cancelled" | "running" | "completed" | "interrupted" | "failed";
  quote?: MessageQuote; quotes?: AnnotatedQuote[]; resourceReference?:ResourceReference; resourceReferences?:ResourceReference[]; createdAt: number;
  taskReferences?:TaskReference[];
  scheduleReference?:ScheduleReference;
  taskId?: string | null;
  taskVersion?: number | null;
  operationKey?: string | null;
  audience?: "user" | "internal";
  revokedAt?: number | null;
  attachments?: AttachmentRef[];
  media?:MediaView[];
  sources?: MessageSource[];
};
export type ConversationReceipt = { fresh: boolean; replyId: string };
export type ConversationAcceptance = { pairedOffice?:true; source?: string; optionId?:string; persist: (receipt: ConversationReceipt) => void };
type AcceptOptions = { source?: string; optionId?:string; validateFresh?: () => void; persist?: ConversationAcceptance["persist"] };
type AssistantMessage = {
  threadId: string; requestId?: string | null; text: string; attachments?: readonly AttachmentRef[];
  taskId?: string | null; taskVersion?: number | null; operationKey: string;
};
type ConversationReferences = Pick<ConversationInput,'quote'|'quotes'|'resourceReference'|'resourceReferences'|'taskReferences'|'skills'>;
type Row = Omit<ConversationMessage, keyof ConversationReferences|'scheduleReference'> & { quote: string | null; scheduleReferenceJson:string|null };
// Preserve the legacy single-owner JSON bytes; only mixed inputs use both keys.
export function encodeConversationReferences(input: ConversationReferences): string | null {
  const resources = input.resourceReferences ? { resourceReferences: input.resourceReferences } : input.resourceReference ? { resourceReference: input.resourceReference } : undefined;
  const messages = input.quotes ? { quotes: input.quotes } : input.quote ? { quote: input.quote } : {};
  if(input.taskReferences||input.skills?.length)return JSON.stringify({...resources,...messages,taskReferences:input.taskReferences,skills:input.skills});
  return resources ? JSON.stringify({ ...resources, ...messages }) : input.quotes ? JSON.stringify(input.quotes) : input.quote ? JSON.stringify(input.quote) : null;
}
export function decodeConversationReferences(json: string | null): ConversationReferences {
  const value: unknown = json ? JSON.parse(json) : undefined;
  if (Array.isArray(value)) return { quotes: value as AnnotatedQuote[] };
  if (!value || typeof value !== 'object') return {};
  if ('resourceReferences' in value || 'resourceReference' in value || 'taskReferences' in value || 'taskReference' in value || 'skills' in value) return {
    ...('skills' in value ? {skills:parseSkillReferences(value.skills)} : {}),
    ...('taskReferences' in value || 'taskReference' in value ? {taskReferences:parseTaskReferences(value)} : {}),
    ...('resourceReferences' in value ? { resourceReferences: parseResourceReferences(value.resourceReferences) } : 'resourceReference' in value ? { resourceReference: parseResourceReference(value.resourceReference) } : {}),
    ...('quotes' in value ? { quotes: value.quotes as AnnotatedQuote[] } : 'quote' in value ? { quote: value.quote as MessageQuote } : {}),
  };
  return { quote: value as MessageQuote };
}
const parse = ({ quote, scheduleReferenceJson, ...row }: Row, includeSkills=false): ConversationMessage => {
  const {skills,...references}=decodeConversationReferences(quote);
  const message={...row,...references,...(includeSkills&&skills?.length?{skills}:{})};
  if(row.role==='user'&&scheduleReferenceJson)try{
    const scheduleReference=parseScheduleReference(JSON.parse(scheduleReferenceJson));
    if(scheduleMessageBody(row.text,scheduleReference)!==undefined)return {...message,scheduleReference};
  }catch{/* A damaged display reference must not make the message unreadable. */}
  return message;
};
function parseTaskReference(value:unknown):TaskReference{
  const ref=value as TaskReference|null;
  if(!ref||typeof ref.taskId!=='string'||!/^[\w:-]{1,100}$/.test(ref.taskId)||
    !Number.isSafeInteger(ref.version)||ref.version<1||typeof ref.title!=='string'||!ref.title.trim()||ref.title.length>16000)
    throw Error('invalid_task_reference');
  return {taskId:ref.taskId,version:ref.version,title:ref.title};
}
function parseTaskReferences(value:object){
  const input=value as Parameters<typeof taskReferencesOf>[0];
  if(input.taskReference!==undefined&&input.taskReferences!==undefined)throw Error('invalid_task_reference');
  const refs=taskReferencesOf(input);
  if(refs===undefined)return;
  if(!Array.isArray(refs)||!refs.length||refs.length>MAX_TASK_REFERENCES)throw Error('invalid_task_reference');
  const parsed=refs.map(parseTaskReference);
  if(new Set(parsed.map(ref=>ref.taskId)).size!==parsed.length)throw Error('invalid_task_reference');
  return parsed;
}
// Only compare old fingerprints. Never persist a second representation.
export function matchesLegacyTaskHash(input:ConversationInput, expected:string, hash:(input:ConversationInput)=>string){
  const {taskReferences,...rest}=input;
  if(taskReferences?.length!==1)return false;
  const legacy={...rest,taskReference:taskReferences[0]};
  return hash(legacy)===expected;
}
function parseScheduleReference(value:unknown):ScheduleReference{
  const ref=value as ScheduleReference|null;
  if(!ref||!isScheduleId(ref.scheduleId)||typeof ref.label!=='string'||!ref.label.trim()||ref.label.length>100)
    throw Error('invalid_schedule_reference');
  return {scheduleId:ref.scheduleId,label:ref.label};
}
function parseSkillReferences(value:unknown):SkillReference[]{
  if(!Array.isArray(value)||value.length>20)throw Error('invalid_skill_references');
  const refs=new Map<string,SkillReference>();
  for(const item of value){
    if(!item||typeof item.name!=='string'||!item.name.trim()||item.name.length>256||
      typeof item.path!=='string'||item.path.length>4096||!isAbsolute(item.path)||/\0/.test(item.path))
      throw Error('invalid_skill_references');
    const ref={name:item.name,path:item.path};
    refs.set(JSON.stringify(ref),ref);
  }
  return [...refs.values()];
}
export function conversationInput(value: unknown): ConversationInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_message");
  const input = value as ConversationInput;
  const skills=input.skills===undefined?undefined:parseSkillReferences(input.skills);
  if(skills?.length&&(input.interactionId!==undefined||input.questionAnswers!==undefined))throw Error('interaction_response_kind');
  const taskReferences=parseTaskReferences(input);
  const scheduleReference=input.scheduleReference===undefined?undefined:parseScheduleReference(input.scheduleReference);
  if(scheduleReference&&(input.interactionId!==undefined||input.questionAnswers!==undefined||typeof input.text!=='string'||scheduleMessageBody(input.text,scheduleReference)===undefined))
    throw Error('invalid_schedule_reference');
  if(taskReferences&&(input.interactionId!==undefined||input.questionAnswers!==undefined))throw Error('invalid_task_reference');
  const validQuote = (quote: unknown): quote is MessageQuote => !!quote && typeof quote === "object" &&
    typeof (quote as MessageQuote).messageId === "string" && /^[\w:-]{1,100}$/.test((quote as MessageQuote).messageId) &&
    ((quote as MessageQuote).whole===undefined||(quote as MessageQuote).whole===true) &&
    typeof (quote as MessageQuote).text === "string" && !!(quote as MessageQuote).text.trim() &&
    ((quote as MessageQuote).itemIds===undefined||(Array.isArray((quote as MessageQuote).itemIds)&&!!(quote as MessageQuote).itemIds!.length&&(quote as MessageQuote).itemIds!.length<=200&&new Set((quote as MessageQuote).itemIds).size===(quote as MessageQuote).itemIds!.length&&(quote as MessageQuote).itemIds!.every(id=>typeof id==='string'&&id.length>0&&id.length<=512)));
  if (input.quote !== undefined && (input.quotes !== undefined || !validQuote(input.quote))) throw new Error("invalid_quote");
  if (input.quotes !== undefined && (!Array.isArray(input.quotes) || input.quotes.length > 20 ||
    input.quotes.some(quote => !validQuote(quote) || typeof quote.annotation !== "string" || quote.annotation.length > 16000) ||
    input.quotes.reduce((size, quote) => size + quote.annotation.length, 0) > 48000)) throw new Error("invalid_quote");
  if(input.resourceReference!==undefined&&input.resourceReferences!==undefined)throw Error('invalid_resource_reference');
  if((input.resourceReference!==undefined||input.resourceReferences!==undefined)&&input.interactionId!==undefined)throw Error('invalid_resource_reference');
  const resourceReference=input.resourceReference===undefined?undefined:parseResourceReference(input.resourceReference);
  if(resourceReference&&isDraftImageReference(resourceReference))throw Error('invalid_resource_reference');
  const resourceReferences=input.resourceReferences===undefined?undefined:parseResourceReferences(input.resourceReferences);
  const references=referencesOf({resourceReference,resourceReferences});
  const quotes = input.quotes?.map(({ messageId, text, annotation,itemIds,position,whole }) => ({ messageId, text, annotation,...(whole?{whole}:{}),...(itemIds?{itemIds:[...itemIds]}:{}),...(position!==undefined?{position:quotePosition(position,text)}:{}) }));
  if(input.attachments!==undefined&&(!Array.isArray(input.attachments)||input.attachments.some(ref=>!ref||!/^asset-[a-f0-9-]{36}$/.test(ref.assetId)||!Number.isSafeInteger(ref.revision)||ref.revision<1)))throw Error('invalid_attachments');
  const attachments=input.attachments?.map(({assetId,revision})=>({assetId,revision}));
  if(resourceReferences&&attachments&&new Set(attachments.map(ref=>JSON.stringify([ref.assetId,ref.revision]))).size!==attachments.length)throw Error('invalid_attachments');
  if(references.some(r=>r.kind==='image'&&!attachments?.some(ref=>ref.assetId===r.image.assetId&&ref.revision===r.image.revision)))throw Error('preview_image_missing');
  if (!/^[\w:-]{1,100}$/.test(input.requestId) || typeof input.text !== "string" || input.text.length > 16000 ||
    (!input.text.trim() && !quotes?.some(quote => quote.annotation.trim())&&!attachments?.length&&!references.some(resourceHasComment))) throw new Error("invalid_message");
  if (input.interactionId && (typeof input.interactionId !== "string" || !/^[\w-]{1,100}$/.test(input.interactionId))) throw new Error("invalid_interaction_id");
  let questionAnswers: ConversationInput['questionAnswers'];
  if(input.questionAnswers!==undefined){
    const answers=input.questionAnswers;
    if(!input.interactionId||!answers||typeof answers!=='object'||Array.isArray(answers)||!Object.keys(answers).length||Object.keys(answers).length>16||
      Object.entries(answers).some(([id,list])=>!id.trim()||id.length>200||!Array.isArray(list)||!list.length||list.length>16||list.some(value=>typeof value!=='string'||!value.trim()||value.length>16000))||JSON.stringify(answers).length>64000)throw Error('interaction_answer_scope');
    questionAnswers=Object.fromEntries(Object.entries(answers).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([id,list])=>[id,[...list]]));
  }
  return { requestId: input.requestId, text: input.text,...(skills?{skills}:{}),...(scheduleReference?{scheduleReference}:{}),...(taskReferences?{taskReferences}:{}),...(resourceReference?{resourceReference}:{}),...(resourceReferences?{resourceReferences}:{}),
    ...(input.quote ? { quote: { messageId: input.quote.messageId, text: input.quote.text,...(input.quote.whole?{whole:input.quote.whole}:{}),...(input.quote.itemIds?{itemIds:[...input.quote.itemIds]}:{}),...(input.quote.position!==undefined?{position:quotePosition(input.quote.position,input.quote.text)}:{}) } } : {}),
    ...(quotes?.length ? { quotes } : {}), ...(attachments?.length?{attachments}:{}), ...(input.interactionId ? { interactionId: input.interactionId } : {}),...(questionAnswers?{questionAnswers}:{}) };
}

// Private product history shares the service's existing SQLite connection.
// It is neither engine context nor a diagnostic log. No browser owns this data.
export const HISTORY_ID_BATCH_LIMIT=500;

export class ConversationHistory {
  constructor(readonly db: DatabaseSync) {
    const messages = db.prepare("PRAGMA table_info(conversation_messages)").all();
    const attachments = db.prepare("PRAGMA table_info(conversation_attachments)").all();
    if ((messages.length && ["operationKey", "audience", "revokedAt"].some(name => !messages.some(column => column.name === name))) ||
        (attachments.length && !attachments.some(column => column.name === "messageId"))) throw Error("conversation_schema_unsupported");
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS conversation_inputs(requestId TEXT PRIMARY KEY,threadId TEXT NOT NULL,hash TEXT NOT NULL,replyId TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS conversation_messages(id TEXT PRIMARY KEY,threadId TEXT NOT NULL,requestId TEXT,role TEXT NOT NULL,text TEXT NOT NULL,status TEXT NOT NULL,quote TEXT,createdAt INTEGER NOT NULL,operationKey TEXT,audience TEXT NOT NULL DEFAULT 'user' CHECK(audience IN ('user','internal')),revokedAt INTEGER,scheduleReferenceJson TEXT);
        ${messages.length&&!messages.some(column=>column.name==='scheduleReferenceJson')?'ALTER TABLE conversation_messages ADD COLUMN scheduleReferenceJson TEXT;':''}
        CREATE INDEX IF NOT EXISTS conversation_thread ON conversation_messages(threadId,createdAt);
        CREATE INDEX IF NOT EXISTS conversation_request_user ON conversation_messages(threadId,requestId,role,createdAt);
        ${CONVERSATION_MESSAGE_TASKS_SCHEMA}
        CREATE UNIQUE INDEX IF NOT EXISTS conversation_message_operation ON conversation_messages(operationKey) WHERE operationKey IS NOT NULL;
        CREATE TABLE IF NOT EXISTS conversation_attachments(messageId TEXT PRIMARY KEY REFERENCES conversation_messages(id),refsJson TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS conversation_favorites(messageId TEXT PRIMARY KEY NOT NULL REFERENCES conversation_messages(id) ON DELETE CASCADE);
        DROP TABLE IF EXISTS main.conversation_feedback;`);
      db.exec('COMMIT');
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  // Execution reads the original. Queue displays use confirmed public originals only.
  inputs(threadId: string, requestIds: readonly string[], publicOnly=false): Map<string, ConversationMessage> {
    const result = new Map<string, ConversationMessage>();
    for (let offset = 0; offset < requestIds.length; offset += 500) {
      const ids = requestIds.slice(offset, offset + 500);
      const rows = this.db.prepare(`SELECT m.*,d.taskId,d.deliveryTaskVersion AS taskVersion,a.refsJson FROM conversation_messages m
        LEFT JOIN conversation_message_tasks d ON d.messageId=m.id AND d.deliveryTaskVersion IS NOT NULL
        LEFT JOIN conversation_attachments a ON a.messageId=m.id
        WHERE m.threadId=? AND m.requestId IN (${ids.map(() => '?').join(',')}) AND m.role='user'
        ${publicOnly?`AND m.audience='user' AND m.revokedAt IS NULL AND NOT EXISTS(
          SELECT 1 FROM conversation_messages other WHERE other.threadId=m.threadId AND other.requestId=m.requestId
            AND other.role='user' AND other.id<>m.id)`:''}
        ORDER BY m.createdAt,m.rowid`).all(threadId, ...ids) as unknown as (Row & {refsJson:string|null})[];
      for (const {refsJson, ...row} of rows) if (!result.has(row.requestId!))
        result.set(row.requestId!, {...parse(row,true), ...(refsJson ? {attachments:JSON.parse(refsJson)} : {})});
    }
    return result;
  }
  list(threadId: string): ConversationMessage[] {
    const rows = this.db.prepare(`SELECT m.*,d.taskId,d.deliveryTaskVersion AS taskVersion,a.refsJson FROM conversation_messages m
      LEFT JOIN conversation_message_tasks d ON d.messageId=m.id AND d.deliveryTaskVersion IS NOT NULL
      LEFT JOIN conversation_attachments a ON a.messageId=m.id
      WHERE m.threadId=? ORDER BY m.rowid`).all(threadId) as unknown as (Row & {refsJson:string|null})[];
    return rows.map(({refsJson,...row})=>({...parse(row),...(refsJson?{attachments:JSON.parse(refsJson)}:{}),...(row.role==='assistant'?{sources:messageLinks(row.text)}:{})}));
  }
  acceptedRequestIds(threadId: string): string[] {
    return this.db.prepare('SELECT requestId FROM conversation_inputs WHERE threadId=? ORDER BY rowid').all(threadId).map(row=>String(row.requestId));
  }
  // Exact scoped read; associations are fetched only for the requested identities.
  byIds(threadId:string, ids:readonly string[], includeSkills=false):ConversationMessage[]{
    if(!ids.length)return [];
    if(ids.length>HISTORY_ID_BATCH_LIMIT)throw Error('history_ids_limit');
    const rows=this.db.prepare(`SELECT m.*,d.taskId,d.deliveryTaskVersion AS taskVersion,a.refsJson FROM json_each(?) wanted CROSS JOIN conversation_messages m ON m.id=wanted.value
      LEFT JOIN conversation_message_tasks d ON d.messageId=m.id AND d.deliveryTaskVersion IS NOT NULL
      LEFT JOIN conversation_attachments a ON a.messageId=m.id
      WHERE m.threadId=? ORDER BY m.rowid`).all(JSON.stringify([...new Set(ids)]),threadId) as unknown as (Row&{refsJson:string|null})[];
    return rows.map(({refsJson,...row})=>({...parse(row,includeSkills&&row.role==='user'&&row.audience==='user'&&row.revokedAt==null&&row.status!=='cancelled'),...(refsJson?{attachments:JSON.parse(refsJson)}:{}),...(row.role==='assistant'?{sources:messageLinks(row.text)}:{})}));
  }
  // Internal exact identity lookup. Public callers must scope the message first.
  message(id: string): ConversationMessage | undefined {
    const entry=this.db.prepare(`SELECT m.*,d.taskId,d.deliveryTaskVersion AS taskVersion,a.refsJson FROM conversation_messages m
      LEFT JOIN conversation_message_tasks d ON d.messageId=m.id AND d.deliveryTaskVersion IS NOT NULL
      LEFT JOIN conversation_attachments a ON a.messageId=m.id WHERE m.id=?`).get(id) as (Row & {refsJson:string|null}) | undefined;
    if (!entry) return;
    const {refsJson, ...row} = entry;
    return {...parse(row), ...(refsJson ? {attachments:JSON.parse(refsJson)} : {})};
  }
  revokeMessage(threadId: string, id: string): boolean {
    return !!this.db.prepare("UPDATE conversation_messages SET revokedAt=? WHERE id=? AND threadId=? AND revokedAt IS NULL").run(Date.now(), id, threadId).changes;
  }
  // The owner commits the operation receipt in this transaction.
  commitAssistant(input: AssistantMessage): string {
    if (!this.db.isTransaction) throw Error("message_transaction_required");
    const {threadId, requestId = null, text, attachments = [], taskId = null, taskVersion = null, operationKey} = input;
    if ((!text.trim() && !attachments.length) || !operationKey) throw Error("invalid_message");
    const prior = this.db.prepare("SELECT id FROM conversation_messages WHERE operationKey=?").get(operationKey);
    if (prior) {
      const message = this.message(String(prior.id))!;
      if (message.threadId !== threadId || message.requestId !== requestId || message.text !== text ||
          (message.taskId??null) !== taskId || (message.taskVersion??null) !== taskVersion ||
          JSON.stringify(message.attachments ?? []) !== JSON.stringify(attachments)) throw Error("message_operation_conflict");
      return message.id;
    }
    let id: string | undefined;
    if (requestId !== null) {
      const reply = this.db.prepare(`SELECT m.id,m.status,m.operationKey FROM conversation_inputs i
        JOIN conversation_messages m ON m.id=i.replyId AND m.threadId=i.threadId AND m.requestId=i.requestId AND m.role='assistant'
        WHERE i.requestId=? AND i.threadId=? AND m.revokedAt IS NULL`).get(requestId, threadId);
      if (!reply || (reply.status !== "running" && !reply.operationKey)) throw Error("message_request_scope");
      if (reply.status === "running") {
        id = String(reply.id);
        // The reserved identity predates its process. Place it in history when sent.
        this.db.prepare(`UPDATE conversation_messages SET rowid=(SELECT max(rowid)+1 FROM conversation_messages),
          text=?,status='completed',operationKey=? WHERE id=?`).run(text, operationKey, id);
      }
    }
    if (!id) {
      id = "message-" + randomUUID();
      this.db.prepare(`INSERT INTO conversation_messages(id,threadId,requestId,role,text,status,createdAt,operationKey)
        VALUES(?,?,?,'assistant',?,'completed',?,?)`).run(id, threadId, requestId, text, Date.now(), operationKey);
    }
    recordConversationDelivery(this.db,id,taskId,taskVersion);
    if (requestId) inheritRequestTaskRelations(this.db,id,threadId,requestId);
    if (attachments.length) this.db.prepare("INSERT INTO conversation_attachments VALUES(?,?)").run(id, JSON.stringify(attachments));
    return id;
  }
  validateQuotes(threadId: string, input: ConversationInput) {
    const quotes=input.quotes??(input.quote?[input.quote]:[]);if(!quotes.length)return [];
    const originals=new Set<string>();
    const ids=[...new Set(quotes.map(quote=>quote.messageId))];
    const rows=this.db.prepare(`SELECT id,text,status,operationKey FROM conversation_messages WHERE threadId=? AND revokedAt IS NULL AND id IN (${ids.map(()=>'?').join(',')})`).all(threadId,...ids);
    const sources=new Map(rows.map(row=>[String(row.id),row]));
    // Reuse the current reader's identity index when present. Exact node IDs
    // are the fallback before a history reader is initialized (no N+1 reads).
    const indexed=!!this.db.prepare("SELECT 1 FROM sqlite_temp_master WHERE type='table' AND name='web_process_ids'").get();
    const hasMeta=!!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get();
    const nodes=hasMeta?this.db.prepare(indexed?`SELECT m.value FROM web_process_ids p JOIN meta m ON m.key='publicMainNode:v1:'||p.id WHERE p.threadId=? AND (p.messageId IN (${ids.map(()=>'?').join(',')}) OR p.replyId IN (${ids.map(()=>'?').join(',')}))`:
      `SELECT value FROM meta WHERE key GLOB 'publicMainNode:v1:*' AND json_extract(value,'$.threadId')=? AND (json_extract(value,'$.messageId') IN (${ids.map(()=>'?').join(',')}) OR json_extract(value,'$.replyMessageId') IN (${ids.map(()=>'?').join(',')}))`).all(threadId,...ids,...ids):[];
    type ProcessNode=import('./main-process.js').ProcessNode;
    const processes=new Map<string,ProcessNode>(),aliases=new Map<string,ProcessNode[]>();
    for(const row of nodes){
      const node=JSON.parse(String(row.value)) as ProcessNode;
      processes.set(node.messageId,node);
      if(node.replyMessageId){
        const matches=aliases.get(node.replyMessageId)??[];
        matches.push(node);aliases.set(node.replyMessageId,matches);
      }
    }
    const normalize=(text:string)=>text.replace(/\s+/gu,' ').trim();
    // Convert each unique item once in this validation batch, never once per
    // overlapping quote, and never cache provider text beside its persistent item.
    const visible=new Map<string,string>();
    for(const quote of quotes){
      const source=sources.get(quote.messageId);
      if(!source)throw Error('quote_source_mismatch');
      const owners=aliases.get(quote.messageId);
      // A reserved reply with no owning final may be the sole legacy body.
      // Older drafts can also quote a hidden reserved ID through its native answer.
      const hiddenAlias=owners&&(source.status==='running'||owners.some(hidesReservedReply));
      const node=source.operationKey?undefined:processes.get(quote.messageId)??
        (hiddenAlias?owners.findLast(owner=>nativeAnswerItems(owner).length>0)??owners.findLast(owner=>owner.sourceKind==='user'):undefined);
      let text:string,legacy:string|undefined;
      let selected=node?nativeAnswerItems(node):[];
      if(node?.sourceKind==='user'&&!(node.messageId===quote.messageId&&isHostAnswer(node)&&!selected.length&&!quote.itemIds)){
        if(quote.itemIds){
          if(node.messageId!==quote.messageId)throw Error('quote_source_mismatch');
          const ordered=quote.itemIds.every(id=>selected.some(item=>item.id===id))?selected:
            node.items.filter((item):item is Extract<import('./main-process.js').ProcessItem,{kind:'commentary'}>=>item.kind==='commentary');
          const positions=quote.itemIds.map(id=>ordered.findIndex(item=>item.id===id));
          if(positions.some((position,index)=>position<0||index>0&&position!==positions[index-1]!+1))throw Error('quote_source_mismatch');
          selected=positions.map(position=>ordered[position]!);
          if(selected.some(item=>!item.turnId||!item.itemId||!node.turnIds.includes(item.turnId)))throw Error('quote_source_mismatch');
        }
        if(!quote.itemIds)legacy=selected.map(item=>messageQuoteText(item.text)).join('\n\n');
        text=selected.map(item=>{const key=JSON.stringify([quote.messageId,item.id,item.revision]);let value=visible.get(key);if(value===undefined){value=sourceQuoteText([item]);visible.set(key,value);}return value;}).join('\n\n');
      }else{
        if(quote.itemIds)throw Error('quote_source_mismatch');
        text=previewQuoteText(String(source.text));legacy=messageQuoteText(String(source.text));
      }
      if(!normalize(quote.text)||![text,...(legacy===undefined?[]:[legacy])].some(value=>normalize(value).includes(normalize(quote.text))))throw Error('quote_source_mismatch');
      originals.add(node?.messageId??quote.messageId);
    }
    return [...originals];
  }
  record(id: string, threadId: string, text: string, status: ConversationMessage['status'] = 'completed', requestId: string | null = null, audience: "user" | "internal" = "user") {
    const prior = this.db.prepare('SELECT text,threadId,requestId,audience FROM conversation_messages WHERE id=?').get(id);
    if (prior) { if (prior.threadId !== threadId || prior.text !== text || prior.requestId !== requestId || prior.audience !== audience) throw Error('message_history_conflict'); return; }
    this.db.prepare("INSERT INTO conversation_messages(id,threadId,requestId,role,text,status,createdAt,audience) VALUES(?,?,?,'assistant',?,?,?,?)").run(id, threadId, requestId, text, status, Date.now(), audience);
    if(requestId&&audience==='user'&&id.startsWith('input-outcome:'))
      inheritRequestTaskRelations(this.db,id,threadId,requestId);
  }
  accept(threadId: string, value: ConversationInput, options: AcceptOptions = {}) {
    const input = conversationInput(value);
    if (options.source !== undefined && !/^[a-z][a-z0-9_:-]{1,100}$/.test(options.source)) throw new Error("invalid_input_source");
    const fingerprint = ({taskReferences,taskReference}:ConversationInput & {taskReference?:TaskReference}) =>
      createHash("sha256").update(JSON.stringify([input.text, input.quotes ? { quotes: input.quotes.map(quoteContent) } : input.quote ? quoteContent(input.quote) : null, input.interactionId ?? null, ...(options.source ? [options.source] : []),...(options.optionId?[{optionId:options.optionId}]:[]),...(input.attachments? [{attachments:input.attachments}]:[]),...(input.questionAnswers?[{questionAnswers:input.questionAnswers}]:[]),...(input.resourceReference?[{resourceReference:input.resourceReference}]:[]),...(input.resourceReferences?[{resourceReferences:input.resourceReferences}]:[]),...(taskReferences?[{taskReferences}]:taskReference?[{taskReference}]:[]),...(input.skills?.length?[{skills:input.skills}]:[])])).digest("hex");
    const hash=fingerprint(input);
    const persist = (receipt: ConversationReceipt) => {
      const result: unknown = options.persist?.(receipt);
      if (result && typeof (result as PromiseLike<unknown>).then === "function") throw new Error("accept_hook_must_be_synchronous");
      return receipt;
    };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db.prepare("SELECT * FROM conversation_inputs WHERE requestId=?").get(input.requestId) as { threadId: string; hash: string; replyId: string } | undefined;
      if (existing) {
        if (existing.threadId !== threadId || existing.hash !== hash && !matchesLegacyTaskHash(input,existing.hash,fingerprint)) throw new Error("request_id_conflict");
        const receipt = persist({ fresh: false, replyId: existing.replyId });
        this.db.exec("COMMIT");
        return receipt;
      }
      options.validateFresh?.();
      const originals=this.validateQuotes(threadId,input);
      const messageId = "message-" + randomUUID(), replyId = "message-" + randomUUID(), now = Date.now();
      this.db.prepare("INSERT INTO conversation_inputs VALUES(?,?,?,?)").run(input.requestId, threadId, hash, replyId);
      const insert = this.db.prepare("INSERT INTO conversation_messages(id,threadId,requestId,role,text,status,quote,createdAt,scheduleReferenceJson) VALUES(?,?,?,?,?,?,?,?,?)");
      insert.run(messageId, threadId, input.requestId, "user", input.text, "completed", encodeConversationReferences(input), now,input.scheduleReference?JSON.stringify(input.scheduleReference):null);
      replaceConversationReferences(this.db,messageId,input.taskReferences,originals);
      if(input.attachments)this.db.prepare('INSERT INTO conversation_attachments VALUES(?,?)').run(messageId,JSON.stringify(input.attachments));
      insert.run(replyId, threadId, input.requestId, "assistant", "", "running", null, now,null);
      const receipt = persist({ fresh: true, replyId });
      this.db.exec("COMMIT");
      return receipt;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  append(id: string, delta: string) {
    this.db.prepare("UPDATE conversation_messages SET text=text || ? WHERE id=? AND status='running'").run(delta, id);
  }
  finish(id: string, text: string, status: ConversationMessage["status"], audience?: 'user',
    publication?: {taskId:string|null;taskVersion:number|null;operationKey:string}) {
    const changed=this.db.prepare(`UPDATE conversation_messages SET text=?,status=?,audience=coalesce(?,audience),
      operationKey=coalesce(?,operationKey),
      rowid=CASE WHEN ? IS NOT NULL AND requestId IS NOT NULL THEN (SELECT max(rowid)+1 FROM conversation_messages) ELSE rowid END
      WHERE id=? AND status='running' RETURNING threadId,requestId`).get(text,status,audience??null,
      publication?.operationKey??null,publication?.operationKey??null,id);
    if (!changed) return false;
    if (publication) recordConversationDelivery(this.db,id,publication.taskId,publication.taskVersion);
    if (['completed','failed','interrupted'].includes(status)&&typeof changed.requestId==='string')
      inheritRequestTaskRelations(this.db,id,String(changed.threadId),changed.requestId);
    return true;
  }
  add(threadId: string, text: string, status: ConversationMessage["status"] = "completed") {
    const id = "message-" + randomUUID();
    this.record(id, threadId, text, status);
    return id;
  }
  reconcile() {
    this.db.prepare("UPDATE conversation_messages SET status='interrupted' WHERE status='running'").run();
  }
}
