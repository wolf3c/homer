export type WebProcessNode=import('./main-process.js').ProcessNode&{activityLinks?:Record<string,import('./activity-facts.js').ActivityLink>};
export const WEB_PROTOCOL = 2;
export const CONVERSATION_VIEW = 5;
// One mapping for the existing chat callers and the two transports.
export const WEB_CHAT_POST:Readonly<Record<string,{op:string;status:number}>>={
  '/api/composer/skills':{op:'composer.skills',status:200},
  '/api/preview/open':{op:'preview.open',status:200},
  '/api/favorites/status':{op:'favorites.status',status:200},'/api/favorites/page':{op:'favorites.page',status:200},
  '/api/favorites/set':{op:'favorites.set',status:200},
  '/api/schedules/read':{op:'schedules.read',status:200},
  '/api/tasks/archive-request':{op:'tasks.archiveRequest',status:202},
  '/api/tasks/archive':{op:'tasks.archive',status:200},
  '/api/history/page':{op:'history.page',status:200},'/api/history/process':{op:'history.process',status:200},
  '/api/history/resolve':{op:'history.resolve',status:200},'/api/history/receipts':{op:'history.receipts',status:200},
  '/api/history/queue':{op:'history.queue',status:200},'/api/history/interactions':{op:'history.interactions',status:200},
  '/api/uploads/preview':{op:'media.preview',status:200},
  '/api/uploads/discard':{op:'media.discard',status:200},'/api/messages':{op:'messages.submit',status:202},
  '/api/main/control':{op:'main.control',status:200},
  '/api/messages/interrupt':{op:'messages.interrupt',status:202},
  '/api/messages/edit':{op:'messages.edit',status:200},'/api/messages/cancel':{op:'messages.cancel',status:200},
  '/api/messages/move':{op:'messages.move',status:200},
};
export type TaskArchiveRequest=import('./recursive-tasks.js').TaskMutation&{threadId:string;readEpoch:string};
export type TaskArchiveRequestReceipt={state:'queued';messageId:string};
export type TaskArchiveStatus=import('./recursive-tasks.js').ArchiveRequestStatus;
export type TaskArchiveResult={state:'archived';revision:number}|{state:'skipped';reason:string};
export function webChatPost(path:string):{op:string;status:number;id?:string}|undefined{
  const fixed=WEB_CHAT_POST[path];if(fixed)return fixed;
  const match=path.match(/^\/api\/interactions\/([\w-]{1,100})$/);
  return match?{op:'interactions.respond',status:202,id:match[1]}:undefined;
}
export function webTaskListRoute(path:string):import('./task-overview.js').OverviewPage|undefined{
  const recent=path.match(/^\/api\/tasks\/list\/visible\/recent(?:\/before\/([A-Za-z0-9_-]{1,256}))?$/);
  if(recent)return {recent:true,...(recent[1]?{cursor:recent[1]}:{})};
  const around=path.match(/^\/api\/tasks\/list\/around\/([\w:-]{1,100})$/);
  if(around)return {around:around[1]!};
  const page=path.match(/^\/api\/tasks\/list\/(visible|archived)(?:\/before\/([1-9]\d{0,15}))?$/);
  if(page)return {view:page[1]==='archived'?'archived':'visible',...(page[2]?{before:Number(page[2])}:{})};
}
export function webMediaRoute(method:string|undefined,target:URL){
  const match=target.pathname.match(/^\/api\/media\/([\w:-]{1,100})\/(asset-[a-f0-9-]{36})\/([1-9]\d{0,7})(?:\/(origin|reveal)|\/resource\/([^/]+))?$/);
  if(!match||match[5]&&method!=='GET'||target.search&&(method!=='GET'||target.search!=='?preview=voice'||match[4]||match[5]))return;
  let resource:string|undefined;try{if(match[5])resource=decodeURIComponent(match[5]);}catch{return;}
  return {attachment:{messageId:match[1]!,assetId:match[2]!,revision:Number(match[3])},action:match[4],resource,preview:target.search?'voice' as const:undefined};
}
// Live observation. Pause requests must match the host's current process.
export type MainActivity={processId:string;source:'user'|'internal';turnId?:string;stage:'preparing'|'native'|'compacting'|'finishing'|'unknown';finalText?:string;summary?:string;retryObserved?:true;connectionIssue?:true};
import type { ConversationInput, TaskReference } from "./web-history.js";
export const MAX_TASK_REFERENCES = 20;
export function taskReferencesOf(value: {taskReferences?:TaskReference[];taskReference?:TaskReference}) {
  if(value.taskReferences!==undefined)return value.taskReferences;
  if(value.taskReference!==undefined)return [value.taskReference];
}
import type {QueuedInput,DispatchInput,MainDispatchInput,QueueChange,QueueMove,QueueOperationResult} from './recursive-main-inputs.js';
import type {MainGeneration} from './service.js';
import type {NativeTokenUsage} from './native-usage.js';

export type WebSendScope={threadId:string;readEpoch:string};
export type MainControlRequest=WebSendScope&({action:'pause';processId:string;turnId?:string}|{action:'resume';pauseId:string;input?:ConversationInput});
export type MainPause={id:string;phase:'stopping'|'paused'|'blocked'};
export type FavoriteCursor={position:number;role:'user'|'assistant';messageId:string};
export type FavoritePageQuery={after?:FavoriteCursor;before?:FavoriteCursor|null};
export type FavoriteStatus=Record<string,boolean>;
export type FavoritePage={items:{messageId:string;message?:WebState['messages'][number]}[];artifacts:WebArtifact[];after:FavoriteCursor|null;before?:FavoriteCursor|null};
export type ActiveReadVersion={threadId:string;readEpoch:string;revision:number};
export type ActiveReadResult<T>=ActiveReadVersion&{items:T[];after:number|null};
type QueueUser=import('./web-history.js').ConversationMessage&{media?:import('./media-store.js').MediaView[]};
export type QueueSourceView='all'|'business';
export type DispatchQueuePage<S extends QueueSourceView|undefined=undefined>=ActiveReadVersion&{view:'dispatch-v1';sources?:S;orderVersion:string;totalWaiting:number;items:(S extends QueueSourceView?MainDispatchInput&{user?:QueueUser;statusText:string}:DispatchInput&{user:QueueUser;statusText:string})[];nextCursor:string|null};
export type QueueReceiptsRequest={requestIds:string[];interactionId?:string;threadId?:string;readEpoch?:string;archives?:import('./recursive-tasks.js').TaskMutation[];operations?:({requestId:string;messageId?:never;operationId:string}|{messageId:string;requestId?:never;operationId:string})[]};
export type QueueReceipts={acceptedRequestIds:string[];statuses:{requestId:string;state:string;error?:string;revision?:number;inputRevision?:number;editable?:boolean}[];archives?:TaskArchiveStatus[];operations?:{requestId?:string;messageId?:string;operationId:string;committed:boolean;result?:QueueOperationResult}[]};
export type MessageAttachment={messageId:string;assetId:string;revision:number};
export type WebArtifact=MessageAttachment&{id:string;title:string;sha256:string;size?:number;destination?:string;localOriginal?:true};
export type ArtifactOrigin={message:import('./web-history.js').ConversationMessage;files:WebArtifact[];originalPath?:string};
export type WebWork={id:string;title:string;status:string;summary:string|null};
export type WebApproval = { title: string; scope: string; canApprove?: false; context?: string; explanation?: string; detailLabel?: string; details?: string; rememberLocation?: true; previewPageId?: string };
export type WebInteraction = { mainQuestion?:true; elicitationClaimed?:true; elicitation?:import('./mcp-elicitation.js').McpElicitation; options?:import('./question-schema.js').BusinessOption[]; approval?: WebApproval; canCancel?:true; id: string; runId: string; taskId?: string; workTitle?: string; sourceRequestId?: string; sourceMessageId?:string; kind: "question" | "authorization"; question: string; reason: string | null; questions?: import('./question-schema.js').WebQuestion[] };
export type InactiveInteraction = {code?:string;id:string;kind:"question"|"authorization";state:"expired"|"cancelled";sourceRequestId?:string;messageId?:string;processId?:string};
export type TaskHistoryRevisions={common:number;byTask:Record<string,number>};
export type WebState = {
  observedAtMs?:number;
  taskOverviewRevision?:number;
  taskTitleRevision?:number;
  taskHistoryRevisions?:TaskHistoryRevisions;
  favoriteVisibilityRevision?:number;
  history?:{protocol:3;readEpoch:string;page:Omit<import('./web-history-pages.js').HistoryPage,'messages'|'queue'>;moreQueue:number|null;moreInteractions:number|null};
  inactiveInteractions?:InactiveInteraction[];
  pendingApprovals?:{items:Pick<WebInteraction,'id'|'taskId'|'workTitle'|'sourceMessageId'>[];first?:WebInteraction};
  elicitationInteractions?:WebInteraction[];
  elicitationReceipt?:{id:string; state:'awaiting_main'|'submitted'|'resolved'|'expired'|'uncertain'; action:'approve'|'deny'|'cancel'};
  orderWarning?:string;
  queueDispatch?:{orderVersion:string;totalWaiting:number;unscoped?:number;awaitingUser?:true};
  businessQueue?:{orderVersion:string;totalWaiting:number;owner:string};
  conversationView?:typeof CONVERSATION_VIEW; acceptedRequestIds?:string[];
  artifacts?:WebArtifact[];
  mainActivity?:MainActivity|null;
  mainPause?:MainPause|null;
  // Current host observation only; never reconstruct it from legacy message text.
  modelFailure?:{messageId:string;code:'custom_model_context_exceeded'|'custom_model_request_failed'|'engine_quota_insufficient'|'engine_rate_limited'|'engine_authentication_failed'|'engine_account_status_unconfirmed'|'engine_model_unavailable'|'engine_model_catalog_unconfirmed'|'main_turn_failed';source?:'codex'|'website'};
  processNodes?: import('./main-process.js').ProcessNode[];
  composerSkillContext?:string;
  features?:{historyMessageLink?:1;composerSkills?:1;messageFavorites?:1;pairedFile?:1;pairedHtml?:1;pairedOffice?:1;pdfAnnotations?:1;pairedTransfer?:1;draftUpload?:boolean;taskOverview?:boolean;taskRecentOrder?:1;taskConversation?:1;taskArchive?:1|2;taskReference?:1|2;scheduleReference?:1;workerExecution?:1;workerEventCards?:1;queueDispatch?:1;queueSources?:1;nativeQuestionAnswers?:1;previewReferences?:1;previewReferenceCollections?:1|2};
  runningTaskIds?:string[];
  threadId: string; messages: import('./conversation-projection.js').DisplayMessage[]; isRunning: boolean; activeMessageId: string | null;
  queue?: (QueuedInput & Partial<import('./conversation-projection.js').DisplayQueueInput>)[];generation?:MainGeneration|null;
  usage?:NativeTokenUsage|null;
  work: WebWork[]; interactions: WebInteraction[];
  upgrade: { reviewRequired?: boolean; phase: string; version?: string; uiVersion?: string; accepting?: boolean; code?: string };
};
export type MessageFileBytes={filename:string;mime:string;bytes:Buffer;sourceLine?:string;heading?:string;sha256?:string};
export type PairedFileBytes=AttachmentBytes&{identity:'fixed'|'current';sourceLine?:string;heading?:string};
export type AttachmentBytes={filename:string;mime:string;data:string;sha256?:string;hasOriginal?:boolean};
export type WebPairedRequest={signal:AbortSignal;deviceId:string};
export type WebBridge = {
  composerSkills?(input:WebSendScope&{id?:string}):Promise<unknown>;
  openPreview?(input:unknown):Promise<unknown>;
  savePdfReference?(input:unknown):Promise<{saved:boolean}>;
  readPreviewOriginal?(input:unknown):MessageFileBytes|Promise<MessageFileBytes>;
  pairedTransfer?(owner:import('./paired-transfer.js').PairedTransferOwner,input:unknown):unknown|Promise<unknown>;
  closePairedTransfers?(owner:import('./paired-transfer.js').PairedTransferOwner):void|Promise<void>;
  readPairedFile?(input:unknown):PairedFileBytes|Promise<PairedFileBytes>;
  readMessageFile?(input:unknown):MessageFileBytes|Promise<MessageFileBytes>;
  messageFileInfo?(input:unknown,operation:import('./browser-preview.js').MessageFileOperation):Promise<unknown>;
  favorites?:{
    status(input:WebSendScope&{ids:string[]}):Promise<FavoriteStatus>;
    page(input:WebSendScope&FavoritePageQuery, desktop?:boolean):Promise<FavoritePage>;
    set(input:WebSendScope&{messageId:string;favorite:boolean}):Promise<{favorite:boolean}>;
  };
  schedules?(input:import('./schedule-display.js').ScheduleReadRequest):Promise<import('./schedule-display.js').ScheduleReadResult>;
  history?:{
    state(desktop?:boolean):Promise<WebState>;
    page(input:{readEpoch:string;request:import('./web-history-pages.js').HistoryPageRequest}, desktop?:boolean):Promise<import('./web-history-pages.js').HistoryPage>;
    process(input:{readEpoch:string;id:string;itemId?:string}):Promise<WebProcessNode>;
    resolve(input:{readEpoch:string;id:string}):Promise<{messageId:string;sourceMessageId?:string}>;
    receipts(input:QueueReceiptsRequest):Promise<QueueReceipts>;
    queue(after:number,readEpoch?:string):Promise<ActiveReadResult<QueuedInput>>;
    dispatchQueue?<S extends QueueSourceView|undefined=undefined>(input:{readEpoch:string;threadId?:string;cursor?:string;sources?:S}):Promise<DispatchQueuePage<S>>;
    interactions(after:number,readEpoch?:string,id?:string):Promise<ActiveReadResult<WebInteraction>&{cursor?:number;approval?:WebInteraction}>;
  };
  onStateChange?(listener:()=>void):()=>void;
  taskOverview?: {archiveRequest?(input:TaskArchiveRequest):Promise<TaskArchiveRequestReceipt>;archive?(input:TaskArchiveRequest):Promise<TaskArchiveResult>;execution?(selector:import('./worker-execution.js').ExecutionSelector,before?:string):Promise<import('./worker-execution.js').WorkerExecutionPage>;call?(selector:import('./worker-execution.js').ExecutionSelector,callKey:string):Promise<import('./worker-execution.js').WorkerCallDetail>;progress?(id:string):Promise<import('./task-status.js').TaskProgress>;list(page?:import('./task-overview.js').OverviewPage):Promise<import('./task-overview.js').TaskOverview>;detail(id:string,query?:import('./task-overview.js').WorkerConversationQuery):Promise<import('./task-overview.js').TaskDetail>;summary?(id:string):Promise<import('./task-overview.js').TaskDetail>;origin?(id:string,messageId:string):Promise<ArtifactOrigin>};
  media?:{read(input:MessageAttachment&{preview?:'voice';resource?:string;includeOriginal?:boolean}):Promise<AttachmentBytes>;origin?(input:MessageAttachment&{includeOriginal?:boolean}):Promise<ArtifactOrigin>;reveal?(input:MessageAttachment):Promise<{target:'source'|'snapshot';device:'homer-host'}>;upload?(input:import('./web-upload.js').WebUpload):Promise<import('./media-store.js').MediaView>;discard?(input:unknown):Promise<unknown>;selectLocal?(input:unknown):Promise<import('./media-store.js').MediaView[]>;useLocalAnnotationImage?(input:unknown):Promise<import('./media-store.js').MediaView>;previewDraft?(input:unknown,desktop?:boolean):Promise<{mime:string;data:string}>;checkDraft?(input:unknown):Promise<{available:boolean}>};
  mainControl?(input:MainControlRequest,paired?:WebPairedRequest):Promise<unknown>;
  submit(input: ConversationInput,scope?:WebSendScope,paired?:WebPairedRequest): Promise<unknown>;
  queue?:{
    edit(input:QueueChange&{input:ConversationInput}):Promise<unknown>;
    cancel(input:QueueChange):Promise<unknown>;
    move?(input:QueueMove):Promise<unknown>;
    interrupt(input:ConversationInput,target:{messageId:string;generationId:string},paired?:WebPairedRequest):Promise<unknown>;
  };
  respondElicitation?(id:string, input:import('./mcp-elicitation.js').McpElicitationInput): unknown;
  respond(id: string, input: Pick<ConversationInput,'requestId'|'text'|'questionAnswers'>|{requestId:string;optionId:string}, paired?:WebPairedRequest): Promise<unknown>;
};
