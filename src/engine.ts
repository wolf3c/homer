import {leaseOwnerGone,processIdentity,terminateLease,captureUnixChildren,terminateUnixChildren} from './processes.js';
import {retireInference} from './custom-switch.js';
import {bridgeLayout,customGeneration,customModelBridge} from './custom-model-bridge.js';
import {nativeHistoryBridge,codexProxyEnvironment} from './native-history-bridge.js';
export {codexProxyEnvironment};
import {TurnExecution,executionCounters} from './execution-limits.js';
import {INTERACTION_LIMITS} from './interaction-limits.js';
import {verifiedDesktopResources} from './desktop-resources.js';
import{materializeNativeImage}from"./native-generated-files.js";
import {
  spawn,
  execFileSync,
  type ChildProcessWithoutNullStreams,
} from "node:child_process";
import { createInterface } from "node:readline";
import {hostWorkStart, recordHostTrace, recordHostWork, trackMainNativeTurn} from './host-state-timing.js';
import { setImmediate as yieldToHost } from "node:timers/promises";
import { EventEmitter, once } from "node:events";
import { mkdirSync, existsSync, realpathSync, readFileSync, statSync, lstatSync } from "node:fs";
import { dirname, join, resolve, isAbsolute } from "node:path";
import type { Config } from "./config.js";
import { effectiveEffort, effectiveFast, type ChatGPTModelConfig,type ModelRole } from "./model-config.js";
import {usesHomerNativeHome,effectiveModelConfig,configuredWebSearchMode} from "./config.js";
import {deepseekProfile,materializeDeepSeekCatalog} from './deepseek-model.js';
import {validateContextTuning} from './model-context.js';
import {memberCatalogPath} from './member-models.js';
import type {NativeThreadBindings} from './native-thread-bindings.js';
import {readNativeMemoryMode,confirmNativeMemoryMode} from './native-thread-memory.js';
import { WorkerNativeRequests, type NativeRequest } from "./worker-native-requests.js";
import type { InteractionResolution } from "./worker-interactions.js";
import { HOST_MCP_TOOLS } from "./worker-interaction-mcp.js";
import {publicActivityName} from './activity-facts.js';
import {activitySummaryText} from './message-quote.js';
import {queryHomerTokenFailure} from './homer-account.js';
const MAX_NATIVE_FRAME_BYTES = 32 * 1024 * 1024;
const MAX_EARLY_FRAMES = 256;
const diagnosticMethods = new Set([
  'turn/start','turn/started','turn/completed','turn/interrupt','thread/start','thread/resume','thread/read',
  'thread/tokenUsage/updated','item/started','item/completed','item/agentMessage/delta','item/reasoning/summaryTextDelta',
  'item/tool/call','item/commandExecution/outputDelta','item/commandExecution/requestApproval',
  'item/fileChange/outputDelta','item/fileChange/requestApproval','item/tool/requestUserInput',
  'app/list','app/list/updated','config/read','plugin/list','plugin/read','plugin/search','skills/list',
]);
export type Tool = {
  type: "function";
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};
export type ToolCall = {
  threadId: string;
  nativeThreadId?: string;
  turnId: string;
  callId: string;
  tool: string;
  arguments: unknown;
};
export type TurnResult = {
  status: string;
  text: string;
  errorCode?: string;
  usage?: unknown;
  nativeOutputError?:string;
  nativeOutputPaths?:string[];
  messages?:{itemId:string;phase:string|null;text:string}[];
};
export type EngineImage={url:string}|{path:string};
import type {NativeProcessEvent, NativeToolCategory, TurnTimingEvidence} from './main-process.js';
const finiteTime=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=0;
const nativeCategories:Record<string,NativeToolCategory>={commandExecution:'command',fileChange:'fileChange',webSearch:'webSearch',imageView:'imageView',imageGeneration:'imageGeneration',mcpToolCall:'externalTool',dynamicToolCall:'externalTool'};
// Turn timestamps are protocol seconds; item timestamps are protocol milliseconds.
function turnTiming(turn:any,observedAtMs=Date.now()):TurnTimingEvidence{
  return {observedAtMs,...(finiteTime(turn?.startedAt)&&finiteTime(turn.startedAt*1000)?{startedAtMs:turn.startedAt*1000}:{}),...(finiteTime(turn?.completedAt)&&finiteTime(turn.completedAt*1000)?{endedAtMs:turn.completedAt*1000}:{}),...(finiteTime(turn?.durationMs)?{durationMs:turn.durationMs}:{})};
}
function safeNativeProcess(threadId:string,turnId:string,item:any,completed:boolean):NativeProcessEvent|undefined{
  if(!item||typeof item.id!=='string'||typeof item.type!=='string')return;
  if(item.type==='mcpToolCall'&&(typeof item.server!=='string'||typeof item.tool!=='string'))return;
  if(item.type==='dynamicToolCall'&&typeof item.tool!=='string')return;
  if(!Object.hasOwn(nativeCategories,item.type))return;
  let category=nativeCategories[item.type]!;
  if(item.type==='commandExecution'){
    const actions=Array.isArray(item.commandActions)?item.commandActions.map((action:any)=>action?.type):[];
    category=!actions.length||actions.some((type:unknown)=>!['read','search','listFiles'].includes(String(type)))?'command':actions.every((type:unknown)=>type==='read')?'readFiles':actions.every((type:unknown)=>type==='search')?'search':actions.every((type:unknown)=>type==='listFiles')?'listFiles':'inspectFiles';
  }
  let status:NativeProcessEvent['status']=completed?'unknown':'running';
  if(completed){
    if(['completed','failed','declined','interrupted'].includes(item.status))status=item.status;
    if(status==='completed'&&item.type==='commandExecution'&&typeof item.exitCode==='number'&&item.exitCode!==0)status='failed';
    if(['webSearch','imageView'].includes(item.type)&&item.status===undefined)status='completed';
    if(item.type==='dynamicToolCall'&&item.success===false)status='failed';
    if(item.type==='imageGeneration'&&item.failure)status='failed';
  }
  // Public labels stay separate from the authorized, bounded call snapshot.
  const fileCount=category==='fileChange'&&Array.isArray(item.changes)&&item.changes.every((change:any)=>typeof change?.path==='string')?new Set(item.changes.map((change:any)=>change.path)).size:undefined;
  const tool=category==='externalTool'?publicActivityName(item.tool):undefined;
  return {threadId,turnId,itemId:item.id,category,status,completed,...(tool?{toolName:tool,label:'调用外部工具：'+tool}:{}),observedAtMs:Date.now(),...(fileCount!==undefined?{fileCount}:{}),...(finiteTime(item.startedAtMs)?{startedAtMs:item.startedAtMs}:{}),...(finiteTime(item.completedAtMs)?{endedAtMs:item.completedAtMs}:{}),...(finiteTime(item.durationMs)?{durationMs:item.durationMs}:{})};
}
export type EngineOptions = {
  probe?:import('./custom-model-bridge.js').ProbeGate;
  cwd: string;
  readRoots: string[];
  instructions: string;
  tools: Tool[];
  // Homer execution role, independent of native tool permissions/sub-agents.
  role?: ModelRole;
  threadId?: string;
  initialThreadName?: string;
  interactionMcp?: { command: string; args: string[]; cwd: string; catalog?: Tool[] };
  onInteraction?: (request: NativeRequest) => Promise<InteractionResolution>;
  nativeTools?: "main" | "worker";
  controlOnly?: boolean;
  chatgptModel?:(allowUnselected?:boolean)=>Promise<{selection?:ChatGPTModelConfig;current:()=>boolean;accountRevision:number}>;
  prepareProjectContext?: (cwd:string,signal:AbortSignal)=>Promise<string[]>;
  nativeThreads?: NativeThreadBindings;
  isCurrent?:()=>boolean;
  canFork?:()=>boolean;
  threadMigration?:{handoff:string;commit:()=>void};
};
type TextDelta = { threadId: string; turnId: string; itemId: string; delta: string };
export type MainTextBatch = Omit<TextDelta, 'delta'> & { deltas: readonly string[] };
type CommitMainText = (batch: MainTextBatch) => void;
export type EngineLike = {
  request?(method:string,params:any):Promise<any>;
  refreshCapabilities?(force?:boolean):Promise<void|{pending:boolean}>;
  readonly composerSkillCatalog?:{cwd:string;data:unknown};
  readonly nativeBusy?:boolean;
  readonly turnActive?:boolean;
  readonly nativeInteractionPending?:boolean;
  // A failed turn and an unavailable process are separate facts.
  readonly available?:boolean;
  readonly modelTransport?:'http'|'websocket';
  readonly supportsWebSocket?:boolean;
  readonly canRestart?:boolean;
  readonly modelInUse?:string;
  imageCapability?(model?:string):Promise<boolean>;
  resumable?: boolean;
  pid?: number;
  threadId?: string;
  readonly nativeThreadId?: string;
  workerRolloutPath?(nativeId:string):Promise<string|undefined>;
  turnId?: string;
  on(event: string, listener: (...args: any[]) => void): any;
  start(): Promise<string>;
  turn(
    text: string,
    options?: {
      cwd?:string;
      // Called synchronously immediately before sending native turn/start.
      beforeStart?: () => void;
      onStarted?: (id: string, timing?: TurnTimingEvidence) => void;
      images?:EngineImage[];
      skills?:{name:string;path:string}[];
      savedImagePathsOnly?:boolean;
      onTextBatch?: CommitMainText;
    },
  ): Promise<TurnResult>;
  interrupt(waitForTerminal?:boolean): Promise<boolean>;
  nativeReceiptPending?(id: string | number): boolean;
  steer?(expectedTurnId:string,text:string):Promise<{turnId:string}>;
  compact?():Promise<void>;
  close(): Promise<boolean>;
};
export function engineError(error: unknown): string {
  if (error instanceof Error && /^prompt_file_(missing|unreadable|empty):(main|worker)\.md$/.test(error.message))
    return error.message;
  if (error instanceof Error && /^[a-z][a-z0-9_]{1,70}$/.test(error.message))
    return error.message;
  return "engine_protocol_error";
}
// Only pending RPCs rejected by transport shutdown carry this evidence.
// The request may have executed; pre-send and explicit native errors do not.
export class EngineRpcUnconfirmed extends Error {}
export class ChatGPTSelectionUnavailable extends Error {
  constructor(code:'engine_model_catalog_unconfirmed'|'engine_model_unavailable'|'engine_account_status_unconfirmed'){super(code);}
}
export class CustomSelectionDeferred extends Error {
  constructor(){super('custom_selection_deferred');}
}
export class MemberSelectionUnavailable extends Error {
  constructor(){super('engine_model_unavailable');}
}
// Only error classifications escape the adapter. Raw errors can include response bodies or URLs.
function rpcError(value: any): Error {
  if(value?.data?.config_write_error_code==='configVersionConflict')return new Error('capability_config_conflict');
  const msg = String(value?.message ?? "");
  if(value?.code===-32600&&/^thread not found: [a-zA-Z0-9_-]+$/.test(msg))return new Error('engine_thread_not_found');
  if (/insufficient[_\s-]+(?:quota|balance|credits?)|(?:quota|balance|credits?)(?:\s+is)?\s+(?:not enough|insufficient|exhausted)|(?:余额|额度)不足/i.test(msg))
    return new Error("engine_quota_insufficient");
  if (/^\s*401\b|\b(?:HTTP(?:\/[\d.]+)?\s+|status(?:\s+code)?[=:]?\s*)401\b|unauthorized|authentication/i.test(msg))
    return new Error("engine_authentication_failed");
  if (/^\s*429\b|\b(?:HTTP(?:\/[\d.]+)?\s+|status(?:\s+code)?[=:]?\s*)429\b|rate[ _.-]?limit|too many requests/i.test(msg))
    return new Error("engine_rate_limited");
  if (/sandbox|permissions|operation not permitted/i.test(msg))
    return new Error("engine_permission_failed");
  if (/read.*rollout|rollout.*not found|no.*rollout/i.test(msg))
    return new Error("engine_thread_history_unavailable");
  if (/^\s*(?:invalid image\b|unsupported image format\b|image dimensions exceed\b)/i.test(msg))
    return new Error("engine_image_rejected");
  if (/\b(?:model_not_found|model_not_supported|unsupported_model|invalid_reasoning_effort|unsupported_reasoning_effort|unsupported_service_tier|invalid_service_tier)\b/i.test(msg)||
     /\b(?:model|reasoning (?:effort|level)|service tier)\b[^\r\n]{0,180}\b(?:not (?:found|supported|enabled)|does not exist)\b|\bunsupported (?:model|reasoning (?:effort|level)|service tier)\b/i.test(msg))
    return new Error("engine_model_unavailable");
  return new Error("engine_rpc_failed");
}
// Host file operations protect the installed executables and companion bundle.
export function nativeExecutableRoots(config:Config){
  const roots=new Set([realpathSync(process.execPath),realpathSync(config.codexBin)]);
  for(let directory=dirname(config.codexBin);dirname(directory)!==directory;directory=dirname(directory)){
    const metadata=join(directory,'package.json');
    if(existsSync(metadata)&&/^@openai\/codex(?:-[a-z0-9-]+)?$/.test(JSON.parse(readFileSync(metadata,'utf8')).name??'')){roots.add(realpathSync(directory));break;}
  }
  const companion=join(dirname(config.codexBin),'codex-code-mode-host');
  if(existsSync(companion))roots.add(realpathSync(companion));
  if(config.desktopResources)roots.add(verifiedDesktopResources(config.desktopResources).bundleRoot);
  return [...roots];
}
function controlPermissions(config: Config, readRoots: string[]) {
  const filesystem: Record<string, string> = {":root": "deny", ":minimal": "read", [dirname(config.codexBin)]: "read"};
  for (const root of readRoots) filesystem[root] = "read";
  return { filesystem, network: { enabled: false } };
}
function toml(v: unknown): string {
  if (typeof v === "object" && v !== null && !Array.isArray(v))
    return (
      "{" +
      Object.entries(v)
        .map(([k, x]) => `${JSON.stringify(k)}=${toml(x)}`)
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
// Check the configured cwd and a regular Git root. Unresolved roots fall back
// to read-only, including linked worktrees without an explicit cwd entry.
function desktopProjectTrust(cwd:string,projects:Record<string,{trust_level?:string}>|undefined){
  if(!projects||process.platform==='win32')return;
  try{
    const canonical=realpathSync(cwd);
    const local=projects[canonical]??projects[cwd];
    if(local)return local.trust_level;
    for(let dir=canonical;;dir=dirname(dir)){
      const dotGit=join(dir,'.git');
      const marker=lstatSync(dotGit,{throwIfNoEntry:false});
      if(marker?.isFile()||marker?.isSymbolicLink())return;
      if(marker?.isDirectory()&&existsSync(join(dotGit,'HEAD')))return projects[dir]?.trust_level;
      if(dirname(dir)===dir)return;
    }
  }catch{return;}
}

export class CodexEngine extends EventEmitter implements EngineLike {
  private readonly sourceConfig:Config;
  private stagingService=false;
  private chatgptAccountRevision?:number;
  private chatgptModelApplied=false;
  private imageSupported?:{model:string;supported:boolean};
  private async modelInfo(name=this.config.model){
    let cursor:string|undefined;const cursors=new Set<string>();
    do{
      const response=await this.request('model/list',{includeHidden:true,...(cursor?{cursor}:{})});
      const model=response.data?.find((value:any)=>value.model===name||value.id===name);if(model)return model;
      const next=response.nextCursor;if(next!=null&&(typeof next!=='string'||!next||cursors.has(next)))throw Error('engine_model_catalog_invalid');
      cursor=next??undefined;if(cursor)cursors.add(cursor);
    }while(cursor);
  }
  get modelInUse(){
    return this.options.chatgptModel&&this.chatgptModelApplied&&(this.active||this.preparation||this.compaction)?this.config.model:undefined;
  }
  async imageCapability(model?:string){
    if(model!==undefined)return this.modelImageCapability(model);
    if(this.options.chatgptModel){
      if(!this.chatgptModelApplied)throw Error('engine_model_catalog_unconfirmed');
      return this.modelImageCapability(this.config.model);
    }
    const config=this.liveModelSettings&&!this.active&&!this.preparation&&!this.compaction?effectiveModelConfig(this.sourceConfig,this.options.role):this.config;
    if(config.memberModelUnavailable)throw Error('engine_model_unavailable');
    return this.modelImageCapability(config.model);
  }
  private async modelImageCapability(model:string){
    if(this.imageSupported?.model===model)return this.imageSupported.supported;
    const info=await this.modelInfo(model),supported=!!info?.inputModalities?.includes('image');
    this.imageSupported={model,supported};return supported;
  }
  private child?: ChildProcessWithoutNullStreams;
  private diagnosticTurn = 0;
  private lastTextSampleMs = -Infinity;
  private preparation?: object;
  private async prepared<T>(operation:object,work:Promise<T>):Promise<T>{
    const value=await work;
    if(this.preparation!==operation)throw Error("engine_configuration_cancelled");
    return value;
  }
  private sequence = 0;
  private pending = new Map<
    number,
    {
      method: string;
      resolve: (value: any) => void;
      reject: (e: Error) => void;
      checking?:boolean;
      onAck?: (result: any) => void;
      receiptError?: Error;
    }
  >();
  private active?: {
    resolve: (r: TurnResult) => void;
    reject: (e: Error) => void;
    messages:NonNullable<TurnResult['messages']>;
    usage?: unknown;
    execution:TurnExecution;
    guardRequested?:boolean;
    evidenceItems?:Set<string>;
    partialMessages?:Map<string,{itemId:string;phase:string|null;text:string}>;
    earlyEvents: string[];
    earlyBytes: number;
    bindStart?: (result: any) => void;
    finishAtEof?: () => Promise<void> | undefined;
    nativeImageItems?:Set<string>;
    savedImagePathsOnly?:boolean;
    nativeOutputError?:string;
    nativeOutputPaths?:string[];
    deltaFenced?:boolean;
    onTextBatch?: CommitMainText;
    reasoningSummary?:{itemId:string;itemIds:Set<string>;summaryIndex:number;text:string;completed?:boolean};
    messageOrder?:string[];
    settling?:boolean;
  };
  private usageBaseline?:ReturnType<typeof executionCounters>;
  private compaction?: {
    turnId?: string;
    itemId?: string;
    itemCompleted?: boolean;
    settling?: boolean;
    resolve: () => void;
    reject: (error: Error) => void;
  };
  private customBridge?:Awaited<ReturnType<typeof customModelBridge>>;
  private historyBridge?:Awaited<ReturnType<typeof nativeHistoryBridge>>;
  private exited = false;
  private stdoutEnded = false;
  private stdinFailed = false;
  private closing = false;
  private failure?: Error;
  private websiteToken?:string;
  private failureChecks=new AbortController();
  private toolResponses = new Map<string, Promise<any>>();
  private nativeRequests: WorkerNativeRequests;
  private nativeItems = new Map<string, Record<string, unknown>>();
  private backgroundTimer?:NodeJS.Timeout;
  private backgroundCheck?:Promise<void>;
  private backgroundUnconfirmed=false;
  private appliedVersion?:string;
  private transport?:'http'|'websocket';
  private websocketSupported=false;
  private serverRequests=0;
  private get membershipWebSocket(){return !this.customBridge&&this.config.desktopModelSource==='website'&&this.config.dailyDeepSeek===true&&this.config.supportsWebSocket===true&&!this.options.controlOnly;}
  get modelTransport(){return this.transport;}
  get supportsWebSocket(){return this.websocketSupported;}
  get canRestart(){return !!this.threadId&&this.resumable&&this.available&&!this.active&&!this.compaction&&!this.preparation&&!this.pending.size&&!this.serverRequests&&!this.nativeInteractionPending&&!this.backgroundCheck&&!this.nativeBusy;}
  private emitIdle(){try{if(this.canRestart)this.emit('idle');}catch{/* Recovery observation cannot fail a native request. */}}
  private observeTransport(child:ChildProcessWithoutNullStreams){
    this.transport=undefined;try{this.emit('modelTransport',undefined);}catch{/* Observation is optional. */}
    let buffer='',size=0,dropping=false,reported=false;
    const record=(line:string)=>{
      try{
        if(this.child!==child||this.closing||this.exited)return;
        const event=JSON.parse(line),fields=event.fields;
        if(event.target!=='codex_otel.trace_safe'||!fields||fields['app.version']!=='0.177.3'||!this.threadId||fields['conversation.id']!==(this.nativeThreadId??this.threadId))return;
        let transport:'http'|'websocket'|undefined;
        if(fields['event.name']==='codex.websocket_request'&&fields.success==='true'&&!fields['error.message'])transport='websocket';
        // Main uses the pinned engine's foreground stream_request span to exclude
        // background V2 HTTP. Worker success still depends on its existing HTTP fence.
        if(fields['event.name']==='codex.api_request'&&fields.endpoint==='/responses'&&
          (this.options.role==='worker'||Array.isArray(event.spans)&&event.spans.some((span:{name?:string})=>span?.name==='stream_request')))transport='http';
        if(transport&&transport!==this.transport){this.transport=transport;this.emit('modelTransport',transport);}
        const output=Number(fields.output_token_count);
        if(!reported&&this.options.role==='worker'&&this.transport==='websocket'&&fields['event.name']==='codex.sse_event'&&fields['event.kind']==='response.completed'&&!fields['error.message']&&Number.isFinite(output)&&output>0){reported=true;this.emit('webSocketSucceeded');}
      }catch{/* Discard diagnostics; never store or forward native stderr. */}
    };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data',(chunk:string)=>{
      let start=0;
      while(start<chunk.length){
        const end=chunk.indexOf('\n',start),part=chunk.slice(start,end<0?undefined:end);
        if(!dropping){size+=Buffer.byteLength(part);if(size>65536){buffer='';dropping=true;}else buffer+=part;}
        if(end<0)break;
        if(!dropping)record(buffer);buffer='';size=0;dropping=false;start=end+1;
      }
    });
  }
  get nativeBusy(){return this.backgroundUnconfirmed;}
  get turnActive(){return !!this.active&&!this.active.settling;}
  get available(){return !this.failure&&!this.closing&&!this.exited&&!this.stdoutEnded&&!this.stdinFailed;}
  private get batchesInput(){return this.options.nativeTools==='main';}
  private backgroundActivity(busy:boolean){if(this.backgroundUnconfirmed!==busy){this.backgroundUnconfirmed=busy;this.emit('powerActivity');}}
  private async refreshBackground(){
    if(!this.options.nativeTools||!this.threadId||this.closing||this.exited||this.stdoutEnded||this.stdinFailed)return;
    if(this.backgroundCheck)return this.backgroundCheck;
    if(this.backgroundTimer){clearTimeout(this.backgroundTimer);this.backgroundTimer=undefined;}
    const work=(async()=>{let confirmed=false;try{
      const result=await this.request('thread/backgroundTerminals/list',{threadId:this.threadId,limit:100});
      confirmed=Array.isArray(result.data);this.backgroundActivity(!confirmed||result.data.length>0||!!result.nextCursor);
    }catch{this.backgroundActivity(true);}
    finally{this.backgroundCheck=undefined;if(confirmed&&this.backgroundUnconfirmed&&!this.closing&&!this.exited&&!this.stdoutEnded&&!this.stdinFailed){this.backgroundTimer=setTimeout(()=>void this.refreshBackground(),500);this.backgroundTimer.unref();}this.emitIdle();}
    })();this.backgroundCheck=work;return work;
  }
  pid?: number;
  private windowsLease?:{pid:number;identity:string};
  private unixLease?:{pid:number;identity:string};
  private startupOperation?:object;
  private emptyReplacement?:string;
  private migrationCommitted=false;
  threadId?: string;
  nativeThreadId?: string;
  turnId?: string;
  // Codex does not persist a fresh empty thread until its first turn.
  resumable = false;
  version?: string;
  constructor(
    readonly config: Config,
    readonly options: EngineOptions,
    readonly handleTool: (call: ToolCall) => Promise<unknown>,
  ) {
    super();
    this.sourceConfig=config;
    this.config=effectiveModelConfig(config,options.role);
    if(this.config.desktopModelSource==='website'&&this.config.keyEnv)this.websiteToken=process.env[this.config.keyEnv];
    this.nativeRequests = this.requestBridge();
  }
  private requestError(value:unknown){
    const error=rpcError(value);
    return this.customBridge?.customRole&&['engine_authentication_failed','engine_quota_insufficient','engine_rate_limited','engine_model_unavailable','engine_rpc_failed'].includes(error.message)
      ?Error('custom_model_request_failed'):error;
  }
  private async modelError(value:unknown,modelRequest=true):Promise<Error>{
    const error=modelRequest?this.requestError(value):rpcError(value);
    if(modelRequest&&error.message==='engine_model_unavailable'&&this.options.chatgptModel)
      this.emit('chatgptModelUnavailable',this.chatgptAccountRevision);
    if(!this.customBridge?.customRole&&modelRequest&&error.message==='engine_model_unavailable'&&this.config.desktopModelSource==='website'&&this.config.effort)
      this.emit('memberModelUnavailable',{model:this.config.model,effort:this.config.effort});
    if(this.customBridge?.customRole||error.message!=='engine_authentication_failed'||this.config.desktopModelSource!=='website'||!this.websiteToken||!this.config.baseUrl)return error;
    return Error(await queryHomerTokenFailure(this.websiteToken,{gatewayOrigin:new URL(this.config.baseUrl).origin},this.failureChecks.signal));
  }
  private get executionEnabled(){return this.config.executionLimits!==undefined||!!deepseekProfile(this.config);}
  private publishExecution(active:NonNullable<CodexEngine['active']>){
    if(this.active!==active||!this.executionEnabled)return;
    active.usage={...(active.usage&&typeof active.usage==='object'?active.usage:{}),execution:{...active.execution.snapshot}};
    this.emit('usage',active.usage);
    if(active.execution.snapshot.stopReason&&!active.guardRequested){
      active.guardRequested=true;
      // ACK or timeout never completes a turn. Only native terminal owns that.
      void this.interrupt();
    }
  }
  private requestBridge() {
    return new WorkerNativeRequests({
      worker: this.options.role === 'worker',
      current: () => ({ active: !!this.active && !this.active.settling && !this.closing && !this.exited && (!this.batchesInput || this.available), threadId: this.nativeThreadId??this.threadId, turnId: this.turnId }),
      forward: request => {
        if (this.options.onInteraction) return this.options.onInteraction({...request,...this.projectRoot(request)});
        if (request.method === "mcpServer/elicitation/request") throw Error("interaction_handler_unavailable");
        return Promise.resolve({status: "denied", decision: {action: "deny", reason: "interaction_capability_denied"}});
      },
      send: message => this.send(message),
      delivered: id => this.emit("interactionDelivered", id),
      invalidated: (id, code) => this.emit("interactionInvalidated", id, code),
      changed: () => this.emit('interactionWaiting'),
    });
  }
  get nativeInteractionPending() { return this.nativeRequests.hasPending; }
  nativeReceiptPending(id: string | number) { return this.batchesInput && this.nativeRequests.awaitingReceipt(id); }
  private publishNativeProcess(method:string,p:any){
    const hostTool=p.item?.type==='mcpToolCall'&&p.item.server==='homer_interactions'||p.item?.type==='dynamicToolCall'&&this.options.tools.some(tool=>tool.name===p.item.tool);
    const workerMcp=this.options.nativeTools==='worker'&&p.item?.type==='mcpToolCall'&&p.item.server==='homer_interactions';
    if(this.options.nativeTools&&hostTool&&p.item.type==='mcpToolCall'&&typeof p.item.id==='string'&&typeof p.item.tool==='string'){
      if(method==='item/started')this.emit('hostMcpToolStarted',{threadId:p.threadId,turnId:p.turnId,itemId:p.item.id,tool:p.item.tool,arguments:p.item.arguments});
      if(method==='item/completed')this.emit('hostMcpToolCompleted',p.threadId,p.turnId,p.item.id);
    }
    const safe=hostTool&&!workerMcp?undefined:safeNativeProcess(p.threadId,p.turnId,p.item,method==='item/completed');
    if(safe)this.emit('nativeProcess',safe);
  }
  private assertInteractionMcpBoundary(effective:any){
    // Native tables merge. File-backed declarations may not append env or
    // other options to Homer's endpoint; ignored untrusted layers stay ignored.
    if(effective.layers?.some((l:any)=>!l.disabledReason&&l.name?.type!=="sessionFlags"&&Object.hasOwn(l.config?.mcp_servers??{},"homer_interactions"))||(effective.config?.mcp_servers?.homer_interactions&&!this.options.interactionMcp))
      throw new Error("engine_interaction_mcp_boundary_mismatch");
    if(this.options.interactionMcp&&!Array.isArray(effective.layers))throw new Error("engine_interaction_mcp_boundary_mismatch");
    if(this.options.interactionMcp){
      const trusted=effective.config?.mcp_servers?.homer_interactions;
      if(trusted?.command!==this.options.interactionMcp.command||JSON.stringify(trusted?.args)!==JSON.stringify(this.options.interactionMcp.args)||trusted?.cwd!==this.options.interactionMcp.cwd||trusted?.url||trusted?.enabled===false)
        throw new Error("engine_interaction_mcp_boundary_mismatch");
    }
  }
  async start(replaceEmpty?:string): Promise<string> {
    if(this.startupOperation)throw Error('engine_start_busy');
    const operation={},preparation=this.preparation;this.startupOperation=operation;
    try{
      const thread=await this.startConfigured(operation,replaceEmpty);
      if(replaceEmpty)this.emptyReplacement=undefined;
      return thread;
    }catch(error){
      if(replaceEmpty&&error instanceof ChatGPTSelectionUnavailable){
        if(!await this.closeProcess())throw Error('engine_shutdown_unconfirmed');
        if(preparation&&this.preparation===preparation){
          this.nativeThreadId=replaceEmpty;
          this.resetStoppedEmptyProcess();
        }
      }else await this.close();
      throw error;
    }finally{if(this.startupOperation===operation)this.startupOperation=undefined;}
  }
  private resetStoppedEmptyProcess(){
    // The host uses the last confirmed owner's PID to release that exact lease.
    this.child=undefined;this.unixLease=undefined;this.windowsLease=undefined;
    this.exited=false;this.stdoutEnded=false;this.stdinFailed=false;this.closing=false;this.failure=undefined;
    this.chatgptModelApplied=false;
    this.nativeRequests=this.requestBridge();
  }
  // Native 0.163.0: priority is Fast; explicit null clears an inherited tier.
  private get serviceTier(){return this.config.serviceTier!==undefined?this.config.serviceTier:effectiveFast(this.config.fast,this.options.role)?"priority":null;}
  private async startConfigured(operation:object,replaceEmpty?:string): Promise<string> {
    this.websocketSupported=false;
    if(this.failureChecks.signal.aborted)this.failureChecks=new AbortController();
    if (!usesHomerNativeHome(this.config)) throw Error("engine_native_tools_home_required");
    const probe=this.options.probe;
    const userHome=probe?.home??process.env.HOME;
    try{if(!userHome||!isAbsolute(userHome)||!statSync(userHome).isDirectory())throw Error();}
    catch{throw Error('engine_home_unavailable');}
    const preparationSignal=this.failureChecks.signal;
    const model=this.options.chatgptModel?await this.options.chatgptModel(this.options.role!=='worker'):undefined;
    if(model){
      this.chatgptAccountRevision=model.accountRevision;
      this.chatgptModelApplied=!!model.selection;
      if(model.selection)Object.assign(this.config,model.selection,{fast:model.selection.serviceTier!==null});
    }
    const selectModel=!model||!!model.selection;
    const sourceSnapshot=this.sourceSnapshot(this.config);
    const migration=this.migrationCommitted?undefined:this.options.threadMigration;
    const resume=!!this.options.threadId&&!migration&&!replaceEmpty;
    const initialThreadName=!this.options.threadId&&!migration&&!replaceEmpty?this.options.initialThreadName:undefined;
    const {model:initialModel,effort:initialEffort}=this.config;
    let forking=false;
    const isCurrent=()=>{
      if(this.startupOperation!==operation||this.closing||this.exited||this.stdoutEnded||this.stdinFailed||preparationSignal.aborted||this.options.isCurrent?.()===false||model&&!model.current()||(forking||migration)&&this.options.canFork?.()===false)return false;
      try{
        const current=effectiveModelConfig(this.sourceConfig,this.options.role);
        return this.sourceSnapshot(current)===sourceSnapshot&&
          (!initialThreadName||current.model===initialModel&&current.effort===initialEffort);
      }catch{return false;}
    };
    const checkAccount=()=>{
      if(replaceEmpty&&model&&!model.current())throw new ChatGPTSelectionUnavailable('engine_account_status_unconfirmed');
    };
    const checkStartup=()=>{
      checkAccount();
      if(!isCurrent())throw Error('native_thread_owner_changed');
    };
    const projectMarkers=this.options.prepareProjectContext?await this.options.prepareProjectContext(this.options.cwd,preparationSignal):undefined;
    if(this.closing||preparationSignal.aborted)throw Error('engine_configuration_cancelled');
    checkAccount();
    const proxy=codexProxyEnvironment();
    const deepseek=deepseekProfile(this.config);
    const context=this.config.context?validateContextTuning(this.config.context):deepseek;
    // This initializes new threads only. Resumes retain the native stored mode;
    // Workers and configuration-only connections never opt new threads in.
    const generateMemories=!this.options.threadId&&this.options.role!=="worker";
    const memorySettings={"features.memories":true,"memories.dedicated_tools":true,...(this.config.dailyDeepSeek?{"memories.generate_memories":generateMemories}:{})};
    const settings: Record<string, unknown> = {
      ...(projectMarkers?{project_root_markers:projectMarkers}:{}),
      ...(this.options.controlOnly ? {
        default_permissions: "homer_control",
        "permissions.homer_control": controlPermissions(this.config, this.options.readRoots),
        approval_policy: "never",
      } : {}),
      ...(this.options.controlOnly || this.config.keyEnv ? {"shell_environment_policy.inherit": "none"} : {}),
      ...(this.options.nativeTools?{"features.multi_agent":this.options.nativeTools==="worker","features.multi_agent_v2":this.options.nativeTools==="worker","agents.enabled":this.options.nativeTools==="worker"}:{}),
      "features.code_mode_host": true,
      ...(this.options.controlOnly||probe&&!probe.memories?{"features.memories":false}:memorySettings),
      ...(probe?{"features.plugins":false,"features.apps":false,"features.multi_agent":false,"agents.enabled":false}:{}),
      "features.unbounded_connection_retries": false,
      "analytics.enabled": false,
      "feedback.enabled": false,
      // Command snapshots and inherit=none must retain the host-selected profile paths.
      "shell_environment_policy.set.HOME": userHome,
      "shell_environment_policy.set.CODEX_HOME": this.config.codexHome,
      ...(process.platform==='win32'?{"shell_environment_policy.set.USERPROFILE":userHome}:{}),
      ...(selectModel?{model:this.config.model}:{}),
      model_provider: "openai",
    };
    const deepseekCatalogPath=deepseek?materializeDeepSeekCatalog(this.config.runtime):undefined;
    const membershipAutoReview=this.config.desktopModelSource==='website'&&this.config.dailyDeepSeek===true&&!this.options.controlOnly;
    // A candidate (including a return to membership) cannot contact a provider before commit.
    if(membershipAutoReview&&(this.stagingService||customGeneration(this.config,this.options.role??'main'))){
      if(!this.websiteToken&&!probe)throw Error('engine_authentication_failed');
      const bridge=await customModelBridge({...this.config},this.options.role??'main',this.websiteToken??'',proxy,()=>this.sourceConfig,probe,this.stagingService);
      if(this.closing){await bridge.close();throw Error('engine_closed');}
      this.customBridge=bridge;
      Object.assign(settings,bridge.settings);
    }
    const membershipCatalogPath=this.customBridge?.catalogPath??(membershipAutoReview&&this.config.desktopConnection?memberCatalogPath:undefined);
    const webSearchMode=configuredWebSearchMode(this.config);
    if(webSearchMode)settings.web_search=webSearchMode;
    if(membershipCatalogPath)settings.model_catalog_json=membershipCatalogPath;
    if(context)Object.assign(settings,{model_context_window:context.contextWindow,model_auto_compact_token_limit:context.autoCompactTokenLimit,model_auto_compact_token_limit_scope:context.autoCompactTokenLimitScope});
    if(deepseek)Object.assign(settings,{model_catalog_json:deepseekCatalogPath,web_search:'disabled'});
    if (this.config.baseUrl) {
      settings.model_provider = "homer";
      settings["model_providers.homer"] = {
        name: "Homer authorized connection",
        base_url: this.customBridge?.baseUrl??this.config.baseUrl,
        wire_api: "responses",
        supports_websockets: this.membershipWebSocket,
        request_max_retries: 0,
        stream_max_retries: 0,
        requires_openai_auth: this.config.keyEnv
          ? false
          : this.config.requiresOpenaiAuth,
        ...(this.config.keyEnv ? { env_key: this.config.keyEnv } : {}),
      };
    }
    if(this.config.desktopModelSource==='codex'&&!this.options.controlOnly&&resume){
      const bridge=await nativeHistoryBridge(proxy);
      if(this.closing){await bridge.close();throw Error('engine_closed');}
      this.historyBridge=bridge;
      settings.openai_base_url=this.historyBridge.baseUrl;
      settings['features.enable_request_compression']=false;
    }
    settings.cli_auth_credentials_store="file";
    settings.mcp_oauth_credentials_store="file";
    settings.sqlite_home=this.config.codexHome;
    settings.log_dir=join(this.config.codexHome,"log");
    const catalog=this.options.interactionMcp?.catalog??HOST_MCP_TOOLS;
    const interactionMcp = this.options.interactionMcp ? {
      command:this.options.interactionMcp.command,args:this.options.interactionMcp.args,cwd:this.options.interactionMcp.cwd, enabled: true, startup_timeout_sec: INTERACTION_LIMITS.connectMs/1000, tool_timeout_sec:INTERACTION_LIMITS.nativeToolSeconds,
      enabled_tools: catalog.map(tool => tool.name), disabled_tools: [],
      omit_tools_from: ["deferred"],
      default_tools_approval_mode: "prompt",
      // These calls are Homer business-state tools. Permission to call them is
      // separate from the reasoned Worker operation decision stored by Homer.
      tools: Object.fromEntries(catalog.map(tool => [tool.name, { enabled: true, approval_mode: "approve" }])),
    } : undefined;
    if (interactionMcp) settings["mcp_servers.homer_interactions"] = interactionMcp;
    const args = [
      "app-server",
      "--stdio",
      ...Object.entries(settings).flatMap(([k, v]) => [
        "-c",
        `${k}=${toml(v)}`,
      ]),
    ];
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: userHome,
      TMPDIR: process.env.TMPDIR,
      LANG: process.env.LANG,
      CODEX_HOME: this.config.codexHome,
      ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TEMP,USERPROFILE:userHome}:{ }),
      ...proxy,
    };
    if((this.config.desktopModelSource==='codex'||this.membershipWebSocket)&&!this.options.controlOnly){
      env.LOG_FORMAT='json';
      env.RUST_LOG='error,codex_otel.trace_safe=info'+(this.options.role==='worker'?'':',codex_core::session::turn[stream_request]=trace');
    }
    if(this.historyBridge||this.customBridge){env.NO_PROXY=[proxy.NO_PROXY??proxy.no_proxy,'127.0.0.1'].filter(Boolean).join(',');env.no_proxy=env.NO_PROXY;}
    if (this.config.keyEnv)
      env[this.config.keyEnv] = this.customBridge?.token??(this.config.desktopModelSource==='website'?this.websiteToken:process.env[this.config.keyEnv]);
    mkdirSync(this.config.codexHome,{recursive:true,mode:0o700});
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(this.config.codexBin, args, {
        cwd: this.options.cwd,
        env,
        detached: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      // Node reports some spawn failures asynchronously, with no PID or exit event.
      if (child.pid === undefined) await once(child, "spawn");
    } catch {
      this.child = undefined;
      this.pid = undefined;
      this.unixLease = undefined;
      this.windowsLease = undefined;
      throw new Error("engine_spawn_failed");
    }
    this.child = child;
    this.stdoutEnded = false;
    this.stdinFailed = false;
    this.pid = child.pid;
    if(process.platform==='win32'&&this.pid){const identity=processIdentity(this.pid);if(identity)this.windowsLease={pid:this.pid,identity};}
    if(process.platform!=='win32'&&this.pid){const identity=processIdentity(this.pid);this.unixLease=identity?{pid:this.pid,identity}:undefined;}
    this.emit("spawn");
    const drain: { deadlineError?: Error; done?: boolean } = {};
    let drainDeadline: NodeJS.Timeout | undefined;
    const boundMainDrain = (error: Error) => {
      if(drainDeadline||drain.done)return;
      drainDeadline=setTimeout(()=>{
        // A descendant can keep the pipe open after the owned process exits.
        drain.deadlineError=error;
        child.stdout.destroy(error);
      },this.config.stopGraceMs);
      drainDeadline.unref();
    };
    this.child.stdin.on("error", () => {
      if(this.child!==child)return;
      if(!this.batchesInput){this.fail(Error("engine_stdin_closed"));return;}
      if(!this.available)return;
      // EPIPE can precede the remaining stdout frames and the exit event.
      this.stdinFailed=true;
      boundMainDrain(Error("engine_stdin_closed"));
    });
    if(env.LOG_FORMAT==='json')this.observeTransport(child);
    else this.child.stderr.resume(); // Never echo provider bodies, arguments, or engine diagnostics.
    this.child.on("error", () => {if(this.child===child)this.fail(Error("engine_spawn_failed"));});
    let mainInput: Promise<void> | undefined;
    this.child.on("exit", () => {
      if(this.child!==child)return;
      this.exited = true;
      const publish = () => {
        if(this.child!==child)return;
        this.emit('powerActivity');
        this.emit("exit");
      };
      if(mainInput){
        boundMainDrain(Error("engine_disconnected"));
        void mainInput.then(publish);
      }
      else{
        this.fail(Error("engine_disconnected"));
        publish();
      }
    });
    if(this.batchesInput){
      child.stdout.once("end",()=>{if(this.child===child)this.stdoutEnded=true;});
      mainInput=this.readMain(child,drain).finally(()=>{
        drain.done=true;
        clearTimeout(drainDeadline);
      });
    }else createInterface({ input: this.child.stdout }).on("line", (line) => {
      if (this.child !== child) return;
      void this.receive(line).catch(() => {
        if (this.child === child) this.fail(new Error("engine_invalid_message"));
      });
    }).on("close", () => {
      if (this.child === child) this.fail(new Error("engine_disconnected"));
    });
    // Bound only the local protocol handshake. Native operations after this
    // ACK own their completion, cancellation and retry budgets.
    let initializeTimer: NodeJS.Timeout | undefined;
    let initialized: any;
    try {
      initialized = await Promise.race([
        this.request("initialize", {
          clientInfo: { name: "homer", version: "0.1.0" },
          capabilities: { experimentalApi: true, requestAttestation: false,
            ...(this.options.onInteraction ? {extensions: {'openai/standard-form-input': {}}} : {}) },
        }),
        new Promise<never>((_, reject) => {
          initializeTimer = setTimeout(() => reject(new Error("engine_initialize_timeout")), 15000);
        }),
      ]);
    } catch (error) {
      await this.close();
      throw error;
    } finally {
      if (initializeTimer) clearTimeout(initializeTimer);
    }
    this.version = initialized.userAgent?.match(/\/([^\s]+)/)?.[1];
    this.notify("initialized", {});
    if(this.version!=="0.177.3"||resolve(initialized.codexHome??"/")!==resolve(this.config.codexHome))throw Error("capability_native_version_or_home_mismatch");
    const effective = await this.request("config/read", {
      includeLayers: true,
      cwd: this.options.cwd,
    });
    if(projectMarkers&&JSON.stringify(effective.config?.project_root_markers)!==JSON.stringify(projectMarkers))throw Error('worker_project_root_config_mismatch');
    if(this.customBridge){
      const provider=effective.config?.model_providers?.homer;
      if(effective.config?.model_provider!=='homer'||provider?.base_url!==this.customBridge.baseUrl||
        provider?.supports_websockets===true||provider?.env_key!==this.config.keyEnv||
        (effective.config?.memories?.extract_model??undefined)!==this.customBridge.settings['memories.extract_model']||
        (effective.config?.memories?.consolidation_model??undefined)!==this.customBridge.settings['memories.consolidation_model'])
        throw Error('engine_model_catalog_mismatch');
    }
    if(this.membershipWebSocket&&(effective.config?.model_provider!=='homer'||effective.config?.model_providers?.homer?.supports_websockets!==true))throw Error('engine_websocket_config_mismatch');
    if(this.config.context){
      const actual=effective.config;
      if(actual?.model!==this.config.model||actual?.model_context_window!==context!.contextWindow||actual?.model_auto_compact_token_limit!==context!.autoCompactTokenLimit||actual?.model_auto_compact_token_limit_scope!==context!.autoCompactTokenLimitScope)throw Error('engine_model_context_mismatch');
    }
    if((membershipCatalogPath&&effective.config?.model_catalog_json!==membershipCatalogPath)||
       (!deepseek&&webSearchMode&&effective.config?.web_search!==webSearchMode))throw Error('engine_model_catalog_mismatch');
    if(deepseek){
      const actual=effective.config;
      if(actual?.model!==this.config.model||actual?.model_catalog_json!==deepseekCatalogPath||actual?.model_context_window!==deepseek.contextWindow||actual?.model_auto_compact_token_limit!==deepseek.autoCompactTokenLimit||actual?.model_auto_compact_token_limit_scope!==deepseek.autoCompactTokenLimitScope||actual?.web_search!=='disabled')throw Error('engine_deepseek_config_mismatch');
      const models=await this.request('model/list',{includeHidden:true});
      const model=models.data?.find((m:any)=>m.model===this.config.model||m.id===this.config.model);
      if(!model||model.defaultReasoningEffort!=='high'||!['low','high','max'].every(e=>model.supportedReasoningEfforts?.some((r:any)=>r.reasoningEffort===e)))throw Error('engine_deepseek_catalog_mismatch');
    }
    if(probe&&!probe.memories){
      if(effective.config?.features?.memories!==false)throw Error('engine_probe_isolation_failed');
    }else if(!this.options.controlOnly){
      if(effective.config?.features?.memories!==true||effective.config?.memories?.dedicated_tools!==true)throw Error("engine_native_memory_tools_unavailable");
      if(this.config.dailyDeepSeek&&effective.config?.memories?.generate_memories!==generateMemories)throw Error("engine_memory_generation_mismatch");
    }
    this.assertInteractionMcpBoundary(effective);
    if(this.options.controlOnly)return "";
    if(this.options.nativeTools){const local=await this.request("environment/info",{environmentId:"local"});if(!local?.shell)throw Error("engine_local_environment_unavailable");}
    const layers=(effective.layers??[]).filter((layer:any)=>!layer.disabledReason);
    const configured=(key:string)=>layers.some((layer:any)=>layer.config?.[key]!=null);
    const desktopAutoReview=this.config.desktopModelSource==='codex'||membershipAutoReview;
    const approvalPolicy=configured('approval_policy')?effective.config.approval_policy:undefined;
    let approvalsReviewer=configured('approvals_reviewer')?effective.config.approvals_reviewer:undefined;
    const features=effective.config?.features;
    const rootOnly=features?.async_compaction_root_only;
    const canDefaultAsyncCompaction=this.options.nativeTools==='main'&&this.options.role!=='worker'&&
      this.config.desktopModelSource==='codex'&&!this.config.baseUrl&&effective.config?.model_provider==='openai'&&
      features&&features.async_compaction===undefined&&(rootOnly===undefined||rootOnly===true);
    let requirements;
    if(desktopAutoReview&&approvalsReviewer===undefined){
      ({requirements}=await this.request('configRequirements/read',{}));
      approvalsReviewer=requirements?.allowedApprovalsReviewers?.includes('auto_review')===false?'user':'auto_review';
    }else if(canDefaultAsyncCompaction){
      try{({requirements}=await this.request('configRequirements/read',{}));}
      catch{/* Without a policy response, leave Codex's feature configuration alone. */}
    }
    const requiredFeatures=requirements?.featureRequirements;
    const requiredRootOnly=requiredFeatures?.async_compaction_root_only;
    const featuresPolicyKnown=requirements===null||requiredFeatures===null||
      (requiredFeatures&&typeof requiredFeatures==='object'&&!Array.isArray(requiredFeatures));
    const enableAsyncCompaction=canDefaultAsyncCompaction&&featuresPolicyKnown&&
      requiredFeatures?.async_compaction===undefined&&(requiredRootOnly===undefined||requiredRootOnly===true);
    const permissionLayer=layers.find((layer:any)=>layer.name?.type==='sessionFlags'&&layer.config?.default_permissions!=null)
      ??layers.find((layer:any)=>layer.config?.default_permissions!=null||layer.config?.sandbox_mode!=null);
    const resumePermissions=this.options.threadId?{
      ...(permissionLayer?.config.default_permissions!=null
        ?{permissions:effective.config.default_permissions}
        :permissionLayer?.config.sandbox_mode!=null?{sandbox:effective.config.sandbox_mode}:{}),
    }:{};
    let workspaceBaseUrl:string|undefined;
    if(this.historyBridge){
      try{
        const account=await this.request('account/read',{refreshToken:false},AbortSignal.any([preparationSignal,AbortSignal.timeout(12000)]));
        const routing=account.workspaceRouting;
        if(account.account?.type==='chatgpt'&&routing?.backendOrigin==='https://chatgpt.com'&&routing.accountRoutingOverride==='NO_CONSTRAINT'&&
           typeof routing.chatgptAccountId==='string'&&routing.chatgptAccountId.length&&isCurrent()){
          workspaceBaseUrl=this.historyBridge.enableDefaultWorkspace(routing.chatgptAccountId);
        }
      }catch{/* Unconfirmed routing continues on the existing compatibility path. */}
    }
    const fullAccess=this.config.operationMode==='full-access';
    const params = {
      ...(selectModel?{model:this.config.model,serviceTier:this.serviceTier}:{}),
      modelProvider:this.config.baseUrl?'homer':'openai',
      ...(fullAccess?{sandbox:"danger-full-access",approvalPolicy:"never"}:{
        ...resumePermissions,
        ...((desktopAutoReview||this.options.threadId)&&approvalPolicy!==undefined?{approvalPolicy}:{}),
      }),
      ...((desktopAutoReview||this.options.threadId)&&approvalsReviewer!==undefined?{approvalsReviewer}:{}),
      // Omit fresh cwd: fixed native start otherwise implicitly trusts writable unknown projects.
      ...(resume?{cwd:this.options.cwd}:{}),
      runtimeWorkspaceRoots: [this.options.cwd],
      ...(probe&&!probe.memories?{ephemeral:true}:{}),
      developerInstructions: this.options.instructions,
      environments: this.options.nativeTools?[{environmentId:"local",cwd:this.options.cwd,runtimeWorkspaceRoots:[this.options.cwd,...(this.options.nativeTools==="main"?[this.config.workspace]:[])]}]:[],
      config: { ...(workspaceBaseUrl?{openai_base_url:workspaceBaseUrl}:{}),"skills.config": effective.config?.skills?.config??[], mcp_servers: {
        ...(interactionMcp ? { homer_interactions: interactionMcp } : {}),
      }, ...(probe&&!probe.memories?{"features.memories":false}:memorySettings),
        ...(enableAsyncCompaction?{
          'features.async_compaction':{enabled:true},
          ...(rootOnly===undefined&&requiredRootOnly===undefined?{'features.async_compaction_root_only':true}:{}),
        }:{}),
      },
    };
    if(selectModel&&this.serviceTier){
      const model=await this.modelInfo();
      // The native engine omits tiers that a model explicitly does not advertise.
      // Do not let that known downgrade look like a successful Fast request.
      if(Array.isArray(model?.serviceTiers)&&!model.serviceTiers.some((tier:any)=>tier.id===this.serviceTier))throw Error("engine_fast_unavailable");
    }
    const logical=this.options.threadId,bindings=this.options.nativeThreads;
    const saved=logical?bindings?.current(logical):undefined;
    const parentId=saved?.nativeId??logical;
    let parentProvider=saved?.provider,forked=false;
    if(migration&&(!logical||!bindings||this.options.tools.length!==0))throw Error('engine_thread_migration_invalid');
    if(migration)bindings!.assertMigrationAllowed(logical!);
    if(replaceEmpty&&(!saved||saved.nativeId!==replaceEmpty||saved.provider!==params.modelProvider||migration))
      throw Error('native_thread_owner_changed');
    if(logical&&bindings&&!replaceEmpty){
      const previous=(await this.nativeRequest('thread/read',{threadId:parentId,includeTurns:false})).thread;
      if(previous?.id!==parentId||!['openai','homer'].includes(previous.modelProvider)||saved&&saved.provider!==previous.modelProvider)throw Error('engine_native_provider_mismatch');
      parentProvider=previous.modelProvider;
      if(migration&&previous.status?.type!=='notLoaded')throw Error('native_thread_migration_source_busy');
      if(!saved&&!migration)bindings.publish(logical,logical,{nativeId:logical,provider:previous.modelProvider,parentNativeId:null},isCurrent);
      forked=!migration&&parentProvider!==params.modelProvider;
      forking=forked;
    }
    checkStartup();
    if((forked||migration)&&effective.config?.sqlite_home&&resolve(effective.config.sqlite_home)!==resolve(this.config.codexHome))throw Error('native_memory_home_mismatch');
    const memory=forked||migration?readNativeMemoryMode(this.config.codexHome,parentId!):undefined;
    const sourceGoal=(forked||migration)&&effective.config?.features?.goals===true?(await this.nativeRequest('thread/goal/get',{threadId:parentId})).goal:undefined;
    if(migration&&sourceGoal&&sourceGoal.status!=='paused'&&sourceGoal.status!=='complete')throw Error('native_thread_migration_source_busy');
    checkStartup();
    // A provider fork can inherit the parent's native permission snapshot.
    if(forked&&!desktopAutoReview&&!fullAccess)Object.assign(params,{approvalsReviewer:effective.config.approvals_reviewer??'user',approvalPolicy:effective.config.approval_policy??'on-request'});
    const restorePermissions=resume&&this.config.operationMode==='approve-for-me';
    if(restorePermissions&&(permissionLayer===undefined||approvalPolicy===undefined)){
      if(requirements===undefined)({requirements}=await this.request('configRequirements/read',{}));
      const projectTrust=desktopProjectTrust(this.options.cwd,effective.config?.projects);
      if(approvalPolicy===undefined){
        const preferred=projectTrust==='untrusted'?'untrusted':'on-request';
        const allowed=requirements?.allowedApprovalPolicies;
        const policy=allowed==null||allowed.includes(preferred)?preferred:allowed[0];
        if(policy==null)throw Error('engine_operation_mode_mismatch');
        Object.assign(params,{approvalPolicy:policy});
      }
      if(permissionLayer===undefined){
        // No explicit sandbox or named profile overrides the persisted Full access.
        // Restore bounded permissions supported by the effective project and policy.
        const preferred=projectTrust==='trusted'||projectTrust==='untrusted'?'workspace-write':'read-only';
        const allowedProfiles=requirements?.allowedPermissionProfiles;
        const managedProfile=requirements?.defaultPermissions;
        if(typeof managedProfile==='string'||allowedProfiles){
          const names=preferred==='workspace-write'?[':workspace',':read-only']:[':read-only',':workspace'];
          const profile=managedProfile??names.find(name=>allowedProfiles?.[name]===true);
          if(profile===undefined)throw Error('engine_operation_mode_mismatch');
          Object.assign(params,{permissions:profile});
        }else{
          const allowed=requirements?.allowedSandboxModes;
          const sandbox=[preferred,'read-only','workspace-write'].find(mode=>allowed==null||allowed.includes(mode));
          if(sandbox===undefined)throw Error('engine_operation_mode_mismatch');
          Object.assign(params,{sandbox});
        }
      }
      checkStartup();
    }
    if(forked)bindings!.beginFork(logical!,parentId!,this.config.baseUrl?'homer':'openai',isCurrent);
    const response=await this.nativeRequest(forked?'thread/fork':resume?'thread/resume':'thread/start',
      resume?{...params,threadId:parentId,...(forked?{deferGoalContinuation:true}:{}),excludeTurns:true}:{...params,dynamicTools:this.options.tools},
      initialThreadName?AbortSignal.any([preparationSignal,AbortSignal.timeout(15000)]):undefined);
    if(fullAccess&&(response.approvalPolicy!=='never'||response.sandbox?.type!=='dangerFullAccess'))
      throw Error('engine_operation_mode_mismatch');
    if(restorePermissions){
      const expected=params as {sandbox?:string;permissions?:string;approvalPolicy?:unknown};
      const sandboxType=({'read-only':'readOnly','workspace-write':'workspaceWrite','danger-full-access':'dangerFullAccess'} as Record<string,string>)[expected.sandbox??''];
      const actualSandbox=response.sandbox?.type;
      // Codex narrows legacy workspace-write when Windows sandboxing is disabled.
      const windowsReadOnly=process.platform==='win32'&&sandboxType==='workspaceWrite'&&
        actualSandbox==='readOnly'&&response.sandbox?.networkAccess===false;
      const sandboxMatches=windowsReadOnly||sandboxType===actualSandbox&&sandboxType!==undefined&&
        (actualSandbox!=='workspaceWrite'||response.sandbox?.networkAccess===(effective.config?.sandbox_workspace_write?.network_access??false));
      if((expected.permissions!==undefined?response.activePermissionProfile?.id!==expected.permissions:!sandboxMatches)||
        JSON.stringify(response.approvalPolicy)!==JSON.stringify(expected.approvalPolicy))throw Error('engine_operation_mode_mismatch');
    }
    if(desktopAutoReview&&response.approvalsReviewer!==approvalsReviewer)
      throw Error(restorePermissions||fullAccess?'engine_operation_mode_mismatch':'engine_approval_config_mismatch');
    if(desktopAutoReview&&!fullAccess&&!restorePermissions&&approvalPolicy!==undefined&&
      JSON.stringify(response.approvalPolicy)!==JSON.stringify(approvalPolicy))throw Error('engine_approval_config_mismatch');
    const actual=response.thread?.id;
    if(typeof actual!=='string'||resume&&!forked&&actual!==parentId)throw Error('engine_resume_thread_mismatch');
    if((migration||replaceEmpty)&&(!actual||actual===parentId||response.thread.forkedFromId!=null||bindings!.segment(actual)))throw Error('engine_thread_migration_invalid');
    if(bindings&&(response.thread.modelProvider!==params.modelProvider||response.modelProvider!==params.modelProvider||forked&&(actual===parentId||response.thread.forkedFromId!==parentId)))throw Error('engine_native_provider_mismatch');
    checkStartup();
    this.threadId=logical??actual;this.nativeThreadId=actual;
    if(memory!==undefined){
      await this.nativeRequest('thread/memoryMode/set',{threadId:actual,mode:memory});
      await confirmNativeMemoryMode(this.config.codexHome,actual,memory,isCurrent);
    }
    if(forked&&sourceGoal!==undefined){
      const childGoal=(await this.nativeRequest('thread/goal/get',{threadId:actual})).goal;
      if(childGoal&&childGoal.threadId!==actual||JSON.stringify(childGoal?{...childGoal,threadId:parentId}:childGoal)!==JSON.stringify(sourceGoal))throw Error('engine_native_goal_mismatch');
    }
    if(this.config.desktopModelSource==='codex'&&selectModel)
      await this.request('thread/settings/update',{threadId:this.threadId,model:this.config.model,effort:effectiveEffort(this.config.effort,this.options.role),serviceTier:this.serviceTier});
    // Turn effort:null inherits ambient settings; replace only the membership thread's reasoning state.
    if(this.config.context&&this.config.effort===null)
      await this.request('thread/settings/update',{threadId:this.threadId,collaborationMode:{mode:'default',settings:{model:this.config.model,reasoning_effort:null,developer_instructions:''}},summary:'none'});
    this.resumable = !!this.options.threadId&&!replaceEmpty;
    if (this.options.interactionMcp) {
      const inventory = await this.request("mcpServerStatus/list", { threadId: this.threadId, serverName: "homer_interactions", detail: "full", limit: 100 });
      const trusted = inventory.data?.find((entry: any) => entry.name === "homer_interactions");
      if (JSON.stringify(Object.keys(trusted?.tools ?? {}).sort()) !== JSON.stringify(catalog.map(tool => tool.name).sort()))
        throw new Error("engine_interaction_tools_unavailable");
    }
    if(this.options.nativeTools){this.appliedVersion=effective.layers?.find((l:any)=>l.name?.type==="user"&&resolve(l.name.file)===resolve(this.config.codexHome,"config.toml"))?.version;await this.refreshBackground();}
    if(initialThreadName){
      checkStartup();
      if(!actual||response.thread.name||bindings?.segment(actual))throw Error('engine_initial_thread_name_conflict');
      // Naming persists the native thread before the desktop publishes its ID.
      const result=await this.nativeRequest('thread/name/set',{threadId:actual,name:initialThreadName},
        AbortSignal.any([preparationSignal,AbortSignal.timeout(15000)]));
      if(!result||typeof result!=='object'||Array.isArray(result)||Object.keys(result).length)throw Error('engine_initial_thread_name_unconfirmed');
      checkStartup();
    }
    if(migration){
      if(this.nativeBusy||!isCurrent())throw Error('native_thread_owner_changed');
      await this.nativeRequest('thread/inject_items',{threadId:actual,items:[{type:'message',role:'user',content:[{type:'input_text',text:migration.handoff}]}]});
      bindings!.publishMigration(logical!,parentId!,parentProvider!,{nativeId:actual,provider:params.modelProvider as 'openai'|'homer',parentNativeId:parentId!},isCurrent,migration.commit);
      this.migrationCommitted=true;
    }else if(bindings){
      if(replaceEmpty)checkStartup();
      bindings.publish(this.threadId!,parentId??actual,{nativeId:actual,provider:params.modelProvider as 'openai'|'homer',parentNativeId:forked||replaceEmpty?parentId!:saved?.parentNativeId??null},isCurrent);
    }
    this.emit("thread", this.threadId);
    return this.threadId!;
  }
  private send(value: unknown) {
    if (this.stdinFailed) throw Error("engine_stdin_closed");
    if (!this.child || this.exited || this.stdoutEnded) throw new Error("engine_disconnected");
    this.child.stdin.write(JSON.stringify(value) + "\n");
  }
  private notify(method: string, params: unknown) {
    this.send({ method, params });
  }
  request(method: string, params: unknown, signal?: AbortSignal): Promise<any> {
    if (method === 'mcpServer/tool/call' && (this.active || this.preparation || this.compaction || signal))
      return Promise.reject(Error('interaction_scope_denied'));
    const native=this.nativeThreadId,logical=this.threadId;
    const mapped=native&&logical&&native!==logical&&params&&typeof params==='object'&&(params as any).threadId===logical?{...params,threadId:native}:params;
    return this.nativeRequest(method,mapped,signal).then(result=>native&&logical&&native!==logical&&result?.thread?.id===native?{...result,thread:{...result.thread,id:logical}}:result);
  }
  async workerRolloutPath(nativeId:string):Promise<string|undefined>{
    const {thread}=await this.nativeRequest('thread/read',{threadId:nativeId,includeTurns:false},AbortSignal.timeout(2000));
    return thread?.id===nativeId&&typeof thread.path==='string'?thread.path:undefined;
  }
  private nativeRequest(method: string, params: unknown, signal?: AbortSignal): Promise<any> {
    if (this.closing) return Promise.reject(new Error("engine_closed"));
    if (this.failure) return Promise.reject(this.failure);
    if(this.stdinFailed)return Promise.reject(Error("engine_stdin_closed"));
    if(this.exited||this.stdoutEnded)return Promise.reject(Error("engine_disconnected"));
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = ++this.sequence;
    const abort = () => {
      const waiter = this.pending.get(id);
      if (this.pending.delete(id)) waiter?.reject(signal?.reason);
    };
    const reply = new Promise((resolve, reject) => {
      // A lost receipt does not prove an operation failed. Keep its id until
      // native response/error or transport shutdown; never replay mutations.
      const active=method==='turn/start'?this.active:undefined;
      const onAck=active?.bindStart;
      if(active)active.bindStart=undefined;
      this.pending.set(id, { method, resolve, reject, onAck });
      signal?.addEventListener('abort', abort, {once:true});
      try {
        this.send({ id, method, params });
      } catch (e) {
        this.pending.delete(id);
        reject(e);
      }
    });
    return signal ? reply.finally(()=>signal.removeEventListener('abort',abort)) : reply;
  }
  private projectRoot<T extends {threadId?:string}>(value:T):T&{nativeThreadId?:string}{
    return this.nativeThreadId&&this.threadId&&this.nativeThreadId!==this.threadId&&value?.threadId===this.nativeThreadId
      ?{...value,threadId:this.threadId,nativeThreadId:this.nativeThreadId}:value;
  }
  private sourceSnapshot(config:Config){
    return JSON.stringify([config.desktopModelSource,config.baseUrl,config.keyEnv,config.requiresOpenaiAuth,config.dailyDeepSeek,config.supportsWebSocket]);
  }
  private fail(error: Error, drained = false) {
    this.failureChecks.abort();
    if(this.active&&!this.active.settling&&this.threadId&&this.turnId)this.emit('turnUnavailable',{threadId:this.threadId,turnId:this.turnId});
    this.nativeRequests.close();
    if (!this.closing) {this.failure = error;this.preparation=undefined;}
    for (const p of this.pending.values()) {
      p.reject(drained&&p.receiptError ? p.receiptError : new EngineRpcUnconfirmed(engineError(error)));
    }
    this.pending.clear();
    if (this.compaction) {
      this.compaction.reject(error);
      this.compaction = undefined;
    }
    if (this.active) {
      this.active.reject(error);
      this.active = undefined;
    }
  }
  private async readMain(child: ChildProcessWithoutNullStreams, drain?: { deadlineError?: Error }) {
    const current = () => this.child === child && !this.closing && !this.failure;
    let tail: Buffer | undefined, bytes = 0, frames = 0, started = performance.now();
    let batch: (Omit<MainTextBatch, 'deltas'> & {deltas: string[]; bytes: number}) | undefined;
    const flushText = () => {
      if (!batch) return;
      const {threadId, turnId, itemId, deltas,bytes:batchSize} = batch;
      batch = undefined;
      const handling=hostWorkStart();
      try{
        this.active!.onTextBatch!({threadId, turnId, itemId, deltas});
        this.rememberText(itemId, deltas.join(''));
      }finally{
        if(handling)recordHostTrace('native_deltas',{enginePid:child.pid,turn:this.diagnosticTurn,startedMs:handling,
          handledMs:hostWorkStart(),count:deltas.length,bytes:batchSize});
      }
    };
    const nextBatch = async () => {
      await yieldToHost();
      frames = 0;
      started = performance.now();
    };
    const budgetSpent = () => frames >= 8 || performance.now() - started >= 4;
    const dispatch = (line: string,readMs?:number): Promise<void> | undefined => {
      if (!frames) started = performance.now();
      frames++;
      const decoding=hostWorkStart();
      let message;
      try { message = JSON.parse(line); }
      catch (error) { flushText(); throw error; }
      const decoded=hostWorkStart();
      const value = message?.params;
      const active = this.active;
      // Only the accepted user's ordinary text can pass without dispatching
      // a protocol frame. Flush before running callbacks or yielding control.
      if(active?.onTextBatch && !active.settling && !active.deltaFenced &&
        message?.id === undefined && message?.method === 'item/agentMessage/delta' &&
        this.turnId && value?.turnId === this.turnId && value.threadId === (this.nativeThreadId ?? this.threadId) &&
        typeof value.itemId === 'string' && typeof value.delta === 'string' &&
        !active.messages.some(item => item.itemId === value.itemId)) {
        const size = Buffer.byteLength(line);
        if(size <= 2 * 1024 * 1024){
          if(decoding&&this.sampleTextFrame(decoding,decoded))recordHostWork('main_text',decoding,decoded,{
            enginePid:child.pid,turn:this.diagnosticTurn,readMs,
            ...(readMs===undefined?{replayed:true}:{}),bytes:size});
          if(batch && (batch.itemId !== value.itemId || batch.bytes + size > 128 * 1024)) flushText();
          batch ??= {threadId: this.threadId!, turnId: this.turnId, itemId: value.itemId, deltas: [], bytes: 0};
          batch.deltas.push(value.delta);
          batch.bytes += size;
          const yieldNow=budgetSpent();
          if(batch.bytes >= 128 * 1024 || yieldNow) flushText();
          if(yieldNow || budgetSpent()){flushText();return nextBatch();}
          return;
        }
      }
      flushText();
      // A rejection from the synchronous prefix must fence the next frame.
      // Pending interactions and diagnostic RPCs continue independently.
      void this.receive(line, {message,startedMs:decoding,decodedMs:decoded,readMs},readMs===undefined).catch(() => {
        if(current())this.fail(Error("engine_invalid_message"));
      });
      return Promise.resolve().then(() => budgetSpent() ? nextBatch() : undefined);
    };
    try {
      input: for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
        const readMs=hostWorkStart();
        // Pull the next chunk only after consuming this one. The stream owns
        // its normal high-water mark. We keep at most one incomplete frame.
        for (let offset = 0; offset < chunk.length;) {
          if(!current())return;
          if(drain?.deadlineError)break input;
          const delimiter = chunk.indexOf(10, offset);
          const part = chunk.subarray(offset, delimiter < 0 ? chunk.length : delimiter);
          const size = bytes + part.length;
          const lastByte = part.at(-1) ?? tail?.[bytes-1];
          if(size > MAX_NATIVE_FRAME_BYTES + (lastByte===13?1:0)){flushText();throw Error("engine_message_too_large");}
          let frame = part;
          if(tail || delimiter < 0){
            if(!tail || size > tail.length){
              const next = Buffer.allocUnsafe(Math.min(MAX_NATIVE_FRAME_BYTES+1,Math.max(size,(tail?.length??2048)*2)));
              tail?.copy(next,0,0,bytes);
              tail = next;
            }
            part.copy(tail,bytes);
            bytes = size;
            if(delimiter < 0)break;
            frame = tail.subarray(0,bytes);
            tail = undefined;
          }
          bytes = 0;
          offset = delimiter + 1;
          const dispatched=dispatch(frame.toString("utf8",0,frame.at(-1)===13?frame.length-1:frame.length),readMs);
          if(dispatched)await dispatched;
          if(!current())return;
          const active = this.active;
          if(this.turnId && active?.earlyEvents.length){
            while(current() && !drain?.deadlineError && this.active===active && active.earlyEvents.length){
              const replayed=dispatch(active.earlyEvents.shift()!);
              if(replayed)await replayed;
            }
            active.earlyEvents.length = 0;
            active.earlyBytes = 0;
            if(!current())return;
          }
        }
        flushText();
      }
    }catch(error){
      if(!drain?.deadlineError||error!==drain.deadlineError){
        if(current())this.fail(Error("engine_invalid_message"));
        return;
      }
    }
    if(current())await this.finishMainInput(child,drain?.deadlineError??Error(this.stdinFailed?"engine_stdin_closed":"engine_disconnected"));
  }
  private async finishMainInput(child: ChildProcessWithoutNullStreams, error: Error) {
    this.stdoutEnded=true;
    // A confirmed terminal still owns its result if account diagnosis is pending.
    try{await this.active?.finishAtEof?.();}
    catch{error=Error("engine_invalid_message");}
    if(this.child===child&&!this.closing&&!this.failure)this.fail(error,true);
  }
  private rememberText(itemId: string, delta: string) {
    const active=this.active!, partial=active.partialMessages??=new Map();
    const prior=partial.get(itemId);
    partial.set(itemId,{itemId,phase:prior?.phase??null,text:(prior?.text??'')+delta});
    const order=active.messageOrder??=[];
    if(!order.includes(itemId))order.push(itemId);
  }
  private sampleTextFrame(startedMs:number,handledMs:number){
    // Measure every slow frame and sample the repeated fast ones per engine.
    if(handledMs-startedMs<4&&handledMs-this.lastTextSampleMs<250)return false;
    this.lastTextSampleMs=handledMs;
    return true;
  }
  private receive(line: string, parsed?: {message:any;startedMs:number;decodedMs:number;readMs?:number},replayed=false): Promise<void> {
    const start=hostWorkStart();
    try{
      const bytes=Buffer.byteLength(line);
      if(bytes>MAX_NATIVE_FRAME_BYTES)throw Error("engine_message_too_large");
      const message=parsed ? parsed.message : JSON.parse(line);
      const decoded=hostWorkStart();
      const kind=message?.id===undefined?'notification':message.method?'request':'reply';
      const method=start&&(kind==='reply'?this.pending.get(message.id)?.method:message.method);
      try{return this.receiveMessage(message,line,bytes);}
      finally{
        const startedMs=parsed?.startedMs??start;
        if(start&&(this.options.role==='main'||this.options.role==='worker')&&
          (method!=='item/agentMessage/delta'||this.sampleTextFrame(startedMs,hostWorkStart())))
          recordHostWork(`${this.options.role}_native_${kind}`,startedMs,parsed?.decodedMs??decoded,
            {enginePid:this.pid,turn:this.diagnosticTurn,...(replayed?{replayed}:{readMs:parsed?.readMs??start}),bytes,
              method:diagnosticMethods.has(method)?method:'other'});
      }
    }catch(error){return Promise.reject(error);}
  }
  private async receiveMessage(m: any, line: string, bytes: number) {
    // 0.163 also pushes the complete Apps catalog as a notification (observed
    // 6.7 MB). It has no model payload or business callback; queries stay native.
    if(m.id===undefined&&m.method==='app/list/updated'&&Array.isArray(m.params?.data))return;
    // Fixed native plugin catalogs currently exceed 15 MB. Only a response to
    // one of our native catalog requests receives the larger bounded quota.
    const catalog=!m.method&&["plugin/list","plugin/search","plugin/read","skills/list","app/list"].includes(this.pending.get(m.id)?.method??"");
    const nativeImage=this.options.nativeTools&&this.active&&m.method==='item/completed'&&m.params?.item?.type==='imageGeneration'&&m.params.threadId===(this.nativeThreadId??this.threadId)&&(!this.turnId||m.params.turnId===this.turnId);
    if(bytes>2*1024*1024&&!catalog&&!nativeImage)throw Error("engine_message_too_large");
    if (m.id !== undefined && !m.method) {
      const p = this.pending.get(m.id);
      if (p) {
        if(p.checking)return;
        let error:Error|undefined;
        if(m.error){
          p.checking=true;
          if(this.batchesInput)p.receiptError=rpcError(m.error);
          error=await this.modelError(m.error,p.method==='turn/start'||p.method==='thread/compact/start'||!!this.options.chatgptModel&&['thread/start','thread/resume','thread/fork','thread/settings/update'].includes(p.method));
          if(this.pending.get(m.id)!==p)return;
        }else p.onAck?.(m.result);
        this.pending.delete(m.id);
        if(!error&&p.method==='config/read'){
          const config=m.result?.config,provider=config?.model_provider??(this.config.baseUrl?'homer':'openai'),info=config?.model_providers?.[provider];
          this.websocketSupported=!!config&&!this.options.controlOnly&&(this.config.desktopModelSource==='codex'&&provider==='openai'&&(info?info.supports_websockets===true:true)||this.membershipWebSocket&&provider==='homer'&&info?.supports_websockets===true);
        }
        error ? p.reject(error) : p.resolve(m.result);
        this.emitIdle();
      }
      return;
    }
    if(m.method==='skills/changed'&&m.id===undefined)this.skillCatalog=undefined;
    const raw=m.params,p=this.projectRoot(raw);
    // The RPC acknowledgement is authoritative. Notifications can precede it;
    // hold them until the accepted turn ID and onStarted callback are bound.
    if (this.active && !this.turnId && (p?.threadId === this.threadId||this.options.role==='worker') && (p?.turnId || p?.turn?.id)) {
      if(this.batchesInput){
        this.active.earlyBytes+=bytes;
        if(this.active.earlyEvents.length>=MAX_EARLY_FRAMES||this.active.earlyBytes>MAX_NATIVE_FRAME_BYTES)
          throw Error("engine_early_messages_too_large");
      }
      this.active.earlyEvents.push(line);
      return;
    }
    if (m.id !== undefined) {
      if(this.batchesInput&&!this.available)return;
      const child=this.child;
      this.serverRequests++;
      try{
      if(raw?.threadId&&(this.nativeThreadId??this.threadId)!==raw.threadId&&
        (raw.threadId===this.threadId||this.options.nativeThreads?.segment(raw.threadId))){
        this.send({id:m.id,error:{code:-32001,message:'interaction_scope_denied'}});return;
      }
      const item = this.nativeItems.get(JSON.stringify([raw?.threadId,raw?.turnId,raw?.itemId]));
      const workerCommand = this.options.role === 'worker' && item?.type === 'commandExecution' &&
        m.method === 'item/commandExecution/requestApproval';
      const fallbackCommand = raw?.command == null && item?.command && (!workerCommand || !raw?.approvalId);
      // The original Worker RPC already has its own actions and decisions.
      // Keep only the same-item facts needed to corroborate or fill its command.
      const operation = workerCommand ? {
        id:item.id, type:item.type, cwd:item.cwd,
        ...(raw.command != null && raw.command !== item.command ? {command:item.command} : {}),
      } : item;
      const details = item ? { ...raw, operation, ...(fallbackCommand ? { command: item.command } : {}) } : raw;
      if (await this.nativeRequests.receive(m.id, m.method, details)) return;
      if(this.batchesInput&&(!this.available||this.child!==child))return;
      let result: unknown;
      if (m.method === "item/tool/call") {
        if (
          p.threadId !== this.threadId ||
          p.turnId !== this.turnId ||
          !this.options.tools.some(tool=>tool.name===p.tool) ||
          this.closing || !this.active || this.active.settling
        ) {
          result = {
            success: false,
            contentItems: [{ type: "inputText", text: "tool_scope_denied" }],
          };
        } else {
          let response = this.toolResponses.get(p.callId);
          if (!response) {
            response = (async () => {
              try {
                return {
                  success: true,
                  contentItems: [
                    {
                      type: "inputText",
                      text: JSON.stringify(await this.handleTool(p)),
                    },
                  ],
                };
              } catch (e) {
                return {
                  success: false,
                  contentItems: [{ type: "inputText", text: engineError(e)==='membership_media_use_mcp'
                    ? 'The legacy media entry did not submit anything. Use the matching homer_interactions MCP tool. If an earlier submission is unconfirmed, do not submit it again.'
                    : engineError(e) }],
                };
              }
            })();
            this.toolResponses.set(p.callId, response);
          }
          const owner=this.active,turnId=this.turnId;
          result = await response;
          if(owner&&!owner.settling&&this.active===owner&&turnId===this.turnId&&this.executionEnabled){owner.execution.evidence({type:'dynamicToolCall',...(result as object)});this.publishExecution(owner);}
        }
      } else {
        this.send({
          id: m.id,
          error: { code: -32601, message: "Homer M0 refuses this capability" },
        });
        this.emit("denied", m.method);
        return;
      }
      if (!this.exited && !this.closing && (!this.batchesInput || this.available && this.child===child)) {
        const bound = this.active && !this.active.settling && p?.threadId === this.threadId && p?.turnId === this.turnId;
        this.send({ id: m.id, result: bound ? result : { success: false, contentItems: [{ type: "inputText", text: "tool_scope_denied" }] } });
      }
      return;
      }finally{this.serverRequests--;this.emitIdle();}
    }
    if(m.method==='account/updated'){this.emit('accountUpdated');return;}
    if(m.method==='account/login/completed'){this.emit('accountLoginCompleted',{loginId:typeof p?.loginId==='string'?p.loginId:null,success:p?.success===true});return;}
    if(m.method==='mcpServer/oauthLogin/completed'){this.emit('oauthCompleted',{success:p?.success===true});return;}
    // Callback ownership is the connection/parent segment. Child completion
    // never completes the parent turn or enters its public output projection.
    if (m.method === 'serverRequest/resolved') this.nativeRequests.resolved(raw?.threadId, raw?.requestId);
    if (m.method === 'turn/completed') this.nativeRequests.endTurn(raw?.turn?.id, raw?.threadId);
    if(this.options.role==='worker'&&this.turnId&&(!this.closing&&!this.exited||m.method==='item/completed')&&['item/started','item/completed'].includes(m.method)&&
      typeof raw?.threadId==='string'&&typeof raw.turnId==='string'&&typeof raw.item?.id==='string'&&
      ['commandExecution','fileChange','mcpToolCall','dynamicToolCall','imageGeneration'].includes(raw.item.type)){
      const root=this.nativeThreadId??this.threadId,completed=m.method==='item/completed';
      const owned=raw.threadId===root?raw.turnId===this.turnId:raw.threadId!==this.threadId&&!this.options.nativeThreads?.segment(raw.threadId);
      if(owned&&(this.active||completed)){
        const effect=safeNativeProcess(raw.threadId,raw.turnId,raw.item,completed);
        if(effect)this.emit('nativeWorkerEffect',{nativeId:raw.threadId,turnId:raw.turnId,itemId:effect.itemId,status:effect.status,completed,ownerNativeId:root,ownerTurnId:this.turnId});
      }
    }
    if (m.method === 'item/started' && this.active && !this.active.settling && !this.closing &&
        (this.options.role === 'worker' || p?.threadId === this.threadId && p?.turnId === this.turnId) &&
        ['fileChange','commandExecution'].includes(p?.item?.type))
      this.nativeItems.set(JSON.stringify([raw.threadId,raw.turnId,raw.item.id]),raw.item);
    if (raw?.threadId !== (this.nativeThreadId??this.threadId)) return;
    if(this.active?.settling&&(p.turnId===this.turnId||p.turn?.id===this.turnId)){
      if(this.options.nativeTools==='worker'&&m.method==='item/completed')this.publishNativeProcess(m.method,p);
      return;
    }
    if(m.method==='turn/plan/updated'&&this.active&&p.turnId===this.turnId&&Array.isArray(p.plan))this.emit('publicPlan',{threadId:p.threadId,turnId:p.turnId,plan:p.plan});
    const compact = this.compaction;
    if (compact&&!compact.settling) {
      // Compact's ACK has no turn id. Its new native turn/item binds the
      // completion; unrelated and duplicate item notifications cannot finish it.
      if (m.method === "turn/started" && !compact.turnId && p.turn.id !== this.turnId)
        compact.turnId = p.turn.id;
      if (m.method === "item/started" && p.item?.type === "contextCompaction" && (!compact.turnId || compact.turnId === p.turnId)) {
        compact.turnId = p.turnId;
        compact.itemId = p.item.id;
      }
      if (m.method === "item/completed" && p.item?.type === "contextCompaction" && p.turnId === compact.turnId && p.item.id === compact.itemId)
        compact.itemCompleted=true;
      if (m.method === "turn/completed" && p.turn.id === compact.turnId){
        compact.settling=true;
        if(p.turn.status==="completed"&&compact.itemCompleted){compact.resolve();return;}
        const error=p.turn.error?await this.modelError(p.turn.error):new Error(p.turn.status === "interrupted" ? "engine_compact_interrupted" : "engine_compact_unconfirmed");
        if(this.compaction===compact)compact.reject(error);
      }
    }
    if(p.item?.type==='contextCompaction'&&typeof p.item.id==='string'&&['item/started','item/completed'].includes(m.method)&&
      (this.active&&p.turnId===this.turnId||compact&&!compact.settling&&p.turnId===compact.turnId))
      this.emit('contextCompaction',{state:m.method==='item/completed'?'completed':'started',threadId:p.threadId,turnId:p.turnId,itemId:p.item.id});
    if(this.active&&p.turnId===this.turnId&&m.method==='item/completed'&&this.executionEnabled){
      if(p.item?.type==='contextCompaction'&&typeof p.item.id==='string')this.active.execution.compact(p.item.id);
      else if(typeof p.item?.id==='string'){
        const seen=this.active.evidenceItems??=new Set<string>();
        if(!seen.has(p.item.id)){seen.add(p.item.id);this.active.execution.evidence(p.item);}
      }
      this.publishExecution(this.active);
    }
    if(m.method==='error'&&p.willRetry===true&&this.active&&p.threadId===this.threadId&&p.turnId===this.turnId){
      const info=p.error?.codexErrorInfo;
      const connectionIssue=!!info&&typeof info==='object'&&['httpConnectionFailed','responseStreamConnectionFailed','responseStreamDisconnected'].some(key=>Object.hasOwn(info,key));
      // There is no upstream delta offset across native stream retries.
      this.active.deltaFenced=true;
      if(this.active.reasoningSummary)this.active.reasoningSummary.text='';
      this.emit('turnRetry',{threadId:p.threadId,turnId:p.turnId,...(connectionIssue?{connectionIssue:true}:{})});
    }
    if(m.method==='item/completed'&&p.item?.type==='imageGeneration'&&p.item.status==='completed'&&!p.item.failure&&p.threadId===this.threadId&&p.turnId===this.turnId&&this.active&&this.options.nativeTools){
      const seen=this.active.nativeImageItems??=new Set<string>();
      if(!seen.has(p.item.id)){
        seen.add(p.item.id);
        try{
          const file=materializeNativeImage(this.options.cwd,this.threadId!,p.item.id,p.item.result,p.item.savedPath,this.config.codexHome,!this.active.savedImagePathsOnly);
          if(file.fallback||this.active.savedImagePathsOnly)(this.active.nativeOutputPaths??=[]).push(file.path);
          this.emit('nativeGeneratedFile',{threadId:p.threadId,turnId:p.turnId,...file});
        }
        catch(error){this.active.nativeOutputError=engineError(error);}
      }
    }
    if (m.method === "item/started" && p.turnId === this.turnId && this.options.nativeTools && p.item?.type==='commandExecution') this.backgroundActivity(true);
    if(m.method==='item/completed'&&p.item?.type==='commandExecution'&&this.options.nativeTools)void this.refreshBackground();
    if (m.method === "turn/started" && this.active && p.turn.id === this.turnId) {
      this.emit("turn", p.turn.id);
      this.emit('turnTiming',{threadId:p.threadId,turnId:p.turn.id,...turnTiming(p.turn)});
    }
    // Worker terminal observations may outlive their turn. The service accepts
    // them only against an already retained exact call/epoch, never as new work.
    if(['item/started','item/completed'].includes(m.method)&&(p.turnId===this.turnId&&this.active||this.options.nativeTools==='worker'&&m.method==='item/completed')){
      this.publishNativeProcess(m.method,p);
    }
    if(this.active&&this.turnId&&p.turnId===this.turnId&&!this.closing){
      const active=this.active,prior=active.reasoningSummary;
      if(['item/started','item/completed'].includes(m.method)&&p.item?.type==='reasoning'&&typeof p.item.id==='string'&&p.item.id){
        const item=p.item;
        if(!(prior&&prior.itemId===item.id&&prior.completed&&m.method==='item/started')&&
          (!prior||prior.itemId===item.id||!prior.itemIds.has(item.id))&&Array.isArray(item.summary)&&item.summary.every((text:unknown)=>typeof text==='string')){
          const summaryIndex=Math.max(0,item.summary.length-1);
          if(!prior||prior.itemId!==item.id||summaryIndex>=prior.summaryIndex){
            active.reasoningSummary={itemId:item.id,itemIds:prior?.itemIds??new Set(),summaryIndex,text:(item.summary[summaryIndex]??'').slice(0,4096),completed:m.method==='item/completed'};
          }
        }
      }else if(m.method==='item/reasoning/summaryTextDelta'&&!active.deltaFenced&&typeof p.itemId==='string'&&p.itemId&&Number.isSafeInteger(p.summaryIndex)&&p.summaryIndex>=0&&typeof p.delta==='string'&&(!prior||prior.itemId===p.itemId&&!prior.completed&&p.summaryIndex>=prior.summaryIndex)){
        active.reasoningSummary={itemId:p.itemId,itemIds:prior?.itemIds??new Set(),summaryIndex:p.summaryIndex,text:((prior&&prior.summaryIndex===p.summaryIndex?prior.text:'')+p.delta).slice(0,4096)};
      }
      const summary=active.reasoningSummary;
      if(summary&&summary!==prior){
        // Retain identities, never old text, to reject earlier item replays.
        summary.itemIds.add(summary.itemId);
        const text=activitySummaryText(summary.text);
        if(text)this.emit('reasoningSummary',{threadId:p.threadId,turnId:p.turnId,text});
      }
    }
    if (m.method === "thread/tokenUsage/updated" && p.turnId === this.turnId && this.active) {
      this.active.usage = p.tokenUsage;
      this.active.execution.usage(p.tokenUsage);
      this.usageBaseline=executionCounters(p.tokenUsage?.total);
      if(this.executionEnabled)this.publishExecution(this.active);else this.emit("usage",p.tokenUsage);
    }
    if (['item/started','item/completed'].includes(m.method) && p.item?.type === 'agentMessage' && p.threadId === this.threadId && p.turnId === this.turnId && this.active && !this.active.messages.some(item=>item.itemId===p.item.id)) {
      const order=this.active.messageOrder??=[];if(!order.includes(p.item.id))order.push(p.item.id);
      this.emit('agentMessage', { threadId:p.threadId, turnId:p.turnId, itemId:p.item.id, phase:p.item.phase, text:p.item.text, completed:m.method==='item/completed' });
    }
    if (m.method === "item/agentMessage/delta" && p.threadId === this.threadId && p.turnId === this.turnId && this.active && !this.active.deltaFenced && !this.active.messages.some(item=>item.itemId===p.itemId) && typeof p.delta === "string") {
      this.rememberText(p.itemId, p.delta);
      this.emit('agentMessage', { threadId:p.threadId, turnId:p.turnId, itemId:p.itemId, delta:p.delta, completed:false });
      this.emit("textDelta", { threadId: p.threadId, turnId: p.turnId, itemId: p.itemId, delta: p.delta });
    }
    if (
      m.method === "item/completed" &&
      p.item.type === "agentMessage" &&
      p.threadId === this.threadId &&
      p.turnId === this.turnId &&
      this.active
    )
    {
      const item={itemId:p.item.id,phase:p.item.phase??null,text:p.item.text};
      const index=this.active.messages.findIndex(m=>m.itemId===item.itemId);
      if(index<0)this.active.messages.push(item);
    }
    if (
      m.method === "turn/completed" &&
      p.threadId === this.threadId &&
      p.turn.id === this.turnId &&
      this.active
    ) {
      const a = this.active;
      if(a.settling)return;
      a.settling=true;
      if(a.execution.snapshot.stopReason&&a.partialMessages)for(const message of a.partialMessages.values())if(!a.messages.some(m=>m.itemId===message.itemId))a.messages.push(message);
      // summary/notLoaded are display projections, never full source snapshots.
      // Keep the turn bound until every source update has reached persistence.
      if(p.turn.itemsView==='full'){
        const items=(p.turn.items??[]).filter((item:any)=>item.type==='agentMessage');
        const protocolOrder=(p.turn.items??[]).map((item:any)=>item.id);
        for(const [index,item] of items.entries()){
          const prior=a.messages.find(message=>message.itemId===item.id);
          this.emit('agentMessage',{threadId:p.threadId,turnId:p.turn.id,itemId:item.id,phase:item.phase??null,text:item.text,
            completed:p.turn.status==='completed'||!!prior,snapshot:true,...(index===items.length-1?{order:protocolOrder}:{})});
        }
        const order=a.messageOrder??=[];
        for(const item of items)if(!order.includes(item.id))order.push(item.id);
        const rank=new Map(items.map((item:any,index:number)=>[item.id,index]));
        const slots=order.flatMap((id,index)=>rank.has(id)?[index]:[]);
        const sorted=slots.map(index=>order[index]!).sort((a,b)=>(rank.get(a) as number)-(rank.get(b) as number));
        slots.forEach((slot,index)=>{order[slot]=sorted[index]!;});
        for(const item of items){
          const message={itemId:item.id,phase:item.phase??null,text:item.text},index=a.messages.findIndex(m=>m.itemId===item.id);
          if(index<0)a.messages.push(message);else a.messages[index]=message;
        }
      }
      if(a.messageOrder)a.messages.sort((x,y)=>a.messageOrder!.indexOf(x.itemId)-a.messageOrder!.indexOf(y.itemId));
      const timing=turnTiming(p.turn);
      recordHostTrace('native_terminal',{role:this.options.role,enginePid:this.pid,turn:this.diagnosticTurn,monotonicMs:hostWorkStart(),
        nativeEndedAtMs:timing.endedAtMs});
      try{this.emit('turnTerminal',{threadId:p.threadId,turnId:p.turn.id,...timing});}
      catch(error){a.reject(error instanceof Error?error:Error('engine_terminal_observer_failed'));throw error;}
      const finish = (errorCode?: string) => {
        if(this.active!==a)return;
        this.active = undefined;
        const result:TurnResult={status:p.turn.status,text:a.messages.map(m=>m.text).join('\n').trim(),messages:a.messages,...(errorCode?{errorCode}:{}),usage:a.usage,...(a.nativeOutputError?{nativeOutputError:a.nativeOutputError}:{}),...(a.nativeOutputPaths?.length?{nativeOutputPaths:a.nativeOutputPaths}:{})};
        try{
          this.emit('nativeCompleted',{threadId:p.threadId,turnId:p.turn.id,status:p.turn.status,result});
        }catch(error){const failure=error instanceof Error?error:Error('engine_terminal_observer_failed');a.reject(failure);throw failure;}
        // Worker returns before background refresh. Main retains its refresh boundary.
        if(this.options.role==='worker')a.resolve(result);
        return this.refreshBackground().then(()=>{
          this.emit('nativeBackgroundRefreshed',{turnId:p.turn.id,status:p.turn.status});
          if(this.options.role!=='worker')a.resolve(result);
        }).catch(error=>{a.reject(error);throw error;});
      };
      const stopReason=a.execution.snapshot.stopReason;
      if(!stopReason&&p.turn.error){
        const nativeError=this.requestError(p.turn.error).message;
        if(this.batchesInput&&!this.available)return finish(nativeError);
        if(this.batchesInput)a.finishAtEof=()=>finish(nativeError);
        return finish((await this.modelError(p.turn.error)).message);
      }
      return finish(stopReason);
    }
  }
  private get liveModelSettings(){
    return this.config.desktopModelSource==='codex'||this.config.desktopModelSource==='website'&&!!this.config.member;
  }
  private async applyTurnModel(operation:object){
    if(!this.liveModelSettings)return;
    const model=this.options.chatgptModel?await this.prepared(operation,this.options.chatgptModel()):undefined;
    const checkModel=()=>{
      if(model&&(!model.current()||model.accountRevision!==this.chatgptAccountRevision))throw new ChatGPTSelectionUnavailable('engine_account_status_unconfirmed');
    };
    checkModel();
    const next=effectiveModelConfig(this.sourceConfig,this.options.role);
    if(model?.selection)Object.assign(next,model.selection,{fast:model.selection.serviceTier!==null});
    if(next.memberModelUnavailable)throw new MemberSelectionUnavailable();
    if(model&&!this.chatgptModelApplied||next.model!==this.config.model||next.effort!==this.config.effort||next.serviceTier!==this.config.serviceTier){
      if(next.serviceTier){
        const model=await this.prepared(operation,this.modelInfo(next.model));
        if(Array.isArray(model?.serviceTiers)&&!model.serviceTiers.some((tier:any)=>tier.id===next.serviceTier)){
          if(this.options.chatgptModel){
            this.emit('chatgptModelUnavailable',this.chatgptAccountRevision);
            throw new ChatGPTSelectionUnavailable('engine_model_unavailable');
          }
          throw Error('engine_fast_unavailable');
        }
      }
      checkModel();
      try{
        await this.prepared(operation,this.request('thread/settings/update',{
          threadId:this.threadId,model:next.model,effort:effectiveEffort(next.effort,this.options.role),serviceTier:next.serviceTier??null,
        }));
      }catch(error){
        if(engineError(error)==='engine_model_unavailable'&&!(error instanceof EngineRpcUnconfirmed)){
          if(!this.customBridge?.customRole&&next.member&&next.effort)this.emit('memberModelUnavailable',{model:next.model,effort:next.effort});
          if(model)throw new ChatGPTSelectionUnavailable('engine_model_unavailable');
        }
        throw error;
      }
    }
    checkModel();
    Object.assign(this.config,next);
    if(model)this.chatgptModelApplied=true;
    return checkModel;
  }
  async switchService(rows:Config['customModels'],commit:()=>void){
    await this.refreshBackground();
    const thread=this.threadId;
    if(!thread||!this.available||this.preparation||this.active||this.compaction||this.pending.size||
      this.serverRequests||this.nativeInteractionPending||this.nativeBusy||!this.resumable&&!this.options.nativeThreads)
      throw Error('custom_switch_busy');
    const operation=this.preparation={};
    let stopping=false,stopped=false;
    const reopen=async(models:Config['customModels'])=>{
      const replace=this.resumable?undefined:this.nativeThreadId;
      Object.assign(this.config,effectiveModelConfig({...this.sourceConfig,customModels:models},this.options.role));
      this.options.threadId=thread;
      this.resetStoppedEmptyProcess();
      if(await this.start(replace)!==thread)throw Error('main_resume_thread_mismatch');
    };
    try{
      await retireInference(this.config.codexHome,async()=>{
        stopping=true;
        await this.customBridge?.drain();
        return stopped=await this.closeProcess();
      });
      this.stagingService=true;
      await reopen(rows);
      if(this.preparation!==operation||!this.available||this.nativeBusy)throw Error('custom_switch_busy');
      if(!this.customBridge)throw Error('engine_model_catalog_mismatch');
      this.customBridge.activate(commit);
    }catch(error){
      if(stopping&&!stopped)throw Error('engine_shutdown_unconfirmed');
      if(stopped){
        this.stagingService=false;
        if(!await this.closeProcess())throw Error('engine_shutdown_unconfirmed');
        await reopen(this.sourceConfig.customModels);
      }
      throw error;
    }finally{
      this.stagingService=false;
      if(this.preparation===operation)this.preparation=undefined;
    }
  }
  async turn(
    text: string,
    options?: {
      cwd?:string;
      beforeStart?: () => void;
      onStarted?: (id: string, timing?: TurnTimingEvidence) => void;
      images?:EngineImage[];
      skills?:{name:string;path:string}[];
      savedImagePathsOnly?:boolean;
      onTextBatch?: CommitMainText;
    },
  ): Promise<TurnResult> {
    if (this.active||this.compaction||this.preparation||[...this.pending.values()].some(call=>call.method==='mcpServer/tool/call')) throw new Error("engine_turn_busy");
    if(this.closing||this.exited)throw Error("engine_closed");
    if (!this.threadId) throw new Error("engine_not_started");
    const operation={};this.preparation=operation;
    try{
    const role=this.options.role??'main';
    const next=effectiveModelConfig(this.sourceConfig,role);
    const generation=customGeneration(next,role);
    // Replace the membership preflight bridge with the normal native transport.
    const changed=!!this.customBridge&&!generation||bridgeLayout(next,role)!==bridgeLayout(this.config,role);
    if(changed||options?.cwd&&resolve(options.cwd)!==resolve(this.options.cwd)){

        const cwd=options?.cwd??this.options.cwd;
        this.assertInteractionMcpBoundary(await this.prepared(operation,this.request('config/read',{includeLayers:true,cwd})));
        // 0.163.0 retains the startup project layers across settings updates
        // and MCP reload. Cold resume is the native way to load another CWD.
        // Empty threads have no resumable history; never silently use old MCP.
        const replaceEmpty=changed&&!this.resumable&&this.options.nativeThreads?this.nativeThreadId:undefined;
        if(!this.resumable&&!replaceEmpty)throw Error('engine_project_switch_requires_history');
        if(this.options.nativeTools){await this.prepared(operation,this.refreshBackground());if(this.nativeBusy)throw changed?new CustomSelectionDeferred():Error('capability_engine_busy');}
        const threadId=this.threadId!;
        if(this.customBridge)await this.prepared(operation,this.customBridge.drain());
        if(!await this.prepared(operation,this.closeProcess()))throw Error('engine_shutdown_unconfirmed');
        this.options.cwd=cwd;this.options.threadId=threadId;
        if(changed)Object.assign(this.config,next);
        if(replaceEmpty)this.emptyReplacement=replaceEmpty;
        this.resetStoppedEmptyProcess();
        if(await this.prepared(operation,this.start(replaceEmpty))!==threadId)throw Error('main_resume_thread_mismatch');
    }
    if(options?.cwd)this.options.cwd=options.cwd;
    if(generation!==customGeneration(this.sourceConfig,role))throw new CustomSelectionDeferred();
    const checkModel=await this.applyTurnModel(operation);
    if(options?.images?.some(image=>'path' in image ? !isAbsolute(image.path)||image.path.includes('\0') : !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(image.url)))throw Error('engine_image_input_denied');
    let resultResolve!: (r: TurnResult) => void,
      resultReject!: (e: Error) => void;
    const completion = new Promise<TurnResult>((res, rej) => {
      resultResolve = res;
      resultReject = rej;
    });
    completion.catch(() => {});
    this.toolResponses.clear();
    this.nativeItems.clear();
    this.turnId = undefined;
    const execution=new TurnExecution({...this.config.executionLimits,maxConsecutiveCompactions:this.config.executionLimits?.maxConsecutiveCompactions??(deepseekProfile(this.config)?3:0)},this.usageBaseline??(!this.resumable?{inputTokens:0,cachedInputTokens:0,outputTokens:0}:undefined));
    const active: NonNullable<CodexEngine['active']> = {
      execution, resolve: resultResolve, reject: resultReject, messages: [], earlyEvents: [], earlyBytes: 0,
      savedImagePathsOnly:options?.savedImagePathsOnly, onTextBatch:options?.onTextBatch,
    };
    this.active = active;
    this.publishExecution(active);
    try {
      this.assertInteractionMcpBoundary(await this.prepared(operation,this.request('config/read',{includeLayers:true,cwd:this.options.cwd})));
      if(this.active!==active)throw Error('engine_turn_no_longer_active');
      checkModel?.();
      if(generation!==customGeneration(this.sourceConfig,role))throw new CustomSelectionDeferred();
      this.customBridge?.beginTurn({...this.config});
      options?.beforeStart?.();
      const params = {
        cwd:this.options.cwd, runtimeWorkspaceRoots:[this.options.cwd],
        ...(this.options.nativeTools?{environments:[{environmentId:"local",cwd:this.options.cwd,runtimeWorkspaceRoots:[this.options.cwd]}]}:{}),
        threadId: this.threadId,
        ...(this.liveModelSettings?{model:this.config.model}:{}),
        input: [{ type: "text", text, text_elements: [] },...(options?.skills??[]).map(skill=>({type:"skill",...skill})),...(options?.images??[]).map(image=>'path' in image?{type:'localImage',path:image.path}:{type:'image',url:image.url})],
        effort: effectiveEffort(this.config.effort, this.options.role),
        serviceTier: this.serviceTier,
      };
      const bind = (response: any) => {
        if (this.active !== active) throw Error("engine_turn_no_longer_active");
        if(typeof response?.turn?.id!=="string" || !response.turn.id)throw Error("engine_invalid_message");
        this.resumable = true;
        this.turnId = response.turn.id;
        if((this.options.role??'main')==='main')trackMainNativeTurn(this.turnId!,this.pid,this.diagnosticTurn);
        const timing=turnTiming(response.turn);
        recordHostTrace('codex_turn_request',{phase:'accepted',role:this.options.role,enginePid:this.pid,turn:this.diagnosticTurn,
          monotonicMs:hostWorkStart(),nativeStartedAtMs:timing.startedAtMs});
        options?.onStarted?.(this.turnId!,timing);
        if(this.options.role==='worker'&&this.nativeThreadId)
          this.emit('workerTurnBound',{threadId:this.threadId,nativeId:this.nativeThreadId,turnId:this.turnId});
      };
      if(this.batchesInput)active.bindStart=bind;
      this.diagnosticTurn++;
      this.lastTextSampleMs=-Infinity;
      recordHostTrace('codex_turn_request',{phase:'dispatch',role:this.options.role,enginePid:this.pid,turn:this.diagnosticTurn,monotonicMs:hostWorkStart()});
      const response = await this.request("turn/start",params);
      if(!this.batchesInput){
        bind(response);
        for (const line of active.earlyEvents) await this.receive(line,undefined,true);
        active.earlyEvents.length = 0;
      }
      return await completion;
    } catch (e) {
      // An accepted turn outlives a failed local receipt callback. Only its
      // native terminal or confirmed owner closure may release execution.
      if(!this.turnId)this.active = undefined;
      throw e;
    }
    }finally{if(this.preparation===operation)this.preparation=undefined;this.emitIdle();}
  }
  // Registry/credential changes may force resume; Skill-only writes use native reload.
  private skillCatalog?:{cwd:string;data:unknown};
  get composerSkillCatalog(){return this.skillCatalog;}
  async refreshCapabilities(force=true){
    if(this.active||this.compaction||this.preparation)throw Error('capability_engine_busy');
    if(this.closing||this.exited)throw Error('engine_closed');
    const operation={};this.preparation=operation;
    try{
    if(this.emptyReplacement){
      const threadId=this.threadId;
      const resumed=await this.prepared(operation,this.start(this.emptyReplacement));
      if(resumed!==threadId)throw Error('main_resume_thread_mismatch');
      return {pending:false};
    }
    const effective=await this.prepared(operation,this.request('config/read',{includeLayers:true,cwd:this.options.cwd}));
    this.assertInteractionMcpBoundary(effective);
    let version:string|undefined;
    if(this.options.nativeTools){
      const layer=effective.layers?.find((l:any)=>l.name?.type==='user'&&resolve(l.name.file)===resolve(this.config.codexHome,'config.toml'));
      version=layer?.version;
    }
    // Native reload is useful even when a pinned per-thread configuration
    // subsequently requires resume. Never turn a Skill-only write into close().
    await this.prepared(operation,this.request('config/mcpServer/reload',undefined));
    const cwd=this.options.cwd;
    this.skillCatalog=undefined;
    const skills=await this.prepared(operation,this.request('skills/list',{cwds:[cwd],forceReload:true}));
    this.skillCatalog={cwd,data:skills?.data};
    if(this.options.nativeTools&&(force||version!==this.appliedVersion)){
      await this.prepared(operation,this.refreshBackground());
      // A fresh Codex thread has no rollout to resume. Reconnect the empty
      // Main with a fresh native owner while preserving its Homer identity.
      const replaceEmpty=!this.resumable&&force&&this.options.chatgptModel&&this.options.nativeTools==='main'&&
        this.options.nativeThreads?this.nativeThreadId:undefined;
      if(this.nativeBusy||!this.resumable&&!replaceEmpty)return {pending:true};
      const threadId=this.threadId!;
      if(!await this.prepared(operation,this.closeProcess()))throw Error('engine_shutdown_unconfirmed');
      this.options.threadId=threadId;
      if(replaceEmpty){this.emptyReplacement=replaceEmpty;this.resetStoppedEmptyProcess();}
      else{this.exited=false;this.closing=false;this.failure=undefined;this.nativeRequests=this.requestBridge();}
      const resumed=await this.prepared(operation,this.start(replaceEmpty));if(resumed!==threadId)throw Error('main_resume_thread_mismatch');
    }
    return {pending:false};
    }finally{if(this.preparation===operation)this.preparation=undefined;this.emitIdle();}
  }
  async steer(expectedTurnId:string,text:string):Promise<{turnId:string}> {
    if(!this.active||this.active.settling||!this.threadId||this.turnId!==expectedTurnId||this.closing)throw Error('engine_steer_not_applicable');
    const result=await this.request('turn/steer',{threadId:this.threadId,expectedTurnId,input:[{type:'text',text,text_elements:[]}]});
    if(result?.turnId!==expectedTurnId)throw new EngineRpcUnconfirmed('engine_steer_turn_mismatch');
    return result;
  }
  async compact():Promise<void> {
    if(this.active||this.compaction||this.preparation||!this.threadId||this.closing||[...this.pending.values()].some(call=>call.method==='mcpServer/tool/call'))throw Error('engine_compact_not_applicable');
    let resolve!: () => void, reject!: (error: Error) => void;
    const completed = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    completed.catch(() => {});
    const compact = { resolve, reject },operation={};
    const role=this.options.role??'main',generation=customGeneration(this.config,role);
    // Only turn preparation can replace or rebind a provider. An independent
    // compaction must not apply new settings to an old connection.
    if(generation!==customGeneration(this.sourceConfig,role))throw Error('engine_compact_not_applicable');
    this.preparation=operation;
    try {
      const checkModel=this.config.desktopModelSource==='website'||this.options.chatgptModel?await this.applyTurnModel(operation):undefined;
      checkModel?.();
      if(generation!==customGeneration(this.sourceConfig,role))throw Error('engine_compact_not_applicable');
      this.compaction=compact;
      await this.request('thread/compact/start',{threadId:this.threadId});
      await completed;
    } finally {
      if(this.preparation===operation)this.preparation=undefined;
      if (this.compaction === compact) this.compaction = undefined;
      this.emitIdle();
    }
  }
  async interrupt(waitForTerminal=false) {
    // A retired input may still contain the receipt for a decision already sent.
    if(this.batchesInput&&!this.available)return false;
    const turnId = this.compaction?.turnId ?? this.turnId;
    const threadId = this.threadId;
    if (turnId) this.nativeRequests.endTurn(turnId,undefined,this.batchesInput);
    const settling=this.active?.settling||this.compaction?.settling;
    if (settling&&!waitForTerminal) return true;
    if (!threadId || !turnId || (!this.active && !this.compaction)) return !this.active && !this.compaction;
    let timer: NodeJS.Timeout | undefined, terminal: ((value:{threadId:string;turnId:string})=>void)|undefined, exited: (()=>void)|undefined;
    const deadline=new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),this.config.stopGraceMs);});
    const completed=waitForTerminal?new Promise<boolean>(resolve=>{
      terminal=value=>{if(value.threadId===threadId&&value.turnId===turnId)resolve(true);};
      exited=()=>resolve(false);
      this.on('nativeCompleted',terminal);
      this.once('exit',exited);
    }):undefined;
    try {
      const request=settling?undefined:this.request("turn/interrupt",{threadId,turnId}).then(()=>false as const,()=>false as const);
      return await Promise.race([completed??request??deadline,deadline]);
    } finally {
      clearTimeout(timer);
      if(terminal)this.off('nativeCompleted',terminal);
      if(exited)this.off('exit',exited);
    }
  }
  async close(): Promise<boolean> {
    this.preparation=undefined;
    return this.closeProcess();
  }
  private processClose?:Promise<boolean>;
  private closeProcess():Promise<boolean>{
    // A preparation restart and an external stop can own the same child.
    return this.processClose??=this.closeProcessOwned().finally(()=>{this.processClose=undefined;});
  }
  private async closeBridges(){
    await this.historyBridge?.close();this.historyBridge=undefined;
    await this.customBridge?.close();this.customBridge=undefined;
  }
  private async closeProcessOwned(): Promise<boolean> {
    this.skillCatalog=undefined;
    this.closing = true;
    if(this.backgroundTimer){clearTimeout(this.backgroundTimer);this.backgroundTimer=undefined;}
    this.fail(new Error("engine_closed"));
    if (!this.child){await this.closeBridges();return true;}
    // Process groups are used only for children created by this instance.
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (this.pid) process.kill(-this.pid, signal);
      } catch {}
    };
    const waitForExit = (timeoutMs: number) => new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.child!.off("exit", done);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.child!.once("exit", done);
    });
    if(process.platform==='win32'){
      const drain=async()=>{if(!this.exited){this.child!.stdin?.end();if(!this.exited)await waitForExit(46000);}};
      const stopped=this.windowsLease?await terminateLease(this.windowsLease,drain):(await drain(),false);
      if(this.exited){await this.closeBridges();}
      return this.exited&&stopped;
    }
    const ownedChildren=!this.exited&&this.options.role==='worker'&&this.unixLease?captureUnixChildren(this.unixLease):undefined;
    if (!this.exited && this.options.role === 'worker') {
      // Native EOF drains threads; captured startup children may outlive its leader.
      // Its Unix watchdog is 45s; allow that bounded drain before signals.
      this.child.stdin?.end();
      await waitForExit(46000);
    }
    if (!this.exited) {
      kill("SIGTERM");
      await waitForExit(this.config.stopGraceMs);
    }
    if (this.options.role !== 'worker' || !this.exited) kill("SIGKILL");
    if (!this.exited) await waitForExit(1000);
    if(this.exited){await this.closeBridges();}
    if(!this.exited)return false;
    const pid=this.pid;if(pid===undefined||!Number.isSafeInteger(pid)||pid<=1)return false;
    if(ownedChildren&&!leaseOwnerGone(pid))await terminateUnixChildren(ownedChildren,this.config.stopGraceMs);
    // A reaped leader may precede its draining children; probe without signalling a reused PID.
    const until=Date.now()+this.config.stopGraceMs;
    while(!leaseOwnerGone(pid)){
      const remaining=until-Date.now();if(remaining<=0)return false;
      await new Promise<void>(resolve=>setTimeout(resolve,Math.min(30,remaining)));
    }
    return true;
  }
}
export function codexVersion(bin: string) {
  return execFileSync(bin, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
  }).trim();
}
