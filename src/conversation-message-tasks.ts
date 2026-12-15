import type {DatabaseSync} from 'node:sqlite';

export const CONVERSATION_MESSAGE_TASKS_SCHEMA = `
 CREATE TABLE IF NOT EXISTS conversation_message_tasks(
   taskId TEXT NOT NULL,
   messageId TEXT NOT NULL REFERENCES conversation_messages(id) ON DELETE CASCADE,
   deliveryTaskVersion INTEGER,
   PRIMARY KEY(taskId,messageId)
 );
 CREATE INDEX IF NOT EXISTS conversation_message_tasks_message ON conversation_message_tasks(messageId);
 CREATE UNIQUE INDEX IF NOT EXISTS conversation_message_tasks_delivery ON conversation_message_tasks(messageId)
   WHERE deliveryTaskVersion IS NOT NULL;
`;

export function migrateConversationMessageTasks(db: DatabaseSync) {
 const columns = db.prepare('PRAGMA table_info(conversation_messages)').all().map(row=>row.name);
 if (!columns.length) return;
 if (db.prepare('SELECT 1 FROM conversation_messages WHERE taskId IS NULL AND taskVersion IS NOT NULL LIMIT 1').get())
  throw Error('conversation_delivery_scope_unconfirmed');
 db.exec(CONVERSATION_MESSAGE_TASKS_SCHEMA);
 db.exec(`
   INSERT INTO conversation_message_tasks(taskId,messageId,deliveryTaskVersion)
   SELECT taskId,id,taskVersion
   FROM conversation_messages WHERE taskId IS NOT NULL;
   DROP INDEX IF EXISTS conversation_task_message;
   ALTER TABLE conversation_messages DROP COLUMN taskId;
   ALTER TABLE conversation_messages DROP COLUMN taskVersion;
 `);
 backfillConversationTaskRoots(db);
}

export function backfillConversationTaskRoots(db: DatabaseSync, repair=false) {
 const targetFilter=repair?'WHERE (taskId,messageId) IN (SELECT taskId,messageId FROM temp.question_membership_repair)':'';
 // Recover only historical quote targets whose original reference or
 // delivery range was already fixed when the new message was accepted.
 const acceptedReferences=`
   WITH users AS MATERIALIZED (
     SELECT m.id,m.rowid AS position,m.threadId,m.requestId,i.replyId,
       CASE WHEN json_valid(m.quote) THEN m.quote END AS refs
     FROM conversation_messages m JOIN conversation_inputs i ON i.requestId=m.requestId AND i.threadId=m.threadId
     WHERE m.role='user' AND m.audience='user' AND m.revokedAt IS NULL AND m.status!='cancelled'
   ), quoted AS (
     SELECT u.id,u.threadId,u.requestId,u.replyId,q.id AS messageId FROM users u CROSS JOIN conversation_messages q
       ON q.id=json_extract(u.refs,'$.quote.messageId') AND q.threadId=u.threadId AND q.rowid<u.position AND q.audience='user' AND q.revokedAt IS NULL AND q.status!='cancelled'
     UNION
     SELECT u.id,u.threadId,u.requestId,u.replyId,q.id FROM users u CROSS JOIN conversation_messages q
       ON q.id=json_extract(u.refs,'$.messageId') AND q.threadId=u.threadId AND q.rowid<u.position AND q.audience='user' AND q.revokedAt IS NULL AND q.status!='cancelled'
     UNION
     SELECT u.id,u.threadId,u.requestId,u.replyId,q.id FROM users u CROSS JOIN
       json_each(CASE WHEN json_type(u.refs)='array' THEN u.refs ELSE json_extract(u.refs,'$.quotes') END) refs
     CROSS JOIN conversation_messages q ON q.id=json_extract(refs.value,'$.messageId') AND q.threadId=u.threadId AND q.rowid<u.position AND q.audience='user' AND q.revokedAt IS NULL AND q.status!='cancelled'
   ), selected AS (
     SELECT u.id,t.id AS taskId FROM users u JOIN tasks t ON t.id=json_extract(u.refs,'$.taskReference.taskId')
     WHERE json_type(u.refs,'$.taskReferences') IS NULL
     UNION ALL
     SELECT u.id,t.id FROM users u CROSS JOIN json_each(u.refs,'$.taskReferences') ref
     JOIN tasks t ON t.id=json_extract(ref.value,'$.taskId') WHERE ref.type='object'
   ), explicit AS (
     SELECT s.taskId,u.id,u.threadId,u.requestId,u.replyId FROM users u JOIN selected s ON s.id=u.id
     UNION
     SELECT s.taskId,q.id,q.threadId,q.requestId,q.replyId FROM quoted q JOIN selected s ON s.id=q.messageId
     UNION
     SELECT d.taskId,q.id,q.threadId,q.requestId,q.replyId FROM quoted q
     JOIN conversation_message_tasks d ON d.messageId=q.messageId AND d.deliveryTaskVersion IS NOT NULL
     JOIN conversation_messages m ON m.id=q.messageId AND m.audience='user' AND m.role='assistant' AND m.status='completed'
     JOIN operations o ON o.id=m.operationKey AND o.state='confirmed'
       AND json_extract(o.responseJson,'$.messageId')=m.id
   )`;
 db.exec(`
   ${acceptedReferences}, sources(taskId,requestId) AS (
     SELECT taskId,sourceRequestId FROM task_versions
     UNION SELECT taskId,json_extract(authorityJson,'$.sourceRequestId') FROM task_versions
     UNION SELECT v.taskId,j.value FROM task_versions v,json_each(v.authorityJson,'$.sourceRequestIds') j
     UNION SELECT taskId,sourceRequestId FROM runs
   ), roots(taskId,messageId) AS (
     SELECT taskId,id FROM explicit
     UNION ALL
     SELECT s.taskId,m.id FROM sources s
     JOIN conversation_inputs i ON i.requestId=s.requestId
     JOIN conversation_messages m ON m.requestId=i.requestId AND m.threadId=i.threadId
       AND m.role='user' AND m.audience='user' AND m.revokedAt IS NULL AND m.status!='cancelled'
     WHERE i.threadId=(SELECT value FROM meta WHERE key='mainThread')
     UNION ALL
     SELECT e.taskId,m.id FROM explicit e JOIN conversation_messages m ON m.id IN (e.replyId,'input-outcome:'||e.replyId)
       AND m.threadId=e.threadId AND m.requestId=e.requestId AND m.role='assistant'
       AND m.status IN ('completed','failed','interrupted')
     UNION ALL
     SELECT e.taskId,m.id FROM explicit e JOIN meta n ON n.key GLOB 'publicMainNode:v1:*'
       AND json_extract(n.value,'$.threadId')=e.threadId AND json_extract(n.value,'$.replyMessageId')=e.replyId
       AND json_extract(n.value,'$.sourceKind')='user' AND json_extract(n.value,'$.state')='worked'
     JOIN conversation_messages m ON m.id=json_extract(n.value,'$.messageId') AND m.threadId=e.threadId AND m.role='assistant'
   )
   INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
   SELECT taskId,messageId FROM roots ${targetFilter};
 `);
 recordConfirmedUserTaskRelations(db,undefined,repair);
}

// Cleanup follows historical edges even after revocation. Refill needs evidence that is still visible.
export function taskMembershipEdges(historical=false) {
 const visible=(alias:string)=>historical?'':`AND ${alias}.audience='user' AND ${alias}.revokedAt IS NULL AND ${alias}.status!='cancelled'`;
 return `
 users AS MATERIALIZED (
   SELECT u.id,u.rowid position,c.threadId,c.requestId,c.replyId,
     CASE WHEN json_valid(u.quote) THEN u.quote END refs
   FROM conversation_inputs c JOIN conversation_messages u ON u.threadId=c.threadId
     AND u.requestId=c.requestId AND u.role='user' AND u.audience='user'
     ${visible('u')}
 ),
 nodes AS MATERIALIZED (
   SELECT json_extract(value,'$.replyMessageId') replyId,json_extract(value,'$.messageId') messageId,
     json_extract(value,'$.threadId') threadId
   FROM meta WHERE key GLOB 'publicMainNode:v1:*'
     AND json_extract(value,'$.sourceKind')='user' AND json_extract(value,'$.state')='worked'
 ),
 quotes AS (
   SELECT u.id,u.threadId,u.position,json_extract(u.refs,'$.quote.messageId') original FROM users u
   UNION SELECT u.id,u.threadId,u.position,json_extract(u.refs,'$.messageId') FROM users u
   UNION SELECT u.id,u.threadId,u.position,json_extract(q.value,'$.messageId')
   FROM users u,json_each(CASE WHEN json_type(u.refs)='array' THEN u.refs ELSE json_extract(u.refs,'$.quotes') END) q
 ),
 edges(original,derived) AS MATERIALIZED (
   SELECT q.original,q.id FROM quotes q CROSS JOIN conversation_messages m ON m.id=q.original
     AND m.threadId=q.threadId AND m.rowid<q.position ${visible('m')}
   UNION SELECT n.messageId,q.id FROM quotes q JOIN nodes n ON n.replyId=q.original AND n.threadId=q.threadId
     JOIN conversation_messages m ON m.id=n.messageId AND m.threadId=q.threadId
       AND m.rowid<q.position ${visible('m')}
   UNION SELECT u.id,m.id FROM users u JOIN conversation_messages m ON m.threadId=u.threadId
     AND m.requestId=u.requestId AND m.role='assistant' AND m.id IN (u.replyId,'input-outcome:'||u.replyId) ${visible('m')}
   UNION SELECT u.id,m.id FROM users u JOIN nodes n ON n.replyId=u.replyId AND n.threadId=u.threadId
     JOIN conversation_messages m ON m.id=n.messageId AND m.threadId=u.threadId AND m.role='assistant' ${visible('m')}
 )`;
}

export function refillQuestionMembershipEdges(db:DatabaseSync) {
 db.exec(`WITH RECURSIVE ${taskMembershipEdges()},
  repairEdges(taskId,original,derived) AS MATERIALIZED (
   SELECT t.taskId,e.original,e.derived FROM temp.question_membership_repair t JOIN edges e ON e.derived=t.messageId
  ),
  membership(taskId,messageId) AS (
   SELECT e.taskId,e.derived FROM repairEdges e
   JOIN conversation_message_tasks r ON r.taskId=e.taskId AND r.messageId=e.original
   UNION
   SELECT m.taskId,e.derived FROM membership m JOIN repairEdges e ON e.taskId=m.taskId AND e.original=m.messageId
  )
  INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) SELECT taskId,messageId FROM membership`);
}

export function recordConversationDelivery(db: DatabaseSync, messageId: string, taskId: string|null, version: number|null) {
 if (taskId === null) return;
 db.prepare(`INSERT INTO conversation_message_tasks(taskId,messageId,deliveryTaskVersion) VALUES(?,?,?)
   ON CONFLICT(taskId,messageId) DO UPDATE SET deliveryTaskVersion=coalesce(excluded.deliveryTaskVersion,deliveryTaskVersion)`).run(taskId,messageId,version);
}

export function replaceConversationReferences(db: DatabaseSync, messageId: string, references: readonly {taskId:string}[]|undefined, originals: readonly string[]) {
 db.prepare('DELETE FROM conversation_message_tasks WHERE messageId=? AND deliveryTaskVersion IS NULL').run(messageId);
 const add = db.prepare('INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,?)');
 for (const {taskId} of references??[]) add.run(taskId,messageId);
 if (originals.length) db.prepare(`INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
   SELECT r.taskId,? FROM json_each(?) quoted JOIN conversation_message_tasks r ON r.messageId=quoted.value`)
  .run(messageId,JSON.stringify(originals));
}

export function inheritRequestTaskRelations(db: DatabaseSync, messageId: string, threadId: string, requestId: string) {
 db.prepare(`INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
   SELECT r.taskId,? FROM conversation_inputs i
   JOIN conversation_messages u ON u.requestId=i.requestId AND u.threadId=i.threadId
     AND u.role='user' AND u.audience='user' AND u.revokedAt IS NULL AND u.status!='cancelled'
   JOIN conversation_message_tasks r ON r.messageId=u.id
   WHERE i.threadId=? AND i.requestId=?`).run(messageId,threadId,requestId);
}

export function recordConfirmedUserTaskRelations(db: DatabaseSync, operationId?: string, repair=false) {
 const filter = operationId ? 'AND o.id=?' : '';
 db.prepare(`WITH confirmed AS MATERIALIZED (
   SELECT t.id AS taskId,u.id AS userId,c.threadId,c.requestId,c.replyId,input.id AS inputId,
     CASE WHEN o.kind='worker_steer' THEN coalesce(json_extract(o.detailsJson,'$.mainTurnId'),json_extract(o.detailsJson,'$.turnId'))
       ELSE json_extract(o.detailsJson,'$.turnId') END AS turnId,
     json_extract(o.detailsJson,'$.mainProcessId') AS processId
   FROM operations o
   JOIN agent_messages input ON input.id=json_extract(o.detailsJson,'$.inputMessageId')
     AND input.kind='user_input' AND input.recipientAgentId=o.actorAgentId
     AND input.senderAgentId='user:'||o.actorAgentId
   JOIN conversation_inputs c ON c.requestId=json_extract(input.payloadJson,'$.requestId')
     AND c.requestId=json_extract(o.detailsJson,'$.sourceRequestId')
     AND c.threadId=(SELECT value FROM meta WHERE key='mainThread')
     AND (o.kind='worker_steer' AND (json_extract(o.detailsJson,'$.mainThreadId') IS NULL OR c.threadId=json_extract(o.detailsJson,'$.mainThreadId'))
       OR o.kind!='worker_steer' AND c.threadId=json_extract(o.detailsJson,'$.threadId'))
   JOIN operations accepted ON accepted.id=input.operationKey AND accepted.kind='user_accept'
     AND accepted.state='confirmed' AND accepted.actorAgentId=input.senderAgentId AND accepted.scopeId=c.requestId
     AND json_extract(accepted.responseJson,'$.messageId')=input.id AND json_extract(accepted.responseJson,'$.replyId')=c.replyId
   JOIN conversation_messages u ON u.requestId=c.requestId AND u.threadId=c.threadId
     AND u.role='user' AND u.audience='user' AND u.revokedAt IS NULL AND u.status!='cancelled'
   JOIN tasks t ON t.id=json_extract(o.responseJson,'$.taskId')
   WHERE o.actorAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
     AND o.state='confirmed' AND (o.kind IN ('task_create','worker_open','worker_steer')
       OR o.kind='worker_message' AND json_extract(o.responseJson,'$.state')='queued')
     ${filter}
 ), owners AS MATERIALIZED (
   SELECT c.taskId,c.replyId,c.threadId,h.id AS messageId,json_extract(n.value,'$.id') AS nodeId,
     (json_extract(n.value,'$.replyPolicy')='explicitFinal' OR json_type(n.value,'$.final')='object'
       OR EXISTS(SELECT 1 FROM json_each(n.value,'$.items') item
         WHERE json_extract(item.value,'$.kind')='commentary' AND json_extract(item.value,'$.phase')='final_answer')) AS hidesReply
   FROM confirmed c
   JOIN meta n ON n.key GLOB 'publicMainNode:v1:*'
     AND (c.processId IS NULL OR n.key='publicMainNode:v1:'||c.processId)
     AND json_extract(n.value,'$.threadId')=c.threadId
     AND json_extract(n.value,'$.sourceKind')='user'
     AND json_extract(n.value,'$.replyMessageId')=c.replyId
   JOIN conversation_messages h ON h.id=json_extract(n.value,'$.messageId')
     AND h.threadId=c.threadId AND h.role='assistant'
   WHERE EXISTS(SELECT 1 FROM json_each(n.value,'$.sourceMessageIds') WHERE value=c.inputId)
     AND EXISTS(SELECT 1 FROM json_each(n.value,'$.turnIds') WHERE value=c.turnId)
 ), roots(taskId,messageId) AS (
 SELECT taskId,userId FROM confirmed
 UNION SELECT taskId,messageId FROM owners
 UNION SELECT c.taskId,m.id FROM confirmed c
   JOIN conversation_messages m ON m.id IN (c.replyId,'input-outcome:'||c.replyId) AND m.threadId=c.threadId
     AND m.requestId=c.requestId AND m.role='assistant' AND m.audience='user' AND m.revokedAt IS NULL
     AND m.status IN ('completed','failed','interrupted') AND m.operationKey IS NULL
     AND (m.id!=c.replyId OR NOT EXISTS(SELECT 1 FROM conversation_messages outcome
        WHERE outcome.id='input-outcome:'||c.replyId AND outcome.threadId=c.threadId AND outcome.requestId=c.requestId
          AND outcome.role='assistant' AND outcome.audience='user' AND outcome.revokedAt IS NULL))
     AND (m.id!=c.replyId OR NOT EXISTS(SELECT 1 FROM owners p WHERE p.taskId=c.taskId AND p.threadId=c.threadId
        AND p.replyId=c.replyId AND p.hidesReply))
 UNION SELECT p.taskId,m.id FROM owners p
   JOIN conversation_messages m ON m.id=p.replyId AND m.threadId=p.threadId AND m.role='assistant'
   JOIN operations o ON o.id=m.operationKey AND o.operationId=p.nodeId AND o.kind='request_final'
     AND o.actorAgentId='host' AND o.scopeId='user-messages' AND o.state='confirmed'
     AND json_extract(o.responseJson,'$.messageId')=m.id
 )
 INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
 SELECT taskId,messageId FROM roots
 ${repair?'WHERE (taskId,messageId) IN (SELECT taskId,messageId FROM temp.question_membership_repair)':''}
 `).run(...(operationId ? [operationId] : []));
}
