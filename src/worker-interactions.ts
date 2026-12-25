import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {type McpElicitation, type McpElicitationInput} from './mcp-elicitation.js';
import {businessOptions} from "./question-schema.js";
import { NATIVE_INTERACTION_METHODS, type InteractionDecision } from "./worker-interaction-protocol.js";

export type InteractionInput = {
  runId: string;
  threadId: string;
  turnId: string;
  requestId: string | number;
  source: "native" | "ask_main";
  kind: "authorization" | "question";
  details: Record<string, unknown>;
  runEpoch?:number;taskVersion?:number;
  // Captured by the host from the authorized task, never taken from Worker arguments.
  authority: { description: string; sourceRequestId?: string; nativeApprovals: boolean };
};
export function isWorkerNativeApproval(item: Pick<InteractionInput, 'runId' | 'source' | 'kind' | 'details'>) {
  return item.source === 'native' && item.kind === 'authorization' && !item.runId.startsWith('main-native:') &&
    (item.details.requiresUserDecision === true || NATIVE_INTERACTION_METHODS.some(method => method === item.details.method));
}
export type InteractionState = "pending_main" | "pending_user" | "approved" | "denied" | "answered" | "cancelled" | "expired";
export type InteractionResolution = {
  status: "approved" | "denied" | "answered" | "cancelled" | "expired";
  decision?: InteractionDecision;
  assertApprovalCurrent?: () => void;
  code?: string;
};
export type InteractionRecord = InteractionInput & {
  id: string;
  state: InteractionState;
  waitingFor: "main" | "user" | null;
  userQuestion: string | null;
  escalationReason: string | null;
  decision: InteractionDecision | null;
  responseUserMessageId: string | null;
  responseUserText: string | null;
  deliveredAt: number | null;
  code: string | null;
  createdAt: number;
  updatedAt: number;
};
type Row = Omit<InteractionRecord, "details" | "authority" | "decision" | "waitingFor" | "requestId"> & {
  requestId: string; details: string; authority: string; decision: string | null; identity: string; fingerprint: string;
};
type Live = {
  response: Promise<InteractionResolution>;
  resolve: (value: InteractionResolution) => void;
  isCurrent: () => boolean;
  validate?: (decision: InteractionDecision) => void;
  elicitation?: McpElicitation;
  ticket?: string;
  userElicitation?: InteractionDecision;
};
type Hooks = {
  responseCommitted?: (requestId:string)=>void;
  // Queue a main turn; this callback MUST NOT await the Worker's response.
  ready?: (id: string) => void;
  questionCurrent?: (item: InteractionRecord) => boolean;
  persisted?: (id:string)=>void;
  userPending?: (id:string)=>void;
  // Pause/resume the run's active execution clock on first/last pending interaction.
  waiting?: (runId: string, waiting: boolean) => void;
};
const pending = (state: InteractionState) => state === "pending_main" || state === "pending_user";
const text = (value: unknown, max: number) => typeof value === "string" && !!value.trim() && value.length <= max;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// This table stores decision-making business data. It is deliberately separate
// from Store.events and has no logger, console output, or diagnostic payload hook.
export class WorkerInteractions {
  private live = new Map<string, Live>();
  private pendingApprovals = new Set<string>();
  constructor(readonly db: DatabaseSync, private hooks: Hooks = {}) {
    db.exec(`CREATE TABLE IF NOT EXISTS worker_interactions(
      id TEXT PRIMARY KEY, identity TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL,
      runId TEXT NOT NULL, threadId TEXT NOT NULL, turnId TEXT NOT NULL, requestId TEXT NOT NULL,
      source TEXT NOT NULL, kind TEXT NOT NULL, details TEXT NOT NULL, authority TEXT NOT NULL,
      state TEXT NOT NULL, userQuestion TEXT, escalationReason TEXT, decision TEXT,
      responseUserMessageId TEXT, responseUserText TEXT, runEpoch INTEGER, taskVersion INTEGER,
      deliveredAt INTEGER, code TEXT,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    ); CREATE INDEX IF NOT EXISTS worker_interactions_run ON worker_interactions(runId,state);
    CREATE INDEX IF NOT EXISTS web_interaction_response ON worker_interactions(responseUserMessageId);`);
  }
  private row(id: string): Row {
    const row = this.db.prepare("SELECT * FROM worker_interactions WHERE id=?").get(id) as Row | undefined;
    if (!row) throw new Error("interaction_not_found");
    return row;
  }
  inspect(id: string): InteractionRecord {
    const { identity: _identity, fingerprint: _fingerprint, ...row } = this.row(id);
    return {
      ...row, requestId: JSON.parse(row.requestId), details: JSON.parse(row.details),
      authority: JSON.parse(row.authority), decision: row.decision ? JSON.parse(row.decision) : null,
      waitingFor: row.state === "pending_main" || row.state === "pending_user" && row.responseUserMessageId ? "main" : row.state === "pending_user" ? "user" : null,
    };
  }
  list(runId?: string|readonly string[]) {
    const rows = (Array.isArray(runId)
      ? this.db.prepare("SELECT id FROM worker_interactions WHERE runId IN (SELECT value FROM json_each(?)) ORDER BY rowid").all(JSON.stringify(runId))
      : typeof runId==='string'
      ? this.db.prepare("SELECT id FROM worker_interactions WHERE runId=? ORDER BY rowid").all(runId)
      : this.db.prepare("SELECT id FROM worker_interactions ORDER BY rowid").all()) as { id: string }[];
    // Full question/operation text is only exposed through explicit inspection.
    return rows.map(({ id }) => {
      const { details: _details, authority: _authority, decision: _decision, userQuestion: _question, escalationReason: _reason, responseUserText: _userText, ...summary } = this.inspect(id);
      return summary;
    });
  }
  hasPending(runId: string,nativeOnly=false) {
    return !!this.db.prepare("SELECT 1 FROM worker_interactions WHERE runId=? AND (?=0 OR source='native') AND state IN ('pending_main','pending_user') LIMIT 1").get(runId,Number(nativeOnly));
  }
  pendingForMain(historyThreadId:string){
    const scope="FROM worker_interactions w JOIN runs r ON r.id=w.runId AND r.threadId=w.threadId AND r.turnId=w.turnId WHERE ?=(SELECT value FROM meta WHERE key='mainThread') AND w.state='pending_user' AND w.kind='question' AND w.runId NOT LIKE 'main-native:%'";
    const total=Number(this.db.prepare('SELECT count(*) total '+scope).get(historyThreadId)!.total);
    const items=this.db.prepare("SELECT w.id interactionId,w.runId,substr(w.userQuestion,1,300) question "+scope+' ORDER BY w.rowid LIMIT 16').all(historyThreadId);
    return {total,items};
  }
  open(input: InteractionInput, isCurrent: () => boolean, validate?: (decision: InteractionDecision) => void, elicitation?: McpElicitation): { id: string; response: Promise<InteractionResolution> } {
    const wasWaiting=this.hasPending(input.runId,input.source==='native');
    const {id,created}=this.register(input,isCurrent);
    if(!created){
      const live=this.live.get(id);
      if(!live||!pending(this.row(id).state)||!live.isCurrent())throw Error('interaction_not_live');
      return {id,response:live.response};
    }
    let resolve!: Live["resolve"];
    const response = new Promise<InteractionResolution>(done => { resolve = done; });
    this.live.set(id, { response, resolve, isCurrent, validate, elicitation });
    if (!wasWaiting) this.hooks.waiting?.(input.runId, true);
    if (elicitation) {
      const timeout = setTimeout(() => this.expire(id, 'interaction_elicitation_timeout'), 540000);
      timeout.unref();
      void response.then(() => clearTimeout(timeout));
    }
    if (elicitation && input.details.requiresUserDecision !== true)
      this.escalate(id, 'MCP 服务请求用户决定', '只处理当前请求。');
    else this.hooks.ready?.(id);
    return { id, response };
  }
  openQuestion(input:InteractionInput,isCurrent:()=>boolean){
    const {id,created}=this.register(input,isCurrent);
    if(created)this.hooks.ready?.(id);
    const {state}=this.row(id);
    return {interactionId:id,status:pending(state)?'pending':state};
  }
  private register(input:InteractionInput,isCurrent:()=>boolean){
    if((input.runEpoch!==undefined||input.taskVersion!==undefined)&&(!Number.isSafeInteger(input.runEpoch)||!Number.isSafeInteger(input.taskVersion)))throw Error('interaction_invalid_request');
    for (const value of [input.runId, input.threadId, input.turnId])
      if (!text(value, 200)) throw new Error("interaction_invalid_request");
    if ((typeof input.requestId !== "number" || !Number.isSafeInteger(input.requestId)) && !text(input.requestId, 200)) throw new Error("interaction_invalid_request");
    if (!["native", "ask_main"].includes(input.source) || !["authorization", "question"].includes(input.kind) ||
      !input.details || typeof input.details !== "object" || Array.isArray(input.details) ||
      !text(input.authority?.description, 24000) || input.authority?.sourceRequestId !== undefined && !text(input.authority.sourceRequestId, 200) || typeof input.authority?.nativeApprovals !== "boolean") throw new Error("interaction_invalid_request");
    if (JSON.stringify(input).length > 160 * 1024)
      throw new Error(isWorkerNativeApproval(input) ? "native_approval_record_too_large" : "interaction_invalid_request");
    if (input.source === "ask_main" && (input.kind !== "question" || !text(input.details.question, 16000))) throw new Error("interaction_invalid_request");
    if (!isCurrent()) throw new Error("interaction_not_live");
    const identity = digest([input.runId, input.threadId, input.turnId, input.source, input.requestId]);
    const fingerprint = digest(input);
    const prior = this.db.prepare("SELECT id,fingerprint FROM worker_interactions WHERE identity=?").get(identity) as { id: string; fingerprint: string } | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new Error("interaction_request_conflict");
      return {id:prior.id,created:false};
    }
    const id = randomUUID(), now = Date.now();
    this.db.exec('SAVEPOINT worker_interaction_open');
    try{
    this.db.prepare(`INSERT INTO worker_interactions(id,identity,fingerprint,runId,threadId,turnId,requestId,source,kind,details,authority,runEpoch,taskVersion,state,createdAt,updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'pending_main',?,?)`).run(
      id, identity, fingerprint, input.runId, input.threadId, input.turnId, JSON.stringify(input.requestId), input.source, input.kind,
      JSON.stringify(input.details), JSON.stringify(input.authority), input.runEpoch ?? null, input.taskVersion ?? null, now, now,
    );
      this.hooks.persisted?.(id);
      this.db.exec('RELEASE worker_interaction_open');
    }catch(error){this.db.exec('ROLLBACK TO worker_interaction_open; RELEASE worker_interaction_open');throw error;}
    return {id,created:true};
  }
  actionable(id:string) {
    const item=this.inspect(id);
    return this.awaitingUser(item);
  }
  private awaitingUser(item:InteractionRecord) {
    return item.waitingFor==='user'&&(this.live.get(item.id)?.isCurrent()??(item.source==='ask_main'&&this.hooks.questionCurrent?.(item)===true));
  }
  userApprovals(historyThreadId:string) {
    // Insertion order is the host's order of handoff to the user. Native
    // callbacks are process-local, so this order has the same lifetime.
    return [...this.pendingApprovals].map(id=>this.inspect(id)).filter(item=>
      (item.details.historyThreadId??item.threadId)===historyThreadId&&this.awaitingUser(item));
  }
  private current(id: string): Live | undefined {
    const row = this.row(id), live = this.live.get(id);
    if(!live && row.source==='ask_main' && this.hooks.questionCurrent && !['cancelled','expired'].includes(row.state)){
      if(!pending(row.state)||this.hooks.questionCurrent(this.inspect(id)))return undefined;
    }
    if (!live || !live.isCurrent() || (row.state === "cancelled" && row.code !== "interaction_user_cancelled") || row.state === "expired") {
      if (pending(row.state) || (row.deliveredAt === null && ["approved", "answered", "denied", "cancelled"].includes(row.state)))
        this.invalidate(id, "expired", "worker_not_live");
      throw new Error("interaction_not_live");
    }
    return live;
  }
  escalate(id: string, question: string, reason: string, choices?:unknown) {
    this.current(id);
    if (!text(question, 4000) || !text(reason, 2000)) throw new Error("interaction_escalation_required");
    const row = this.row(id);
    if(choices!==undefined&&(row.source!=='ask_main'||row.kind!=='question'))throw Error('interaction_response_kind');
    const options=choices===undefined?undefined:businessOptions(choices);
    const details=JSON.parse(row.details);
    if (row.state === "pending_user") {
      if (row.userQuestion === question && row.escalationReason === reason && JSON.stringify(details.userOptions)===JSON.stringify(options)) return { duplicate: true };
      throw new Error("interaction_already_escalated");
    }
    if (row.state !== "pending_main") throw new Error("interaction_already_resolved");
    this.db.prepare("UPDATE worker_interactions SET state='pending_user',userQuestion=?,escalationReason=?,details=?,updatedAt=? WHERE id=?")
      .run(question, reason, options?JSON.stringify({...details,userOptions:options}):row.details, Date.now(), id);
    if (row.source === "native" && row.kind === "authorization" && !details.standardElicitation) this.pendingApprovals.add(id);
    this.hooks.userPending?.(id);
    return { duplicate: false };
  }
  elicitation(id: string) {
    const live = this.actionable(id) ? this.live.get(id) : undefined;
    if (live?.elicitation) return {elicitation:live.elicitation, ...(live.ticket ? {elicitationClaimed:true as const} : {})};
  }
  respondElicitation(id: string, input: McpElicitationInput, accept: (decision: InteractionDecision) => void) {
    const live = this.current(id);
    const form = live?.elicitation;
    if (!form || this.row(id).state !== 'pending_user') throw Error('interaction_not_live');
    const row = this.row(id);
    const worker = JSON.parse(row.details).requiresUserDecision === true;
    if (row.responseUserMessageId) throw Error('interaction_already_resolved');
    if (input.action === 'claim') {
      if (form.mode !== 'url' || live.ticket) throw Error('interaction_elicitation_claimed');
      live.ticket = input.ticket;
      return { claimed: true };
    }
    if ('ticket' in input) {
      if (form.mode !== 'url' || live.ticket !== input.ticket) throw Error('interaction_scope_denied');
      if (input.action === 'failed') {
        live.ticket = undefined;
        return { opened: false };
      }
    } else if (live.ticket && input.action !== 'cancel') throw Error('interaction_elicitation_claimed');
    if (form.mode === 'url' && input.action === 'accept') throw Error('interaction_response_kind');
    const action = input.action === 'decline' ? 'deny' : input.action === 'cancel' ? 'cancel' : 'approve';
    const decision: InteractionDecision = {action, reason: '用户已决定本次 MCP 请求。',
      ...('content' in input ? {content: input.content} : {})};
    if (!worker) return this.respond(id, decision, {userMessageId: id}, true);
    if (JSON.stringify(decision).length > 64000) throw Error('interaction_invalid_response');
    live.validate?.(decision);
    // Only the action enters the conversation receipt. Keep values in this callback.
    accept({action,reason:decision.reason});
    live.userElicitation = decision;
    live.ticket = undefined;
    return { duplicate: false };
  }
  private prepareResponse(id: string, decision: InteractionDecision, context: { userMessageId?: string; userText?: string } = {}, elicitation = false) {
    const row = this.row(id);
    const business = row.source === "ask_main";
    // A saved business decision remains replayable after the original Run ends.
    const live = business && (row.state === "answered" || row.state === "denied") ? undefined : this.current(id);
    if (elicitation && !live?.elicitation || !elicitation && live?.elicitation && row.runId.startsWith('main-native:')) throw Error('interaction_response_kind');
    if (!text(decision.reason, 2000)) throw new Error("interaction_reason_required");
    const details = JSON.parse(row.details);
    const canCancel = details.standardElicitation || row.source === "native" && details.method === "mcpServer/elicitation/request" && details.params?._meta?.codex_approval_kind === "mcp_tool_call";
    if (row.kind === "question" ? !["answer", "deny"].includes(decision.action) : !["approve", "deny", ...(canCancel ? ["cancel"] : [])].includes(decision.action))
      throw new Error("interaction_response_kind");
    if (decision.action === "answer" && row.source === "ask_main" && !text(decision.answer, 16000)) throw new Error("interaction_answer_required");
    if (decision.action === "answer" && row.source === "native" && (!decision.answers || !Object.keys(decision.answers).length)) throw new Error("interaction_answer_required");
    if (decision.action === "approve" && !JSON.parse(row.authority).nativeApprovals) throw new Error("interaction_capability_denied");
    const interrupt = decision.action === 'deny' && details.rejectCancelsTurn === true;
    if (details.review && (row.userQuestion !== null || details.requiresUserDecision === true) && (decision.action === 'approve' || decision.action === 'cancel' || interrupt)) {
      const expected = interrupt ? '拒绝本次操作' : decision.action === 'cancel' ? '取消本次请求' : decision.rememberLocation ? '记住此站点' : '允许本次操作';
      if (!row.userQuestion || !row.responseUserMessageId || row.responseUserMessageId !== context.userMessageId || row.responseUserText !== expected)
        throw Error('interaction_user_decision_required');
    }
    const serialized = JSON.stringify(details.standardElicitation ? {action: decision.action, reason: decision.reason} : decision);
    if (JSON.stringify(decision).length > 64000) throw new Error("interaction_invalid_response");
    if (!pending(row.state)) {
      const saved = business && row.decision ? JSON.parse(row.decision) as InteractionDecision : undefined;
      if(saved)delete saved.clarification;
      const sameDecision=business?JSON.stringify(saved)===serialized
        :row.decision===serialized&&row.responseUserMessageId===(context.userMessageId??null);
      if(sameDecision)return {duplicate:true,live,row,serialized};
      throw new Error("interaction_already_resolved");
    }
    if (row.source !== "ask_main" && row.state === "pending_user" && decision.action !== "deny" && !text(context.userMessageId, 200)) throw new Error("interaction_user_reply_required");
    const original = live?.elicitation && !elicitation && decision.action !== 'deny' ? live.userElicitation : decision;
    if (!original || original.action !== decision.action) throw Error('interaction_user_decision_required');
    live?.validate?.(original);
    return { duplicate: false, live, row, serialized, original, details };
  }
  validateResponse(id: string, decision: InteractionDecision, context: { userMessageId?: string; userText?: string } = {}) {
    this.prepareResponse(id, decision, context);
  }
  // Called within the conversation acceptance transaction. Save the user's
  // decision without releasing the Worker's callback.
  recordUserDecision(id:string, decision:InteractionDecision, requestId:string, userText:string) {
    this.current(id);
    const row=this.row(id);
    if (row.state !== 'pending_user' || row.responseUserMessageId) throw Error('interaction_already_resolved');
    this.db.prepare('UPDATE worker_interactions SET responseUserMessageId=?,responseUserText=?,updatedAt=? WHERE id=?').run(requestId,userText,Date.now(),id);
    if (!JSON.parse(row.details).standardElicitation) this.validateResponse(id,decision,{userMessageId:requestId,userText});
  }
  respond(id: string, decision: InteractionDecision, context: { userMessageId?: string; userText?: string } = {}, elicitation = false) {
    const { duplicate, live, row, serialized, original, details } = this.prepareResponse(id, decision, context, elicitation);
    if (duplicate) return { duplicate: true };
    const state = decision.action === "approve" ? "approved" : decision.action === "deny" ? "denied" : decision.action === "cancel" ? "cancelled" : "answered";
    const requestId=row.responseUserMessageId ?? (elicitation || row.source === "ask_main" ? null : context.userMessageId) ?? null;
    this.persistResponse(requestId,()=>this.db.prepare("UPDATE worker_interactions SET state=?,decision=?,responseUserMessageId=?,responseUserText=?,code=?,updatedAt=? WHERE id=?")
      .run(state, serialized, requestId, row.responseUserText ?? (row.source === "ask_main" ? null : context.userText) ?? null, decision.action === "cancel" ? "interaction_user_cancelled" : null, Date.now(), id));
    if (live?.elicitation) {
      live.elicitation = undefined;
      live.ticket = undefined;
      live.validate = undefined;
      live.userElicitation = undefined;
    }
    // The transport may wait before sending. Recheck the same live approval at delivery.
    const assertApprovalCurrent = row.source === 'native' &&
      (details.method === 'item/commandExecution/requestApproval' || state === 'approved' && !row.runId.startsWith('main-native:'))
      ? () => { this.current(id); } : undefined;
    this.pendingApprovals.delete(id);
    live?.resolve({ status: state, decision: original, ...(assertApprovalCurrent ? {assertApprovalCurrent} : {}) });
    if (live && !this.hasPending(row.runId,row.source==='native')) this.hooks.waiting?.(row.runId, false);
    return { duplicate: false };
  }
  markDelivered(id: string, receivedByNativeOwner = false) {
    const row = this.row(id);
    if (row.code !== 'interaction_elicitation_timeout' && receivedByNativeOwner) {
      // The exact native callback has already validated the receipt. Stop
      // fences decisions, but can precede dispatch of a receipt in the pipe.
      if (row.source !== 'native' || !this.live.has(id) || row.state === 'expired' ||
          row.state === 'cancelled' && row.code !== 'interaction_user_cancelled')
        throw Error('interaction_not_live');
    } else if (row.code !== 'interaction_elicitation_timeout') this.current(id);
    if (pending(row.state)) throw new Error("interaction_not_resolved");
    if (row.deliveredAt === null)
      this.db.prepare("UPDATE worker_interactions SET deliveredAt=?,updatedAt=? WHERE id=?").run(Date.now(), Date.now(), id);
    if (JSON.parse(row.details).standardElicitation) this.live.delete(id);
  }
  hasDeliveredDecision(id: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM worker_interactions WHERE id=? AND state IN ('answered','approved','denied') AND deliveredAt IS NOT NULL").get(id);
  }
  private persistResponse(requestId:string|null,write:()=>void) {
    if(!requestId||!this.hooks.responseCommitted){write();return;}
    this.db.exec('SAVEPOINT interaction_response');
    try{
      write();
      this.hooks.responseCommitted(requestId);
      this.db.exec('RELEASE interaction_response');
    }catch(error){
      this.db.exec('ROLLBACK TO interaction_response; RELEASE interaction_response');
      throw error;
    }
  }
  private invalidate(id: string, state: "cancelled" | "expired", code: string) {
    const row = this.row(id);
    this.pendingApprovals.delete(id);
    if ((row.state === "cancelled" && !(row.code === "interaction_user_cancelled" && row.deliveredAt === null)) || row.state === "expired") {
      const live = this.live.get(id); this.live.delete(id);
      live?.resolve({status:row.state,code:row.code ?? code});
      return !!live;
    }
    if (row.deliveredAt !== null) return false;
    this.persistResponse(row.responseUserMessageId,()=>this.db.prepare("UPDATE worker_interactions SET state=?,code=?,updatedAt=? WHERE id=?").run(state, code, Date.now(), id));
    const live = this.live.get(id);
    this.live.delete(id);
    live?.resolve({ status: state, code });
    if (pending(row.state) && !this.hasPending(row.runId,row.source==='native')) this.hooks.waiting?.(row.runId, false);
    return true;
  }
  cancelRun(runId: string, code = "worker_stopped", awaitingReceipts?: ReadonlySet<string>) {
    if (!/^[a-z][a-z0-9_]{1,70}$/.test(code)) throw new Error("interaction_invalid_code");
    for (const item of this.list(runId)) {
      if(awaitingReceipts?.has(item.id)||item.source==='ask_main' && (code==='worker_turn_ended'||code==='worker_process_exited'))continue;
      this.invalidate(item.id, "cancelled", code);
    }
    // Delivered decisions remain history, but never remain live callback authority.
    for (const item of this.list(runId)) if(!awaitingReceipts?.has(item.id))this.live.delete(item.id);
  }
  expire(id: string, code = "server_request_cleared") {
    if (!/^[a-z][a-z0-9_]{1,70}$/.test(code)) throw new Error("interaction_invalid_code");
    return this.invalidate(id, "expired", code);
  }
  reconcile() {
    let count = 0;
    for (const item of this.list())
      if (!(item.source==='ask_main' && this.hooks.questionCurrent) && !this.live.has(item.id) && this.invalidate(item.id, "expired", "process_callback_lost")) count++;
    return count;
  }
}
