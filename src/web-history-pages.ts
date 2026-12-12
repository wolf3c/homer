import {DatabaseSync} from 'node:sqlite';
import {HISTORY_ID_BATCH_LIMIT,type ConversationHistory,type ConversationMessage} from './web-history.js';
import {mainInputProcessingSql,PROCESS_HEADER_BATCH_LIMIT,type MainProcessHistory,type ProcessNode} from './main-process.js';
import {INPUT_ID_BATCH_LIMIT,type MainInputs,type QueuedInput} from './recursive-main-inputs.js';
import {isScheduleId,scheduleTitle} from './schedule-display.js';
import {projectConversation,isLinkTransferCandidate,remainingMessageLinks,type DisplayMessage,type ConversationBoundary} from './conversation-projection.js';
import type {FavoriteCursor,FavoritePageQuery} from './web-contract.js';
import type {ChannelPlugin} from './channel-plugin.js';
import {previewQuoteText} from './message-quote.js';
import {publicActivityName} from './activity-facts.js';
export type HistoryPageRequest={limit?:number;before?:string;after?:string;around?:string;taskId?:string;range?:string;favoriteOrigin?:true;messageLink?:true};
type Identity={id:string;threadId:string;messageId:string;replyId:string|null;requestId:string|null;sourceKind:string;position:number|null};
// A user row can be projected immediately before its first process. Retained
// assistant rows keep their own position. Other replies resolve to their owner.
const displayPosition=`CASE WHEN m.role='user' THEN coalesce(
 (SELECT p.position FROM web_process_ids p WHERE p.threadId=m.threadId AND p.requestId=m.requestId
   AND p.sourceKind='user' AND p.position IS NOT NULL ORDER BY p.position LIMIT 1),m.rowid)
 ELSE coalesce((SELECT f.position FROM web_formal_ids f WHERE f.threadId=m.threadId AND f.id=m.id),
   (SELECT p.position FROM web_process_ids p WHERE p.threadId=m.threadId AND p.messageId=m.id AND p.position IS NOT NULL LIMIT 1),
   (SELECT p.position FROM web_process_ids p WHERE p.threadId=m.threadId AND p.replyId=m.id AND p.position IS NOT NULL ORDER BY p.position DESC LIMIT 1),m.rowid) END`;
type FavoriteCandidate=FavoriteCursor&{revokedAt:number|null;favorite:0|1};
const processPrefix='publicMainNode:v1:';
const taskRevisionEntries=128,taskRevisionBytes=8192;
const marks=(ids:readonly unknown[])=>ids.map(()=>'?').join(',');
// Fields consumed by readTaskOverview, excluding streaming and accounting data.
const overviewFields={
 tasks:'id title notes headVersion revision state historyState createdAt',
 task_versions:'taskId version goal sourceRequestId authorityJson',
 runs:'id taskId workerId version status phase epoch sourceRequestId createdAt startedAt endedAt stopRequestedAt replacesRunId errorCode threadId turnId prompt',
 worker_interactions:'id runId kind state responseUserMessageId taskVersion threadId turnId runEpoch source',
 agent_messages:'id kind senderAgentId senderRunId senderEpoch recipientAgentId taskId taskVersion targetRunId seq operationKey',
 agent_receipts:'messageId recipientAgentId state',
 operations:'id kind state',
} as const;
const overviewMessageKinds="('worker_input','worker_reply','task_archived')";
function overviewRow(table:keyof typeof overviewFields,row:string){
 const fields=overviewFields[table].split(' ').map(field=>`${row}.${field}`);
 if(table==='agent_messages')fields.push(`CASE ${row}.kind WHEN 'worker_input' THEN json_extract(${row}.payloadJson,'$.workTitle') WHEN 'task_archived' THEN json_extract(${row}.payloadJson,'$.revision') END`);
 if(table==='operations')fields.push(`CASE WHEN ${row}.kind='archive_work' THEN json_extract(${row}.detailsJson,'$.reviewIssue') END`);
 const value=`json_array(${fields.join(',')})`;
 if(table==='agent_messages')return `CASE WHEN ${row}.kind IN ${overviewMessageKinds} THEN ${value} END`;
 if(table==='agent_receipts')return `CASE WHEN EXISTS(SELECT 1 FROM agent_messages WHERE id=${row}.messageId AND kind IN ('worker_reply','task_archived')) THEN ${value} END`;
 if(table==='operations')return `CASE WHEN ${row}.kind IN ('worker_open','worker_message','archive_work') THEN ${value} END`;
 return value;
}
function overviewMeta(row:string){
 return `CASE WHEN ${row}.key IN ('mainThread','mainAgentId') THEN ${row}.value
   WHEN ${row}.key GLOB '${processPrefix}*' AND json_extract(${row}.value,'$.state')='working'
     AND json_extract(${row}.value,'$.threadId')=(SELECT value FROM meta WHERE key='mainThread')
   THEN (SELECT NULLIF(json_group_array(DISTINCT m.id ORDER BY m.id),'[]')
     FROM json_each(${row}.value,'$.sourceMessageIds') source
     JOIN agent_messages m ON m.id=source.value
     JOIN agent_receipts ar ON ar.messageId=m.id AND ar.recipientAgentId=m.recipientAgentId
     WHERE m.kind='worker_reply' AND m.senderAgentId='host' AND m.targetRunId IS NULL
       AND ar.state='received' AND ar.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId')) END`;
}
function historyPredicates(){
  const hasUserNode=(m:string)=>`EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=${m}.threadId AND p.requestId=${m}.requestId AND p.sourceKind='user' AND p.position IS NOT NULL)`;
  const outcome=(m:string)=>`EXISTS(SELECT 1 FROM conversation_messages o WHERE o.threadId=${m}.threadId AND o.requestId=${m}.requestId AND o.id GLOB 'input-outcome:*')`;
  const legacy=(m:string)=>`(EXISTS(SELECT 1 FROM web_legacy_ids l WHERE l.threadId=${m}.threadId AND l.requestId=${m}.requestId) AND NOT ${outcome(m)})`;
  const inbox=(m:string,state:string)=>`EXISTS(SELECT 1 FROM agent_messages a JOIN agent_receipts r ON r.messageId=a.id WHERE a.kind='user_input' AND a.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId') AND json_extract(a.payloadJson,'$.requestId')=${m}.requestId AND ${state})`;
  const queued=(m:string)=>`(${inbox(m,`(r.state IN ('pending','offered','uncertain') OR r.state='received' AND ${mainInputProcessingSql('a')})`)} AND NOT ${hasUserNode(m)} AND NOT ${legacy(m)})`;
  const cancelled=(m:string)=>inbox(m,"r.state NOT IN ('pending','offered','received','uncertain') AND json_extract(a.payloadJson,'$.terminal')='cancelled'");
  const formal=`((m.audience='user' AND m.operationKey IS NOT NULL) OR EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=m.threadId AND p.messageId=m.id)
   OR (m.role='user' AND NOT ${hasUserNode('m')} AND NOT ${queued('m')} AND NOT ${cancelled('m')} AND NOT ${outcome('m')})
   OR (m.role='assistant' AND NOT (EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=m.threadId AND p.replyId=m.id AND p.position IS NOT NULL) AND (m.status='running' OR EXISTS(SELECT 1 FROM web_process_ids f WHERE f.threadId=m.threadId AND f.replyId=m.id AND f.hasFinal=1)))
    AND NOT (${inbox('m',"EXISTS(SELECT 1 FROM conversation_inputs i WHERE i.requestId=m.requestId AND i.replyId=m.id)")} AND (${queued('m')} OR ${cancelled('m')} OR ${outcome('m')} OR m.text=''))))`;
 return {formal,outcome,legacy};
}
// These TEMP structures contain identities/relations only. Main DB schema,
// body, task status, native state and grants remain solely in their owners.
// One locked service connection owns their complete lifetime. Older programs
// cannot leave a stale persistent index: closing the connection destroys it.
export class WebHistoryPages{
 readonly initialization:{version:1;nodes:number;ms:number;batches:number};
 private get db(){return this.history.db;}
 get database(){return this.db;}
 constructor(private history:ConversationHistory,private processes:MainProcessHistory,private inputs:MainInputs,private channels?:Pick<ChannelPlugin,'readMessageSources'>,private canReadScheduleSource?:(ref:string)=>boolean){
  const start=performance.now(),db=this.db;
  let lastSource='',lastText='';
  db.function('web_ordinary_text_append',()=>this.processes.ordinaryTextAppendPhase());
  db.function('web_has_public_activity_name',{deterministic:true},title=>publicActivityName(title)?1:0);
  db.function('web_search_text',{deterministic:true},(source,ignoreEmphasis)=>{
   if(typeof source!=='string')return source;
   if(!/[\r\n\\&<`\[\]$|]/.test(source)){
    // Without link, entity or multiline syntax, emphasis can only remove
    // these marks. If the query excludes them, stripping is a safe prefilter.
    if(ignoreEmphasis)return source.replace(/[*_~]/g,'');
    if(!/[*_~]/.test(source))return source;
   }
   if(source===lastSource)return lastText;
   const text=previewQuoteText(source);
   if(source.length<=4096){lastSource=source;lastText=text;}
   return text;
  });
  // DDL for TEMP read indexes is deliberately outside business change observers.
  // One savepoint prevents a partially installed trigger set on initialization failure.
  const execute=(sql:string)=>DatabaseSync.prototype.exec.call(db,sql);
  execute('SAVEPOINT web_history_reader_initialize');
  try{
  execute(`CREATE TEMP TABLE IF NOT EXISTS web_formal_ids(id TEXT PRIMARY KEY,threadId TEXT,position INTEGER);
    CREATE INDEX IF NOT EXISTS temp.web_formal_order ON web_formal_ids(threadId,position);
    CREATE TEMP TABLE IF NOT EXISTS web_legacy_ids(id TEXT PRIMARY KEY,threadId TEXT,requestId TEXT);
    CREATE INDEX IF NOT EXISTS temp.web_legacy_request ON web_legacy_ids(threadId,requestId);
    CREATE TEMP TABLE IF NOT EXISTS web_process_ids(id TEXT PRIMARY KEY,threadId TEXT,messageId TEXT,replyId TEXT,requestId TEXT,sourceKind TEXT,position INTEGER,hasFinal INTEGER);
    CREATE INDEX IF NOT EXISTS temp.web_process_message ON web_process_ids(threadId,messageId);
    CREATE INDEX IF NOT EXISTS temp.web_process_request ON web_process_ids(threadId,requestId,sourceKind,position);
    CREATE INDEX IF NOT EXISTS temp.web_process_reply ON web_process_ids(threadId,replyId,position);
    CREATE TEMP TABLE IF NOT EXISTS web_process_workers(nodeId TEXT,taskId TEXT,PRIMARY KEY(nodeId,taskId));
    CREATE INDEX IF NOT EXISTS temp.web_process_task ON web_process_workers(taskId,nodeId);
    CREATE TEMP TABLE IF NOT EXISTS web_dirty_tasks(taskId TEXT PRIMARY KEY);
    CREATE TEMP TABLE IF NOT EXISTS web_active_inputs(messageId TEXT PRIMARY KEY,seq INTEGER);
    CREATE INDEX IF NOT EXISTS temp.web_active_order ON web_active_inputs(seq);
    CREATE TEMP TABLE IF NOT EXISTS web_read_revision(id INTEGER PRIMARY KEY,revision INTEGER,taskOverviewRevision INTEGER,favoriteVisibilityRevision INTEGER,taskCommonRevision INTEGER,taskTitleRevision INTEGER);
    INSERT OR IGNORE INTO web_read_revision VALUES(1,0,0,0,0,0);
    CREATE TEMP TABLE IF NOT EXISTS web_task_revision(taskId TEXT PRIMARY KEY,revision INTEGER);`);
  for(const table of [...Object.keys(overviewFields) as (keyof typeof overviewFields)[],'meta' as const]){
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
   const row=(ref:string)=>table==='meta'?overviewMeta(ref):overviewRow(table,ref);
   for(const event of ['INSERT','UPDATE','DELETE']){
    const before=event==='INSERT'?'NULL':row('old'),after=event==='DELETE'?'NULL':row('new');
    execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_task_overview_${table}_${event.toLowerCase()} AFTER ${event} ON main.${table}
      WHEN (${before}) IS NOT (${after}) BEGIN UPDATE web_read_revision SET taskOverviewRevision=taskOverviewRevision+1; END;`);
   }
  }
  const common='UPDATE web_read_revision SET revision=revision+1,taskCommonRevision=revision+1;';
  const oldAndNew=(event:string,column:string)=>[
    ...(event==='INSERT'?[]:[`SELECT old.${column} AS taskId`]),
    ...(event==='DELETE'?[]:[`SELECT new.${column} AS taskId`]),
  ].join(' UNION ');
  // Explicit UPSERT keeps the scoped fence moving under an outer INSERT OR IGNORE.
  const advanceTasks=(ids:string)=>`
    UPDATE web_read_revision SET revision=revision+1;
    INSERT INTO web_task_revision SELECT taskId,revision FROM (${ids}),web_read_revision
      WHERE taskId IS NOT NULL AND length(taskId) BETWEEN 1 AND 100 AND taskId NOT GLOB '*[^A-Za-z0-9_:-]*'
      ON CONFLICT(taskId) DO UPDATE SET revision=excluded.revision;
    UPDATE web_read_revision SET taskCommonRevision=revision
      WHERE EXISTS(SELECT 1 FROM (${ids}) WHERE taskId IS NOT NULL AND
        (length(taskId) NOT BETWEEN 1 AND 100 OR taskId GLOB '*[^A-Za-z0-9_:-]*'))
      OR (SELECT count(*)>${taskRevisionEntries} OR coalesce(sum(length(taskId)+24),0)>${taskRevisionBytes}-2
        FROM web_task_revision WHERE revision>taskCommonRevision);
    DELETE FROM web_task_revision WHERE revision<=(SELECT taskCommonRevision FROM web_read_revision);`;
  const {formal}=historyPredicates();
  const refreshLegacy=(ids:string)=>`DELETE FROM web_legacy_ids WHERE id IN (${ids});
    INSERT INTO web_legacy_ids SELECT m.id,m.threadId,m.requestId FROM conversation_messages m WHERE m.id IN (${ids}) AND m.role='assistant' AND m.text!='' AND m.id NOT GLOB 'input-outcome:*'
    AND NOT EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=m.threadId AND p.messageId=m.id)
    AND NOT EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=m.threadId AND p.replyId=m.id AND p.position IS NOT NULL);`;
  const refreshFormal=(ids:string)=>`DELETE FROM web_formal_ids WHERE id IN (${ids});INSERT INTO web_formal_ids SELECT m.id,m.threadId,m.rowid FROM conversation_messages m WHERE m.id IN (${ids}) AND ${formal};`;
  const front=(request:string)=>`SELECT id FROM conversation_messages WHERE requestId=${request} AND role='user' UNION SELECT replyId FROM conversation_inputs WHERE requestId=${request}`;
  const nodeIds=(value:string)=>`SELECT json_extract(${value},'$.messageId') UNION SELECT json_extract(${value},'$.replyMessageId')`;
  const indexNode=(value:string)=>`INSERT OR REPLACE INTO web_process_ids SELECT json_extract(${value},'$.id'),json_extract(${value},'$.threadId'),json_extract(${value},'$.messageId'),json_extract(${value},'$.replyMessageId'),
    coalesce((SELECT json_extract(a.payloadJson,'$.requestId') FROM json_each(${value},'$.sourceMessageIds') s JOIN agent_messages a ON a.id=s.value WHERE a.kind='user_input' ORDER BY cast(s.key AS INTEGER) LIMIT 1),
    (SELECT requestId FROM conversation_messages WHERE id=json_extract(${value},'$.replyMessageId'))),json_extract(${value},'$.sourceKind'),
    (SELECT rowid FROM conversation_messages WHERE id=json_extract(${value},'$.messageId')),CASE WHEN json_extract(${value},'$.replyPolicy')='explicitFinal' OR json_type(${value},'$.final')='object' OR (json_extract(${value},'$.sourceKind')='user' AND EXISTS(SELECT 1 FROM json_each(${value},'$.items') item WHERE json_extract(item.value,'$.kind')='commentary' AND json_extract(item.value,'$.phase')='final_answer')) THEN 1 ELSE 0 END;`;
  // Triggers execute in the original write transaction, including rollback.
  // Revision is a read invalidation fence, never a Run/version or stop target.
  const updateNode=`DELETE FROM web_process_workers WHERE nodeId=json_extract(new.value,'$.id');DELETE FROM web_process_ids WHERE id=json_extract(new.value,'$.id');${indexNode('new.value')}
    INSERT INTO web_process_workers SELECT DISTINCT json_extract(new.value,'$.id'),json_extract(j.value,'$.taskId') FROM json_each(new.value,'$.items') j WHERE json_extract(j.value,'$.kind')='worker';${refreshLegacy(nodeIds('new.value'))}${refreshFormal(nodeIds('new.value'))}${refreshFormal(front("(SELECT requestId FROM web_process_ids WHERE id=json_extract(new.value,'$.id'))"))}`;
  // An existing unfinished answer changes no visibility or cursor. Skip its
  // append only if neither its own rows nor its input can put it in a task.
  const nodeRequest="(SELECT requestId FROM web_process_ids WHERE id=json_extract(new.value,'$.id'))";
  const hasInteractions=!!db.prepare("SELECT 1 FROM sqlite_master WHERE name='worker_interactions'").get();
  const nodeHasTaskProjection=`EXISTS(SELECT 1 FROM conversation_messages m
      WHERE (m.id IN (${nodeIds('new.value')}) OR (m.threadId=json_extract(new.value,'$.threadId') AND m.requestId=${nodeRequest} AND m.role='user'))
      AND (m.quote IS NOT NULL OR EXISTS(SELECT 1 FROM conversation_message_tasks r WHERE r.messageId=m.id)))
    OR EXISTS(SELECT 1 FROM json_each(new.value,'$.items') i WHERE json_extract(i.value,'$.kind')!='commentary')
    ${hasInteractions?`OR EXISTS(SELECT 1 FROM worker_interactions WHERE responseUserMessageId=${nodeRequest})`:''}`;
  const nodeVersion=`UPDATE web_read_revision SET revision=revision+1,taskCommonRevision=CASE
    WHEN web_ordinary_text_append()='commentary' THEN taskCommonRevision
    WHEN web_ordinary_text_append()='final_answer' AND NOT (${nodeHasTaskProjection}) THEN taskCommonRevision
    ELSE revision+1 END;`;
  for(const event of ['INSERT','UPDATE'])execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_meta_${event.toLowerCase()} AFTER ${event} ON main.meta WHEN new.key GLOB '${processPrefix}*' BEGIN ${updateNode}
    ${event==='UPDATE'?`${refreshLegacy(nodeIds('old.value'))}${refreshFormal(nodeIds('old.value'))}${refreshFormal(front("coalesce((SELECT json_extract(a.payloadJson,'$.requestId') FROM json_each(old.value,'$.sourceMessageIds') s JOIN agent_messages a ON a.id=s.value WHERE a.kind='user_input' ORDER BY cast(s.key AS INTEGER) LIMIT 1),(SELECT requestId FROM conversation_messages WHERE id=json_extract(old.value,'$.replyMessageId')))"))}`:''}${event==='UPDATE'?nodeVersion:common} END;`);
  execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_meta_delete AFTER DELETE ON main.meta WHEN old.key GLOB '${processPrefix}*' BEGIN
    DELETE FROM web_process_workers WHERE nodeId=json_extract(old.value,'$.id');DELETE FROM web_process_ids WHERE id=json_extract(old.value,'$.id');${refreshLegacy(nodeIds('old.value'))}${refreshFormal(nodeIds('old.value'))}${refreshFormal(front("(SELECT requestId FROM conversation_messages WHERE id=json_extract(old.value,'$.replyMessageId'))"))}${common}END;`);
  // The native batch also appends to its reserved reply. Its raw text can
  // still be referenced by older messages, so fall back for possible links.
  const unchangedReplyFields=['rowid','id','threadId','requestId','role','status','quote','createdAt','audience','revokedAt','scheduleReferenceJson'];
  const plainReply=(row:string)=>`${row}.text NOT GLOB '*[[:<]*' AND ${row}.text NOT LIKE '%www.%'`;
  const hiddenPlainReply=`new.role='assistant' AND new.status='running' AND old.operationKey IS NULL AND new.operationKey IS NULL
    AND ${unchangedReplyFields.map(field=>`old.${field} IS new.${field}`).join(' AND ')}
    AND EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=new.threadId AND p.replyId=new.id AND p.position IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM web_process_ids p WHERE p.threadId=new.threadId AND p.messageId=new.id)
    AND ${plainReply('old')} AND ${plainReply('new')}`;
  for(const event of ['INSERT','UPDATE','DELETE']){
   const ref=event==='DELETE'?'old':'new';
   execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_history_${event.toLowerCase()} AFTER ${event} ON main.conversation_messages BEGIN
    ${event==='INSERT'?`UPDATE web_process_ids SET position=new.rowid WHERE messageId=new.id;`:event==='DELETE'?`UPDATE web_process_ids SET position=NULL WHERE messageId=old.id;`:''}
    ${refreshLegacy(`SELECT ${ref}.id UNION SELECT replyId FROM web_process_ids WHERE messageId=${ref}.id`)}
    ${refreshFormal(`SELECT ${ref}.id UNION SELECT replyId FROM web_process_ids WHERE messageId=${ref}.id`)}
    ${refreshFormal(front(`coalesce(${ref}.requestId,(SELECT requestId FROM web_process_ids WHERE messageId=${ref}.id))`))}
    UPDATE web_read_revision SET revision=revision+1,taskCommonRevision=${event==='UPDATE'?`CASE WHEN ${hiddenPlainReply} THEN taskCommonRevision ELSE revision+1 END`:'revision+1'}${event==='DELETE'?',favoriteVisibilityRevision=favoriteVisibilityRevision+1':event==='UPDATE'?',favoriteVisibilityRevision=favoriteVisibilityRevision+(old.revokedAt IS NOT new.revokedAt)':''};END;`);
   for(const table of ['tasks','runs']){
    const ids=oldAndNew(event,table==='tasks'?'id':'taskId');
    const historyIds=table==='tasks'&&event==='UPDATE'
     ?`SELECT taskId FROM (${ids}) WHERE NOT (old.title IS NOT new.title AND
       old.id IS new.id AND old.headVersion IS new.headVersion AND old.notes IS new.notes AND
       old.state IS new.state AND old.historyState IS new.historyState AND old.createdAt IS new.createdAt AND
       web_has_public_activity_name(old.title)=web_has_public_activity_name(new.title))`
     :ids;
    execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_dirty_${table}_${event.toLowerCase()} AFTER ${event} ON main.${table} BEGIN
     INSERT OR IGNORE INTO web_dirty_tasks SELECT taskId FROM (${ids}) WHERE taskId IS NOT NULL;
     ${table==='tasks'?advanceTasks(historyIds):common}END;`);
   }
   const messageRefs=event==='UPDATE'?['old','new']:[ref];
   const membershipIds=[oldAndNew(event,'taskId'),...messageRefs.map(row=>
    `SELECT r.taskId FROM conversation_message_tasks r JOIN conversation_messages m ON m.id=r.messageId
     WHERE r.messageId=${row}.messageId AND m.role='assistant' AND m.revokedAt IS NULL AND m.status!='cancelled'
      AND m.threadId=(SELECT value FROM meta WHERE key='mainThread')`)].join(' UNION ');
   execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_revision_task_membership_${event.toLowerCase()} AFTER ${event} ON main.conversation_message_tasks
    BEGIN ${advanceTasks(membershipIds)} END;`);
  }
  for(const table of ['conversation_inputs','task_versions','worker_interactions','conversation_attachments','media_assets','media_derivatives','operations']){
   if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))continue;
   for(const event of ['INSERT','UPDATE','DELETE'])execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_revision_${table}_${event.toLowerCase()} AFTER ${event} ON main.${table} BEGIN ${common}END;`);
  }
  for(const event of ['INSERT','DELETE']){
   const ref=event==='DELETE'?'old':'new';
   execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_favorite_membership_${event.toLowerCase()} AFTER ${event} ON main.conversation_message_tasks
    WHEN EXISTS(SELECT 1 FROM conversation_favorites f JOIN conversation_messages m ON m.id=f.messageId
      WHERE f.messageId=${ref}.messageId AND m.role='assistant' AND m.revokedAt IS NULL)
    BEGIN UPDATE web_read_revision SET favoriteVisibilityRevision=favoriteVisibilityRevision+1; END;`);
  }
  // Match the whitespace trimmed by taskName when it falls back to the current goal.
  const titleWhitespace="char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)";
  execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_task_title AFTER UPDATE OF title,headVersion ON main.tasks
   WHEN (old.title IS NOT new.title OR nullif(trim(new.title,${titleWhitespace}),'') IS NULL AND old.headVersion IS NOT new.headVersion)
   BEGIN UPDATE web_read_revision SET taskTitleRevision=taskTitleRevision+1,
    favoriteVisibilityRevision=favoriteVisibilityRevision+EXISTS(SELECT 1 FROM conversation_message_tasks r
     JOIN conversation_favorites f ON f.messageId=r.messageId JOIN conversation_messages m ON m.id=f.messageId
     WHERE r.taskId=new.id AND m.role='assistant' AND m.revokedAt IS NULL); END;`);
  for(const event of ['INSERT','UPDATE','DELETE']){
   const keys=oldAndNew(event,'key');
   execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_revision_visibility_${event.toLowerCase()} AFTER ${event} ON main.meta
     WHEN EXISTS(SELECT 1 FROM (${keys}) WHERE taskId IN ('mainThread','mainAgentId')) BEGIN ${common}END;`);
  }
  for(const table of ['agent_messages','agent_receipts'])for(const event of ['INSERT','UPDATE','DELETE']){
   const ref=event==='DELETE'?'old':'new';
   const request=table==='agent_messages'?`json_extract(${ref}.payloadJson,'$.requestId')`:`(SELECT json_extract(payloadJson,'$.requestId') FROM agent_messages WHERE id=${ref}.messageId)`;
   const message=table==='agent_messages'?`${ref}.id`:`${ref}.messageId`;
   execute(`CREATE TEMP TRIGGER IF NOT EXISTS web_front_${table}_${event.toLowerCase()} AFTER ${event} ON main.${table} BEGIN
    DELETE FROM web_active_inputs WHERE messageId=${message};INSERT INTO web_active_inputs SELECT m.id,m.seq FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.id=${message} AND m.kind='user_input' AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId') AND (r.state IN ('pending','offered','uncertain') OR r.state='received' AND ${mainInputProcessingSql()});
    ${refreshFormal(front(request))} ${common}END;`);
  }
  execute(`CREATE INDEX IF NOT EXISTS conversation_insert_order ON conversation_messages(threadId);
    CREATE INDEX IF NOT EXISTS main_input_request_identity ON agent_messages(recipientAgentId,json_extract(payloadJson,'$.requestId')) WHERE kind='user_input';
    CREATE INDEX IF NOT EXISTS confirmed_worker_message_input ON operations(actorAgentId,json_extract(detailsJson,'$.inputMessageId'))
      WHERE kind='worker_message' AND state='confirmed';
    CREATE INDEX IF NOT EXISTS schedule_receipt_turn ON operations(actorAgentId,json_extract(detailsJson,'$.threadId'),json_extract(detailsJson,'$.turnId'))
      WHERE kind IN ('schedule_create','schedule_update') AND scopeId IN ('schedules','schedule-attempts');
    CREATE INDEX IF NOT EXISTS conversation_request_identity ON conversation_messages(requestId,role);
    CREATE INDEX IF NOT EXISTS conversation_outcome_identity ON conversation_messages(threadId,requestId) WHERE id GLOB 'input-outcome:*';
    CREATE INDEX IF NOT EXISTS web_interaction_state ON worker_interactions(state);
    CREATE INDEX IF NOT EXISTS web_interaction_source ON worker_interactions(json_extract(authority,'$.sourceRequestId'),state);`);
  // Explicit bounded batches for the one-time O(total) identity reconstruction.
  // No body copies or JS process JSON parsing. Not charged as a page read.
  let last='',nodes=0,batches=0;
  for(;;){
   const keys=db.prepare("SELECT key FROM meta WHERE key>? AND key GLOB 'publicMainNode:v1:*' ORDER BY key LIMIT 250").all(last) as {key:string}[];
   if(!keys.length)break;
   execute('SAVEPOINT web_index_batch');try{
    for(const {key} of keys){
     // Bind once through a CTE; statements contain only trusted SQL identifiers.
     db.prepare(`WITH source(value) AS (SELECT value FROM meta WHERE key=?) ${indexNode('(SELECT value FROM source)')}`).run(key);
     db.prepare(`INSERT OR IGNORE INTO web_process_workers SELECT json_extract(m.value,'$.id'),json_extract(j.value,'$.taskId') FROM meta m,json_each(m.value,'$.items') j WHERE m.key=? AND json_extract(j.value,'$.kind')='worker'`).run(key);
    }
    execute('RELEASE web_index_batch');
   }catch(error){execute('ROLLBACK TO web_index_batch;RELEASE web_index_batch');throw error;}
   nodes+=keys.length;batches++;last=keys.at(-1)!.key;
  }
  execute(`DELETE FROM web_legacy_ids;${refreshLegacy('SELECT id FROM conversation_messages')}DELETE FROM web_formal_ids;INSERT INTO web_formal_ids SELECT m.id,m.threadId,m.rowid FROM conversation_messages m WHERE ${formal};DELETE FROM web_dirty_tasks;
    DELETE FROM web_active_inputs;INSERT INTO web_active_inputs SELECT m.id,m.seq FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.kind='user_input' AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId') AND (r.state IN ('pending','offered','uncertain') OR r.state='received' AND ${mainInputProcessingSql()});`);
  this.initialization={version:1,nodes,batches,ms:performance.now()-start};
  execute('RELEASE web_history_reader_initialize');
  }catch(error){execute('ROLLBACK TO web_history_reader_initialize;RELEASE web_history_reader_initialize');throw error;}
 }
 get revision(){return Number(this.db.prepare('SELECT revision FROM web_read_revision WHERE id=1').get()!.revision);}
 refreshChannelSources(){this.db.exec('UPDATE web_read_revision SET revision=revision+1,taskCommonRevision=revision+1');}
 taskRevision(taskId:string){
  return Number(this.db.prepare(`SELECT max(taskCommonRevision,coalesce((SELECT revision FROM web_task_revision WHERE taskId=?),0)) revision
    FROM web_read_revision`).get(taskId)!.revision);
 }
 taskRevisions(){
  const common=Number(this.db.prepare('SELECT taskCommonRevision FROM web_read_revision').get()!.taskCommonRevision);
  const entries=this.db.prepare('SELECT taskId,revision FROM web_task_revision WHERE revision>?').all(common);
  return {common,byTask:Object.fromEntries(entries.map(row=>[String(row.taskId),Number(row.revision)])) as Record<string,number>};
 }
 get favoriteVisibilityRevision(){return Number(this.db.prepare('SELECT favoriteVisibilityRevision FROM web_read_revision WHERE id=1').get()!.favoriteVisibilityRevision);}
 get taskTitleRevision(){return Number(this.db.prepare('SELECT taskTitleRevision FROM web_read_revision WHERE id=1').get()!.taskTitleRevision);}
 get taskOverviewRevision(){return Number(this.db.prepare('SELECT taskOverviewRevision FROM web_read_revision WHERE id=1').get()!.taskOverviewRevision);}
 searchWindow(threadId:string,upper?:number){
  const row=this.db.prepare(`SELECT min(position) first,count(*) count FROM (
    SELECT position FROM web_formal_ids WHERE threadId=? ${upper===undefined?'':'AND position<=?'} ORDER BY position DESC LIMIT 1025
  )`).get(...(upper===undefined?[threadId]:[threadId,upper]))!;
  return {first:row.first==null?undefined:Number(row.first),more:Number(row.count)===1025};
 }
 private cursor(threadId:string,anchor:string){return Buffer.from(JSON.stringify({v:1,threadId,anchor})).toString('base64url');}
 private position(threadId:string,id:string){
  const row=this.db.prepare('SELECT rowid position FROM conversation_messages WHERE threadId=? AND id=?').get(threadId,id);
  if(!row)throw Error('history_message_not_found');return Number(row.position);
 }
 private anchor(threadId:string,cursor:string){
  if(cursor.length>600)throw Error('history_cursor_invalid');
  let value;try{value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{throw Error('history_cursor_invalid');}
  if(value?.v!==1||value.threadId!==threadId||typeof value.anchor!=='string'||value.anchor.length>100)throw Error('history_cursor_invalid');
  try{return this.position(threadId,value.anchor);}catch{throw Error('history_cursor_expired');}
 }
 // Indexed identity relations let the original owner expose boundary facts.
 // A local page is never asked to infer that outside records do not exist.
 read(threadId:string,request:HistoryPageRequest={},details=false,bounds?:{lower?:number;upper?:number;forward?:boolean;refresh?:boolean;taskPublications?:Map<string,ConversationMessage>;positions?:readonly number[];taskId?:string;from?:number;to?:number;bodyCandidate?:{literal:string;ordered:string;ignoreEmphasis:boolean}}){
  const limit=request.limit??40;
  if(!Number.isSafeInteger(limit)||limit<1||limit>(bounds?.refresh?240:80))throw Error('history_limit_invalid');
  if([request.before,request.after,request.around].filter(x=>x!==undefined).length>1)throw Error('history_direction_invalid');
  let position:number|undefined,inclusive=false;
  if(request.before)position=this.anchor(threadId,request.before);
  if(request.after)position=this.anchor(threadId,request.after);
  if(request.around){
   const target=this.db.prepare(`SELECT ${displayPosition} position FROM conversation_messages m WHERE m.threadId=? AND m.id=?`).get(threadId,request.around);
   if(!target)throw Error('history_message_not_found');
   position=Number(target.position);inclusive=true;
  }
  const forward=!!(request.after||bounds?.forward);
  const direction=forward?'ASC':'DESC',comparison=forward?'>':inclusive?'<=':'<';

  // The thread-only index preserves rowid order; no timestamp sort or OFFSET.
  const clauses:string[]=[],bindings:(number|string)[]=[threadId];
  if(position!==undefined){clauses.push('AND u.position'+comparison+'?');bindings.push(position);}
  if(bounds?.lower!==undefined){clauses.push('AND u.position>=?');bindings.push(bounds.lower);}
  if(bounds?.upper!==undefined){clauses.push('AND u.position<=?');bindings.push(bounds.upper);}
  if(bounds?.from!==undefined){clauses.push('AND m.createdAt>=?');bindings.push(bounds.from);}
  if(bounds?.to!==undefined){clauses.push('AND m.createdAt<?');bindings.push(bounds.to);}
  if(bounds?.bodyCandidate){
   // Screen each possible body before loading the full message projection.
   // Entity spellings can match even when query characters are absent in the source.
   const {literal,ordered,ignoreEmphasis}=bounds.bodyCandidate;
   const mayMatch=(column:string)=>{
    bindings.push(literal,ordered,Number(ignoreEmphasis),literal);
    return `(${column} LIKE ? ESCAPE '!' OR ((${column} LIKE ? OR instr(${column},'&')>0) AND web_search_text(${column},?) LIKE ? ESCAPE '!'))`;
   };
   clauses.push(`AND (m.scheduleReferenceJson IS NOT NULL OR ${mayMatch('m.text')}
    OR EXISTS(SELECT 1 FROM web_process_ids p LEFT JOIN meta n ON n.key='${processPrefix}'||p.id
      WHERE p.threadId=m.threadId AND p.messageId=m.id AND p.sourceKind='user' AND (
        EXISTS(SELECT 1 FROM json_each(n.value,'$.items') part WHERE json_extract(part.value,'$.phase')='final_answer'
          AND ${mayMatch("json_extract(part.value,'$.text')")})
        OR EXISTS(SELECT 1 FROM conversation_messages s WHERE s.threadId=m.threadId AND s.requestId=p.requestId
          AND s.role='user' AND (s.scheduleReferenceJson IS NOT NULL OR ${mayMatch('s.text')}))))
    OR EXISTS(SELECT 1 FROM operations o WHERE o.id=m.operationKey AND o.kind='request_final'
      AND ${mayMatch("json_extract(CASE WHEN json_valid(o.detailsJson) THEN o.detailsJson END,'$.localImageAnswer')")}))`);
  }
  if(bounds?.positions){
   clauses.push('AND u.position IN (SELECT value FROM json_each(?))');
   bindings.push(JSON.stringify(bounds.positions));
  }
  const units=bounds?.taskId===undefined?'web_formal_ids u':`(
    SELECT DISTINCT ${displayPosition} position
    FROM conversation_message_tasks r JOIN conversation_messages m ON m.id=r.messageId
    WHERE r.taskId=? AND m.threadId=? AND m.revokedAt IS NULL AND m.status!='cancelled'
  ) candidates CROSS JOIN web_formal_ids u INDEXED BY web_formal_order ON u.position=candidates.position`;
  if(bounds?.taskId!==undefined)bindings.unshift(bounds.taskId,threadId);
  const sql=`SELECT u.id,u.position,m.requestId FROM ${units} JOIN conversation_messages m ON m.id=u.id WHERE u.threadId=? ${clauses.join(' ')} ORDER BY u.position ${direction} LIMIT ?`;
  bindings.push(limit+1);
  const found=this.db.prepare(sql).all(...bindings) as {id:string;position:number;requestId:string|null}[];
  const more=found.length>limit,selected=found.slice(0,limit);if(!forward)selected.reverse();
  const selectedIds=selected.map(row=>row.id),nodeRows=selectedIds.length?this.db.prepare(`SELECT * FROM web_process_ids WHERE threadId=? AND messageId IN (${marks(selectedIds)})`).all(threadId,...selectedIds) as Identity[]:[];
  const nodeIds=nodeRows.map(row=>row.id);
  const nodes:ProcessNode[]=[];
  for(let offset=0;offset<nodeIds.length;offset+=PROCESS_HEADER_BATCH_LIMIT){
   nodes.push(...this.processes.headers(nodeIds.slice(offset,offset+PROCESS_HEADER_BATCH_LIMIT),details));
  }
  const requests=[...new Set([...selected.flatMap(row=>row.requestId?[row.requestId]:[]),...nodeRows.flatMap(row=>row.requestId?[row.requestId]:[])])];
  const boundary:ConversationBoundary={visibleIds:new Set(selectedIds),requestsWithNodes:new Set(),outcomes:new Set(),legacyReplies:new Set(),nodeRequests:new Map(nodeRows.flatMap(n=>n.requestId?[[n.id,n.requestId] as const]:[])),continuedNodes:new Set()};
  const requestsWithNodes=boundary.requestsWithNodes as Set<string>,outcomes=boundary.outcomes as Set<string>,legacyReplies=boundary.legacyReplies as Set<string>,continuedNodes=boundary.continuedNodes as Set<string>;
  const related=new Set(selectedIds);
  if(requests.length){
   const facts=this.db.prepare(`SELECT i.requestId,i.replyId,
    (SELECT messageId FROM web_process_ids WHERE threadId=i.threadId AND requestId=i.requestId AND sourceKind='user' AND position IS NOT NULL ORDER BY position LIMIT 1) firstProcess,
    (SELECT id FROM conversation_messages WHERE threadId=i.threadId AND requestId=i.requestId AND role='user' ORDER BY rowid DESC LIMIT 1) userId,
    EXISTS(SELECT 1 FROM conversation_messages m WHERE m.threadId=i.threadId AND m.requestId=i.requestId AND m.id GLOB 'input-outcome:*') hasOutcome,
    (EXISTS(SELECT 1 FROM web_legacy_ids l WHERE l.threadId=i.threadId AND l.requestId=i.requestId) AND NOT EXISTS(SELECT 1 FROM conversation_messages o WHERE o.threadId=i.threadId AND o.requestId=i.requestId AND o.id GLOB 'input-outcome:*')) hasLegacy
    FROM conversation_inputs i WHERE i.threadId=? AND i.requestId IN (${marks(requests)})`).all(threadId,...requests);
   for(const fact of facts){const id=String(fact.requestId);if(fact.firstProcess){requestsWithNodes.add(id);}if(fact.hasOutcome)outcomes.add(id);if(fact.hasLegacy)legacyReplies.add(id);if(fact.replyId)related.add(String(fact.replyId));if(fact.userId)related.add(String(fact.userId));}
  }
  // Full projection marks a continuation only after an existing user process
  // has shown that request's source. A worker alone never establishes it.
  for(const node of nodeRows)if(node.requestId&&node.position!==null&&this.db.prepare("SELECT 1 FROM web_process_ids WHERE threadId=? AND requestId=? AND sourceKind='user' AND position IS NOT NULL AND position<? LIMIT 1").get(threadId,node.requestId,node.position))continuedNodes.add(node.id);
  const replies=[...new Set(nodeRows.flatMap(node=>node.replyId?[node.replyId]:[]))];
  for(const reply of replies)related.add(reply);
  // A refresh can fan out to more exact identities than the individual readers accept.
  // Partition by rowid so concatenating batches preserves the original history order.
  const relatedIds=related.size<=HISTORY_ID_BATCH_LIMIT?[...related]:this.db.prepare(`SELECT m.id
   FROM json_each(?) wanted CROSS JOIN conversation_messages m ON m.id=wanted.value
   WHERE m.threadId=? ORDER BY m.rowid`).all(JSON.stringify([...related]),threadId).map(row=>String(row.id));
  const history:ConversationMessage[]=[],inbox:QueuedInput[]=[];
  for(let offset=0;offset<relatedIds.length;offset+=HISTORY_ID_BATCH_LIMIT){
   history.push(...this.history.byIds(threadId,relatedIds.slice(offset,offset+HISTORY_ID_BATCH_LIMIT)));
  }
  for(let offset=0;offset<requests.length;offset+=INPUT_ID_BATCH_LIMIT){
   inbox.push(...this.inputs.byRequestIds(requests.slice(offset,offset+INPUT_ID_BATCH_LIMIT)));
  }
  if(requests.length>INPUT_ID_BATCH_LIMIT)inbox.sort((a,b)=>a.seq-b.seq);
  // Resolve the committed owner before choosing any node's body. Revocation
  // changes link visibility, but does not restore a transferred native body.
  const transferredNodes=new Set<string>();
  const localImageAnswers=new Map<string,string>();
  const publications=bounds?.taskPublications??new Map<string,ConversationMessage>();
  const published=new Map(history.flatMap(reply=>reply.operationKey==='request-final:'+reply.id&&
   reply.role==='assistant'&&reply.audience==='user'&&reply.status==='completed'?[[reply.operationKey,reply] as const]:[]));
  if(published.size){
   const owners=new Map(nodes.map(node=>[node.id,node]));
   const receipts=this.db.prepare(`
    SELECT o.id,o.operationId,
     json_extract(CASE WHEN json_valid(o.detailsJson) THEN o.detailsJson END,'$.requestId') requestId,
     json_extract(CASE WHEN json_valid(o.detailsJson) THEN o.detailsJson END,'$.turnId') turnId,
     json_extract(CASE WHEN json_valid(o.detailsJson) THEN o.detailsJson END,'$.localImageAnswer') localImageAnswer,
     json_extract(CASE WHEN json_valid(o.responseJson) THEN o.responseJson END,'$.messageId') replyId
    FROM json_each(?) k CROSS JOIN operations o ON o.id=k.value
    WHERE o.actorAgentId='host' AND o.scopeId='user-messages' AND o.kind='request_final' AND o.state='confirmed'
   `).all(JSON.stringify([...published.keys()]));
   for(const receipt of receipts){
    const node=typeof receipt.operationId==='string'?owners.get(receipt.operationId):undefined;
    const reply=typeof receipt.id==='string'?published.get(receipt.id):undefined;
    if(!reply?.requestId||receipt.requestId!==reply.requestId||receipt.replyId!==reply.id||typeof receipt.turnId!=='string')continue;
    if(reply.revokedAt==null&&boundary.visibleIds.has(reply.id)&&typeof receipt.localImageAnswer==='string'&&receipt.localImageAnswer)
     localImageAnswers.set(reply.id,receipt.localImageAnswer);
    if(node?.sourceKind!=='user'||node.replyMessageId!==reply.id||boundary.nodeRequests.get(node.id)!==reply.requestId||
       !node.turnIds.includes(receipt.turnId))continue;
    transferredNodes.add(node.id);
    if(reply.revokedAt==null)publications.set(node.messageId,reply);
   }
  }
  const display=projectConversation(history,nodes,inbox,{...boundary,transferredNodes});
  if(localImageAnswers.size)for(const message of display.messages){
   const text=localImageAnswers.get(message.id);
   if(text)message.finalAnswers=[
    {id:message.id,text:message.text,revision:1,completed:true},
    {id:message.id+':generated-images',text,revision:1,completed:true},
   ];
  }
  if(!bounds?.taskPublications&&publications.size)display.messages=display.messages.map(message=>{
   const reply=publications.get(message.id);
   return reply&&isLinkTransferCandidate(message)?{...message,sources:remainingMessageLinks(message,reply)}:message;
  });
  const sources=this.channels?.readMessageSources(inbox.filter(item=>item.source==='channel_plugin').map(item=>item.input.requestId),false);
  const scheduled=this.scheduleSources(threadId,nodes);
  if(sources?.size||scheduled.size)display.messages=display.messages.map(message=>{
   const scheduledSource=message.process?.sourceKind==='scheduled'&&message.process.sourceMessageIds.length===1
    ?scheduled.get(message.process.sourceMessageIds[0]!):undefined;
   if(scheduledSource)message={...message,scheduledSource};
   const channelSource=message.role==='user'&&message.requestId?sources?.get(message.requestId):undefined;
   if(channelSource)return {...message,channelSource};
   return message;
  });
  const first=selected[0],last=selected.at(-1);
  return {protocol:3 as const,threadId,revision:this.revision,...display,units:selectedIds,
   ...(bounds?{scanned:{first:first?.position,last:last?.position,more}}:{}),
   before:first&&(request.after||more)?this.cursor(threadId,first.id):null,
   after:last&&(request.before||inclusive||request.after&&more)?this.cursor(threadId,last.id):null};
 }
 favoriteCandidates(threadId:string,selector:{ids:readonly string[]}|FavoritePageQuery){
  if('ids'in selector)return this.db.prepare(`SELECT m.id messageId,${displayPosition} position, m.role,m.revokedAt,f.messageId IS NOT NULL favorite
    FROM json_each(?) wanted CROSS JOIN conversation_messages m ON m.id=wanted.value
    LEFT JOIN conversation_favorites f ON f.messageId=m.id WHERE m.threadId=?`).all(JSON.stringify(selector.ids),threadId) as FavoriteCandidate[];
  const backwards=selector.before!==undefined,cursor=selector.before??selector.after;
  const direction=backwards?'DESC':'ASC';
  return this.db.prepare(`WITH favorites AS (
    SELECT m.id messageId,${displayPosition} position,m.role,m.revokedAt,1 favorite
    FROM conversation_favorites f CROSS JOIN conversation_messages m ON m.id=f.messageId WHERE m.threadId=?
   ) SELECT * FROM favorites ${cursor?`WHERE (position,role='assistant',messageId)${backwards?'<':'>'}(?,?,?)`:''}
   ORDER BY position ${direction},role='assistant' ${direction},messageId ${direction} LIMIT 41`).all(threadId,...(cursor?[cursor.position,Number(cursor.role==='assistant'),cursor.messageId]:[])) as FavoriteCandidate[];
 }
 favoriteProjection(threadId:string,candidates:readonly FavoriteCandidate[]){
  const positions=[...new Set(candidates.map(row=>row.position))];
  if(!positions.length)return [];
  const {messages}=this.read(threadId,{limit:positions.length},false,{positions});
  const sources=[...new Set(messages.flatMap(message=>message.sourceMessageId?[message.sourceMessageId]:[]))];
  if(!sources.length)return messages;
  const readable=new Set(this.db.prepare(`SELECT m.id FROM json_each(?) wanted CROSS JOIN conversation_messages m ON m.id=wanted.value
    WHERE m.threadId=? AND m.revokedAt IS NULL`).all(JSON.stringify(sources),threadId).map(row=>String(row.id)));
  return messages.map(message=>{
   if(!message.sourceMessageId||readable.has(message.sourceMessageId))return message;
   const {sourceMessageId,sourceLabel,source,...visible}=message;
   return visible;
  });
 }
 private scheduleSources(threadId:string,nodes:readonly ProcessNode[]){
  const sources=new Map<string,NonNullable<DisplayMessage['scheduledSource']>>();
  const ids=[...new Set(nodes.flatMap(node=>node.sourceKind==='scheduled'&&node.sourceMessageIds.length===1?node.sourceMessageIds:[]))];
  if(!ids.length||!this.canReadScheduleSource)return sources;
  const rows=this.db.prepare(`SELECT m.id,m.payloadJson FROM agent_messages m JOIN operations o ON o.id=m.operationKey
    WHERE m.id IN (${marks(ids)}) AND m.kind='scheduled_message' AND m.senderAgentId='host'
    AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
    AND o.actorAgentId='host' AND o.scopeId='scheduled-deliveries' AND o.kind='schedule_delivery' AND o.state='confirmed'
    AND json_extract(CASE WHEN json_valid(o.responseJson) THEN o.responseJson END,'$.messageId')=m.id`).all(...ids);
  for(const row of rows){
   let payload:{threadId?:unknown;text?:unknown;title?:unknown;scheduleId?:unknown;sourceRef?:unknown}|null;
   try{payload=JSON.parse(String(row.payloadJson));}catch{continue;}
   if(payload?.threadId!==threadId||typeof payload.sourceRef!=='string'||!this.canReadScheduleSource(payload.sourceRef))continue;
   const {scheduleId,text,title}=payload;
   sources.set(String(row.id),{title:scheduleTitle(typeof text==='string'?text:'',title),...(isScheduleId(scheduleId)?{scheduleId}:{})});
  }
  return sources;
 }
 workerTargets(){
  const rows=this.db.prepare('SELECT DISTINCT w.nodeId,w.taskId FROM web_dirty_tasks d CROSS JOIN web_process_workers w ON w.taskId=d.taskId').all() as {nodeId:string;taskId:string}[];
  this.db.exec('DELETE FROM web_dirty_tasks');return rows;
 }
 queuePage(after=0,tolerateMissing=false){
  const page=this.inputs.activePage(after,tolerateMissing);return {items:this.projectQueue(page.items),after:page.after};
 }
 dispatchQueue(cursor:string|undefined,readEpoch:string,sources?:'all'|'business'){
  if(sources){
   const business=sources==='business',page=this.inputs.dispatchPage(cursor,readEpoch,sources);
   const users=page.items.filter(item=>item.origin==='user').filter(item=>!item.unavailable);
   const visible=new Map(this.projectQueue(users,business).map(item=>[item.messageId,item]));
   const workers=page.items.filter(item=>item.origin==='worker');
   const taskIds=[...new Set(workers.flatMap(item=>item.taskId?[item.taskId]:[]))];
   const interactionIds=[...new Set(workers.flatMap(item=>item.kind==='interaction_required'&&item.payload&&typeof item.payload==='object'&&typeof (item.payload as {interactionId?:unknown}).interactionId==='string'?[(item.payload as {interactionId:string}).interactionId]:[]))];
   let titles=new Map<string,string>(),interactions=new Map<string,{kind:string;runId:string}>();
   try{if(taskIds.length)titles=new Map((this.db.prepare(`SELECT id,title FROM tasks WHERE id IN (${marks(taskIds)})`).all(...taskIds) as {id:string;title:string}[]).map(row=>[row.id,row.title]));}catch{/* Missing metadata must not block the queue. */}
   try{if(interactionIds.length)interactions=new Map((this.db.prepare(`SELECT id,kind,runId FROM worker_interactions WHERE id IN (${marks(interactionIds)})`).all(...interactionIds) as {id:string;kind:string;runId:string}[]).map(row=>[row.id,row]));}catch{/* Fall back to a generic interaction. */}
   return {...page,items:page.items.flatMap<import('./recursive-main-inputs.js').MainDispatchInput&{user?:import('./web-history.js').ConversationMessage;statusText:string}>(item=>{
    if(item.origin!=='user'){
     const statusText=item.state==='queued'?'等待 Homer 处理':item.state==='processing'?(business&&item.receiptState==='offered'?'已领取，正在送交':'Homer处理中'):'接收状态待核对';
     if(item.origin==='scheduled')return [{...item,payload:null,text:'定时消息 · '+statusText,statusText}];
     const payload=item.payload&&typeof item.payload==='object'?item.payload as {interactionId?:unknown}:{};
     const interaction=typeof payload.interactionId==='string'?interactions.get(payload.interactionId):undefined;
     const kind=item.kind==='interaction_required'?(interaction?.runId===item.runId?(interaction.kind==='question'?'提问':interaction.kind==='authorization'?'操作或授权请求':'交互请求'):'交互请求'):item.kind==='worker_reply'?'执行信息已返回':item.kind==='task_archived'?'事项归档通知':'协作消息';
     const title=item.taskId?titles.get(item.taskId)?.replace(/\s+/g,' ').trim():undefined;
     if(business&&item.kind==='archive_request')return [{...item,payload:null,text:'归档〈'+(title||'事项名称暂不可用')+'〉',statusText}];
     return [{...item,payload:null,text:[kind,statusText,title?'事项：'+title:'事项标题暂不可用'].join(' · '),statusText}];
    }
    const projected=visible.get(item.messageId);
    return projected?[{...item,...projected}]:business?[{...item,input:{requestId:item.input.requestId,text:''},movable:false,editable:false,statusText:'消息内容暂不可用'}]:[];
   })};
  }
  const page=this.inputs.dispatchPage(cursor,readEpoch),visible=new Map(this.projectQueue(page.items).map(item=>[item.messageId,item]));
  return {...page,items:page.items.flatMap(item=>{const projected=visible.get(item.messageId);return projected?[{...item,...projected}]:[];})};
 }
 private projectQueue(items:import('./recursive-main-inputs.js').QueuedInput[],business=false){
  const requests=items.map(item=>item.input.requestId),users=[...this.history.inputs(String(this.db.prepare("SELECT value FROM meta WHERE key='mainThread'").get()!.value),requests,true).values()];
  const requestsWithNodes=new Set<string>(),legacyReplies=new Set<string>();
  for(const requestId of business?[]:requests){
   const thread=users.find(user=>user.requestId===requestId)?.threadId;if(!thread)continue;
   if(this.db.prepare("SELECT 1 FROM web_process_ids WHERE threadId=? AND requestId=? AND sourceKind='user' AND position IS NOT NULL LIMIT 1").get(thread,requestId))requestsWithNodes.add(requestId);
   if(this.db.prepare(`SELECT 1 FROM web_legacy_ids WHERE threadId=? AND requestId=? AND NOT EXISTS(SELECT 1 FROM conversation_messages o WHERE o.threadId=? AND o.requestId=? AND o.id GLOB 'input-outcome:*') LIMIT 1`).get(thread,requestId,thread,requestId))legacyReplies.add(requestId);
  }
  const view=projectConversation(users,[],items,{visibleIds:new Set(),requestsWithNodes,legacyReplies,outcomes:new Set(),nodeRequests:new Map(),continuedNodes:new Set()});
  return view.queue;
 }
 process(id:string,threadId:string):ProcessNode{
  const node=this.processes.exact(id);if(!node||node.threadId!==threadId)throw Error('history_process_not_found');return node;
 }
}
export type HistoryPage=ReturnType<WebHistoryPages['read']>&{taskRevision?:number;taskTitleRevision?:number;scope?:{taskId:string;range:string;tail:string};artifacts?:import('./web-contract.js').WebArtifact[];inactiveInteractions?:import('./web-contract.js').InactiveInteraction[];inactiveMore?:boolean};
