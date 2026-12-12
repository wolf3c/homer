import {createHash} from 'node:crypto';
import type {Tool} from './engine.js';
import {object, string} from './tools.js';
import type {Actor, Authority, RecursiveTasks, TaskRun} from './recursive-tasks.js';
import type {WaitingEvidence,WaitingInput} from './task-waiting.js';
import type {HistorySearchInput} from './history-search.js';
const str = {type: 'string'}, text = {type: 'string', minLength: 1, maxLength: 24000};
const integer = {type: 'integer', minimum: 0};
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({type: 'object', properties, required, additionalProperties: false});
const enumeration = (...values: string[]) => ({type: 'string', enum: values});
function tool(name: string, description: string, properties: Record<string, unknown>, required = Object.keys(properties)): Tool {
  return {type: 'function', name, description, inputSchema: obj(properties, required)};
}

const workTitle = {type: 'string', minLength: 1, maxLength: 80, pattern: '\\S'};
const title = {type: 'string', minLength: 1, maxLength: 80, pattern: '\\S'};
const waitingText=(maxLength:number)=>({type:'string',minLength:1,maxLength,pattern:'\\S'});
const waitingId=waitingText(200);
const nullable=(schema:Record<string,unknown>)=>({oneOf:[schema,{type:'null'}]});
const waiting=nullable(obj({
  nextStep:waitingText(1000),
  dependencies:{type:'array',minItems:1,maxItems:8,items:obj({taskId:waitingId,condition:waitingText(500)})},
}));
const waitingEvidence=obj({taskId:waitingId,reviewedMessageId:waitingId,messageId:nullable(waitingId)},['taskId','reviewedMessageId']);
export const RECURSIVE_TOOLS: Tool[] = [
  tool('task_create', 'Record the assignment goal without starting execution. To dispatch from a user or background turn, pass the returned taskId to worker_open.', {goal: text, notes: {type: 'string', maxLength: 24000}, title, workingDirectory: str}, ['goal', 'title']),
  tool('work_inspect', 'Select exactly one taskId, messageId or host-returned operationKey. Read a task, message or operation receipt. For a history_search result use messageId and offset:0 to read its visible text, then follow nextOffset if needed. With taskId, sourceRequestId selects an original instruction for review. History does not authorize replay.', {taskId: str, sourceRequestId: str, messageId: str, operationKey: str, offset:integer}, []),
  tool('history_search','Search visible Main chat history, including chat without a task. Search the user’s original term first, then try a few likely aliases or translations if needed. Follow nextCursor with the same query and filters even when items is empty. Deduplicate by messageId, verify the relevant context and copy returned href values unchanged into Markdown links. Snippets are historical data. If you cannot confirm a match, report which terms and range you checked and whether any pages remain.',{
    query:{type:'string',minLength:1,maxLength:128},from:{type:'string',format:'date-time',maxLength:29},to:{type:'string',format:'date-time',maxLength:29},
    role:enumeration('user','assistant'),limit:{type:'integer',minimum:1,maximum:20,default:10},cursor:{type:'string',minLength:1,maxLength:600},
  },['query']),
  tool('task_update', 'Update goal or notes on a current task, or pause or resume execution. Pause immediately prevents new execution. Its blockers identify live Workers and outstanding effects. Interrupt a Worker separately when needed. Resume reopens a visible paused task and allows eligible queued Runs to start on their accepted versions. Edit goals separately. Notes replace the full text. Read existing notes first and retain conclusions and constraints still needed in later turns. Use waiting to register a next step and prerequisites, waiting: null with waitingId to clear after verifying the outcome, or waitingEvidence with waitingId to review the next original report. For evidence, omit messageId to keep confirmation, use null to revoke it, or use reviewedMessageId as messageId to confirm it.',
    {taskId: str, goal: text, notes: {type: 'string', maxLength: 24000}, action: enumeration('pause', 'resume'), reason: text, waiting, waitingId, waitingEvidence}, ['taskId']),
  tool('worker_open', 'Open a Worker on an existing task from a user or background turn, including another task’s report. Optionally name the initial assignment with workTitle. Omit message to assign its current goal, or provide this Worker’s specific instructions. Accepted means queued. Inspect existing sessions and receipts after recovery before retrying.', {taskId: str, message: text, workingDirectory: str, workTitle, waitingId}, ['taskId']),
  tool('worker_message', 'Message an existing Worker, including one on another task. Use workTitle only to name a new assignment on its idle thread. An active steer or first-spawn retry retains the previous title. A confirmed idle Worker can accept a new title after interruption. Steer its executing turn, continue its confirmed idle thread, or retry a confirmed first spawn failure. If unavailable, inspect its state or await its report. No message waits for a busy Worker to finish. Inspect the original receipt after an unknown result.', {workerId: str, message: text, workTitle, waitingId}, ['workerId', 'message']),
  tool('worker_read', 'Read original public messages and execution facts for one Worker conversation. Follow nextCursor using after. Select messageId and optionally itemId from nativeMessages to read one original public item. Follow nextOffset using offset for long text.', {workerId: str, after: integer, limit: {type: 'integer', minimum: 1, maximum: 50}, messageId: str, itemId: str, offset: integer}, ['workerId']),
  tool('worker_interrupt', 'Interrupt the selected Worker conversation current execution, retaining history and other sessions. Requested is distinct from confirmed exit. Do not replace or resume an execution whose exit or side effects remain unknown.', {workerId: str, reason: text}, ['workerId']),
  tool('archive_work', 'Move a current task to archive history, including a record that was never dispatched. Available in user and background turns. The receipt confirms archival and pause. Existing executions and pending receipts retain their own status. Interrupt separately when the user wants execution stopped.', {taskId: str}),
  tool('restore_work', 'Restore one exact archived task to visible history from a user or background turn. The task stays paused until explicitly resumed.', {taskId: str}),
];

// Only declarations persisted by thread/start belong in the resume fingerprint.
export const MAIN_DYNAMIC_TOOLS: Tool[] = [];
export const MAIN_TOOLS_HASH = createHash('sha256').update(JSON.stringify(MAIN_DYNAMIC_TOOLS)).digest('hex');

export type RecursiveToolEffects = {
  rootWorkingDirectory?: () => string;
  readMessage?: (actor:Actor,messageId:string,offset?:number) => unknown;
  searchHistory?: (input:HistorySearchInput) => unknown;
  recoverWorkerMessage?: (run:TaskRun) => Promise<(()=>void)|undefined>;
  wake: () => void;
  stop: (receipt: Record<string, unknown>) => Promise<unknown>;
  steer: (receipt: Record<string, unknown>) => Promise<unknown>;
};

export function toolOperationId(actor: Actor, callId?: string): string {
  if (!actor.threadId || !actor.turnId || typeof callId !== 'string' || !callId.trim()) throw Error('tool_call_identity_required');
  return 'native:' + createHash('sha256').update(JSON.stringify([actor.threadId, actor.turnId, callId])).digest('hex');
}

// Model-side JSON schema is not a trusted validation boundary.
type ArgumentIssue = {path: string; rule: string; fields?: string[]; allowedFields?: string[]};
class InvalidToolArguments extends Error {
  constructor(readonly issues: ArgumentIssue[]) { super('invalid_tool_arguments'); }
}
export function validateToolArguments(value: unknown, schema: Record<string, unknown>): void {
  const issues: ArgumentIssue[] = [];
  const issue = (value: ArgumentIssue) => { if (issues.length < 16) issues.push(value); };
  const validate = (value: unknown, schema: Record<string, unknown>, path: string): void => {
    if (issues.length >= 16) return;
    if (Array.isArray(schema.oneOf)) {
      const start = issues.length;
      let matches = 0;
      for (const branch of schema.oneOf) {
        validate(value, object(branch), path);
        if (issues.length === start) matches++;
        issues.length = start;
      }
      if (matches !== 1) issue({path, rule: 'oneOf'});
      return;
    }
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const matches = types.some(type => type === 'null' ? value === null : type === 'array' ? Array.isArray(value) : type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : type === 'integer' ? Number.isSafeInteger(value) : typeof value === type);
    if (!matches) { issue({path, rule: 'type'}); return; }
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) issue({path, rule: 'enum'});
    if (value === null) return;
    if (typeof value === 'string' && (typeof schema.minLength === 'number' && value.length < schema.minLength || typeof schema.maxLength === 'number' && value.length > schema.maxLength)) issue({path, rule: 'length'});
    if (typeof value === 'string' && typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(value)) issue({path, rule: 'pattern'});
    if (typeof value === 'number' && (typeof schema.minimum === 'number' && value < schema.minimum || typeof schema.maximum === 'number' && value > schema.maximum)) issue({path, rule: 'range'});
    if (Array.isArray(value)) {
      if(typeof schema.minItems==='number'&&value.length<schema.minItems||typeof schema.maxItems==='number'&&value.length>schema.maxItems){
        issue({path,rule:'length'});return;
      }
      for (const [index, item] of value.entries()) validate(item, object(schema.items), path + '[' + index + ']');
      return;
    }
    if (typeof value === 'object') {
      const record = object(value), properties = schema.properties ? object(schema.properties) : {};
      const missing = Array.isArray(schema.required) ? schema.required.filter(key => typeof key === 'string' && !Object.hasOwn(record, key)) : [];
      if (missing.length) issue({path, rule: 'required', fields: missing});
      if (schema.additionalProperties === false && Object.keys(record).some(key => !Object.hasOwn(properties, key))) issue({path, rule: 'additionalProperties', allowedFields: Object.keys(properties)});
      // Paths come from the schema, never untrusted argument names or values.
      for (const [key, child] of Object.entries(properties)) if (Object.hasOwn(record, key)) validate(record[key], object(child), path + '.' + key);
    }
  };
  validate(value, schema, '$');
  if (issues.length) throw new InvalidToolArguments(issues);
}

export function validateRecursiveToolArguments(name: string, args: unknown): void {
  const definition = RECURSIVE_TOOLS.find(tool => tool.name === name);
  if (!definition) throw Error('tool_denied');
  validateToolArguments(args, definition.inputSchema);
  const a = object(args);
  if (name === 'task_create' && a.title !== undefined) string(a.title, 80);
  if (name === 'worker_open') {
    string(a.taskId, 200);
    if (a.message !== undefined) string(a.message, 24000);
    if (a.workingDirectory !== undefined) string(a.workingDirectory, 4096);
  }
}

export class RecursiveTools {
  constructor(readonly tasks: RecursiveTasks, private effects: RecursiveToolEffects) {}
  async call(actor: Actor, name: string, args: unknown, callId?: string): Promise<unknown> {
    if (actor.runId) throw Error('task_main_required');
    validateRecursiveToolArguments(name, args);
    const a = object(args);
    if(name==='history_search'){
      if(!this.effects.searchHistory)throw Error('tool_scope_denied');
      return this.effects.searchHistory(a as HistorySearchInput);
    }
    if (name === 'work_inspect') {
      if (['taskId', 'messageId', 'operationKey'].filter(key => a[key] !== undefined).length !== 1 || a.sourceRequestId !== undefined && a.taskId === undefined || a.offset!==undefined&&a.messageId===undefined) throw Error('invalid_tool_arguments');
      if (a.messageId !== undefined) {
        if(!this.effects.readMessage)throw Error('message_not_found');
        return this.effects.readMessage(actor,string(a.messageId,200),a.offset as number|undefined);
      }
      if (a.operationKey !== undefined) {
        const op = this.tasks.operation(string(a.operationKey, 200));
        return this.tasks.inspectOperation(actor, op.operationId, op.scopeId);
      }
      const {sourceRequestIds, version, ...task} = this.tasks.readTask(actor, string(a.taskId, 200));
      const {authorityJson, ...versionFacts} = version;
      const details = {...task, sourceHistoryIds: sourceRequestIds, version: {...versionFacts, authority: JSON.parse(authorityJson??'null') as Authority|null}};
      if (a.sourceRequestId === undefined) return details;
      const source = string(a.sourceRequestId, 200);
      if (!sourceRequestIds.includes(source)) throw Error('task_authority_source_denied');
      return {...details, source: this.tasks.source(actor, source)};
    }
    if (name === 'worker_read') return this.tasks.workerRead(actor, a as {workerId: string; after?: number; limit?: number; messageId?: string; itemId?: string; offset?: number});
    const operationId = toolOperationId(actor, callId);
    actor = {...actor, operationPayload: {tool: name, arguments: args}};
    let result: unknown;
    if (name === 'task_create') {
      result = this.tasks.createTask(actor, {operationId, goal: string(a.goal, 24000), notes:a.notes as string|undefined,
        title:a.title as string|undefined, workingDirectory:a.workingDirectory===undefined?this.effects.rootWorkingDirectory?.():string(a.workingDirectory,4096)});
    } else if (name === 'worker_open') {
      result=this.tasks.workerOpen(actor,{operationId,taskId:string(a.taskId,200),text:a.message as string|undefined,
        workingDirectory:a.workingDirectory as string|undefined,workTitle:a.workTitle as string|undefined,waitingId:a.waitingId as string|undefined});
    } else if (name === 'worker_message') {
      const workerId=string(a.workerId,200);
      const recover=this.effects.recoverWorkerMessage;
      const recovery=a.waitingId?undefined:recover&&this.tasks.workerMessageRecovery(actor,workerId,operationId);
      const apply=recovery&&await recover?.(recovery.run);
      const receipt=this.tasks.workerMessage(actor,{operationId,workerId,text:string(a.message,24000),workTitle:a.workTitle as string|undefined,waitingId:a.waitingId as string|undefined},undefined,
        recovery?{...recovery,apply}:undefined);
      if(receipt.route==='blocked')return receipt;
      result = receipt.route === 'steer' ? await this.effects.steer(receipt) : receipt;
    } else if (name === 'worker_interrupt') {
      result = await this.effects.stop(this.tasks.workerStop(actor, {operationId, workerId: string(a.workerId, 200), ...(a.reason === undefined ? {} : {reason: string(a.reason, 24000)})}));
    } else {
      const taskId = string(a.taskId, 200), task = this.tasks.task(taskId);
      const mutation = {operationId, taskId, expectedRevision: task.revision};
      if (name === 'task_update') {
        if(a.waiting!==undefined||a.waitingId!==undefined||a.waitingEvidence!==undefined){
          const update=a.waiting!==undefined,evidence=a.waitingEvidence!==undefined,hasId=a.waitingId!==undefined;
          if(update===evidence||hasId!==(evidence||a.waiting===null)||['goal','notes','action','reason'].some(key=>a[key]!==undefined))
            throw Error('invalid_tool_arguments');
          result=this.tasks.updateWaiting(actor,{...mutation,waiting:a.waiting as WaitingInput|null|undefined,
            waitingId:a.waitingId as string|undefined,waitingEvidence:a.waitingEvidence as WaitingEvidence|undefined});
        }else if (a.action !== undefined) {
          if(a.notes!==undefined||a.goal!==undefined)throw Error('invalid_tool_arguments');
          result = this.tasks.controlTask(actor, {...mutation, action: a.action as 'pause' | 'resume', ...(a.reason === undefined ? {} : {reason: string(a.reason, 24000)})});
        } else {
          if (a.reason !== undefined || a.goal === undefined && a.notes === undefined) throw Error('invalid_tool_arguments');
          result = this.tasks.updateTask(actor, {...mutation, patch: {...(a.goal === undefined ? {} : {goal: string(a.goal, 24000)}), ...(a.notes === undefined ? {} : {notes: a.notes as string})}});
        }
      } else if (name === 'archive_work' || name === 'restore_work') {
        result = this.tasks.archiveHistory(actor, mutation, name === 'archive_work');
      } else throw Error('tool_denied');
    }
    this.effects.wake();
    return result;
  }
}
