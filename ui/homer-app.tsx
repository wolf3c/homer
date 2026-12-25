import {ComposerSkillPicker,SkillDraftSources,restoreSkillDraft} from './homer-skill-picker';
import {SKIP_DOM_SELECTION_TAG,type LexicalEditor} from 'lexical';
import type {MobileFileOperation} from '../src/paired-transfer-contract';
import {mobileTransferConnection} from './mobile-connection';
import type {BrowserCaptureRegion} from '../src/browser-preview';
import {ReferenceCard} from './reference-card';
import type {WebSendScope} from '../src/web-contract';
import {TaskConversation,type TaskConversationWindow} from './task-conversation';
import type {OverviewTask,TaskDetail} from '../src/task-overview';
import {taskName} from '../src/task-presentation';
import {useVirtualizer,defaultRangeExtractor} from '@tanstack/react-virtual';
import {mobileFileSaveReady,pairedBridgeReady,pairedUploadReceipt,probePairedBridge,subscribePairedBridge} from './mobile-file-transfer';
import {PAIRED_UPLOAD_BYTES} from '../src/paired-transfer-contract';
import {MOBILE_DOWNLOAD_LIMIT_NOTICE,mobileDownloadNotice,saveBlob} from './file-download';
import {isViewportAtBottom,observeContentResize} from '@assistant-ui/store/client';
import {remarkPreviewMath} from './preview-selection';
import {captureSourceQuoteSelection,completeSourceQuote,locateSourceQuote,resolveSourceQuote,sourceQuoteBody,visibleQuoteLine,type SourceQuoteSelection} from './message-source-selection';
import {Popover} from '@base-ui/react/popover';
import {Popover as SenderPopover,PopoverTrigger,PopoverContent} from './vendor/task-status/popover';
import telegramLogo from '../assets/branding/chat-apps/telegram.svg';
import wechatLogo from '../assets/branding/chat-apps/wechat.png';
import dingtalkLogo from '../assets/branding/chat-apps/dingtalk.png';
import {AnnotationCommentForm,AnnotationReadPopover} from './annotation-comment-form';
import {createAnnotationDraft,useAnnotationDraft,annotationValidationReferences,withoutDraftImage,type AnnotationDraft,type AnnotationDraftState} from './annotation-draft';
import {previewIntentTooLong} from '../src/user-intent';
import {Group,Panel,Separator} from 'react-resizable-panels';
import {BookOpen,Bookmark,CircleAlert,Clock3,CornerDownRight,ListTodoIcon,LoaderCircle,MessageCirclePlus,PanelRightIcon,Play,Square} from 'lucide-react';
import {isDraftImageReference,parseResourceReference,parseResourceReferences,referenceKey,referencesOf,webScreenshotIds,type DraftImageReference,type PreviewImageAnnotation,type ResourceReference,type WindowAXNode} from '../src/preview-reference';
import {PreviewActionsContext,ResourceReferenceBlock,AnnotationCard,AnnotationChips,imageNotes,type PreviewComposer,type PreviewRequest,type PreviewSaveHandoff,type SavePreviewReference} from './preview-reference';
import {TaskStatusPopover} from './task-status';
import {MobileSettings} from './mobile-settings';
import type {StartFeedback} from './settings-about';
import homerProcessing from './assets/homer-processing.gif';
import {useMainProcessingIndicator} from './main-processing-indicator';
import homerLogo64 from "../assets/branding/odysseus-20261030/homer-odysseus-64.png";
import homerLogo256 from "../assets/branding/odysseus-20261030/homer-odysseus-256.png";
import {ActiveReadPage} from './active-read-page';
import {HistoryWindow} from './history-window';
import {LazyMedia,LazyMarkdownImage} from './lazy-media';
import {ImageRoot,ImagePreview,ImageZoom} from './vendor/assistant-ui/image';
import {FileRoot,FileIconDisplay,FileName,FileSize,FileDownload} from './vendor/assistant-ui/file';
import './media-attachments.css';
import {ApprovalCard} from './vendor/assistant-ui/approval-card';
import {showMainProcessing,serviceActivityNotice,connectionRecoveryNotice,connectionFeedback,type ConnectionNotice} from './waiting-status';
import {connectionFetch as fetch,ConnectionEvents,mobileView} from "./web-connection-client";
import {markMobileRecovery} from "./mobile-connection";
import {FileList} from './file-list';
import type {ImagePreviewNotes} from './preview-image-editor';
import {CanvasPanel,previewHomeTab,type CanvasArtifact,type DraftImageTab,type PreviewTab} from "./canvas-panel";
import type {ImagePreviewControl} from './preview-image-editor';
import{BrowserPreviewContext,previewBlockedByModal,openBrowserPreview,openPreviewLink,previewTargetProps,useBrowserPages}from'./browser-preview';
import type{BrowserPage}from'../src/browser-preview';
import {flushSync} from "react-dom";
import { createRoot } from "react-dom/client";
import { Fragment,createContext,useContext,useCallback,useLayoutEffect, useEffect,useEffectEvent, useRef, useState,useSyncExternalStore,useMemo, type FormEvent, type ReactNode } from "react";
import {
  AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive,
  ThreadPrimitive, useAui, useAuiState, useExternalStoreRuntime, type AppendMessage,
  type ThreadComposerRuntime, type ThreadMessageLike,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive, type MarkdownTextPrimitiveProps } from "@assistant-ui/react-markdown";
import {defaultUrlTransform,type Components,type UrlTransform} from 'react-markdown';
import {decodeMessageLink,isMessageFileLink,messageAttachmentDestination,messageFileDestinations,messageFileLineSuffix,sameFileLink,markdownFragment} from '../src/message-links';
import remarkGfm from "remark-gfm";
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { ComposerInputFocusContext, HomerComposerInput, useComposerInputFocus } from './homer-composer-input';
import { ComposerIcon } from './composer-icons';
import {HomerAttachmentByIndex,readDraftAttachmentImage,type DraftAttachmentCheck} from './homer-attachments';
import ScreenshotDialog from './screenshot-dialog';
import {ScheduledMessages,ScheduleChip,ScheduleDetail} from './scheduled-messages';
import {ContextOrder,contextKey} from './composer-context-order';
import {HomerMessageQueue} from './homer-message-queue';
import type {LegacyQueueEditSession} from './queue-draft-recovery';
import {useQueueOperations} from './queue-operations';
import {openDesktopComposerDrafts,type DesktopComposerDrafts,type PendingDraftIssue,type SavedAnswerDraft} from './desktop-composer-drafts';
import {createHomerAttachmentAdapter,attachmentAsset,type HomerAttachment,type HomerAttachmentAdapter,type DraftContext} from './homer-attachment-adapter';
import { MessageBubble,MessageDetails,TaskMessageOriginContext,hasRuntimeMessageActions,visibleMessageSources } from './message-details';
import { ProcessMessageContent,InactiveInteractionNotes,processStartFailure } from './process-nodes';
import {projectProcessMessage,useProcessParts,isAnswerPart,type ActivityPresentation} from './process-message';
import {confirmedTerminal} from './process-presentation';
import {FavoriteBookmark,FavoriteMessageScope,FavoritesProvider,FavoriteStatusContext,useFavoritePage,useFavorites} from './message-favorites';
import {isVisibleConversationMessage} from './chat-date';
import {MessageTimestamps,MessageDaySeparator,MessageTimestamp} from './message-timestamps';
import { Highlight } from "./markdown-code";
import {CodeHeader} from './vendor/assistant-ui/code-header';
import {remarkMessageSkills} from './message-skill-links';
import { MAX_TASK_REFERENCES,taskReferencesOf,CONVERSATION_VIEW,type QueueReceipts,type WebState,type WebInteraction,type WebArtifact } from "../src/web-contract";
import {historyMessageLinkId,isHomerLink} from '../src/internal-link';
import { QuestionFlow } from './vendor/assistant-ui/question-flow';
import { McpElicitationCard } from './mcp-elicitation';
import { ElicitationForm } from './vendor/assistant-ui/elicitation-form';
import {questionReply} from '../src/question-schema';
import type { ConversationInput, MessageQuote, AnnotatedQuote, TaskReference } from "../src/web-history";
import {scheduleMessageBody} from '../src/schedule-reference';
import {normalizeTaskDraft,normalizePendingTasks,scopedTask,scheduleMessageText,type ScheduleContext, canAcceptInput, isInteractionRefusal, type DraftSkill, skillReferences, prepareMessage, prepareInteractionResponse, draftQuotes, canSubmitMessage, homerFeedbackPrompt, restoreComposerDraft,restoreRejectedSourceDraft,singleComposerDraft,unconfirmedInputs,quoteDrafts,protocolQuotes,type QuoteDraft,type UnconfirmedInput } from "./conversation-client";
import type {AttachmentRef,MediaView} from '../src/media-store';
import {DesktopSettings,DesktopAccount,CustomServiceNotice,ModelFailureNotice,type CaptureShortcutBridge,type DesktopNotice,type DesktopUpdateState} from './desktop-permissions';
import {DesktopFeatureTour} from './desktop-feature-tour';
import "highlight.js/styles/github.css";
import {MemberNotice} from './member-notice';
import "./homer-styles.css";
import {initializeAppearance} from "./appearance";
import "./desktop-feature-tour.css";
import "./syntax-theme.css";

type CaptureScope={threadId:string;requestId:string;epoch:number};
type CaptureResult={kind:'image';png:Uint8Array<ArrayBuffer>;width:number;height:number;ax?:WindowAXNode[];
  draft?:{id:string;action:'add'|'send';annotations:PreviewImageAnnotation[]}}|{kind:'too-large'|'unavailable'};
type ScreenshotEdit={scope:CaptureScope;file:File;width:number;height:number;ax?:WindowAXNode[];attachment?:HomerAttachment;reference?:DraftImageReference;focusAnnotation?:string;returnFocusTo?:HTMLElement;upload?:HomerAttachment;cancelled?:boolean;committing?:boolean;joining?:boolean;annotations?:PreviewImageAnnotation[];error?:string};
declare global{interface Window{homerDesktopFiles?:{select(input:{threadId:string;requestId:string}):Promise<MediaView[]>;addPreview?(input:{threadId:string;requestId:string;reuse:string[];pdf?:{sha256:string;annotations:import('../src/preview-reference').PreviewTextAnnotation[];attachment?:AttachmentRef}},page:import('../src/browser-preview').PreviewDocument):Promise<{asset:MediaView;sha256:string}>;drop?(files:File[],input:{threadId:string;requestId:string}):Promise<MediaView[]>|undefined};homerDesktopUpdate?:{
  state():Promise<DesktopUpdateState>;check?():Promise<DesktopUpdateState>;dismiss(version:string):Promise<DesktopUpdateState>;restart(version:string):Promise<DesktopUpdateState>;
  onChange(callback:()=>void):()=>void;
};homerDesktopCapture?:{setReady(scope:CaptureScope|null,panel?:true):Promise<boolean>;acceptDraft?(id:string):Promise<boolean>;onResult(callback:(scope:CaptureScope,result:CaptureResult)=>void):()=>void}&Partial<CaptureShortcutBridge>;}}

const empty: WebState = { threadId: "", messages: [], isRunning: false, activeMessageId: null, work: [], interactions: [], upgrade: { phase: "starting" } };
function taskDraftKey(threadId:string,taskId:string){return 'homer-draft:task:'+JSON.stringify([threadId,taskId]);}
type ScopedReceipt={state:'preparing'|'canceled'|'pending'|'accepted'|'rejected';input:ConversationInput;code?:string};
type SubmitScoped=(input:ConversationInput,taskScope:string,snapshot:import("./conversation-client").PendingDraftSnapshot,ready:(saved:boolean)=>boolean)=>void;
type TaskUpload={requestId:string;pending:boolean;attachments?:HomerAttachment[];removed?:MediaView};
type TaskUploads={active:Map<string,TaskUpload>;revision:number;notify:()=>void};
const storage = {
  read<T,>(key: string): T | undefined { try { return JSON.parse(sessionStorage.getItem(key) ?? "null") ?? undefined; } catch { return; } },
  write(key: string, value: unknown) { try { if (value === undefined) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); return true; } catch {return false;} },
};
type InteractionReply=ConversationInput&{optionId?:string};
type InlineAnswerDraft=SavedAnswerDraft&{pending?:InteractionReply;answers?:Record<string,string>};
function interactionDraft(key:string){
  const draft=storage.read<string|{text?:string;answers?:Record<string,string>}>(key+':draft');
  const text=typeof draft==='string'?draft:typeof draft?.text==='string'?draft.text:'';
  let legacyValues:Record<string,unknown>={},legacyRaw:string|null=null;
  try{
    legacyRaw=localStorage.getItem(key+':questions');
    const value:unknown=JSON.parse(legacyRaw??'{}');
    if(value&&typeof value==='object'&&!Array.isArray(value))legacyValues=value as Record<string,unknown>;
  }catch{}
  const values=typeof draft==='object'?draft?.answers:undefined;
  const sessionAnswers=values&&typeof values==='object'&&!Array.isArray(values)?values:undefined;
  const strings=(entries:Record<string,unknown>)=>Object.fromEntries(Object.entries(entries)
    .filter((entry):entry is [string,string]=>typeof entry[1]==='string'));
  const unconsumed=(entries:Record<string,unknown>)=>Object.fromEntries(Object.entries(entries).filter(([,v])=>typeof v!=='string'));
  const legacy=strings(legacyValues),filtered=sessionAnswers?strings(sessionAnswers):{};
  const useSessionAnswers=Object.keys(filtered).length>0;
  const answers=useSessionAnswers?filtered:legacy;
  return {text,answers,legacy,consume(){
    if(text||useSessionAnswers){
      if(JSON.stringify(storage.read(key+':draft'))!==JSON.stringify(draft))return;
      const remaining=typeof draft==='object'?{...draft}:{};
      if(text)delete remaining.text;
      else if(sessionAnswers){
        const retained=unconsumed(sessionAnswers);
        if(Object.keys(retained).length)Object.assign(remaining,{answers:retained});
        else delete remaining.answers;
      }
      storage.write(key+':draft',Object.keys(remaining).length?remaining:undefined);
      return;
    }
    try{
      if(legacyRaw===null||localStorage.getItem(key+':questions')!==legacyRaw)return;
      const retained=unconsumed(legacyValues);
      if(Object.keys(retained).length)localStorage.setItem(key+':questions',JSON.stringify(retained));
      else localStorage.removeItem(key+':questions');
    }catch{}
  }};
}
async function post(path: string, value: unknown) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "web_request_failed");
  return data;
}
const messageUrlTransform:UrlTransform=(url,key,node)=>{
  if(key==='src'&&node.tagName==='img'&&isMessageFileLink(url)&&!messageAttachmentDestination(url)){
    node.properties.homerImageDestination=url;
    return '';
  }
  if(key==='href'&&node.tagName==='a'&&(isMessageFileLink(url)||messageAttachmentDestination(url))){
    node.properties.homerFileDestination=url;
    return '#';
  }
  return defaultUrlTransform(url);
};
function rejectedFileSource(error:string){return ['preview_source_mismatch','artifact_missing','artifact_changed','artifact_source_unavailable','message_file_scope_denied',
      'artifact_path_denied','file_type_or_size_denied','file_preview_unsupported','media_preview_unavailable','media_scope_denied',
      'media_asset_not_found','media_not_ready','media_file_missing','media_file_denied','media_integrity_failed','invalid_resource_reference'].includes(error);}
const MessageLinkNavigation=createContext<((id:string)=>void)|undefined>(undefined);
const MessageMarkdownLink:NonNullable<Components['a']>=({children,href,node})=>{
  const browser=useContext(BrowserPreviewContext);
  const navigate=useContext(MessageLinkNavigation);
  const copyLinks=useContext(MessageIdPrefixContext)==='message-'&&!mobileView;
  if(href&&isHomerLink(href)){
    const id=historyMessageLinkId(href);
    if(!id||!navigate)return <span title={id?'此版本无法打开原消息':'原消息不可用'}>{children}</span>;
    return <a href={href} data-copy-link={copyLinks?href:undefined} onAuxClick={event=>event.preventDefault()} onClick={event=>{
      event.preventDefault();
      if(!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)navigate(id);
    }}>{children}</a>;
  }
  const destination=node?.properties.homerFileDestination;
  const skill=node?.properties.dataMessageSkill===true;
  if(typeof destination==='string')return <a href={skill?undefined:'#'} data-preview-target={destination} data-copy-link={copyLinks&&!skill?destination:undefined}
    className={skill?'composer-skill-chip message-skill-chip':undefined}
    data-message-skill={skill||undefined} role={skill?'link':undefined} tabIndex={skill?0:undefined}
    draggable={skill?false:undefined}
    onPointerDown={skill?event=>{
      if(event.pointerType!=='mouse'||event.button!==0)return;
      const link=event.currentTarget;
      // Let Chromium start a text selection before restoring the Tab stop.
      link.removeAttribute('tabindex');
      requestAnimationFrame(()=>{link.tabIndex=0;});
    }:undefined}
    onKeyDown={skill?event=>{
      if(event.key!=='Enter'||event.repeat||!event.isTrusted||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      event.preventDefault();
      browser.openLink(destination,event.currentTarget);
    }:undefined}
    title={skill?'预览 Skill 文件':undefined} onClick={event=>{
    event.preventDefault();
    const selection=skill?window.getSelection():null;
    if(selection&&!selection.isCollapsed&&selection.containsNode(event.currentTarget,true))return;
    if(event.isTrusted&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)browser.openLink(destination,event.currentTarget);
  }}>{skill&&<BookOpen size={13} aria-hidden/>}{children}</a>;
  const copyWeb=copyLinks&&window.homerBrowserPreview&&href&&/^(?:https?:|\/\/)/i.test(href);
  return <a href={href} data-copy-link={copyWeb?'':undefined} data-preview-target={href&&/^https?:/i.test(href)?href:undefined} target="_blank" rel="noreferrer noopener" onClick={event=>{if(event.isTrusted&&href&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey&&browser.openLink(href,event.currentTarget))event.preventDefault();}}>{children}</a>;
};
const MessageMarkdownImage:NonNullable<Components['img']>=({src,alt,node})=>{
  const {pairedFile,openInlineImage,openLinkedImage}=useContext(BrowserPreviewContext);
  const message=useAuiState(s=>s.message.metadata.custom.original) as WebState['messages'][number]|undefined;
  const destination=node?.properties.homerImageDestination;
  if(typeof destination!=='string'){
    if(!src||!/^(?:https?:\/\/|\/)/i.test(src))return <span>{alt}</span>;
    const image=<LazyMarkdownImage src={src} alt={alt}/>;
    return openLinkedImage?<button type="button" className="message-image-action" aria-label={alt?'预览 '+alt:'预览图片'}
      onClick={event=>openLinkedImage(src,alt||'图片',event.currentTarget)}>{image}</button>:image;
  }
  if(message?.status==='running')return <span>{alt}</span>;
  if(message?.status==='completed'){
    if(pairedFile||!mobileView&&window.homerBrowserPreview){
      const image=<LazyMarkdownImage src="/api/preview/message-file" alt={alt}
        body={JSON.stringify({threadId:message.threadId,messageId:message.id,destination,inlineImage:true})}/>;
      return openInlineImage?<button type="button" className="message-image-action" aria-label={alt?'预览 '+alt:'预览图片'} {...previewTargetProps({kind:'message-file',messageId:message.id,destination,title:alt||'图片'})}
        onClick={event=>openInlineImage(message.id,destination,alt||'图片',event.currentTarget)}>{image}</button>:image;
    }
  }
  return <span role="status">{alt?alt+' · ':''}{mobileView?'图片无法在手机上显示，请在电脑端查看':'图片不可用'}</span>;
};
function Markdown() {
  const isAssistant=useAuiState(state=>state.message.role==='assistant');
  const original=useAuiState(state=>state.message.metadata.custom.original) as WebState['messages'][number]|undefined;
  const skills=!isAssistant&&!mobileView&&window.homerBrowserPreview?.file?original?.skills:undefined;
  const remarkPlugins=useMemo<MarkdownTextPrimitiveProps['remarkPlugins']>(()=>skills?.length
    ?[remarkGfm,remarkMath,remarkPreviewMath,[remarkMessageSkills,skills]]
    :[remarkGfm,remarkMath,remarkPreviewMath],[skills]);
  return <MarkdownTextPrimitive className="markdown" remarkPlugins={remarkPlugins} rehypePlugins={[rehypeKatex]} urlTransform={messageUrlTransform} components={{img:MessageMarkdownImage,CodeHeader,SyntaxHighlighter:Highlight,a:MessageMarkdownLink}} />;
}
function ResourceDownload({path,filename,mimeType,size}:{path:string;filename:string;mimeType:string;size?:number}){
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const pending=useRef<AbortController|undefined>(undefined);
 useEffect(()=>()=>pending.current?.abort(),[path]);
 const supportsSave=useSyncExternalStore(subscribePairedBridge,mobileFileSaveReady,()=>false);
 const unavailable=mobileDownloadNotice(size);
 if(unavailable)return <span role="status">{unavailable}</span>;
 async function download(operation:MobileFileOperation='save'){
  if(pending.current)return;
  const controller=new AbortController(),connection=supportsSave?mobileTransferConnection():undefined;
  const current=()=>!controller.signal.aborted&&(!connection||connection.current());
  pending.current=controller;setBusy(true);
  try{
   const response=await fetch(path,{signal:controller.signal});
   if(!response.ok)throw Error();
   const blob=await response.blob();
   await saveBlob(blob.type?blob:blob.slice(0,blob.size,mimeType),filename,current,operation,controller.signal);
   if(!controller.signal.aborted)setError('');
  }catch(error){if(!controller.signal.aborted)setError(error instanceof Error&&error.message==='mobile_file_size_limit'?MOBILE_DOWNLOAD_LIMIT_NOTICE:'下载未完成，请重新连接后重试。');}
  finally{pending.current=undefined;if(!controller.signal.aborted)setBusy(false);}
 }
 return <>{supportsSave?<><button type="button" disabled={busy} onClick={event=>{if(event.isTrusted)void download('save');}}>保存</button>
 <button type="button" disabled={busy} onClick={event=>{if(event.isTrusted)void download('share');}}>分享</button></>:
 <FileDownload data={new URL(path,location.href).href} sourceType="url" filename={filename} mimeType={mimeType} onClick={event=>{event.preventDefault();void download();}}/>}
 {error&&<span role="status">{error}</span>}</>;
}
function MediaAttachment({asset,messageId,index,history,openLocalImage,ratio='4:3'}:{asset:MediaView;messageId:string;index:number;history?:ImagePreviewNotes;openLocalImage?:(trigger:HTMLElement)=>void;ratio?:'auto'|'4:3'}){
 const labels:Record<string,string>={received:'等待下载',downloading:'准备中',retryable_failed:'等待重试',failed:'准备失败',expired:'已过期',deleted:'已清理',revoked:'已撤回'};
 const path='/api/media/'+messageId+'/'+asset.assetId+'/'+asset.revision;
 const previewPath=path;
 const {openFileAttachment,openImageAttachment,pairedFile,mobileOffline}=useContext(BrowserPreviewContext);
 const ready=asset.state==='ready'&&!mobileOffline;
 const canOpenFile=ready&&asset.kind!=='image'&&openFileAttachment&&(pairedFile||!!window.homerBrowserPreview&&!!asset.sha256);
 const localUnavailable=asset.local&&!window.homerDesktopFiles;
 const canOpenImage=!!openImageAttachment&&asset.kind==='image'&&ready&&!!asset.sha256&&(!localUnavailable||pairedFile);
 const openImage=(trigger:HTMLElement)=>openLocalImage?openLocalImage(trigger):openImageAttachment?.(messageId,asset,trigger,history);
 const previewTarget=openLocalImage?{'data-preview-target':path,'data-preview-message':messageId}:undefined;
 const previewable=!localUnavailable&&ready&&(asset.kind==='image'||asset.kind==='video'||asset.kind==='voice');
 const image=previewable&&asset.kind==='image';
 const [failedPath,setFailedPath]=useState(''),imageFailed=failedPath===previewPath;
 const previewError=useCallback(()=>setFailedPath(previewPath),[previewPath]);
 const previewStatus=useCallback((status:'loaded'|'error')=>setFailedPath(previous=>status==='error'?previewPath:previous===previewPath?'':previous),[previewPath]);
 const previewImage=(url:string)=>{
  const picture=<ImagePreview src={url} alt={asset.filename} ratio={ratio} onStatusChange={previewStatus}/>;
  return openImageAttachment&&asset.sha256?<button type="button" className="message-image-action" aria-label={'预览 '+asset.filename}
    aria-controls="canvas-panel" {...previewTarget} onClick={event=>openImage(event.currentTarget)}>{picture}</button>:<ImageZoom src={url} alt={asset.filename}>{picture}</ImageZoom>;
 };
 const preview=previewable&&<LazyMedia key={previewPath} path={previewPath} kind={asset.kind as 'image'|'video'|'voice'} onError={image?previewError:undefined}>{url=>image?previewImage(url):asset.kind==='voice'?<audio controls preload="none" src={url} aria-label={'语音附件 '+(index+1)} onError={previewError}/>:<video controls preload="metadata" src={url} aria-label={'视频附件 '+(index+1)}/>}</LazyMedia>;
 const details=<><FileIconDisplay mimeType={asset.mime??undefined}/><FileName title={asset.filename}>{asset.filename}</FileName>{asset.size>0&&<FileSize bytes={asset.size}/>}</>;
 return <ReferenceCard as="figure" className="message-attachment">
  {image?<ImageRoot className="homer-image-attachment">{preview}</ImageRoot>:preview}
  {asset.kind==='voice'&&imageFailed&&<span role="status">当前设备无法播放此音频</span>}
  {(!image||imageFailed)&&<figcaption><FileRoot className="homer-media-file">
   {canOpenFile?<button type="button" className="message-file-action" aria-label={'预览 '+asset.filename} aria-controls="canvas-panel"
     data-preview-target={path} data-preview-message={messageId} onClick={event=>openFileAttachment(messageId,asset,event.currentTarget)}>{details}</button>:details}
   {canOpenImage&&(!image||openLocalImage&&imageFailed)&&<button type="button" {...previewTarget} onClick={event=>openImage(event.currentTarget)}>在预览中打开</button>}
   {ready&&localUnavailable&&!pairedFile&&<span>在 Homer 桌面打开原件</span>}
   {ready&&!canOpenFile&&!localUnavailable&&<ResourceDownload key={path} path={path} filename={asset.filename} size={asset.size} mimeType={asset.mime??'application/octet-stream'}/>}</FileRoot>
   {asset.state!=='ready'&&<span role="status"> · {labels[asset.state]??'暂不可用'}{asset.error?'（'+asset.error+'）':''}</span>}</figcaption>}
 </ReferenceCard>;
}
function MediaAttachments({media,messageId,references=[],hideScreenshotDetails}:{media:MediaView[];messageId:string;references?:ResourceReference[];hideScreenshotDetails?:boolean}){
 const paired=new Set<number>(),{openImageAttachment,openReference,pairedFile}=useContext(BrowserPreviewContext);
 return <>{references.map(saved=>{
  const source=saved.source;
  const local=source.kind==='message-file'?source.draftAttachment:undefined;
  const reference:ResourceReference=local&&source.kind==='message-file'?{...saved,source:
   saved.kind==='text'&&saved.annotations?.[0]?.pdf&&source.sha256?
    {kind:'attachment',messageId,...local,title:source.title,sha256:source.sha256}:
    {kind:'message-file',messageId,destination:'/api/media/'+[messageId,local.assetId,local.revision].map(encodeURIComponent).join('/'),
     title:source.title,sha256:source.sha256}
  }:saved;
  const index=reference.kind==='image'&&(reference.annotations?.length??1)>0?media.findIndex((asset,index)=>(!paired.has(index)||!!local)&&asset.kind==='image'&&asset.state==='ready'&&asset.assetId===reference.image.assetId&&asset.revision===reference.image.revision):-1;
  if(index>=0)paired.add(index);
  const webScreenshots=new Map<string,string>();
  if(reference.kind==='web')for(const {screenshot} of reference.annotations){
   if(!screenshot)continue;
   const frame=media.findIndex(asset=>asset.kind==='image'&&asset.state==='ready'&&(!asset.local||window.homerDesktopFiles)&&asset.assetId===screenshot.assetId&&asset.revision===screenshot.revision);
   if(frame<0)continue;
   paired.add(frame);
   webScreenshots.set(screenshot.assetId+'@'+screenshot.revision,'/api/media/'+messageId+'/'+screenshot.assetId+'/'+screenshot.revision);
  }
  const openWebScreenshot=reference.kind==='web'&&openImageAttachment?(id:string,trigger:HTMLElement)=>{
   const frame=reference.annotations.find(note=>note.id===id)?.screenshot;
   if(!frame)return;
   const asset=media.find(item=>item.assetId===frame.assetId&&item.revision===frame.revision);
   if(!asset)return;
   const related=reference.annotations.flatMap(({id,comment,screenshot},index)=>
    screenshot?.assetId===frame.assetId&&screenshot.revision===frame.revision&&screenshot.width===frame.width&&screenshot.height===frame.height
     ?[{id,comment,region:screenshot.region,number:index+1}]:[]);
   openImageAttachment(messageId,asset,trigger,{width:frame.width,height:frame.height,notes:related,numbers:related.map(note=>note.number),highlight:id});
  }:undefined;
  const notes=reference.kind==='image'?imageNotes(reference):undefined;
  const openLocalImage=local&&index>=0&&media[index]?.sha256&&(window.homerBrowserPreview||pairedFile)&&reference.kind==='image'&&!isDraftImageReference(reference)
   ?(id:string|undefined,trigger:HTMLElement)=>openReference(reference,id,true,trigger):undefined;
  const openImageNote=openLocalImage??(!local&&index>=0&&reference.kind==='image'&&media[index]?.sha256&&
   (!media[index].local||window.homerDesktopFiles||pairedFile)&&openImageAttachment?(id:string,trigger:HTMLElement)=>{
   openImageAttachment(messageId,media[index],trigger,{width:reference.width,height:reference.height,notes:notes!,highlight:id});
  }:undefined);
  return <ResourceReferenceBlock key={referenceKey(saved)} reference={reference} hideScreenshotDetails={hideScreenshotDetails} webScreenshots={webScreenshots} openWebScreenshot={openWebScreenshot} openImageNote={openImageNote} openWebNote currentImage={!!local}>
   {index>=0&&reference.kind==='image'&&<MediaAttachment asset={media[index]} index={index} messageId={messageId} ratio="auto"
    openLocalImage={openLocalImage&&((trigger)=>openLocalImage(notes?.length===1?notes[0].id:undefined,trigger))}
    history={local?undefined:{width:reference.width,height:reference.height,notes:notes!,highlight:notes?.length===1?notes[0].id:undefined}}/>}
  </ResourceReferenceBlock>;
 })}<div className="message-attachments">{media.map((asset,index)=>paired.has(index)?null:<MediaAttachment key={asset.assetId} asset={asset} index={index} messageId={messageId}/>)}</div></>;
}
const ArtifactsContext=createContext<{files:WebArtifact[];selectedId?:string;open:(file:CanvasArtifact,trigger?:HTMLElement,annotation?:{key:string;id:string})=>void}>({files:[],open:()=>{}});
function ArtifactFiles({files}:{files:WebArtifact[]}){
  const {open,selectedId}=useContext(ArtifactsContext);
  return <FileList files={files} label="本条答复的成果文件" selectedId={selectedId} controlsId="canvas-panel" onOpen={(file,trigger)=>open(file,trigger)}/>;
}
type PositionClaim=()=>((write:()=>void)=>boolean);
type TaskMessageOrigin={generation:number;source?:HTMLElement;onUnavailable:()=>void;favorite?:true};
const MessageIdPrefixContext=createContext('message-');
type NavigatedQuote=MessageQuote&{annotation?:string};
const QuoteNavigationContext=createContext<(quote:NavigatedQuote)=>void>(()=>{});
function QuoteSource({quote,index}:{quote:NavigatedQuote;index:number}){
 const locate=useContext(QuoteNavigationContext);
 return <a className="message-quote-source annotation-excerpt-action" href={'#message-'+encodeURIComponent(quote.messageId)} aria-label={'查看引用 '+(index+1)+' 的原消息'} onClick={event=>{
  event.preventDefault();event.stopPropagation();
  const selection=window.getSelection();if(selection&&!selection.isCollapsed&&selection.containsNode(event.currentTarget,true))return;
  locate(quote);
 }}><span className="annotation-clip" data-slot="quote-block-text">{quote.text}</span></a>;
}
function MessageQuotes({quotes,inBubble=false,leadingCard,tasks}:{quotes:AnnotatedQuote[];inBubble?:boolean;leadingCard?:ReactNode;tasks?:TaskReference[]}){
 if(tasks)leadingCard=taskReferenceCards(tasks,!!quotes[0]?.whole);
 const locate=useContext(QuoteNavigationContext);
 const blocks:ReactNode[]=[];
 if(leadingCard&&!quotes[0]?.whole)blocks.push(<Fragment key="tasks">{leadingCard}</Fragment>);
 const icon=<MessageCirclePlus size={15} aria-hidden/>;
 for(let i=0;i<quotes.length;){
  const start=i,quote=quotes[i++];
  if(quote.whole===true){
   while(inBubble&&quotes[i]?.whole===true)i++;
   const firstCard=start===0&&leadingCard;
   const multiple=!!firstCard||i>start+1;
   const cards=quotes.slice(start,i).map((note,index)=>{
    const key=start+index;
    const card=<ReferenceCard key={key} summary={{icon,title:note.text,subtitle:'消息引用',
     open:{'aria-label':'查看引用 '+(key+1)+' 的原消息',onClick:()=>locate(note)}}}/>;
    if(!note.annotation)return card;
    const comment=<p className="web-annotation-comment">{note.annotation}</p>;
    return multiple?<div key={key} className="message-reference-item">{card}{comment}</div>
     :<Fragment key={key}>{card}{comment}</Fragment>;
   });
   blocks.push(multiple?<div key={start} className="message-reference-strip" role="region" aria-label={firstCard?'引用':'消息引用'} tabIndex={0}>{firstCard?[firstCard,...cards]:cards}</div>:cards[0]);
   continue;
  }
  while(i<quotes.length&&quotes[i].whole!==true&&quotes[i].messageId===quote.messageId)i++;
  blocks.push(<AnnotationCard key={start} title="消息片段" icon={icon} rows={quotes.slice(start,i).map((note,index)=>({key:String(start+index),
   excerpt:<QuoteSource quote={note} index={start+index}/>,comment:note.annotation}))}/>);
 }
 return <>{blocks}</>;
}
function CompletedInteractionCard({item}:{item:NonNullable<WebState['messages'][number]['interaction']>}){
 if(item.kind==='authorization'){
  const decision=item.answers[0]?.text;
  return <ApprovalCard state={decision==='你已允许本次操作'||decision==='你已选择记住此站点'?'done':['你已拒绝本次操作','你已取消本次请求'].includes(decision??'')?'denied':'request'}
   title={item.title||'授权请求'} subtitle={item.scope}
   description={[item.description,item.unavailable?'原请求详情不可用。':undefined].filter(Boolean).join('\n')}
   reviewDetails={item.sourceMessageId&&<a href={'#message-'+item.sourceMessageId}>查看原请求</a>}
   statusLabel={decision}/>;
 }
 if(!item.answers.length&&!item.unavailable)return <p>{item.title}</p>;
 if(item.unavailable)return <div className="assistant-message-bubble">
  {item.title&&<p>{item.title}</p>}<p>原请求详情不可用。</p>{item.answers.map((answer,index)=><p key={index}>{answer.text}</p>)}
 </div>;
 return <QuestionFlow
  steps={item.answers.map((answer,index)=>({id:String(index),question:answer.question??item.title,options:[{id:'answer',label:answer.text}]}))}
  choice={Object.fromEntries(item.answers.map((_,index)=>[String(index),['answer']]))}/>;
}
function TaskReferenceSource({reference}:{reference:TaskReference}){
 const openTask=useContext(TaskPreviewNavigationContext);
 return <ReferenceCard data-task-reference={reference.taskId} summary={{icon:<ListTodoIcon size={15} aria-hidden/>,title:reference.title,subtitle:'事项引用',
  open:openTask?{'aria-label':'查看引用事项：'+reference.title,onClick:event=>openTask(reference.taskId,event.currentTarget)}:undefined}}/>;
}
function taskReferenceCards(references:TaskReference[]|undefined,inline:boolean){
 const cards=references?.map(ref=><TaskReferenceSource key={ref.taskId} reference={ref}/>);
 if(!cards||cards.length<=1)return cards?.[0];
 return inline?cards:<div className="message-reference-strip" role="region" aria-label="事项引用" tabIndex={0}>{cards}</div>;
}
function ChannelSourceLabel({source}:{source:NonNullable<WebState['messages'][number]['channelSource']>}){
  const channel=source.source==='telegram'?{name:'Telegram',icon:telegramLogo}
    :source.source==='wechat'?{name:'微信',icon:wechatLogo}
    :source.source==='dingtalk'?{name:'钉钉',icon:dingtalkLogo}:{name:source.source};
  const {name,id}=source.sender??{};
  const removed=source.entryState==='removed';
  return <div className="message-source-label">
    {name&&(id?<SenderPopover>
      <PopoverTrigger asChild><button type="button" className="message-sender-trigger" aria-label={name+'的身份详情'}><bdi>{name}</bdi></button></PopoverTrigger>
      <PopoverContent className="message-sender-details" align="start" collisionPadding={12} aria-label="发言人详情" aria-describedby={undefined}>
        <bdi>{name}</bdi>
        <div>发言人 ID <bdi>{id}</bdi></div>
        <div>渠道入口 <bdi>{channel.name+'@'+source.entryLabel}</bdi>{removed&&'（已移除）'}</div>
      </PopoverContent>
    </SenderPopover>:<bdi className="message-sender-name">{name}</bdi>)}
    {name&&<span aria-hidden="true"> · </span>}
    {channel.icon?<img className="message-channel-icon" src={channel.icon} alt={channel.name}/>:channel.name}
    {source.entryState!=='sole'&&<> <bdi>{source.entryLabel}</bdi>{removed&&'（已移除）'}</>}
  </div>;
}

function UserMessage() {
  const prefix=useContext(MessageIdPrefixContext);
  const metadata = useAuiState(s => s.message.metadata.custom);
  const original=metadata.original as WebState['messages'][number]|undefined;
  const openSchedule=useContext(ScheduleNavigationContext);
  const scheduleReference=original&&scheduleMessageBody(original.text,original.scheduleReference)!==undefined?original.scheduleReference:undefined;
  const channelSource=original?.channelSource;
  const hasText = useAuiState(s => s.message.content.some(part => part.type === 'text' && part.text.trim().length > 0));
  const quotes = draftQuotes(metadata as { quote?: MessageQuote; quotes?: AnnotatedQuote[] });
  const mainQuestion=original?.interaction?.mainQuestion?original.interaction.title:undefined;
  const interaction=original?.interaction?.mainQuestion?undefined:original?.interaction;
  const shareReferenceRow=!interaction&&!mainQuestion&&quotes[0]?.whole===true;
  const taskCard=original&&taskReferenceCards(taskReferencesOf(original),shareReferenceRow);
  const body=<>
    {channelSource&&<ChannelSourceLabel source={channelSource}/>}
    {scheduleReference&&<ScheduleChip value={scheduleReference} onOpen={openSchedule&& (trigger=>openSchedule(scheduleReference.scheduleId,trigger))}/>}
    {!shareReferenceRow&&taskCard}
    {mainQuestion&&<p className="message-source-label">回复 Homer 的问题：{mainQuestion}</p>}
    <MessageQuotes quotes={quotes} inBubble={!interaction} leadingCard={shareReferenceRow?taskCard:undefined}/>
    <MediaAttachments media={(metadata.media as MediaView[])??[]} messageId={String(metadata.messageId)} references={referencesOf(metadata as {resourceReference?:ResourceReference;resourceReferences?:ResourceReference[]})} hideScreenshotDetails/>
    {interaction?<CompletedInteractionCard item={interaction}/>:hasText&&<div data-aui-quote-selectable><MessagePrimitive.Parts components={{ Text: Markdown }} /></div>}
    {metadata.inputState==='uncertain'&&<p className="message-state">接收或结束结果待核实，未自动重跑</p>}
    </>;
  const bubble=interaction
    ? <div data-kind={interaction.kind} role="group" aria-label={interaction.kind==='authorization'?'授权请求与用户决定':'咨询问题与用户回答'}>{body}</div>
    : <MessageBubble side="user" messageId={String(metadata.messageId)}>{body}</MessageBubble>;
  return <><MessageDaySeparator messageId={String(metadata.messageId)}/><MessagePrimitive.Root id={prefix+String(metadata.messageId)} data-conversation-message={String(metadata.messageId)} tabIndex={-1} className={"message "+(interaction?"interaction-message":"user-message")} aria-label={channelSource?'渠道消息':'你的消息'}>
    {interaction&&original
      ? <>{bubble}<MessageDetails runtime message={original}/>{!original.text&&<MessageTimestamp messageId={String(metadata.messageId)}/>}</>
      : original ? <MessageDetails runtime message={original}>{bubble}</MessageDetails> : bubble}
    <InactiveInteractionNotes items={metadata.inactiveInteractions as WebState['inactiveInteractions']}/>
  </MessagePrimitive.Root></>;
}
const ScheduleNavigationContext=createContext<((id:string,trigger:HTMLElement)=>void)|undefined>(undefined);
const TaskPreviewNavigationContext=createContext<((id:string,trigger:HTMLElement)=>void)|undefined>(undefined);
const ProcessMessagesContext=createContext<ReadonlyMap<string,WebState['messages'][number]>>(new Map());
function replyTitles(message:WebState['messages'][number],showAssociated=true){
  const tasks=showAssociated?message.associatedTasks:undefined;
  const archive=message.archiveSource;
  if(!archive)return tasks;
  if(!tasks?.length)return [archive];
  const byId=new Map(tasks.map(task=>[task.taskId,task]));
  byId.set(archive.taskId,archive);
  return [...byId.values()];
}
function singleReplyTask(message:WebState['messages'][number],hasBody:boolean){
  if(message.role!=='assistant'||!hasBody||message.source||
     message.process?.sourceKind==='scheduled'||!['running','completed'].includes(message.status))return;
  const titles=replyTitles(message);
  if(titles?.length===1)return titles[0];
}
function replyPosition(message:WebState['messages'][number],hasBody:boolean){
  return {message,hasBody,task:singleReplyTask(message,hasBody)};
}
type ReplyPosition=ReturnType<typeof replyPosition>;
function continuesReplyTask(previous:ReplyPosition|undefined,current:ReplyPosition,entryVisible:boolean,canOpenTask:boolean){
  if(previous?.message.status!=='completed'||previous.message.threadId!==current.message.threadId)return false;
  const task=current.task,prior=previous.task;
  if(!task||!prior||prior.taskId!==task.taskId||prior.title!==task.title)return false;
  if(canOpenTask&&!entryVisible)return false;
  if(!canOpenTask&&(previous.message.archiveSource||current.message.archiveSource))return false;
  const day=new Date(previous.message.createdAt);
  return Number.isFinite(day.getTime())&&day.toDateString()===new Date(current.message.createdAt).toDateString();
}
const isStandaloneArtifact=(file:WebArtifact)=>!file.destination;
function hasAssistantBubble(message:WebState['messages'][number],hasBody:boolean,hasFiles:boolean){
  return hasBody||!!message.source||hasFiles;
}
function emptyWorkerProcess({message,hasBody}:ReplyPosition,notes:WebState['inactiveInteractions'],hasFiles:boolean){
  const process=message.process;
  // A completed internal Worker has no standalone title or timestamp.
  return message.role==='assistant'&&message.audience==='internal'&&message.status==='completed'&&
    process?.sourceKind==='worker'&&process.threadId===message.threadId&&process.messageId===message.id&&
    confirmedTerminal(process)&&process.status==='completed'&&
    !message.archiveSource&&!hasAssistantBubble(message,hasBody,hasFiles)&&!message.receipts?.length&&
    !process.items.some(processStartFailure)&&!notes?.length&&!message.interaction&&
    !hasRuntimeMessageActions(message)&&!visibleMessageSources(message.sources).length;
}
function AssistantMessage() {
  const prefix=useContext(MessageIdPrefixContext);
  const status = useAuiState(s => s.message.status);
  const content = useAuiState(s => s.message.content);
  const metadata=useAuiState(s=>s.message.metadata.custom);
  const {files}=useContext(ArtifactsContext);
  const original=metadata.original as WebState['messages'][number]|undefined;
  const parts=useProcessParts();
  const openSchedule=useContext(ScheduleNavigationContext);
  const openTask=useContext(TaskPreviewNavigationContext);
  // A synthetic runtime reply has no projected message.
  if(!original||!isVisibleConversationMessage(original))return null;
  const process=original?.process;
  const scheduled=process?.sourceKind==='scheduled';
  const scheduledSource=scheduled&&parts.hasBody&&(metadata.liveAnswer||original.audience==='user')
    ?original.scheduledSource:undefined;
  const scheduleId=scheduledSource?.scheduleId;
  const internal=process?.sourceKind==='worker';
  const hasBody=parts.hasBody;
  const messageFiles=files.filter(file=>file.messageId===original.id&&isStandaloneArtifact(file));
  const hasBubble=hasAssistantBubble(original,hasBody,messageFiles.length>0);
  const completed=!!process&&confirmedTerminal(process)&&process.status==='completed';
  const showAssociated=!!openTask&&(hasBubble||internal&&process.turnIds.length>0&&!completed);
  const titles=replyTitles(original,showAssociated);
  const taskTitle=!!titles?.length&&<div className="message-task-title">
    {titles.map(({taskId,title})=>openTask
      ? <button key={taskId} type="button" className="message-task-open" data-message-task={taskId} title={title}
          onClick={event=>openTask(taskId,event.currentTarget)}><ListTodoIcon size={15} aria-hidden/><span>{title}</span></button>
      : <span key={taskId}>{title}</span>)}
  </div>;
  const receipts=[
    ...(original?.createdTasks??[]).map(({taskId,title})=>({key:taskId,kind:'task' as const,status:'已新建',title,targetId:taskId})),
    ...(original?.receipts??[]),
  ];
  const receiptRows=receipts.length>0&&<div className="message-created-tasks">
    {receipts.map(receipt=>{
      if(receipt.kind==='channel-send'){
        const {key,channel,groupName,userName,text}=receipt;
        const name=[groupName,userName].filter(Boolean).join(' · ');
        const summary=(name?name+'：':'')+text.replace(/\s+/g,' ').trim();
        return <div key={key} className="message-created-task">
          <span className="message-created-task-open" title={summary}>
            <CornerDownRight size={14} strokeWidth={1.75} aria-hidden/>
            <span className="message-created-task-label">发消息</span>
            <img className="message-channel-icon" src={channel==='dingtalk'?dingtalkLogo:telegramLogo} alt={channel==='dingtalk'?'钉钉':'Telegram'}/>
            <span className="message-created-task-name">{summary}</span>
          </span>
        </div>;
      }
      const {key,kind,status,title,targetId}=receipt;
      const open=kind==='schedule'?openSchedule:openTask;
      const Icon=kind==='schedule'||kind==='waiting'?Clock3:ListTodoIcon;
      const contents=<><CornerDownRight size={14} strokeWidth={1.75} aria-hidden/>
        <span className="message-created-task-label">{status}</span>
        <Icon size={14} aria-hidden/>
        {title&&<span className="message-created-task-name">{title}{kind==='waiting'&&<span className="message-waiting-condition"> · {receipt.condition}</span>}</span>}</>;
      return <div key={key} className="message-created-task" data-waiting={kind==='waiting'||undefined}>{targetId&&open
        ? <button type="button" className="message-created-task-open" title={title}
            aria-label={status+'，查看'+(kind==='schedule'?'定时任务详情':'事项预览')+'：'+title+(kind==='waiting'?' · '+receipt.condition:'')}
            aria-haspopup={kind==='schedule'?'dialog':undefined} onClick={event=>open(targetId,event.currentTarget)}>{contents}</button>
        : <span className="message-created-task-open" title={title}>{contents}</span>}</div>;
    })}
  </div>;
  const bubble=hasBubble&&<MessageBubble side="assistant" messageId={String(metadata.messageId)} fitTitle={!!scheduledSource||!!taskTitle||!!receiptRows}>
    {hasBody&&<div data-aui-quote-selectable>{parts.renderAnswers(Markdown)}</div>}
    {!!original?.source&&<details><summary>查看原请求</summary><MessageQuotes quotes={draftQuotes(original.source)} inBubble tasks={taskReferencesOf(original.source)}/><MediaAttachments messageId={original.source.id} media={original.source.media??[]} references={referencesOf(original.source)}/><p style={{whiteSpace:'pre-wrap'}}>{original.source.text}</p></details>}
    <ArtifactFiles files={messageFiles}/>
  </MessageBubble>;
  return <><MessageDaySeparator messageId={String(metadata.messageId)}/><MessagePrimitive.Root id={prefix+String(metadata.messageId)} data-conversation-message={String(metadata.messageId)} data-message-source={original?.finalAnswers?.some(part=>part.turnId&&part.itemId)?'model':'host'} data-aui-quote-selectable="false" tabIndex={-1} className="message assistant-message" aria-label="荷马的回复">
    {scheduledSource?<p className="message-schedule-title">{scheduleId&&openSchedule
      ?<button type="button" className="schedule-source" title={scheduledSource.title} aria-haspopup="dialog" onClick={event=>openSchedule(scheduleId,event.currentTarget)}><Clock3 size={15} aria-hidden/><span>{scheduledSource.title}</span></button>
      :<span className="schedule-source" title={scheduledSource.title}><Clock3 size={15} aria-hidden/><span>{scheduledSource.title}</span></span>}</p>:!scheduled&&!!metadata.sourceLabel&&!internal&&<p className="message-source-label">{metadata.sourceMessageId?<a href={'#message-'+String(metadata.sourceMessageId)}>{String(metadata.sourceLabel)}</a>:String(metadata.sourceLabel)}</p>}
    {internal&&taskTitle}
    <ProcessMessageContent node={process}>
    {hasBubble&&!internal&&taskTitle}
    {(hasBubble||receiptRows)&&<MessageDetails runtime message={original} afterBubble={receiptRows}>{bubble}</MessageDetails>}
    {!!original&&!process&&status?.type === "running" && !content.some(part => part.type === "text" && part.text) && <p className="thinking" role="status">处理阶段待确认</p>}
    {status?.type === "incomplete" && <span className="message-state">{process?.status==='unknown'?"这条回复结束状态待核实，未自动重跑":status.reason === "cancelled" ? "这条回复已停止" : "这条回复未完成"}</span>}
    </ProcessMessageContent>
    <InactiveInteractionNotes items={metadata.inactiveInteractions as WebState['inactiveInteractions']}/>
    {!hasBubble&&!receiptRows&&<MessageDetails runtime message={original}/>}
    {!hasBubble&&!original?.text&&<MessageTimestamp messageId={String(metadata.messageId)}/>}
  </MessagePrimitive.Root></>;
}
function HomerSelectionToolbar({viewport}:{viewport:React.RefObject<HTMLDivElement|null>}) {
  const {openQuote,quoteNotice}=useContext(PreviewActionsContext);
  type Candidate=NonNullable<ReturnType<typeof resolveSourceQuote>>;
  const endpoints=(selection:Selection)=>[selection.anchorNode,selection.anchorOffset,selection.focusNode,selection.focusOffset] as const;
  type SelectionCandidate={value:Candidate;points:ReturnType<typeof endpoints>};
  const candidate=useRef<SelectionCandidate>(null);
  const [position,setPosition]=useState<{selection:SelectionCandidate;line:DOMRect}>();
  const notice=useRef(quoteNotice);notice.current=quoteNotice;
  function matches(selection:Selection,displayed=candidate.current){
    return displayed&&endpoints(selection).every((point,index)=>point===displayed.points[index]);
  }
  useEffect(()=>{
    const region=viewport.current;if(!region)return;
    let frame=0,dragging=false,readSelection=false;
    function update(){
      frame=0;
      const selection=window.getSelection();
      const read=readSelection;
      readSelection=false;
      if(read&&(!selection||!matches(selection))){
        let error='';
        const value=selection&&region!.contains(selection.anchorNode)&&resolveSourceQuote(selection,message=>{error=message;});
        candidate.current=value&&selection?{value,points:endpoints(selection)}:null;
        notice.current(error);
      }
      const displayed=candidate.current;
      const value=displayed?.value;
      const line=value&&selection&&matches(selection,displayed)&&region!.contains(value.body)
        ?visibleQuoteLine(value.range,region!,value.backward):undefined;
      setPosition(previous=>{
        if(!line||!displayed)return undefined;
        const old=previous?.line;
        return previous?.selection===displayed&&old?.x===line.x&&old.y===line.y&&old.width===line.width&&old.height===line.height
          ?previous:{selection:displayed,line};
      });
    }
    function schedule(read=false){
      if(dragging)return;
      readSelection||=read;
      if(!frame)frame=requestAnimationFrame(update);
    }
    const reposition=()=>schedule();
    const changed=()=>{
      const selection=window.getSelection();
      schedule(!selection||!matches(selection));
    };
    const down=(event:MouseEvent)=>{
      if(event.button!==0)return;
      dragging=true;candidate.current=null;cancelAnimationFrame(frame);frame=0;setPosition(undefined);
    };
    const up=()=>{if(dragging){dragging=false;schedule(true);}};
    region.addEventListener('mousedown',down);
    document.addEventListener('mouseup',up);
    document.addEventListener('dragend',up);
    document.addEventListener('contextmenu',up);
    window.addEventListener('blur',up);
    document.addEventListener('selectionchange',changed);
    region.addEventListener('scroll',reposition,{passive:true});
    window.addEventListener('resize',reposition);
    changed();
    return ()=>{
      cancelAnimationFrame(frame);
      region.removeEventListener('mousedown',down);
      document.removeEventListener('mouseup',up);
      document.removeEventListener('dragend',up);
      document.removeEventListener('contextmenu',up);
      window.removeEventListener('blur',up);
      document.removeEventListener('selectionchange',changed);
      region.removeEventListener('scroll',reposition);
      window.removeEventListener('resize',reposition);
      candidate.current=null;
    };
  },[viewport]);
  if(!position)return null;
  const {selection:displayed,line}=position;
  const shown=displayed.value;
  return <Popover.Root open>
    <Popover.Portal><Popover.Positioner anchor={{contextElement:shown.body,getBoundingClientRect:()=>line}} positionMethod="fixed"
      collisionBoundary={viewport.current??undefined} collisionPadding={8} side="top" sideOffset={8}
      collisionAvoidance={{side:'flip',align:'shift'}} style={{zIndex:50}}>
      <Popover.Popup initialFocus={false} finalFocus={false} data-slot="selection-toolbar"
        className="bg-popover flex items-center gap-1 rounded-lg border px-1 py-1" onMouseDown={event=>event.preventDefault()}>
        <button type="button" data-slot="selection-toolbar-quote" className="text-popover-foreground hover:bg-accent flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition-colors" onClick={()=>{
          const selection=window.getSelection();
          const current=selection&&candidate.current===displayed&&matches(selection,displayed)&&resolveSourceQuote(selection);
          if(!current||!viewport.current?.contains(current.body)||current.body!==shown.body||current.root!==shown.root||
             current.quote.messageId!==shown.quote.messageId||current.quote.text!==shown.quote.text||
             JSON.stringify(current.quote.itemIds)!==JSON.stringify(shown.quote.itemIds)){
            candidate.current=null;setPosition(undefined);quoteNotice('选区已变化，请重新选择。');return;
          }
          if(!visibleQuoteLine(current.range,viewport.current,current.backward))return;
          const snapshot=captureSourceQuoteSelection(selection,current);
          if(snapshot&&openQuote(snapshot,current.root))selection?.removeAllRanges();
        }}><MessageCirclePlus className="size-3.5" aria-hidden/>引用</button>
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}
type ComposerSnapshot={
  skillDraft?:DraftSkill[];text:string;taskReferences?:TaskReference[];scheduleContext?:ScheduleContext;quote?:MessageQuote;quotes?:AnnotatedQuote[];
  resourceReference?:ResourceReference;resourceReferences?:ResourceReference[];requestId?:string;attachments?:MediaView[];
  unconfirmedUploads?:boolean;pendingUploadIds?:string[];legacyMedia?:{requestId:string;assetIds:string[];uploadIds:string[]};answerItem?:WebInteraction;contextOrder?:string[];
}&Pick<AnnotationDraftState,'htmlMetadata'|'imageAssets'|'preparingImages'>;
function DraftStorageNotice({store,draftKey}:{store:DesktopComposerDrafts;draftKey:string}){
  const button=useRef<HTMLButtonElement|null>(null), retrying=useRef(false);
  const [busy,setBusy]=useState(false);
  const subscribe=useCallback((changed:()=>void)=>store.subscribe(()=>{
    const control=button.current;
    if(control&&control===document.activeElement&&!store.issue(draftKey)){
      const input=control.closest('.composer-area,.interaction-question-card')
        ?.querySelector<HTMLElement>('.composer-input[contenteditable],.composer-input [contenteditable],textarea[aria-label="填写答复"]');
      requestAnimationFrame(()=>{
        if(input?.isConnected&&!control.isConnected&&document.activeElement===document.body)input.focus({preventScroll:true});
      });
    }
    changed();
  }),[store,draftKey]);
  const issue=useSyncExternalStore(subscribe,()=>store.issue(draftKey));
  async function retry(){
    if(retrying.current)return;
    retrying.current=true;setBusy(true);
    try{await store.retry(draftKey);}
    finally{retrying.current=false;setBusy(false);}
  }
  const message=busy&&issue?'正在重试保存。':issue==='cleanup'?'本地发送记录清理未确认。':issue?'草稿保存未确认，请在退出前重试。':'';
  return <>
    <span className="sr-only" role="status">{message}</span>
    {issue&&<div className="composer-notices composer-storage-notice">
      <CircleAlert className="composer-issue-icon" size={14} aria-hidden/>
      <span aria-hidden>{message}</span>
      <button type="button" ref={button} aria-disabled={busy||undefined} onClick={()=>void retry()}>重试保存</button>
    </div>}
  </>;
}

function MainComposer({ bindPreview,bindFeedback,annotationDraft,state, connected, onSend,editDraft,attachmentOwner,composerRuntime,bindAttachments,approvalContent,queueContent,onQueueBusy,answerTarget,onAnswerTarget,interactionsVerified,onAccount,settingsOpen,captureShortcutRecording,splitPreview,boundTask,scopeReceipts,submitScoped,bindScopedSend,onScopedReceipt,onTaskStale,taskUploads,desktopDraft,draftReadFailed,receiptRevision }: {
  annotationDraft:AnnotationDraft;bindPreview:(value:PreviewComposer|null)=>void;state: WebState; connected: boolean;
  bindFeedback:(start:StartFeedback|null)=>void;
  editDraft?: {text:string;id:string;source?:'welcome'};
  answerTarget?:WebInteraction;onAnswerTarget:(item:WebInteraction|undefined)=>void;interactionsVerified:boolean;
  attachmentOwner:HomerAttachmentAdapter;composerRuntime:ThreadComposerRuntime;bindAttachments:(read:()=>DraftContext)=>void;
  onSend: (input: ConversationInput,target?:UnconfirmedInput['target'],scope?:WebSendScope,isCurrent?:()=>boolean,resume?:{pauseId:string;onResumed:()=>void}) => Promise<void>;
  desktopDraft?:DesktopComposerDrafts;draftReadFailed?:boolean;receiptRevision?:number;
  approvalContent?:ReactNode;queueContent?:ReactNode;onQueueBusy?:(busy:boolean)=>void;onAccount?:()=>void;settingsOpen?:boolean;captureShortcutRecording?:boolean;splitPreview:boolean;boundTask?:TaskReference;
  scopeReceipts?:ReadonlyMap<string,ScopedReceipt>;submitScoped?:SubmitScoped;bindScopedSend?:(send:SubmitScoped|null)=>void;
  onScopedReceipt?:(receipt:ScopedReceipt)=>void;onTaskStale?:()=>void;taskUploads?:TaskUploads;
}) {
  const aui = useAui();
  const text = useAuiState(s => s.composer.text), selected = useAuiState(s => s.composer.quote);
  const resourceState=useAnnotationDraft(annotationDraft);
  const {resourceReference,resourceReferences}=resourceState;
  const preparingKeys=Object.keys(resourceState.preparingImages??{});
  const savedReferences=referencesOf(resourceState).filter(r=>!preparingKeys.includes(referenceKey(r)));
  const chipReferences=[...savedReferences,...Object.values(resourceState.preparingImages??{})];
  const {open:openReferenceArtifact}=useContext(ArtifactsContext);
  const browserPreview=useContext(BrowserPreviewContext);
  const contextOrder=useRef(new ContextOrder());
  const composerMounted=useRef(true);
  useLayoutEffect(()=>{composerMounted.current=true;return()=>{composerMounted.current=false;};},[]);
  const [pending,setPending]=useState<UnconfirmedInput[]>([]),[draftNotice,setDraftNotice]=useState('');
  const [scheduleContext,setScheduleState]=useState<ScheduleContext>();
  const [selectedTasks,setSelectedTasks]=useState<TaskReference[]>();
  const taskReferences=useMemo(()=>boundTask?[boundTask]:selectedTasks,[boundTask,selectedTasks]);
  const selectedTasksRef=useRef<TaskReference[]|undefined>(undefined);
  function setTaskReferences(value:TaskReference[]|undefined){
    selectedTasksRef.current=value?.length?value:undefined;
    contextOrder.current.reconcile('task',value?.map(ref=>contextKey('task',ref.taskId))??[]);
    setSelectedTasks(selectedTasksRef.current);
  }
  const scheduleRef=useRef<ScheduleContext|undefined>(undefined);
  function setScheduleContext(value:ScheduleContext|undefined){scheduleRef.current=value;setScheduleState(value);}
  const draftAttachments=useAuiState(s=>s.composer.attachments) as readonly HomerAttachment[];
  const attachments=draftAttachments.flatMap(value=>{const asset=attachmentAsset(value);return asset?[asset]:[];});
  const retryAttachments=draftAttachments.filter(value=>!attachmentAsset(value)&&value.status.type!=='running');
  const legacyMedia=useRef<ComposerSnapshot['legacyMedia']>(undefined);
  const legacyAsset=(id:string|undefined)=>!!id&&!!legacyMedia.current?.assetIds.includes(id);
  const attachmentChecks=useRef(new WeakMap<File,DraftAttachmentCheck>());
  const [,refreshAttachmentChecks]=useState(0);
  const restoredAttachments=draftAttachments.filter(item=>item.homer?.restored);
  const attachmentCheck=(item:HomerAttachment)=>legacyAsset(attachmentAsset(item)?.assetId)?'unavailable':item.homer?.restored
    ?attachmentChecks.current.get(item.file)??(connected?'checking':'unconfirmed'):undefined;
  const attachmentUnavailable=!!legacyMedia.current?.assetIds.length||restoredAttachments.some(item=>attachmentCheck(item)!=='available');
  const attachmentCheckKey=JSON.stringify(restoredAttachments.map(item=>[item.homer.requestId,item.id]));
  const attachmentCheckAbort=useRef<AbortController|null>(null);
  function checkRestoredAttachment({file,homer}:HomerAttachment,signal:AbortSignal){
    const {threadId,requestId,asset}=homer;
    if(!asset||signal.aborted||legacyAsset(asset.assetId))return;
    const update=(check:DraftAttachmentCheck)=>{
      if(signal.aborted)return;
      attachmentOwner.setUnavailable(file,check==='unavailable');
      attachmentChecks.current.set(file,check);
      refreshAttachmentChecks(value=>value+1);
    };
    update('checking');
    const currentLocal=referencesOf(annotationDraft.read()).some(({source})=>source.kind==='message-file'&&
      source.draftAttachment?.assetId===asset.assetId&&source.draftAttachment.revision===asset.revision);
    void fetch('/api/uploads/check',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({threadId,requestId,assetId:asset.assetId,revision:asset.revision,...(currentLocal?{currentLocal:true}:{})}),signal})
      .then(async response=>{
        if(!response.ok){update('unconfirmed');return;}
        const {available}=await response.json();
        update(available===true?'available':available===false?'unavailable':'unconfirmed');
      }).catch(()=>update('unconfirmed'));
  }
  useEffect(()=>{
    if(!connected||!restoredAttachments.length)return;
    const controller=new AbortController();
    attachmentCheckAbort.current=controller;
    for(const attachment of restoredAttachments)checkRestoredAttachment(attachment,controller.signal);
    return ()=>{attachmentCheckAbort.current=null;controller.abort();};
  },[connected,attachmentCheckKey,attachmentOwner]);
  const [uploading,setUploading]=useState(false),[restoring,setRestoring]=useState(true);
  const uploadingRef=useRef(false);
  const draftRequest=useRef<string>(crypto.randomUUID()),fileInput=useRef<HTMLInputElement>(null);
  const [screenshot,setScreenshotState]=useState<ScreenshotEdit|null>(null),screenshotRef=useRef<ScreenshotEdit|null>(null);
  function setScreenshot(value:ScreenshotEdit|null){screenshotRef.current=value;setScreenshotState(value);}
  function annotationDraftScope(){
    const requestId=draftRequest.current,epoch=annotationDraft.read().epoch;
    return ()=>scopeCurrent()&&draftRequest.current===requestId&&annotationDraft.read().epoch===epoch;
  }
  const screenshotScope=()=>({threadId:state.threadId,requestId:draftRequest.current,epoch:annotationDraft.read().epoch});
  const screenshotCurrent=(scope:CaptureScope)=>composerMounted.current&&scope.threadId===state.threadId&&scope.requestId===draftRequest.current&&scope.epoch===annotationDraft.read().epoch&&!answerRef.current;
  function pickerBusy(busy:boolean){if(mobileView)window.ReactNativeWebView?.postMessage(JSON.stringify({type:'update-busy',busy,nonce:window.__homerMobileNonce}));}
  const focusInput=useComposerInputFocus();
  const [answerEditing,setAnswerEditing]=useState<{item:WebInteraction;original:ComposerSnapshot&{quotes:AnnotatedQuote[];requestId:string}}|null>(null);
  const answerRef=useRef(answerEditing);answerRef.current=answerEditing;
  useLayoutEffect(()=>{annotationDraft.freeze(!!answerEditing);},[annotationDraft,!!answerEditing]);
  useEffect(()=>()=>{answerRef.current=null;},[]);
  const [savedQuotes,setSavedQuotes]=useState<QuoteDraft[]>([]);
  const quotesRef=useRef(savedQuotes);quotesRef.current=savedQuotes;
  function replaceQuotes(value:readonly AnnotatedQuote[]){const next=quoteDrafts(value,()=>crypto.randomUUID());contextOrder.current.reconcile('quote',next.map(q=>contextKey('quote',q.draftId)));quotesRef.current=next;setSavedQuotes(next);}
  const quotes=answerEditing?[]:savedQuotes;
  type QuoteEditor={draftId:string;quote:MessageQuote;annotation:string;existing:boolean;range?:Range;backward?:boolean;trigger?:HTMLElement;requestId:string;ready:boolean;error:string};
  const [quoteEditor,setQuoteEditor]=useState<QuoteEditor|null>(null);
  const quoteEditorRef=useRef(quoteEditor);quoteEditorRef.current=quoteEditor;
  const quoteTextarea=useRef<HTMLTextAreaElement>(null),composerBody=useRef<HTMLDivElement>(null);
  const focusQuoteTextarea=useCallback((node:HTMLTextAreaElement|null)=>{quoteTextarea.current=node;node?.focus({preventScroll:true});},[]);
  const [quoteLine,setQuoteLine]=useState<DOMRect>();
  useLayoutEffect(()=>{
    const range=quoteEditor?.range;
    if(!range)return;
    const viewport=sourceQuoteBody(range.startContainer)?.closest<HTMLElement>('.thread-viewport');
    let frame=0;
    function update(){
      frame=0;
      setQuoteLine(viewport?.isConnected?visibleQuoteLine(range!,viewport,quoteEditor?.backward):undefined);
    }
    const reposition=()=>{if(!frame)frame=requestAnimationFrame(update);};
    update();viewport?.addEventListener('scroll',reposition,{passive:true});window.addEventListener('resize',reposition);
    return()=>{cancelAnimationFrame(frame);viewport?.removeEventListener('scroll',reposition);window.removeEventListener('resize',reposition);};
  },[quoteEditor?.range,quoteEditor?.backward]);
  function dismissQuote(returnToInput=false){
    const trigger=quoteEditorRef.current?.trigger;quoteEditorRef.current=null;setQuoteEditor(null);
    if(!returnToInput&&trigger?.isConnected)trigger.focus({preventScroll:true});
    else if(!mobileView)focusInput();
  }
  function appendQuote(quote:MessageQuote){
    if(!canQuoteMessage())return false;
    const next=[...quotesRef.current,{...quote,annotation:''}];
    try{checkQuotes(next);replaceQuotes(next);return true;}
    catch(error){setDraftNotice((error as Error).message);return false;}
  }
  function openQuote(snapshot:SourceQuoteSelection,trigger?:HTMLElement){
    if(!canQuoteMessage())return false;
    const editor:QuoteEditor={draftId:crypto.randomUUID(),quote:snapshot.quote,annotation:'',existing:false,range:snapshot.range,backward:snapshot.backward,trigger,requestId:draftRequest.current,ready:false,error:''};
    quoteEditorRef.current=editor;setQuoteEditor(editor);
    void completeSourceQuote(snapshot).then(quote=>{
      if(!composerMounted.current||quoteEditorRef.current?.draftId!==editor.draftId||draftRequest.current!==editor.requestId||answerRef.current)return;
      const next={...quoteEditorRef.current,quote,ready:true};quoteEditorRef.current=next;setQuoteEditor(next);
    }).catch(()=>{if(composerMounted.current&&quoteEditorRef.current?.draftId===editor.draftId){const next={...quoteEditorRef.current,ready:true,error:'精确位置暂不可用；将保留来源与摘录快照。'};quoteEditorRef.current=next;setQuoteEditor(next);}});
    return true;
  }
  function editQuote(quote:QuoteDraft,trigger:HTMLElement){
    if(!canQuoteMessage())return;
    const editor:QuoteEditor={draftId:quote.draftId,quote,annotation:quote.annotation,existing:true,trigger,requestId:draftRequest.current,ready:true,error:''};
    quoteEditorRef.current=editor;setQuoteEditor(editor);
    void locateSourceQuote(quote,boundTask?composerBody.current?.closest('.task-conversation')??undefined:undefined).then(range=>{if(!composerMounted.current||quoteEditorRef.current?.draftId!==quote.draftId||draftRequest.current!==editor.requestId)return;
      const next={...quoteEditorRef.current,range,error:range?'':'原文暂无法准确定位；摘录与批注已保留。'};quoteEditorRef.current=next;setQuoteEditor(next);
    }).catch(()=>{});
  }
  function saveQuote(){
    const editor=quoteEditorRef.current;if(editor&&!editor.ready){setDraftNotice('正在保存引用位置，请稍后保存。');return;}if(!editor||!editor.annotation.trim()||!composerMounted.current||answerRef.current||draftRequest.current!==editor.requestId)return;
    if(editor.existing&&!quotesRef.current.some(q=>q.draftId===editor.draftId)){dismissQuote();return;}
    const value={...editor.quote,annotation:editor.annotation,draftId:editor.draftId};
    const next=editor.existing?quotesRef.current.map(q=>q.draftId===editor.draftId?value:q):[...quotesRef.current,value];
    try{checkQuotes(next);replaceQuotes(next);dismissQuote(!mobileView);setDraftNotice('');}catch(error){const next={...editor,error:(error as Error).message};quoteEditorRef.current=next;setQuoteEditor(next);}
  }
  const skillEditor=useRef<LexicalEditor|null>(null);
  const skillAnchor=useRef<HTMLDivElement|null>(null);
  const skillPopover=useRef<HTMLElement|null>(null);
  const skillDraftRef=useRef<DraftSkill[]|undefined>(undefined);
  const [skillDraft,setSkillDraft]=useState<DraftSkill[]>();
  const [composing,setComposing]=useState(false);
  const composingRef=useRef(false);
  const resolvingSkill=useRef(false);
  const onSkillsChange=useCallback((value:DraftSkill[]|undefined)=>{
    skillDraftRef.current=value;setSkillDraft(value);
  },[]);
  const onResolvingSkill=useCallback((value:boolean)=>{resolvingSkill.current=value;},[]);
  function setDraftText(text:string,skills?:DraftSkill[]){
    if(skillEditor.current&&(skills?.length||skillDraftRef.current?.length))restoreSkillDraft(skillEditor.current,text,skills??[]);
    else aui.composer().setText(text);
  }
  const restored = useRef(false), submitting = useRef(false),pendingRef=useRef<UnconfirmedInput[]>([]);
  const sending=useRef(new Set<UnconfirmedInput>()),reconciled=useRef(new WeakSet<UnconfirmedInput>());
  const clearing=useRef<{requestId:string;wait:Promise<void>}|null>(null);
  const receiptReader=useRef<{controller:AbortController;again:boolean}|null>(null);
  const mainKey='homer-draft:'+state.threadId;
  const key=boundTask?taskDraftKey(state.threadId,boundTask.taskId):mainKey;
  const pendingKey='homer-unconfirmed:'+state.threadId,editorKey='homer-queue-editor:'+state.threadId;
  const durableKey=boundTask?'task:'+boundTask.taskId:'main';
  const readEpoch=state.history?.readEpoch;
  const readScope=useRef({threadId:state.threadId,readEpoch});
  useLayoutEffect(()=>{readScope.current={threadId:state.threadId,readEpoch};},[state.threadId,readEpoch]);
  const scopeCurrent=()=>composerMounted.current;
  const receiptCurrent=()=>scopeCurrent()&&readScope.current.threadId===state.threadId&&readScope.current.readEpoch===readEpoch;
  const [savingDraft,setSavingDraft]=useState(false);
  const [heldLegacyDraft,setHeldLegacyDraft]=useState<string>();
  const legacyKey='homer-pending:'+state.threadId;
  const [missingUploads,setMissingUploads]=useState(false);
  useLayoutEffect(()=>{
    if(!desktopDraft||boundTask)return;
    aui.composer().setText('');aui.composer().setQuote(undefined);
    attachmentOwner.markSubmitted(composerRuntime.getState().attachments);
    void aui.composer().clearAttachments();
  },[desktopDraft]);
  const readDraft=<T,>()=>desktopDraft?desktopDraft.read<T>(durableKey):normalizeTaskDraft(storage.read<T>(key));
  function writeDraft(value:ComposerSnapshot|undefined){
    if(heldLegacyDraft)return;
    if(desktopDraft)void desktopDraft.write(durableKey,value);
    else if(!storage.write(key,value))setDraftNotice('草稿保存失败，当前输入仅保留在此页面。');
  }
  const readPending=()=>desktopDraft?desktopDraft.read<UnconfirmedInput[]>('pending'):normalizePendingTasks(storage.read<UnconfirmedInput[]>(pendingKey));
  function savePending(items:UnconfirmedInput[],changes:Parameters<DesktopComposerDrafts['update']>[0]=[],accepted:readonly string[]=[]){
    pendingRef.current=items;setPending(items);
    if(!desktopDraft)return storage.write(pendingKey,items.length?items:undefined);
    const previous=readPending()??[];
    const issues:PendingDraftIssue[]=[];
    for(const item of [...previous.filter(item=>!items.includes(item)),...items.filter(item=>!previous.includes(item))]){
      const {input}=item;
      const task=item.taskScope&&scopedTask(input);
      const owner=task?'task:'+task.taskId:
        input.interactionId?'answer:'+input.interactionId:'main';
      issues.push([owner,accepted.includes(input.requestId)?'cleanup':'save']);
    }
    return desktopDraft.update([...changes,['pending',items.length?items:null]],issues);
  }
  const readLegacyPending=()=>normalizeTaskDraft(storage.read<ConversationInput>(legacyKey));
  function clearLegacyPending(requestId:string,keepDraft=false){
    if(desktopDraft||boundTask)return true;
    const legacy=readLegacyPending();
    if(legacy?.requestId!==requestId)return true;
    const stored=keepDraft?undefined:readDraft<ComposerSnapshot>();
    if(stored){
      if(!restoreComposerDraft(stored,legacy,true)){
        if(!storage.write(key,undefined))return false;
      }else if(stored.requestId===requestId)return false;
    }
    if(!storage.write(legacyKey,undefined))return false;
    setHeldLegacyDraft(id=>id===requestId?undefined:id);
    return true;
  }
  function awaitDraftSave(saved:boolean|Promise<boolean>,ready:(saved:boolean)=>void){
    if(typeof saved==='boolean')ready(saved);
    else void saved.then(ready);
  }
  const legacyAnswerSources=useRef(new Map<string,()=>void>());
  function consumeLegacyAnswer(id:string){
    legacyAnswerSources.current.get(id)?.();
    legacyAnswerSources.current.delete(id);
  }
  const answerDraftKey=(id:string)=>'homer-interaction:'+state.threadId+':'+id;
  function saveAnswer(id:string,text:string,persist=true){
    const key='answer:'+id,webKey=answerDraftKey(id)+':draft';
    const previous=desktopDraft?desktopDraft.read<SavedAnswerDraft>(key):storage.read<Partial<SavedAnswerDraft>|string>(webKey);
    const draft:SavedAnswerDraft=typeof previous==='object'&&typeof previous.revision==='string'&&previous.text===text
      ?{text,revision:previous.revision}:{text,revision:crypto.randomUUID()};
    if(desktopDraft){
      if(persist)void desktopDraft.write(key,text?draft:undefined).then(success=>{if(success)consumeLegacyAnswer(id);});
      return draft;
    }
    if(typeof previous==='object'&&previous.revision===draft.revision||storage.write(webKey,text?draft:undefined))return draft;
    setDraftNotice('草稿保存失败，当前答复仅保留在此页面。');
  }
  useEffect(()=>{
    const sync=()=>{const data=annotationDraft.read(),pending=data.preparingImages??{};
      const refs=[...referencesOf(data).filter(r=>!pending[referenceKey(r)]),...Object.values(pending)];
      contextOrder.current.reconcile('ref',refs.flatMap(ref=>(ref.annotations??[{id:'legacy'}]).map(note=>contextKey('ref',referenceKey(ref),note.id))));};
    const unsubscribe=annotationDraft.subscribe(sync);sync();return unsubscribe;
  },[annotationDraft]);
  async function restoreSnapshot(single:ReturnType<typeof singleComposerDraft>,draft?:ComposerSnapshot){
    legacyMedia.current=draft?.legacyMedia;
    contextOrder.current=new ContextOrder(draft?.contextOrder);
    if(single.taskReferences?.length===1)contextOrder.current.rename(contextKey('task','selected'),contextKey('task',single.taskReferences[0].taskId));
    setScheduleContext(single.scheduleContext);setTaskReferences(boundTask?undefined:single.taskReferences);
    annotationDraft.restore({...single,htmlMetadata:draft?.htmlMetadata,imageAssets:draft?.imageAssets,preparingImages:draft?.preparingImages});
    setDraftText(single.text,single.skillDraft);replaceQuotes(single.quotes);aui.composer().setQuote(undefined);
    if(single.requestId)draftRequest.current=single.requestId;
    setDraftNotice(single.notice??'');
    try{
      for(const asset of single.attachments??[]){
        if(!scopeCurrent())return;
        const file=attachmentOwner.restore(asset,!!desktopDraft);
        if(legacyAsset(asset.assetId))attachmentOwner.setUnavailable(file,true);
        await aui.composer().addAttachment(file);
      }
    }catch{if(scopeCurrent())setMissingUploads(true);}
  }
  useEffect(() => {
    if (!state.threadId || restored.current) return;
    restored.current=true;
    const initialize=async()=>{
      const legacy=boundTask||desktopDraft?undefined:readLegacyPending();
      const draft=readDraft<ComposerSnapshot>();
      const editing=boundTask?undefined:storage.read<LegacyQueueEditSession>(editorKey);
      const current=draft??normalizeTaskDraft(editing?.original);
      // Keep a matching editor copy with its pending request during migration.
      let restore=restoreComposerDraft(current,legacy,true),restoredDraft=draft;
      if(legacy&&restore?.requestId===legacy.requestId){
        const requestId=crypto.randomUUID();
        restore={...restore,requestId};
        if(draft){
          const assetIds=draft.attachments?.map(asset=>asset.assetId)??[],uploadIds=draft.pendingUploadIds??[];
          // File and upload receipts belong to the original request. Keep
          // their identity visible without attaching them to a new submission.
          restoredDraft={...draft,requestId,pendingUploadIds:undefined,
            legacyMedia:assetIds.length||uploadIds.length?{requestId:legacy.requestId,assetIds,uploadIds}:undefined};
          storage.write(key,restoredDraft);
        }
      }
      if(!boundTask){
        const cached:UnconfirmedInput[]=(readPending()??[]).map(item=>{
          const task=scopedTask(item.input);
          if(!item.taskScope||item.draft||!task)return item;
          const draft=desktopDraft?desktopDraft.read<ComposerSnapshot>('task:'+task.taskId):normalizeTaskDraft(storage.read<ComposerSnapshot>(item.taskScope));
          if(draft?.requestId!==item.input.requestId)return item;
          const snapshot={...draft,quotes:draftQuotes(draft),contextOrder:draft.contextOrder??[]};
          return {...item,draft:{snapshot,clearedRequestId:item.input.requestId}};
        });
        if(legacy&&!cached.some(item=>item.input.requestId===legacy.requestId)){
          // A legacy pending marker records the original wire request. Keep it
          // separate from any independently edited draft until a receipt settles it.
          const original=!restore&&current?current:!legacy.attachments?.length&&!legacy.skills?.length
            ?restoreComposerDraft(undefined,legacy,false):undefined;
          const snapshot=original&&{...original,requestId:legacy.requestId,quotes:draftQuotes(original),
            htmlMetadata:original===draft?draft.htmlMetadata??{}:{},contextOrder:original===draft?draft.contextOrder??[]:[]};
          cached.push({input:legacy,...(snapshot?{draft:{snapshot,clearedRequestId:draftRequest.current}}:{})});
        }
        const saved=acknowledge(cached,state.acceptedRequestIds??[]);
        if(legacy){
          const settled=state.acceptedRequestIds?.includes(legacy.requestId);
          if(!(settled||saved===true)||!clearLegacyPending(legacy.requestId)){
            if(draft&&!restore){
              setHeldLegacyDraft(legacy.requestId);
              setDraftNotice('原稿保存失败，已保留原内容。');
            }
          }
        }
      }
      if(restore){
        const loading=restoreSnapshot(singleComposerDraft(restore),restoredDraft);
        if(restore.attachments?.length)await loading;
      }
      if(!scopeCurrent())return;
      setRestoring(false);
      if(restoredDraft?.unconfirmedUploads&&!pendingUploadIds(restoredDraft).length&&!taskUploads?.active.has(key))setMissingUploads(true);
    };
    void initialize();
  }, [state.threadId, aui, key, pendingKey, state.acceptedRequestIds]);
  function acknowledge(items:UnconfirmedInput[],ids:readonly string[]){
    const next=unconfirmedInputs(items,ids);
    const changes:Parameters<DesktopComposerDrafts['update']>[0]=[];
    for(const item of items){
      if(next.includes(item))continue;
      clearLegacyPending(item.input.requestId);
      if(item.taskScope){
        const task=scopedTask(item.input);
        if(desktopDraft&&task){
          const key='task:'+task.taskId;
          if(desktopDraft.read<ComposerSnapshot>(key)?.requestId===item.input.requestId)changes.push([key,null]);
        }else if(storage.read<ComposerSnapshot>(item.taskScope)?.requestId===item.input.requestId)storage.write(item.taskScope,undefined);
        onScopedReceipt?.({state:'accepted',input:item.input});
      }
      const id=item.input.interactionId;
      if(id&&(item.answerRevision||!desktopDraft)){
        const session=answerRef.current?.item.id===id?answerRef.current:null;
        const webKey=answerDraftKey(id);
        const current=session?saveAnswer(id,aui.composer().getState().text):
          desktopDraft?desktopDraft.read<SavedAnswerDraft>('answer:'+id):storage.read<SavedAnswerDraft>(webKey+':draft');
        if(!desktopDraft&&storage.read<ConversationInput>(webKey+':pending')?.requestId===item.input.requestId)
          storage.write(webKey+':pending',undefined);
        if(item.answerRevision&&current?.revision===item.answerRevision){
          if(session)closeAnswer(false);
          if(desktopDraft)changes.push(['answer:'+id,null]);
          else storage.write(webKey+':draft',undefined);
        }
      }
    }
    return next.length!==pendingRef.current.length||items!==pendingRef.current?savePending(next,changes,ids):true;
  }
  useEffect(()=>{if(!boundTask&&restored.current)acknowledge(pendingRef.current,state.acceptedRequestIds??[]);},[state.acceptedRequestIds]);
  useEffect(() => {if(!selected)return;if(answerRef.current)setDraftNotice('当前编辑不能添加新引用；原普通草稿已保留。');else appendQuote(selected as MessageQuote);aui.composer().setQuote(undefined);},[selected,aui]);
  function recoverSendFailure(item:UnconfirmedInput,error:unknown){
    return recoverRejectedSource(item,error instanceof Error?error.message:'',
      error instanceof Error&&error.cause==='before_transport'?'before-transport':undefined);
  }
  async function recoverRejectedSource(item:UnconfirmedInput,error:string,evidence?:'saved'|'receipt'|'before-transport'){
    const {input,draft}=item;
    // The ordinary gateway can refuse before journal.store. Resume goes through
    // the direct control endpoint, where these errors precede any mutation.
    const rejectedBeforeJournal=!item.pauseId&&!item.target&&
      (error==='service_not_ready'||error==='desktop_chat_not_ready'||!!item.taskScope&&error==='service_generation_changed');
    const rejectedBeforeResume=!!item.pauseId&&(error==='service_upgrading'||error==='desktop_chat_not_ready');
    const rejectedEpoch=error==='history_epoch_changed'&&!!(item.taskScope||item.pauseId);
    const preflight=evidence==='before-transport'||!evidence&&(rejectedBeforeJournal||rejectedBeforeResume||rejectedEpoch);
    const currentScope=preflight?scopeCurrent:receiptCurrent;
    if(!currentScope()||!pendingRef.current.includes(item))return;
    const restoreSaved=evidence==='saved';
    const refs=referencesOf(input);
    const fileSourceError=rejectedFileSource(error);
    const textError=fileSourceError&&refs.some(ref=>ref.kind==='text');
    const localFileError=fileSourceError&&refs.some(ref=>ref.kind==='image'&&ref.source.kind==='message-file');
    const imageError=refs.some(ref=>ref.kind==='image'||ref.kind==='web'&&ref.annotations.some(note=>note.screenshot))
      &&(fileSourceError||['preview_image_missing','invalid_attachments','media_derivative_missing'].includes(error));
    const staleTask=error==='invalid_task_reference'||error==='task_reference_stale'||error==='task_reference_scope_denied';
    const staleSchedule=error==='schedule_reference_unavailable'||error==='invalid_schedule_reference';
    const rejectedResume=!!item.pauseId&&(rejectedBeforeResume||item.resumeRejected||['main_pause_conflict','main_pause_stopping','main_engine_unavailable',
      'history_epoch_changed','draft_scope_changed'].includes(error));
    const invalidInput=textError||localFileError||imageError||staleTask||staleSchedule||
      ['request_too_large','quote_source_mismatch','invalid_quote','invalid_attachments','invalid_message','invalid_resource_reference',
        'preview_source_mismatch','media_scope_denied','media_asset_not_found','media_not_ready',
        'history_epoch_changed','queue_thread_conflict','draft_scope_changed'].includes(error);
    if(item.taskScope){
      if(!evidence&&!invalidInput&&!rejectedBeforeJournal)return;
      if(!item.rejected)void savePending(pendingRef.current.map(value=>value===item?{...item,rejected:true}:value));
      onScopedReceipt?.({state:'rejected',input,code:error});
      return;
    }
    if(!evidence&&!invalidInput&&!rejectedResume&&!rejectedBeforeJournal)return;
    if(!draft){
      if(evidence==='receipt'&&!input.interactionId&&!item.rejected)
        void savePending(pendingRef.current.map(value=>value===item?{...item,rejected:true}:value));
      return;
    }
    if(restoring||!restoreSaved&&reconciled.current.has(item))return;
    reconciled.current.add(item);
    if(clearing.current?.requestId===input.requestId)await clearing.current.wait;
    if(!currentScope()||!pendingRef.current.includes(item))return;
    const composer=aui.composer().getState(),resources=annotationDraft.read();
    const restore=!answerRef.current&&!quoteEditorRef.current&&!screenshotRef.current&&!missingUploads
      &&!legacyMedia.current?.uploadIds.length&&!unresolvedUploadIds(readDraft<UploadDraft>()).length&&!Object.keys(resources.preparingImages??{}).length&&
      restoreRejectedSourceDraft({taskReferences:selectedTasksRef.current,scheduleContext:scheduleRef.current,text:composer.text,quotes:quotesRef.current,
        requestId:restoreSaved?draft.clearedRequestId:draftRequest.current,attachments:composer.attachments,uploading:uploadingRef.current,...resources},input,draft.clearedRequestId);
    const message=error==='task_reference_scope_denied'&&evidence==='before-transport'?'请更新主端后再发送事项引用，草稿已保留。':
      rejectedResume?'刚才没有继续，原稿已保留。':
      evidence==='before-transport'?'消息未发送，原稿已保留。':
      error==='request_too_large'?'整条消息超过96KiB，请缩短引用或减少内容后发送。':
      staleTask?'事项引用已变化或不可用，请重新选择或移除引用。':
      staleSchedule?'定时任务引用已变化或不可用，请重新选择或移除引用。':
      localFileError?'本地图片来源无法核验。可移除旧图片附件后重新圈选，或只保留备注。':
      error?'消息未获接收，请检查原内容后发送。':'';
    const rejected:UnconfirmedInput=item.pauseId?{...item,resumeRejected:true}:{...item,rejected:true};
    if(!restore){
      if(!item.resumeRejected&&!item.rejected)void savePending(pendingRef.current.map(value=>value===item?rejected:value));
      if(message)setDraftNotice(message);
      return;
    }
    const snapshot=draft.snapshot??{...restore,skillDraft:draft.skillDraft,quotes:draft.quotes,attachments:draft.attachments,contextOrder:draft.contextOrder,...draft.resources};
    setRestoring(true);
    try{
      const next=pendingRef.current.filter(value=>value!==item);
      const saved=desktopDraft?await savePending(next,[['main',snapshot]]):storage.write(key,snapshot);
      if(!saved){
        const retained=[...pendingRef.current.filter(value=>value!==item),rejected];
        void savePending(retained,desktopDraft?[['main',null]]:[]);
        if(scopeCurrent())setDraftNotice('原稿未能保存到输入框，可从上方记录查看或再次放回。');
        return;
      }
      if(!desktopDraft){
        void savePending(next);
        clearLegacyPending(input.requestId,true);
      }
      if(!scopeCurrent())return;
      await restoreSnapshot(snapshot,snapshot);
      setDraftNotice(message);
      if(restoreSaved)focusInput();
    }finally{if(composerMounted.current)setRestoring(false);}
  }
  async function keepLocalImageComments(){
    if(uploadingRef.current||restoring)return;
    const refs=referencesOf(annotationDraft.read());
    const local=refs.filter(ref=>ref.kind==='image'&&ref.source.kind==='message-file');
    if(!local.length)return;
    const retained=refs.filter(ref=>!local.includes(ref));
    const retainedImages=new Set(retained.flatMap(ref=>ref.kind==='image'?[ref.image.assetId]:[]));
    const removed=new Set(local.flatMap(ref=>ref.kind==='image'&&!retainedImages.has(ref.image.assetId)?[ref.image.assetId]:[]));
    const comments=local.flatMap(ref=>ref.kind==='image'?(ref.annotations?.map(note=>note.comment)??[ref.comment]):[]);
    const composer=aui.composer(),current=composer.getState();
    uploadingRef.current=true;setUploading(true);
    try{
      for(const attachment of current.attachments){
        const asset=attachmentAsset(attachment);
        if(asset&&removed.has(asset.assetId))await composer.attachment({id:attachment.id}).remove();
      }
      setDraftText([composer.getState().text,...comments].filter(Boolean).join('\n\n'),skillDraftRef.current);
      annotationDraft.replace(referencesOf(annotationDraft.read()).filter(ref=>!local.some(removed=>referenceKey(removed)===referenceKey(ref))));
      setDraftNotice('已将本地图片批注备注放入正文。');focusInput();
    }finally{uploadingRef.current=false;setUploading(false);}
  }
  function checkReceipts(){
    const needsReceipt=(item:UnconfirmedInput)=>!sending.current.has(item)&&!reconciled.current.has(item)&&!item.rejected&&!item.resumeRejected;
    if(boundTask||!connected||!state.history||!composerMounted.current||!pendingRef.current.some(needsReceipt))return;
    if(receiptReader.current){receiptReader.current.again=true;return;}
    const reader={controller:new AbortController(),again:false};
    receiptReader.current=reader;
    const {signal}=reader.controller;
    const read=async()=>{do{
      reader.again=false;
      const snapshot=pendingRef.current.filter(needsReceipt);
      for(let offset=0;offset<snapshot.length&&!signal.aborted;offset+=80){
        const batch=snapshot.slice(offset,offset+80);
        const response=await fetch('/api/history/receipts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId:state.threadId,readEpoch,requestIds:batch.map(item=>item.input.requestId)}),signal});
        if(!response.ok)return;
        const receipt=await response.json() as QueueReceipts;if(signal.aborted||!receiptCurrent())return;
        if(Array.isArray(receipt.acceptedRequestIds)){
          acknowledge(pendingRef.current,receipt.acceptedRequestIds.filter(id=>batch.some(item=>item.input.requestId===id)));
        }
        for(const status of receipt.statuses??[]){
          const item=batch.find(item=>item.input.requestId===status.requestId);
          if(item&&status.state==='rejected')await recoverRejectedSource(item,status.error??'rejected','receipt');

        }
      }
    }while(reader.again&&!signal.aborted);};
    void read().catch(()=>{}).finally(()=>{if(receiptReader.current===reader)receiptReader.current=null;});
  }
  useLayoutEffect(()=>{
    if(!bindScopedSend||boundTask)return;
    bindScopedSend((input,taskScope,snapshot,ready)=>{
      const task=scopedTask(input);
      if(!task||!state.history||pendingRef.current.some(item=>item.input.requestId===input.requestId&&!item.rejected)){ready(false);return;}
      const item:UnconfirmedInput={input,taskScope,draft:{snapshot,clearedRequestId:input.requestId}};
      sending.current.add(item);
      if(desktopDraft)onScopedReceipt?.({state:'preparing',input});
      const next=[...pendingRef.current.filter(value=>value.input.requestId!==input.requestId),item];
      const saved=savePending(next,desktopDraft?[['task:'+task.taskId,snapshot]]:[]);
      const scope={threadId:state.threadId,readEpoch:state.history.readEpoch};
      awaitDraftSave(saved,success=>{
        if(!ready(success&&receiptCurrent())){
          sending.current.delete(item);
          if(composerMounted.current){
            // The task key still holds the original snapshot (or a later edit).
            // Only withdraw this request; the reopened editor never detached it.
            void savePending(pendingRef.current.filter(value=>value!==item));
            if(desktopDraft)onScopedReceipt?.({state:'canceled',input});
          }
          return;
        }
        onScopedReceipt?.({state:'pending',input});
        void onSend(input,undefined,scope).catch(error=>recoverSendFailure(item,error))
          .finally(()=>{sending.current.delete(item);checkReceipts();});
      });
    });
    return()=>bindScopedSend(null);
  });
  useLayoutEffect(()=>()=>{receiptReader.current?.controller.abort();receiptReader.current=null;},[connected,state.threadId,readEpoch]);
  useEffect(checkReceipts,[connected,state.threadId,readEpoch,receiptRevision??state,state.history?.page.revision,restoring,pending]);
  useEffect(()=>{
    for(const attachment of draftAttachments){const asset=attachmentAsset(attachment);if(asset)contextOrder.current.rename(contextKey('attachment',attachment.id),contextKey('attachment',asset.assetId));}
    for(const attachment of draftAttachments)contextOrder.current.record(contextKey('attachment',attachmentAsset(attachment)?.assetId??attachment.id));
  },[draftAttachments,restoring,uploading]);
  type UploadDraft={requestId?:string;pendingUploadIds?:string[];attachments?:MediaView[]};
  function pendingUploadIds(draft:UploadDraft|undefined){
    return draft?.requestId===draftRequest.current&&Array.isArray(draft.pendingUploadIds)
      ?draft.pendingUploadIds.filter(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)):[];
  }
  function unresolvedUploadIds(draft:UploadDraft|undefined){
    const current=composerRuntime.getState().attachments as readonly HomerAttachment[];
    return pendingUploadIds(draft).filter(id=>!current.some(attachment=>attachment.homer.uploadId===id&&attachmentAsset(attachment)));
  }
  useEffect(()=>{
    if(!state.threadId||!restored.current||restoring||savingDraft||scopedPending||screenshotRef.current?.committing)return;
    if(answerEditing){if(answerRef.current===answerEditing)saveAnswer(answerEditing.item.id,text);return;}
    if(boundTask&&scopeReceipts?.get(draftRequest.current)?.state==='accepted')return;
    const pendingIds=unresolvedUploadIds(readDraft<UploadDraft>());
    const unconfirmedUploads=missingUploads||uploading||retryAttachments.length>0;
    const storedTasks=desktopDraft&&boundTask?undefined:taskReferences;
    // Runtime state may briefly lag during hydration. Keep a legacy file's
    // stored metadata until its explicit removal clears the retained ID.
    const legacy=legacyMedia.current;
    const previous=legacy?.assetIds.length?readDraft<ComposerSnapshot>():undefined;
    const heldFiles=previous&&(previous.requestId===draftRequest.current||previous.requestId===legacy?.requestId)
      ?previous.attachments?.filter(asset=>legacyAsset(asset.assetId)&&!attachments.some(current=>current.assetId===asset.assetId))??[]:[];
    const snapshot={text,quotes,skillDraft,scheduleContext,taskReferences:storedTasks,resourceReference,resourceReferences,htmlMetadata:resourceState.htmlMetadata,
      imageAssets:resourceState.imageAssets,preparingImages:resourceState.preparingImages,requestId:draftRequest.current,attachments:[...attachments,...heldFiles],
      contextOrder:contextOrder.current.snapshot(),legacyMedia:legacyMedia.current,unconfirmedUploads,...(pendingIds.length?{pendingUploadIds:pendingIds}:{})};
    const hasDraft=!!(text||quotes.length||scheduleContext||storedTasks||referencesOf(snapshot).length
      ||Object.keys(resourceState.preparingImages??{}).length||attachments.length||unconfirmedUploads||pendingIds.length||legacyMedia.current);
    writeDraft(desktopDraft&&!hasDraft?undefined:snapshot);
  },[state.threadId,key,text,quotes,skillDraft,scheduleContext,taskReferences,resourceState,draftAttachments,uploading,restoring,savingDraft,missingUploads,answerEditing]);
  useEffect(()=>{
    if(!mobileView||!connected||state.features?.pairedTransfer!==1||restoring||uploading||answerEditing)return;
    const draft=storage.read<UploadDraft>(key),requestId=draftRequest.current;
    const ids=pendingUploadIds(draft).filter(id=>!draftAttachments.some(attachment=>attachment.homer.uploadId===id));
    if(!ids.length)return;
    let active=true;
    const current=()=>active&&scopeCurrent()&&draftRequest.current===requestId&&!uploadingRef.current&&!answerRef.current;
    void (async()=>{
      for(const uploadId of ids){
        const asset=await pairedUploadReceipt({threadId:state.threadId,requestId,uploadId});
        const stored=storage.read<UploadDraft>(key);
        if(!current()||!stored||!pendingUploadIds(stored).includes(uploadId))return;
        if(!asset)continue;
        const matches=(item:MediaView|undefined)=>item?.assetId===asset.assetId&&item.revision===asset.revision;
        const saved=stored.attachments??[];
        const pending=pendingUploadIds(stored).filter(id=>id!==uploadId);
        if(!storage.write(key,{...stored,attachments:saved.some(matches)?saved:[...saved,asset],
          pendingUploadIds:pending,unconfirmedUploads:missingUploads||pending.length>0}))return;
        if(composerRuntime.getState().attachments.some(item=>matches(attachmentAsset(item))))
          refreshAttachmentChecks(value=>value+1);
        else await aui.composer().addAttachment(attachmentOwner.restore(asset));
      }
    })().catch(()=>{/* Keep the unresolved upload ID for the next receipt read. */});
    return()=>{active=false;};
  },[state.threadId,state.features?.pairedTransfer,key,connected,restoring,uploading,answerEditing]);
  useEffect(()=>{
    if(!answerTarget||restoring||savingDraft||uploading||heldLegacyDraft)return;
    if(screenshotRef.current){setDraftNotice('请先完成或取消截图。');onAnswerTarget(undefined);return;}
    if(quoteEditorRef.current){setDraftNotice('请先保存或取消引用批注。');onAnswerTarget(undefined);return;}
    if(answerRef.current){if(answerRef.current.item.id!==answerTarget.id){setDraftNotice('请先退出当前答复，再回答另一问题。');onAnswerTarget(answerRef.current.item);}return;}
    const original={text:aui.composer().getState().text,skillDraft:skillDraftRef.current,quotes,scheduleContext:scheduleRef.current,
      taskReferences,resourceReference,resourceReferences,htmlMetadata:resourceState.htmlMetadata,imageAssets:resourceState.imageAssets,
      preparingImages:resourceState.preparingImages,requestId:draftRequest.current,contextOrder:contextOrder.current.snapshot(),
      attachments,legacyMedia:legacyMedia.current,unconfirmedUploads:missingUploads||retryAttachments.length>0,pendingUploadIds:unresolvedUploadIds(readDraft<UploadDraft>())};
    const session={item:answerTarget,original};
    answerRef.current=session;
    if(!desktopDraft)storage.write(key,{...original,answerItem:answerTarget});
    const draft=interactionDraft(answerDraftKey(answerTarget.id));
    const answerKey='answer:'+answerTarget.id;
    const savedAnswer=desktopDraft?.read<SavedAnswerDraft>(answerKey);
    const saved=savedAnswer?.text??(draft.text||Object.entries(draft.answers).map(([id,value])=>{const q=answerTarget.questions?.find(q=>q.id===id);return answerTarget.questions?.length===1?value:(q?.question??'旧版答复')+'：'+value;}).join('\n\n'));
    if(desktopDraft&&!savedAnswer&&saved){
      legacyAnswerSources.current.set(answerTarget.id,draft.consume);
      saveAnswer(answerTarget.id,saved);
    }
    setScheduleContext(undefined);setAnswerEditing(session);setDraftText(saved);aui.composer().setQuote(undefined);setDraftNotice('');focusInput();
  },[answerTarget?.id,restoring,savingDraft,uploading,heldLegacyDraft]);
  function closeAnswer(store=true){
    const session=answerRef.current;if(!session)return;
    answerRef.current=null;
    if(store)saveAnswer(session.item.id,aui.composer().getState().text);
    if(!desktopDraft)storage.write(key,session.original);
    setScheduleContext(session.original.scheduleContext);setDraftText(session.original.text,session.original.skillDraft);replaceQuotes(session.original.quotes);aui.composer().setQuote(undefined);draftRequest.current=session.original.requestId;
    setAnswerEditing(null);onAnswerTarget(undefined);setDraftNotice('');focusInput();
  }
  const answerItem=answerEditing?state.interactions.find(item=>item.id===answerEditing.item.id):undefined;
  const answerKey=answerEditing?'homer-interaction:'+state.threadId+':'+answerEditing.item.id:undefined;
  const answerPending=pending.find(item=>item.input.interactionId===answerEditing?.item.id&&item.answerRevision)?.input??
    (answerKey?storage.read<ConversationInput>(answerKey+':pending'):undefined);
  const answerBlocked=!!answerEditing&&(!connected||!interactionsVerified||state.upgrade.phase!=='running'||!answerItem||!!answerPending);

  const scopedReceipt=boundTask?scopeReceipts?.get(draftRequest.current):undefined;
  const scopedPending=!!boundTask&&(scopedReceipt?.state==='preparing'||scopedReceipt?.state==='pending'||!scopedReceipt&&
    !!readPending()?.some(item=>item.input.requestId===draftRequest.current&&item.taskScope===key&&!item.rejected));
  const savedTaskSnapshot=scopedPending&&!!readPending()?.some(item=>item.taskScope===key&&item.input.requestId===draftRequest.current&&item.draft?.snapshot);
  const receiptTask=scopedReceipt&&scopedTask(scopedReceipt.input);
  const scopedStale=scopedReceipt?.code==='task_reference_stale'&&receiptTask?.taskId===boundTask?.taskId&&receiptTask?.version===boundTask?.version&&receiptTask?.title===boundTask?.title;
  const removal=useRef<TaskUpload|null>(null);
  const scopedUpload=taskUploads?.active.get(key);
  const handedUpload=scopedUpload?.requestId===draftRequest.current?scopedUpload:undefined;
  const blocked=restoring||savingDraft||scopedPending||!!heldLegacyDraft||!!handedUpload||!canAcceptInput(connected,state.upgrade);
  const [mainControlPending,setMainControlPending]=useState(false);
  useEffect(()=>setMainControlPending(false),[readEpoch]);
  const [acceptedControl,setAcceptedControl]=useState<{action:'pause'|'resume';id:string}>();
  const mainControl=boundTask||answerEditing||state.mainPause===undefined||!state.history
    ?undefined:{threadId:state.threadId,readEpoch:state.history.readEpoch};
  const pause=mainControl?state.mainPause:undefined;
  const activity=mainControl&&connected&&state.mainActivity&&['preparing','native','compacting'].includes(state.mainActivity.stage)?state.mainActivity:undefined;
  const controllingMain=mainControlPending||!!pause&&pending.some(item=>item.pauseId===pause.id&&!item.resumeRejected&&!item.rejected)||!!acceptedControl&&(acceptedControl.action==='pause'
    ?!pause&&activity?.processId===acceptedControl.id:pause?.id===acceptedControl.id);
  useEffect(()=>{
    if(!taskUploads||!handedUpload||handedUpload.pending||restoring)return;
    let alive=true;
    const restore=async()=>{
      if(handedUpload.removed){
        const asset=handedUpload.removed;
        annotationDraft.forgetImage(asset);
        const attachment=composerRuntime.getState().attachments.find(item=>attachmentAsset(item)?.assetId===asset.assetId&&attachmentAsset(item)?.revision===asset.revision);
        if(attachment){
          attachmentOwner.markSubmitted([attachment]);
          await aui.composer().attachment({id:attachment.id}).remove();
        }
      }
      const existing=new Set(composerRuntime.getState().attachments.map(item=>attachmentAsset(item)?.assetId??item.id));
      for(const attachment of handedUpload.attachments??[]){
        if(!alive||draftRequest.current!==handedUpload.requestId)return;
        const asset=attachment.homer.asset;
        if(existing.has(asset?.assetId??attachment.id))continue;
        const file=asset?attachmentOwner.restore(asset):attachmentOwner.retryFile(attachment);
        if(!asset)attachmentOwner.defer(file);
        await aui.composer().addAttachment(file);
      }
      if(alive&&taskUploads.active.get(key)===handedUpload){taskUploads.active.delete(key);taskUploads.notify();}
    };
    void restore().catch(()=>{if(alive){taskUploads.active.delete(key);taskUploads.notify();setDraftNotice('附件草稿已保留，附件恢复未确认。');}});
    return()=>{alive=false;};
  },[handedUpload,restoring,taskUploads?.revision]);
  useEffect(()=>{
    if(!boundTask||restoring||savingDraft)return;
    if(scopedReceipt?.state==='rejected'){
      if(scopedReceipt.code==='task_reference_stale')onTaskStale?.();
      setDraftNotice(scopedReceipt.code==='task_reference_scope_denied'?'请更新主端后再发送事项引用，草稿已保留。':scopedReceipt.code==='task_reference_stale'?'事项已变化，请刷新后查看。':'消息未获接收，请检查原内容后发送。');
    }
    const requestId=draftRequest.current;
    const detach=()=>{
      if(!scopeCurrent()||draftRequest.current!==requestId)return;
      attachmentOwner.markSubmitted(composerRuntime.getState().attachments);
      clearOrdinaryDraft(crypto.randomUUID());setDraftNotice('');
    };
    if(scopedReceipt?.state==='accepted')detach();
    // An older version kept its sent draft in the active editor.
    else if(savedTaskSnapshot&&scopedReceipt?.state!=='preparing'){
      if(!desktopDraft){detach();return;}
      const detachIfPreserved=()=>{
        const current=readPending()?.find(item=>item.taskScope===key&&item.input.requestId===requestId&&!item.rejected);
        const snapshot=current?.draft?.snapshot;
        if(!snapshot||!desktopDraft.readConfirmedPending<UnconfirmedInput[]>()?.some(item=>
          item.taskScope===key&&item.input.requestId===requestId&&item.draft?.snapshot===snapshot))return false;
        detach();
        return true;
      };
      if(detachIfPreserved())return;
      const unsubscribe=desktopDraft.subscribe(detachIfPreserved);
      void desktopDraft.confirm('pending');
      return unsubscribe;
    }
  },[boundTask?.taskId,scopedReceipt,savedTaskSnapshot,restoring,savingDraft]);
  const shortcutNotice='截图快捷键不可用，可在设置 → 快捷批注中更换。';
  // Restoring the default skips recording, so the capture subscription stays live.
  useEffect(()=>{
    const bridge=window.homerDesktopCapture;
    if(settingsOpen||draftNotice!==shortcutNotice||bridge?.platform!=='win32')return;
    void bridge.getShortcut?.().then(({active})=>{
      if(active)setDraftNotice(current=>current===shortcutNotice?'':current);
    }).catch(()=>{});
  },[settingsOpen]);
  const latestSubmitDraft=useRef(submitDraft);
  latestSubmitDraft.current=submitDraft;
  const captureReady=!boundTask&&!!window.homerDesktopCapture&&!!state.threadId&&state.conversationView===CONVERSATION_VIEW&&!!state.features?.draftUpload&&state.upgrade.phase==='running'&&!blocked&&!uploading&&!answerEditing&&!quoteEditor&&!screenshot&&!captureShortcutRecording;
  useLayoutEffect(()=>{
    const bridge=window.homerDesktopCapture;
    if(!bridge||!captureReady)return;
    const scope=screenshotScope();let active=true;
    const unsubscribe=bridge.onResult((target,result)=>{
      if(!active||screenshotRef.current||uploadingRef.current||quoteEditorRef.current||!screenshotCurrent(target)
        ||target.requestId!==scope.requestId||target.epoch!==scope.epoch)return;
      if(result.kind!=='image'){setDraftNotice(result.kind==='too-large'?'截图超过图片限制，请选较小的窗口或区域。':'没有取得截图，请重试。');return;}
      const file=new File([result.png],'截图.png',{type:'image/png'});
      const editor:ScreenshotEdit={scope,file,width:result.width,height:result.height,ax:result.ax};
      const draft=result.draft;
      if(!draft){setScreenshot(editor);return;}
      if(!bridge.acceptDraft)return;
      const approved=draft.action==='send'?readCaptureDraft():undefined;
      screenshotRef.current=editor;
      void bridge.acceptDraft(draft.id).catch(()=>false).then(async accepted=>{
        if(screenshotRef.current!==editor)return;
        if(!accepted||!active||!screenshotCurrent(scope)){screenshotRef.current=null;return;}
        editor.joining=true;
        editor.annotations=draft.annotations;
        setScreenshot(editor);
        try{await finishScreenshot(editor,draft.annotations,result.ax,approved);}
        catch(error){
          if(screenshotRef.current!==editor)return;
          setScreenshot(screenshotCurrent(scope)?{...editor,joining:false,error:error instanceof Error?error.message:'截图未加入草稿，请重试。'}:null);
        }
      });
    });
    const notice=bridge.getShortcut&&bridge.setShortcut?shortcutNotice:'截图快捷键不可用，可用系统截图后粘贴。';
    const ready=bridge.acceptDraft?bridge.setReady(scope,true):bridge.setReady(scope);
    void ready.then(registered=>{if(active)setDraftNotice(current=>registered?current===notice?'':current:current||notice);}).catch(()=>{});
    return()=>{active=false;unsubscribe();void bridge.setReady(null).catch(()=>{});};
  },[captureReady,state.threadId,draftRequest.current,resourceState.epoch]);
  function attachmentRemoval(busy:boolean){
    if(busy&&uploadingRef.current)return false;
    uploadingRef.current=busy;
    if(composerMounted.current)setUploading(busy);
    if(!taskUploads)return true;
    if(busy){
      const transfer={requestId:draftRequest.current,pending:true};
      removal.current=transfer;taskUploads.active.set(key,transfer);taskUploads.notify();
    }else if(removal.current&&taskUploads.active.get(key)===removal.current){
      if(composerMounted.current||!removal.current.removed)taskUploads.active.delete(key);
      else removal.current.pending=false;
      removal.current=null;taskUploads.notify();
    }
    return true;
  }
  const pairedUpload=mobileView&&state.features?.pairedTransfer===1&&pairedBridgeReady();
  const attachmentBytes=pairedUpload?PAIRED_UPLOAD_BYTES:8*1024*1024;
  bindAttachments(()=>({pairedUpload,threadId:state.threadId,requestId:draftRequest.current,
    onPairedCommit:uploadId=>{
      const stored=storage.read<UploadDraft>(key);
      if(stored?.requestId!==draftRequest.current||!pendingUploadIds(stored).includes(uploadId)&&
        !storage.write(key,{...stored,pendingUploadIds:[...pendingUploadIds(stored),uploadId]}))
        throw Error('上传身份未保存，请保留当前页面并重试附件。');
    },
    enabled:(!blocked||!!handedUpload&&uploadingRef.current)&&!answerEditing&&!legacyMedia.current?.uploadIds.length&&!!state.features?.draftUpload&&state.upgrade.phase==='running',
    notice:setDraftNotice,removed:(identity,file)=>{
      if(identity.threadId!==state.threadId||identity.requestId!==draftRequest.current)return;
      const legacy=legacyMedia.current;
      if(legacy&&legacyAsset(identity.asset?.assetId)){
        const assetIds=legacy.assetIds.filter(id=>id!==identity.asset?.assetId);
        legacyMedia.current=assetIds.length||legacy.uploadIds.length?{...legacy,assetIds}:undefined;
      }
      const keys=annotationDraft.imageKeys(file);
      annotationDraft.forgetImage(identity.asset,keys);
      const stored=readDraft<ComposerSnapshot>();
      const ids=pendingUploadIds(stored);
      if(stored&&ids.includes(identity.uploadId))
        writeDraft({...stored,pendingUploadIds:ids.filter(id=>id!==identity.uploadId)});
      if(!boundTask||!identity.asset||!removal.current)return;
      const asset=identity.asset;
      removal.current.removed=asset;
      if(stored?.requestId!==identity.requestId)return;
      const matches=(ref:{assetId:string;revision:number})=>ref.assetId===asset.assetId&&ref.revision===asset.revision;
      writeDraft({...stored,...withoutDraftImage(stored,asset,keys),attachments:stored.attachments?.filter(ref=>!matches(ref))});
    }}));
  useEffect(()=>{onQueueBusy?.(uploading||restoring||!!answerEditing);},[uploading,restoring,!!answerEditing]);
  useEffect(()=>{if(editDraft){if(answerRef.current){setDraftNotice(editDraft.source==='welcome'?'请先退出当前答复，再选择示例。':'请先退出当前编辑，再把历史文字加入新草稿。');return;}const current=aui.composer().getState().text;setDraftText(current.trim()?current+'\n\n'+editDraft.text:editDraft.text,skillDraftRef.current);setDraftNotice(editDraft.source==='welcome'?'示例已加入输入框，确认后发送。':'已复制原消息到草稿，编辑后将作为新消息发送；历史记录保留。');}},[editDraft?.id,aui]);
  function uploadIssue(files:File[]){
    if(files.some(f=>!f.size&&f.type.startsWith('image/')))return 'Homer 无法解码空图片，空普通文件可上传。';
    if(files.some(f=>f.size>attachmentBytes||/[\x00-\x1f/\\]/.test(f.name)))return `Homer 每个上传文件最多 ${attachmentBytes/1048576} MiB，文件名不能包含路径或控制字符。`;
  }
  function checkQuotes(value:readonly AnnotatedQuote[]){
    if(value.length>20||value.some(q=>!q.text.trim()||q.annotation.length>16000)||value.reduce((n,q)=>n+q.annotation.length,0)>48000)throw Error('引用最多20条；单条评论16000字符，评论合计48000字符。');
    const composer=aui.composer().getState();
    const resources=annotationValidationReferences(annotationDraft.read());
    if(previewIntentTooLong({text:composer.text,quotes:protocolQuotes(value),resourceReferences:resources}))throw Error('整体要求与批注合计过长，请缩短后保存。');
  }
  function checkCandidate(refs:ResourceReference[],additional:AttachmentRef[]=[]){
    try{if(refs.length)parseResourceReferences(refs);}catch{throw Error('整条消息最多20条批注，摘录、窗口文字和备注合计最多48000字符。');}
    const composer=aui.composer().getState(),text=composer.text;
    if(previewIntentTooLong({text,quotes:protocolQuotes(quotesRef.current),resourceReferences:refs}))throw Error('整体要求与批注合计过长，请缩短后保存。');
    const assets=composer.attachments.flatMap(value=>{const asset=attachmentAsset(value as HomerAttachment);return asset?[asset]:[];});
    // Reserve originals still being prepared; this budget snapshot is never sent.
    const originals:AttachmentRef[]=[];
    for(const image of [...additional,...refs.flatMap(r=>r.kind==='image'?[r.image]:[])])
      if(![...assets,...originals].some(a=>a.assetId===image.assetId&&a.revision===image.revision))originals.push(image);
    const input=prepareMessage(text,protocolQuotes(quotesRef.current),undefined,()=>draftRequest.current,[...assets,...originals],undefined,refs);
    if(new TextEncoder().encode(JSON.stringify(input)).length>96*1024)throw Error('整条消息超过96KiB，请缩短引用或减少内容后保存；原输入已保留。');
  }
  const {openDraftImage}=useContext(BrowserPreviewContext);
  const draftImageBlocked=useRef(false);
  draftImageBlocked.current=blocked;
  function previewDraftImage(attachment:HomerAttachment,focusAnnotation?:string,trigger?:HTMLElement){
    const asset=attachmentAsset(attachment);
    if(!asset||asset.kind!=='image'||!openDraftImage||answerRef.current||screenshotRef.current)return;
    const scope=screenshotScope(),image={assetId:asset.assetId,revision:asset.revision};
    const attached=()=>!screenshotCurrent(scope)?undefined:(aui.composer().getState().attachments as readonly HomerAttachment[]).find(item=>{
      const current=attachmentAsset(item);
      return item.id===attachment.id&&current?.assetId===image.assetId&&current.revision===image.revision;
    });
    const referenceFor=()=>referencesOf(annotationDraft.read()).find((item):item is Extract<ResourceReference,{kind:'image'}>=>
      item.kind==='image'&&item.image.assetId===image.assetId&&item.image.revision===image.revision);
    openDraftImage({kind:'draft-image',id:JSON.stringify(['draft-image',scope.requestId,image.assetId,image.revision]),title:attachment.name,
      annotationDraft,image,highlight:focusAnnotation,
      focusDraft:focusInput,
      draftCurrent:()=>!!attached()&&!quoteEditorRef.current&&!screenshotRef.current&&!annotationDraft.read().frozen,
      read:signal=>{
        const item=attached();
        if(!item)throw Error('原图不可用。');
        return readDraftAttachmentImage(item,signal);
      },
      save:async(annotations,size,current)=>{
        if(!current()||!attached()||draftImageBlocked.current||uploadingRef.current||annotationDraft.read().frozen)
          throw Error('当前草稿或原图已变化，请重新打开。');
        const previous=referenceFor();
        if(previous&&!isDraftImageReference(previous)&&!annotations.length){
          await addReference({kind:'image',source:previous.source,...size,annotations},undefined,current);
          return;
        }
        const ax=previous&&isDraftImageReference(previous)?previous.ax:undefined;
        const key=referenceKey({kind:'image',source:{kind:'draft-image'},image});
        const capture=annotationDraft.read().imageAssets?.[key]?.capture;
        const source=previous?.source??{kind:'draft-image',capture};
        const next=annotations.length||ax?parseResourceReference({kind:'image',source,image,...size,annotations,ax}):undefined;
        const replace=(refs:ResourceReference[])=>{
          const position=previous?refs.findIndex(item=>referenceKey(item)===referenceKey(previous)):-1;
          if(position<0)return next?[...refs,next]:refs;
          return next?refs.map((item,index)=>index===position?next:item):refs.filter((_,index)=>index!==position);
        };
        checkCandidate(replace(annotationValidationReferences(annotationDraft.read())),[image]);
        annotationDraft.replace(replace(referencesOf(annotationDraft.read())));
        setDraftNotice('');
      }},trigger);
  }
  function openScreenshot(reference:DraftImageReference,focusAnnotation?:string){
    if(blocked||uploadingRef.current||answerRef.current||screenshotRef.current||quoteEditorRef.current)return;
    const attachment=(aui.composer().getState().attachments as readonly HomerAttachment[]).find(item=>{
      const asset=attachmentAsset(item);return asset?.assetId===reference.image.assetId&&asset.revision===reference.image.revision;
    });
    if(!attachment){setDraftNotice('找不到这张截图的草稿附件。');return;}
    if(openDraftImage){previewDraftImage(attachment,focusAnnotation);return;}
    const returnFocusTo=document.activeElement?.closest<HTMLElement>('.composer-reference-strip button')??undefined;
    setScreenshot({scope:screenshotScope(),file:attachment.file,width:reference.width,height:reference.height,ax:reference.ax,reference,attachment,focusAnnotation,returnFocusTo});
  }
  function readCaptureDraft(){
    const composer=composerRuntime.getState();
    return {text:composer.text,skills:skillDraftRef.current,ids:composer.attachments.map(item=>item.id),quotes:quotesRef.current,resources:annotationDraft.read()};
  }
  async function finishScreenshot(editor:ScreenshotEdit,annotations:PreviewImageAnnotation[],ax?:WindowAXNode[],approved?:ReturnType<typeof readCaptureDraft>){
    const current=()=>screenshotRef.current===editor&&screenshotCurrent(editor.scope);
    if(!current()||blocked||uploadingRef.current)throw Error('当前草稿不可用，请核对后重试。');
    const close=()=>{if(screenshotRef.current===editor){setScreenshot(null);if(!mobileView)focusInput();}};
    const updatedReferences=(image:AttachmentRef)=>{
      const {width,height}=editor;
      const next=annotations.length||ax?parseResourceReference({kind:'image',source:editor.reference?.source??{kind:'draft-image',capture:true},image,width,height,annotations,ax}):undefined;
      const key=next?referenceKey(next):editor.reference&&referenceKey(editor.reference);
      const replace=(refs:ResourceReference[])=>{
        const at=refs.findIndex(ref=>referenceKey(ref)===key);
        return at<0?(next?[...refs,next]:refs):next?refs.map((ref,index)=>index===at?next:ref):refs.filter((_,index)=>index!==at);
      };
      checkCandidate(replace(annotationValidationReferences(annotationDraft.read())),[image]);
      return replace(referencesOf(annotationDraft.read()));
    };
    if(editor.reference){
      annotationDraft.replace(updatedReferences(editor.reference.image));close();return;
    }
    if(!editor.cancelled){
      const issue=uploadIssue([editor.file]);if(issue)throw Error(issue);
      const prepared=editor.upload&&attachmentAsset(editor.upload);
      updatedReferences(prepared??{assetId:'asset-00000000-0000-4000-8000-000000000000',revision:1});
    }
    uploadingRef.current=true;setUploading(true);
    try{
      if(!editor.upload||!attachmentAsset(editor.upload)){
        // The adapter prepares the original with its normal uploadId. Do not put a running entry in the composer.
        for await(const attachment of attachmentOwner.add({file:editor.file}))editor.upload=attachment;
      }
      const staged=editor.upload,asset=staged&&attachmentAsset(staged);
      if(!staged||!asset)throw Error(editor.cancelled?'已取消加入，暂存结果待确认。请核对原上传。':'截图准备未确认，可用原上传身份重试。');
      const image={assetId:asset.assetId,revision:asset.revision};
      const attachmentIndex=()=>composerRuntime.getState().attachments.findIndex(item=>item.id===staged.id&&attachmentAsset(item)?.assetId===asset.assetId);
      if(current()&&!editor.cancelled){
        updatedReferences(image);
        editor.committing=true;
        // The confirmed file keeps the adapter's original upload identity.
        if(attachmentIndex()<0)await composerRuntime.addAttachment(editor.file);
      }
      const index=attachmentIndex();
      if(!current()||editor.cancelled){
        if(index>=0)await composerRuntime.getAttachmentByIndex(index).remove();else await attachmentOwner.remove(staged);
        close();return;
      }
      if(index<0)throw Error('截图尚未写入草稿，请重试。');
      const before=approved?readCaptureDraft():undefined;
      const refs=updatedReferences(image);
      contextOrder.current.record(contextKey('attachment',asset.assetId));
      annotationDraft.replace(refs,undefined,image);
      setDraftNotice('');
      if(approved&&before){
        const otherIds=before.ids.filter(id=>id!==staged.id);
        if(approved.text===before.text&&approved.skills===before.skills&&approved.quotes===before.quotes&&approved.resources===before.resources
          &&approved.ids.length===otherIds.length&&approved.ids.every((id,i)=>id===otherIds[i]))latestSubmitDraft.current(editor);
        else setDraftNotice('截图已加入草稿。草稿有新编辑，请核对后发送。');
      }
      close();
    }finally{editor.committing=false;uploadingRef.current=false;if(composerMounted.current)setUploading(false);}
  }
  async function cancelScreenshot(editor:ScreenshotEdit){
    editor.cancelled=true;
    if(uploadingRef.current)return;
    if(editor.upload?.homer.attempted){await finishScreenshot(editor,[]);return;}
    if(screenshotRef.current===editor){setScreenshot(null);if(!mobileView)focusInput();}
  }
  async function selectAttachments(files?:File[]){
    if(legacyMedia.current?.uploadIds.length)return;
    const desktop=window.homerDesktopFiles;
    if(files&&!desktop?.drop)return uploadFiles(files);
    if(!desktop){pickerBusy(true);fileInput.current?.click();return;}
    if(blocked||uploadingRef.current||screenshotRef.current||answerRef.current)return;
    const requestId=draftRequest.current,epoch=annotationDraft.read().epoch,scope={threadId:state.threadId,requestId};
    let upload=false;
    uploadingRef.current=true;setUploading(true);
    try{
      const assets=files?await desktop.drop!(files,scope):await desktop.select(scope);
      if(!composerMounted.current||requestId!==draftRequest.current||epoch!==annotationDraft.read().epoch)return;
      if(!assets)upload=true;
      else for(const asset of assets)await aui.composer().addAttachment(attachmentOwner.restore(asset));
    }catch(error){setDraftNotice('所选文件未能添加：'+(error instanceof Error?error.message:'web_upload_failed'));}
    finally{uploadingRef.current=false;if(composerMounted.current)setUploading(false);}
    if(upload)await uploadFiles(files!);
  }
  async function uploadFiles(files:File[]){
    if(screenshotRef.current){setDraftNotice('请先完成或取消截图。');return;}
    if(answerRef.current){setDraftNotice('当前编辑不能添加附件；原普通草稿的附件已保留。');return;}
    if(savingDraft||scopedPending||handedUpload||uploadingRef.current||restoring||legacyMedia.current?.uploadIds.length||!state.features?.draftUpload||(blocked&&!mobileView)||state.upgrade.phase!=='running'){setDraftNotice('暂时无法添加附件，请等待当前上传或连接恢复后重试。');return;}
    files=files.map(file=>file.name?file:new File([file],'screenshot-'+Date.now()+'.'+(file.type==='image/jpeg'?'jpg':'png'),{type:file.type}));
    const issue=uploadIssue(files);if(issue){setDraftNotice(issue);return;}
    const uploadRequest=draftRequest.current,uploadEpoch=annotationDraft.read().epoch;
    const transfer=taskUploads?{requestId:uploadRequest,pending:true} as TaskUpload:undefined;
    if(taskUploads&&transfer){taskUploads.active.set(key,transfer);taskUploads.notify();}
    // A native picker can return before RTC reconnects. Keep only the local
    // draft file and reuse explicit upload retry; never send while blocked.
    uploadingRef.current=true;setUploading(true);let paused=blocked;
    if(paused)setDraftNotice('所选附件已保留，连接恢复后请点击“重试上传”。');
    try{for(const file of files){
      if(paused)attachmentOwner.defer(file);
      const uploadId=attachmentOwner.uploadId(file);contextOrder.current.record(contextKey('attachment',uploadId));
      await aui.composer().addAttachment(file);
      const confirmedAsset=attachmentOwner.asset(file);if(confirmedAsset)contextOrder.current.rename(contextKey('attachment',uploadId),contextKey('attachment',confirmedAsset.assetId));
      if(!attachmentOwner.confirmed(file))paused=true;
      else if(composerMounted.current&&draftRequest.current===uploadRequest&&annotationDraft.read().epoch===uploadEpoch){
        const asset=attachmentOwner.asset(file)!;
        for(const imageKey of annotationDraft.imageKeys(file)){
          if(annotationDraft.read().preparingImages?.[imageKey])checkCandidate(annotationValidationReferences(annotationDraft.read()).map(r=>r.kind==='image'&&referenceKey(r)===imageKey?{...r,image:{assetId:asset.assetId,revision:asset.revision}}:r));
          annotationDraft.confirmImage(imageKey,{assetId:asset.assetId,revision:asset.revision});
        }
      }
    }}catch{setDraftNotice('附件准备未确认，请重试。');}
    finally{
      uploadingRef.current=false;
      if(taskUploads&&transfer&&taskUploads.active.get(key)===transfer){
        if(composerMounted.current)taskUploads.active.delete(key);
        else{
          transfer.pending=false;
          const retained=new Map((composerRuntime.getState().attachments as readonly HomerAttachment[]).map(item=>[item.id,item]));
          for(const file of files){const snapshot=attachmentOwner.snapshot(file);if(snapshot)retained.set(snapshot.id,snapshot);}
          transfer.attachments=[...retained.values()];
          const current=readDraft<ComposerSnapshot>();
          if(current?.requestId===uploadRequest){
            const attachments=new Map((current.attachments??[]).map(asset=>[asset.assetId,asset]));
            for(const item of transfer.attachments)if(item.homer.asset)attachments.set(item.homer.asset.assetId,item.homer.asset);
            writeDraft({...current,attachments:[...attachments.values()]});
          }
        }
        taskUploads.notify();
      }
      if(composerMounted.current){setUploading(false);if(fileInput.current)fileInput.current.value='';}
    }
  }
  function retryAttachment(expected:HomerAttachment){
    if(blocked||uploadingRef.current||state.upgrade.phase!=='running')return;
    const current=composerRuntime.getState().attachments.find(item=>item.id===expected.id) as HomerAttachment|undefined;
    if(!current||current.status.type!=='incomplete'||attachmentAsset(current)
      ||current.homer.threadId!==state.threadId||current.homer.requestId!==draftRequest.current)return;
    focusInput();
    void uploadFiles([attachmentOwner.retryFile(current)]);
  }
  async function discardUnconfirmed(){
    if(uploading||blocked)return;setUploading(true);
    try{
      for(const attachment of draftAttachments)if(!attachmentAsset(attachment))await aui.composer().attachment({id:attachment.id}).remove();
      const stored=readDraft<ComposerSnapshot>();
      const legacy=legacyMedia.current;
      if(legacy){
        const live=composerRuntime.getState().attachments;
        const assetIds=missingUploads?legacy.assetIds.filter(id=>live.some(item=>attachmentAsset(item)?.assetId===id)):legacy.assetIds;
        if(legacy.uploadIds.length||assetIds.length!==legacy.assetIds.length){
          legacyMedia.current=assetIds.length?{...legacy,assetIds,uploadIds:[]}:undefined;
          refreshAttachmentChecks(value=>value+1);
        }
      }
      if(stored?.requestId===draftRequest.current)
        writeDraft({...stored,legacyMedia:legacyMedia.current,pendingUploadIds:undefined,unconfirmedUploads:false});
      setMissingUploads(false);setDraftNotice('');focusInput();
    }
    catch{/* Adapter retains exact identity and reports failure. */}
    finally{setUploading(false);}
  }
  async function controlMain(){
    if(!mainControl||controllingMain||blocked||state.upgrade.phase!=='running')return;
    const action=pause?.phase==='paused'?{action:'resume' as const,pauseId:pause.id}
      :!pause&&activity?{action:'pause' as const,processId:activity.processId,turnId:activity.turnId}:undefined;
    if(!action)return;
    setMainControlPending(true);
    try{
      await post('/api/main/control',{...mainControl,...action});
      if(receiptCurrent())setAcceptedControl({action:action.action,id:action.action==='resume'?action.pauseId:action.processId});
    }
    catch{if(receiptCurrent())setDraftNotice('未能确认主对话状态，请核对当前状态后重试。');}
    finally{if(composerMounted.current)setMainControlPending(false);}
  }
  async function sendAndContinue(item:UnconfirmedInput){
    if(!mainControl||!item.pauseId)throw Error('history_epoch_changed');
    const pauseId=item.pauseId;
    await onSend(item.input,undefined,mainControl,desktopDraft?receiptCurrent:undefined,{pauseId,onResumed:()=>{
      if(receiptCurrent())setAcceptedControl({action:'resume',id:pauseId});
    }});
    if(receiptCurrent())acknowledge(pendingRef.current,[item.input.requestId]);
  }
  function submit(){
    if(composingRef.current||screenshotRef.current)return;
    if(quoteEditorRef.current){setDraftNotice('请先保存或取消引用批注，再发送。');return;}
    if(!answerEditing){submitDraft();return;}
    if(submitting.current||answerBlocked||!text.trim()||text.length>16000)return;
    const current=answerItem!;
    if(pendingRef.current.some(item=>item.input.interactionId===current.id))return;
    let response:{text:string;questionAnswers?:Record<string,string[]>};
    try{response=current.questions?.length===1?questionReply(current.questions,{[current.questions[0]!.id]:text},!!state.features?.nativeQuestionAnswers):{text};}
    catch{setDraftNotice('答复不符合当前问题，请核对后发送。');return;}
    const input=prepareInteractionResponse(response.text,current.id,undefined,()=>crypto.randomUUID(),response.questionAnswers);
    const answer=saveAnswer(current.id,text,!desktopDraft);
    if(!answer)return;
    if(!desktopDraft&&!storage.write(answerKey!+':pending',input)){
      setDraftNotice('答复保存失败，当前输入仅保留在此页面。');return;
    }
    const item={input,answerRevision:answer.revision};
    sending.current.add(item);
    const saved=savePending([...pendingRef.current,item],desktopDraft?[['answer:'+current.id,answer]]:[]);
    void (async()=>{
      if(!await saved||!receiptCurrent()||desktopDraft&&desktopDraft.read<SavedAnswerDraft>('answer:'+current.id)?.revision!==answer.revision){
        if(!desktopDraft&&storage.read<ConversationInput>(answerKey!+':pending')?.requestId===input.requestId)storage.write(answerKey!+':pending',undefined);
        if(composerMounted.current){
          void savePending(pendingRef.current.filter(value=>value!==item));
          setDraftNotice('答复未发送，当前输入已保留。');
        }
        return;
      }
      if(desktopDraft)consumeLegacyAnswer(current.id);
      await onSend(input,undefined,undefined,receiptCurrent);
      if(receiptCurrent())acknowledge(pendingRef.current,[input.requestId]);
    })().catch(error=>{
      const beforeTransport=error instanceof Error&&error.cause==='before_transport';
      if(!scopeCurrent()||!pendingRef.current.includes(item)||
        !beforeTransport&&!isInteractionRefusal(error instanceof Error?error.message:''))return;
      if(!desktopDraft&&storage.read<ConversationInput>(answerKey!+':pending')?.requestId===input.requestId)storage.write(answerKey!+':pending',undefined);
      void savePending(pendingRef.current.filter(value=>value!==item));
      if(answerRef.current?.item.id===current.id)
        setDraftNotice(beforeTransport?'答复未发送，文字已保留。':'原问题未接收这次答复，文字已保留。');
    }).finally(()=>{sending.current.delete(item);checkReceipts();});
  }
  function submitDraft(capture?:ScreenshotEdit){
    if(resolvingSkill.current){setDraftNotice('正在选中 Skill，请稍候发送。');return;}
    if(desktopDraft&&!receiptCurrent())return;
    const composer=composerRuntime.getState(),text=composer.text;
    const draftAttachments=composer.attachments;
    const attachments=draftAttachments.flatMap(item=>{const asset=attachmentAsset(item);return asset?[asset]:[];});
    const quotes=quotesRef.current,resourceState=annotationDraft.read();
    const {resourceReference,resourceReferences}=resourceState;
    if(submitting.current||blocked||controllingMain||pause&&(pause.phase!=='paused'||state.upgrade.phase!=='running')||answerRef.current||quoteEditorRef.current
      ||(capture?screenshotRef.current!==capture||!screenshotCurrent(capture.scope)||captureShortcutRecording||state.upgrade.phase!=='running'
        :screenshotRef.current||uploading||uploadingRef.current)
      ||missingUploads||legacyMedia.current?.uploadIds.length||unresolvedUploadIds(readDraft<UploadDraft>()).length>0||attachmentUnavailable||Object.keys(resourceState.preparingImages??{}).length||draftAttachments.length!==attachments.length
      ||!canSubmitMessage(text,quotes,attachments,resourceReference,resourceReferences)){
      if(capture)setDraftNotice('截图已加入草稿。请核对后发送。');
      return;
    }
    if(quotes.length&&referencesOf(resourceState).length&&state.features?.previewReferenceCollections!==2){setDraftNotice('当前连接不支持批注与消息引用共存，请刷新后重试。');return;}
    const tasks=boundTask?[boundTask]:selectedTasksRef.current;
    if(tasks&&state.features?.taskReference!==2){setDraftNotice('请更新主端后再发送事项引用，草稿已保留。');return;}
    const schedule=scheduleRef.current;
    const submissionText=scheduleMessageText(text,schedule);
    if(!canSubmitMessage(submissionText,quotes,attachments,resourceReference,resourceReferences)){setDraftNotice('加入定时任务引用后内容过长，请缩短后发送。');return;}
    const input=prepareMessage(submissionText,protocolQuotes(quotes),undefined,()=>draftRequest.current,attachments,resourceReference,resourceReferences,tasks);
    if(schedule&&state.features?.scheduleReference)input.scheduleReference=schedule;
    const skills=skillReferences(skillDraftRef.current);
    if(skills.length>20){setDraftNotice('一条消息可选择最多 20 个 Skill，请移除多余项。');return;}
    if(skills.length)input.skills=skills;
    if(new TextEncoder().encode(JSON.stringify(input)).length>96*1024){setDraftNotice('整条消息超过96KiB，请缩短引用或减少内容后发送；正文、引用和附件已保留。');return;}
    try{checkQuotes(quotes);}catch(error){setDraftNotice((error as Error).message);return;}
    const snapshot={text,skillDraft:skillDraftRef.current,quotes:[...quotes],requestId:input.requestId,attachments:[...attachments],
      taskReferences:boundTask?undefined:selectedTasksRef.current,scheduleContext:schedule,resourceReference,resourceReferences,
      htmlMetadata:resourceState.htmlMetadata,imageAssets:resourceState.imageAssets,contextOrder:contextOrder.current.snapshot()};
    submitting.current=true;
    const clearedRequestId=crypto.randomUUID();
    const sendFocus=document.activeElement;
    const ready=(saved:boolean)=>{
      submitting.current=false;
      if(!composerMounted.current)return false;
      setSavingDraft(false);
      const current=composerRuntime.getState();
      if(!saved||!receiptCurrent()||current.text!==text||current.attachments.some((attachment,index)=>attachment.id!==draftAttachments[index]?.id)||current.attachments.length!==draftAttachments.length
        ||quotesRef.current!==quotes||skillDraftRef.current!==snapshot.skillDraft||annotationDraft.read()!==resourceState||!boundTask&&selectedTasksRef.current!==snapshot.taskReferences||scheduleRef.current!==schedule){
        setDraftNotice('消息未发送，当前输入已保留。');
        return false;
      }
      attachmentOwner.markSubmitted(draftAttachments);
      clearing.current={requestId:input.requestId,wait:aui.composer().clearAttachments()};
      // Disabling Send can leave focus on the body. If the user moved on,
      // clearing the draft must not move the DOM selection back into Lexical.
      const returnFocus=document.activeElement===sendFocus||document.activeElement===document.body;
      clearOrdinaryDraft(clearedRequestId,false,!returnFocus);
      if(returnFocus)focusInput();
      return true;
    };
    setDraftNotice('');
    if(desktopDraft)setSavingDraft(true);
    if(boundTask){
      if(scopedStale||!submitScoped)ready(false);
      else submitScoped(input,key,snapshot,ready);
      return;
    }
    const item:UnconfirmedInput={input,...(pause?{pauseId:pause.id}:{}),draft:{snapshot,clearedRequestId}};
    sending.current.add(item);
    if(item.pauseId)setMainControlPending(true);
    const saved=savePending([...pendingRef.current.filter(entry=>entry.input.requestId!==input.requestId),item],desktopDraft?[['main',null]]:[]);
    awaitDraftSave(saved,success=>{
      if(!ready(success)){
        sending.current.delete(item);
        if(composerMounted.current){
          void savePending(pendingRef.current.filter(value=>value!==item),desktopDraft?[['main',snapshot]]:[]);
          if(item.pauseId)setMainControlPending(false);
        }
        return;
      }
      const send=item.pauseId?sendAndContinue(item):onSend(input,undefined,undefined,receiptCurrent);
      void send.catch(error=>recoverSendFailure(item,error)).finally(()=>{
        sending.current.delete(item);
        if(receiptCurrent()){
          if(item.pauseId)setMainControlPending(false);
          setPending([...pendingRef.current]);
          checkReceipts();
        }
      });
    });
  }
  function clearOrdinaryDraft(requestId:string,clearAttachments=true,preserveFocus=false){
    if(clearAttachments)void aui.composer().clearAttachments();
    legacyMedia.current=undefined;
    setScheduleContext(undefined);setTaskReferences(undefined);
    const clearText=()=>aui.composer().setText('');
    if(preserveFocus&&skillEditor.current)skillEditor.current.update(clearText,{tag:SKIP_DOM_SELECTION_TAG});
    else clearText();
    aui.composer().setQuote(undefined);
    replaceQuotes([]);annotationDraft.clear();contextOrder.current=new ContextOrder();draftRequest.current=requestId;writeDraft(undefined);
  }
  function canQuoteMessage(){
    if(restoring||scopedPending||answerRef.current)return false;
    if(quoteEditorRef.current){setDraftNotice('请先保存或取消引用批注。');return false;}
    if(state.features?.previewReferenceCollections!==2&&annotationValidationReferences(annotationDraft.read()).length){setDraftNotice('请先移除输入草稿中的成果批注，再引用消息。');return false;}
    return true;
  }
  async function detachWebScreenshot(item:HomerAttachment){
    const assetId=item.homer.asset?.assetId;
    const index=composerRuntime.getState().attachments.findIndex(attachment=>attachment.id===item.id||
      !!assetId&&attachmentAsset(attachment)?.assetId===assetId);
    if(index>=0){
      const attached=composerRuntime.getState().attachments[index]!;
      attachmentOwner.markSubmitted([attached]);
      await composerRuntime.getAttachmentByIndex(index).remove();
    }
    annotationDraft.forgetImageFile(item.file);
    attachmentOwner.forget(item.file);
    // The detached image is no longer eligible for sending, even if reclaim fails.
    await attachmentOwner.remove(item).catch(()=>{});
  }
  function releaseWebScreenshots(before:ResourceReference[],after:ResourceReference[]){
    const previous=webScreenshotIds({resourceReferences:before}),current=webScreenshotIds({resourceReferences:after});
    const removed=(composerRuntime.getState().attachments as readonly HomerAttachment[]).filter(item=>{
      const asset=attachmentAsset(item);
      return asset&&previous.has(asset.assetId)&&!current.has(asset.assetId);
    });
    if(!removed.length)return;
    uploadingRef.current=true;setUploading(true);
    void Promise.allSettled(removed.map(detachWebScreenshot)).finally(()=>{uploadingRef.current=false;setUploading(false);});
  }
  async function removeComposerNote(reference:PreviewRequest|ResourceReference,id:string){
    if(reference.kind==='web'&&(uploading||uploadingRef.current))throw Error('附件正在处理，请稍后重试。');
    if(reference.kind==='image'&&!isDraftImageReference(reference)&&(reference.annotations?.length??1)===1){
      await addReference({kind:'image',source:reference.source,width:reference.width,height:reference.height,annotations:[]});
    }else{
      const before=referencesOf(annotationDraft.read());
      annotationDraft.remove(referenceKey(reference),id);
      if(reference.kind==='web')releaseWebScreenshots(before,referencesOf(annotationDraft.read()));
    }
    focusInput();
  }
  async function addReference(reference:PreviewRequest,file?:File,isCurrent:()=>boolean=()=>true,htmlNotes?:import('./vendor/agentation-3.1.2/index.mjs').Annotation[],capture?:BrowserCaptureRegion,preview?:import('../src/browser-preview').PreviewDocument){
    if(restoring||scopedPending||answerRef.current||!state.features?.previewReferenceCollections)throw Error('请先返回普通输入，或刷新支持批注集合的界面。');
    if(state.features?.previewReferenceCollections!==2&&quotesRef.current.length)throw Error('请先移除当前消息引用，再保存成果批注。');
    const requestId=draftRequest.current,epoch=annotationDraft.read().epoch;
    const current=()=>composerMounted.current&&isCurrent()&&requestId===draftRequest.current&&epoch===annotationDraft.read().epoch&&!annotationDraft.read().frozen&&!answerRef.current;
    if(!current())throw Error('来源或草稿已变化，请重新保存。');
    const key=referenceKey(reference);
    function merged(next:ResourceReference|undefined,validation=false){return [...(validation?annotationValidationReferences(annotationDraft.read()):referencesOf(annotationDraft.read())).filter(r=>referenceKey(r)!==key),...(next?[next]:[])].sort((a,b)=>{
      const order=referencesOf(annotationDraft.read()).map(referenceKey);const ai=order.indexOf(referenceKey(a)),bi=order.indexOf(referenceKey(b));return (ai<0?order.length:ai)-(bi<0?order.length:bi);
    });}
    if(reference.kind==='web'&&(uploading||uploadingRef.current))throw Error('附件正在处理，请稍后重试。');
    const local=reference.source.kind==='message-file'&&reference.source.messageId==='local-preview'?reference.source:undefined;
    const pdf=reference.kind==='text'&&reference.annotations?.[0]?.pdf?reference.annotations:undefined;
    if(local&&reference.annotations?.length){
      const add=window.homerDesktopFiles?.addPreview;
      const composer=aui.composer();
      const assets=composer.getState().attachments.flatMap(item=>attachmentAsset(item)??[]);
      const saved=referencesOf(annotationDraft.read()).find(ref=>referenceKey(ref)===key)?.source;
      const reuse=saved?.kind==='message-file'&&saved.draftAttachment;
      const attached=reuse&&assets.find(item=>item.assetId===reuse.assetId&&item.revision===reuse.revision);
      if(attached&&local.sha256&&!pdf){
        const next=parseResourceReference({...reference,source:{...local,draftAttachment:reuse},
          ...(reference.kind==='image'?{image:reuse}:{})});
        checkCandidate(merged(next,true));
        annotationDraft.replace(merged(next));setDraftNotice('');
        return true;
      }
      if(!add||!preview||uploadingRef.current)throw Error('本机附件暂不可用，请稍后重试。');
      uploadingRef.current=true;setUploading(true);
      let added:MediaView|undefined;
      try{
        const {asset,sha256}=await add({threadId:state.threadId,requestId,reuse:assets.map(item=>item.assetId),...(pdf&&local.sha256?{pdf:{sha256:local.sha256,annotations:pdf,...(attached&&reuse?{attachment:reuse}:{})}}:{})},preview);
        if(!assets.some(item=>item.assetId===asset.assetId&&item.revision===asset.revision))added=asset;
        const binding={assetId:asset.assetId,revision:asset.revision};
        const next=parseResourceReference({...reference,source:{...local,sha256,draftAttachment:binding},
          ...(reference.kind==='image'?{image:binding}:{})});
        checkCandidate(merged(next,true),[binding]);
        if(!current())throw Error('草稿或来源已变化，请重新保存。');
        if(added)await composer.addAttachment(attachmentOwner.restore(added));
        if(!current())throw Error('草稿或来源已变化，请重新保存。');
        annotationDraft.replace(merged(next));setDraftNotice('');
        return true;
      }catch(error){
        if(added){
          const attached=composer.getState().attachments.find(item=>attachmentAsset(item)?.assetId===added?.assetId);
          if(attached)await composer.attachment({id:attached.id}).remove();
          else await post('/api/uploads/discard',{threadId:state.threadId,requestId,assetId:added.assetId,revision:added.revision});
        }
        throw error;
      }finally{uploadingRef.current=false;if(composerMounted.current)setUploading(false);}
    }
    if(pdf){
      checkCandidate(merged(parseResourceReference(reference),true));
      await post('/api/preview/pdf-annotation',{threadId:state.threadId,reference});
    }
    if(reference.kind==='web'&&capture&&file){
      const commit=(value:PreviewRequest,failed=false)=>{
        const refs=merged(parseResourceReference(value));
        checkCandidate(refs);
        if(!current())throw Error('页面或草稿已变化，输入已保留，请重新保存。');
        annotationDraft.replace(refs);
        setDraftNotice(failed?'批注已保存，截图未附上。':'');
      };
      checkCandidate(merged(parseResourceReference(reference)));
      if(uploadIssue([file])){commit(reference,true);return true;}
      uploadingRef.current=true;setUploading(true);
      let staged:HomerAttachment|undefined;
      try{
        const inComposer=(ref:AttachmentRef)=>composerRuntime.getState().attachments.some(item=>{
          const asset=attachmentAsset(item);
          return asset?.assetId===ref.assetId&&asset.revision===ref.revision;
        });
        const cached=attachmentOwner.asset(file);
        if(cached&&!inComposer(cached))attachmentOwner.forget(file);
        if(!attachmentOwner.asset(file))for await(const item of attachmentOwner.add({file}))staged=item;
        const asset=attachmentOwner.asset(file);
        if(!asset||!current())throw Error('preview_image_unavailable');
        const {assetId,revision}=asset,{width,height,region}=capture;
        if(staged)await composerRuntime.addAttachment(file);
        if(!inComposer(asset))throw Error('preview_image_unavailable');
        commit({...reference,annotations:reference.annotations.map(note=>note.id===capture.noteId?{...note,screenshot:{assetId,revision,width,height,region}}:note)});
      }catch{
        if(staged)await detachWebScreenshot(staged);
        commit(reference,true);
      }finally{uploadingRef.current=false;setUploading(false);}
      return true;
    }
    if(!current())throw Error('页面或草稿已变化，输入已保留，请重新保存。');
    let next:ResourceReference|undefined;
    if(reference.annotations?.length===0){
      if(reference.kind==='image'&&!local){
        if(uploadingRef.current)throw Error('图片附件正在处理，请稍后重试。');
        const refs=referencesOf(annotationDraft.read());
        const saved=refs.find(r=>referenceKey(r)===key);
        if(saved?.kind==='image'&&!refs.some(r=>r!==saved&&r.kind==='image'&&r.image.assetId===saved.image.assetId)){
          const composer=aui.composer();
          const attached=composer.getState().attachments.find(item=>attachmentAsset(item)?.assetId===saved.image.assetId);
          if(attached){
            uploadingRef.current=true;setUploading(true);
            try{await composer.attachment({id:attached.id}).remove();}
            finally{uploadingRef.current=false;setUploading(false);}
          }
        }
      }
      if(!current())throw Error('草稿已经变化，请重新编辑。');
      const before=referencesOf(annotationDraft.read()),next=merged(undefined);
      const metadata={...annotationDraft.read().htmlMetadata};delete metadata[key];annotationDraft.replace(next,metadata);
      if(reference.kind==='web')releaseWebScreenshots(before,next);
      return false;
    }
    if(reference.kind==='image'){
      if(!file)throw Error('图片来源已失效，请重新打开成果。');
      const previous=referencesOf(annotationDraft.read()).find(r=>referenceKey(r)===key);
      const asset=previous?.kind==='image'?previous.image:annotationDraft.read().imageAssets?.[key];
      const candidate=parseResourceReference({...reference,image:asset??{assetId:'asset-00000000-0000-4000-8000-000000000000',revision:1}});
      checkCandidate(merged(candidate,true));
      if(asset)next={...reference,image:asset};
      else{
        if(uploadingRef.current)throw Error('原图正在准备，请稍后重试保存。');
        const local=reference.source.kind==='message-file'&&!reference.source.resource&&!!window.homerDesktopFiles;
        if(!local){const issue=uploadIssue([file]);if(issue)throw Error(issue);}
        uploadingRef.current=true;setUploading(true);
        let staged:HomerAttachment|undefined,original=file,joining=false;
        try{
          if(local){
            const response=await fetch('/api/uploads/local-image',{method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({threadId:state.threadId,requestId,source:reference.source})});
            const result=await response.json();
            if(!response.ok)throw Error(result.error??'preview_image_missing');
            if(!current()){
              await post('/api/uploads/discard',{threadId:state.threadId,requestId,assetId:result.assetId,revision:result.revision});
              throw Error('草稿或批注已变化，原图未加入草稿。');
            }
            original=attachmentOwner.restore(result);
          }
          for await(const item of attachmentOwner.add({file:original}))staged=item;
          if(!current())throw Error('草稿或批注已变化，原图未加入草稿。');
          const ready=staged&&attachmentAsset(staged);
          if(!ready)throw Error('原图上传尚未确认，请重试上传后保存。');
          const saved={...reference,image:{assetId:ready.assetId,revision:ready.revision}};
          checkCandidate(merged(saved,true));
          joining=true;
          await aui.composer().addAttachment(original);
          if(!current())throw Error('草稿或批注已变化，原图未加入草稿。');
          checkCandidate(merged(saved,true));
          annotationDraft.confirmImage(key,saved.image,saved);setDraftNotice('');return true;
        }catch(error){
          if(staged&&(!current()||joining||local)){
            const attached=aui.composer().getState().attachments.find(item=>item.id===staged?.id);
            if(attached)await aui.composer().attachment({id:attached.id}).remove();
            else await attachmentOwner.remove(staged);
          }
          throw error;
        }finally{uploadingRef.current=false;if(composerMounted.current)setUploading(false);}
      }
    }else next=reference;
    next=parseResourceReference(next);
    if(!current())throw Error('草稿或来源已变化，请重新保存。');
    checkCandidate(merged(next,true));
    if(next.kind==='image'&&!isDraftImageReference(next)){
      annotationDraft.confirmImage(key,next.image,next);setDraftNotice('');return true;
    }
    const refs=merged(next).map(parseResourceReference);
    const metadata={...annotationDraft.read().htmlMetadata};if(htmlNotes)metadata[key]=Object.fromEntries(htmlNotes.map(({id,isFixed,selectedText,isMultiSelect,elementBoundingBoxes})=>[id,{isFixed,selectedText,isMultiSelect,elementBoundingBoxes}]));
    const before=referencesOf(annotationDraft.read());
    annotationDraft.replace(refs,metadata);setDraftNotice('');
    if(reference.kind==='web')releaseWebScreenshots(before,refs);
    return true;
  }
  useLayoutEffect(()=>{
    bindFeedback(closeSettings=>{
      if(blocked||submitting.current)return '暂时无法输入，请稍后重试。';
      if(answerRef.current||quoteEditorRef.current||screenshotRef.current)return '请先处理当前草稿，再通过 Homer 反馈。';
      const {text}=composerRuntime.getState(),prefix=homerFeedbackPrompt+'\n';
      const next=text.startsWith(prefix)?text:text===homerFeedbackPrompt?prefix:prefix+text;
      if(next.length>16000)return '草稿过长，缩短后可加入反馈引导。';
      // Release the modal focus trap within the same user gesture.
      flushSync(()=>{
        if(next!==text)setDraftText(next,skillDraftRef.current?.map(skill=>({...skill,offset:skill.offset+prefix.length})));
        setDraftNotice('');
        closeSettings();
      });
      focusInput(true);
    });
    return ()=>bindFeedback(null);
  });
  useLayoutEffect(()=>{bindPreview({selectTask:value=>{
    if(state.features?.taskReference!==2){setDraftNotice('请更新主端后再引用事项。');return false;}
    if(boundTask||restoring||blocked||editDraft||answerRef.current||quoteEditorRef.current||screenshotRef.current){
      setDraftNotice('请先返回普通输入，再引用事项。');return false;
    }
    const current=selectedTasksRef.current??[];
    const index=current.findIndex(ref=>ref.taskId===value.taskId);
    if(index<0&&current.length>=MAX_TASK_REFERENCES){setDraftNotice('一条消息最多引用 '+MAX_TASK_REFERENCES+' 个事项。');return false;}
    if(index<0)setTaskReferences([...current,value]);
    else if(current[index].version!==value.version||current[index].title!==value.title)setTaskReferences(current.with(index,value));
    setDraftNotice('');focusInput();return true;
  },selectSchedule:value=>{if(restoring||blocked||editDraft||answerRef.current||quoteEditorRef.current||screenshotRef.current){setDraftNotice('请先返回普通输入，再引用定时任务。');return false;}setScheduleContext(value);setDraftNotice('');focusInput();return true;},insertScheduleExample:(example,revealInput)=>{
    if(restoring||blocked||submitting.current||editDraft||answerRef.current||quoteEditorRef.current||screenshotRef.current){
      return '请先返回普通输入，再使用示例。';
    }
    const {text}=composerRuntime.getState();
    const separator=!text.trim()||text.endsWith('\n\n')?'':text.endsWith('\n')?'\n':'\n\n';
    const next=text.includes(example)?text:text+separator+example;
    if(next.length>16000)return '草稿过长，缩短后可加入示例。';
    flushSync(()=>{
      if(next!==text)setDraftText(next,skillDraftRef.current);
      setDraftNotice('');
      revealInput?.();
    });
    focusInput(true);
  },add:addReference,annotationDraftScope,annotationFocusScope:()=>{
    const current=annotationDraftScope();
    return ()=>current()
      &&!quoteEditorRef.current&&!screenshotRef.current&&!answerRef.current
      &&!!composerBody.current?.querySelector('.composer-input [contenteditable="true"], .composer-input[contenteditable="true"]');
  },canQuote:canQuoteMessage,appendQuote,appendFavoriteQuote:quote=>{
    if(blocked||screenshotRef.current||!skillEditor.current?.isEditable())return false;
    return appendQuote(quote);
  },openQuote,quoteNotice:setQuoteNotice});return()=>bindPreview(null);});
  const [quoteNotice,setQuoteNotice]=useState('');
  const intentReference=answerEditing?undefined:resourceReference;
  const accountRequired=!mobileView&&!!window.homerDesktopAccount&&state.upgrade.phase==='management'&&state.upgrade.code==='desktop_account_required';
  const notice=accountRequired?'请先连接账号，重启并应用后即可开始。':previewIntentTooLong({text,quotes,resourceReference:intentReference,resourceReferences:answerEditing?undefined:resourceReferences})?'整体要求与批注合计过长，请缩短后再发送。':draftNotice||quoteNotice;
  const range=quoteEditor?.range;
  const rangeBody=range&&sourceQuoteBody(range.startContainer);
  const quoteBoundary=splitPreview?composerBody.current?.closest<HTMLElement>(boundTask?'#canvas-panel':'.conversation-panel')??undefined:undefined;
  const quoteAnchor=quoteEditor&&quoteLine&&rangeBody?.isConnected?{contextElement:rangeBody,getBoundingClientRect:()=>quoteLine}:quoteEditor?.existing&&quoteEditor.trigger?.isConnected?quoteEditor.trigger:composerBody;
  const hasLegacyUploads=!!legacyMedia.current?.uploadIds.length;
  const hasPendingUploads=unresolvedUploadIds(readDraft<UploadDraft>()).length>0;
  const hasEditableDraft=!!(text||quotes.length||draftAttachments.length||chipReferences.length||(!boundTask&&taskReferences)||scheduleContext||uploading||missingUploads||hasLegacyUploads||hasPendingUploads);
  const hasDraft=!!(text.trim()||quotes.length||draftAttachments.length||chipReferences.length||taskReferences||scheduleContext||uploading);
  const stopping=!!mainControl&&(pause?.phase==='stopping'||controllingMain);
  const resuming=!!pause&&!hasDraft;
  const canSendDraft=canSubmitMessage(text,quotes,attachments,resourceReference,resourceReferences);
  const pausing=!pause&&!!activity&&!canSendDraft;
  const controlButton=stopping||resuming||pausing;
  const sendLabel=answerEditing?'提交答复':stopping?'正在确认主对话状态':pause?.phase==='blocked'?'主对话恢复待核对':
    resuming?'继续主对话':pausing?'暂停主对话':pause?'发送并继续':state.isRunning?'排队发送':'发送消息';
  const sendDisabled=!!scopedStale||!!screenshot||(answerEditing?answerBlocked||!text.trim()||text.length>16000:
    blocked||stopping||pause?.phase==='blocked'||!!(controlButton||pause)&&state.upgrade.phase!=='running'||!controlButton&&(
      uploading||missingUploads||hasLegacyUploads||hasPendingUploads||preparingKeys.length>0||retryAttachments.length>0||attachmentUnavailable||!canSendDraft));
  const showCurrentPending=!!desktopDraft&&scopedPending&&scopedReceipt?.state!=='preparing';
  const retainedMessages=boundTask
    ?(readPending()??[]).filter(item=>item.taskScope===key&&item.draft&&
      (item.input.requestId!==draftRequest.current||showCurrentPending))
    :pending.filter(item=>!item.input.interactionId&&!item.taskScope&&!sending.current.has(item));
  const failedTaskRestores=useRef(new Set<string>());
  async function restoreTaskMessage(item:UnconfirmedInput,focus=false){
    const snapshot=item.draft?.snapshot, current=composerRuntime.getState(),requestId=item.input.requestId;
    if((!focus&&failedTaskRestores.current.has(requestId))||!item.rejected||!snapshot||!readPending()?.some(value=>value.input.requestId===item.input.requestId&&value.rejected)
      ||blocked||current.text||current.attachments.length||quotesRef.current.length||scheduleRef.current||
      referencesOf(annotationDraft.read()).length||uploadingRef.current||missingUploads||hasLegacyUploads||
      unresolvedUploadIds(readDraft<UploadDraft>()).length||quoteEditorRef.current||screenshotRef.current)return;
    setRestoring(true);
    try{
      const saved=desktopDraft?await (desktopDraft.read(durableKey)===snapshot
        ?desktopDraft.confirm(durableKey):desktopDraft.write(durableKey,snapshot)):storage.write(key,snapshot);
      if(saved){
        failedTaskRestores.current.delete(requestId);
        if(!scopeCurrent())return;
        await restoreSnapshot(snapshot,snapshot);
        if(focus&&scopeCurrent())focusInput();
      }else{
        failedTaskRestores.current.add(requestId);
        if(scopeCurrent())setDraftNotice('草稿保存失败，可从上方记录再次放回。');
      }
    }finally{if(composerMounted.current)setRestoring(false);}
  }
  useEffect(()=>{
    if(!boundTask||blocked||hasEditableDraft)return;
    const rejected=retainedMessages.find(item=>item.rejected);
    if(rejected)void restoreTaskMessage(rejected);
  },[boundTask?.taskId,scopeReceipts,blocked,hasEditableDraft]);
  const stopReason=boundTask?undefined:state.usage?.execution?.stopReason;
  const stopNotice=stopReason==='engine_compaction_loop'?'已请求停止：连续压缩未取得新结果':
    stopReason==='engine_cost_limit_reached'?'已请求停止：达到本轮费用阈值':undefined;
  return <div className="composer-area" ref={composerBody}>
    {screenshot&&!screenshot.joining&&<ScreenshotDialog file={screenshot.file} attachment={screenshot.attachment} annotations={screenshot.reference?.annotations??screenshot.annotations} ax={screenshot.ax} focusAnnotation={screenshot.focusAnnotation} initialError={screenshot.error}
      onDone={(notes,ax)=>finishScreenshot(screenshot,notes,ax)} onCancel={()=>cancelScreenshot(screenshot)} focusInput={mobileView?undefined:focusInput} returnFocusTo={mobileView?()=>{
        const trigger=screenshot.returnFocusTo;
        return trigger?.isConnected&&trigger.getClientRects().length&&!trigger.matches(':disabled,[aria-disabled="true"]')
          ?trigger:composerBody.current?.querySelector<HTMLElement>('.composer-reference-strip')??false;
      }:undefined}/>}
    {!boundTask&&(connected&&window.homerDesktopAccount||state.modelFailure)&&<ModelFailureNotice key={state.threadId} failure={state.modelFailure} onAccount={onAccount} onDismiss={focusInput}/>}
    <Popover.Root open={!!quoteEditor} onOpenChange={(open,details)=>{
      if(open||!quoteEditorRef.current)return;
      const event=details.event as Event&{relatedTarget?:EventTarget|null};
      const target=event.relatedTarget??event.target;
      if((details.reason==='outside-press'||details.reason==='focus-out')&&target instanceof Node&&composerBody.current?.contains(target)){
        details.cancel();setDraftNotice('请先保存或取消引用批注，再操作输入草稿。');return;
      }
      dismissQuote();
    }}>
     <Popover.Portal><Popover.Positioner anchor={quoteAnchor} collisionBoundary={quoteBoundary} positionMethod="fixed" side="bottom" sideOffset={8} collisionPadding={8} sticky collisionAvoidance={{side:'flip',align:'shift'}} className="preview-selection-positioner">
      <Popover.Popup initialFocus={false} finalFocus={false} aria-label="引用评论" className="text-annotation-editor message-quote-editor">
       {quoteEditor&&<AnnotationCommentForm key={quoteEditor.draftId} ref={focusQuoteTextarea} title={'引用 · '+quoteEditor.quote.messageId} excerpt={quoteEditor.quote.text} value={quoteEditor.annotation} onChange={annotation=>{const next={...quoteEditor,annotation,error:''};quoteEditorRef.current=next;setQuoteEditor(next);}} onSave={saveQuote} onCancel={dismissQuote} onDelete={quoteEditor.existing?()=>{replaceQuotes(quotesRef.current.filter(q=>q.draftId!==quoteEditor.draftId));dismissQuote(true);}:undefined} busy={false} error={quoteEditor.error}/>}
      </Popover.Popup>
     </Popover.Positioner></Popover.Portal>
    </Popover.Root>
    {approvalContent}
    {queueContent}
    {draftReadFailed&&<div className="composer-notices" role="status">本地草稿未能读取。当前输入仅在本次页面保留。</div>}
    {desktopDraft&&<DraftStorageNotice key={answerKey??durableKey} store={desktopDraft} draftKey={answerEditing?'answer:'+answerEditing.item.id:durableKey}/>}
    {(notice||stopNotice||retainedMessages.length>0)&&<div className="composer-notices">
      {stopNotice&&<p className="draft-notice" role="status">{stopNotice}</p>}
      {notice&&<p className="draft-notice" role="status">{notice}
        {scopedStale&&<button type="button" onClick={onTaskStale}>刷新事项</button>}
      </p>}
      {retainedMessages.map(item=>{
        const rejected=item.rejected||item.resumeRejected;
        const original=item.draft?.snapshot??item.input;
        const files=item.draft?.snapshot?item.draft.snapshot.attachments:item.draft?.attachments;
        return <details key={item.input.requestId} className="queue-draft-recovery"><summary>{rejected?'查看未发送的消息':'查看送达情况未确认的消息'}</summary>
          <p style={{whiteSpace:'pre-wrap'}}>{original.text}</p>
          <MessageQuotes quotes={draftQuotes(original)} tasks={item.input.taskReferences}/>
          {referencesOf(original).map(reference=><ResourceReferenceBlock key={referenceKey(reference)} reference={reference}/>)}
          {!!files?.length?<ul>{files.map(file=><li key={file.assetId}>{file.filename}</li>)}</ul>:
            !!item.input.attachments?.length&&<p>原消息含 {item.input.attachments.length} 个附件。</p>}
          {rejected&&item.draft&&<button type="button" disabled={blocked||hasEditableDraft}
            onClick={()=>void (boundTask?restoreTaskMessage(item,true):recoverRejectedSource(item,'','saved'))}>放回输入框</button>}
        </details>;
      })}
    </div>}
    {answerEditing&&<div className="composer-answer-target"><span>回答：{answerEditing.item.questions?.[0]?.question??answerEditing.item.question}</span><button type="button" onClick={()=>closeAnswer()}>退出答复</button></div>}
    <ComposerPrimitive.TriggerPopoverRoot>
    <ComposerPrimitive.Root className={'composer'+(blocked?' is-blocked':'')} onSubmit={event=>{event.preventDefault();submit();}}
      onCompositionStartCapture={()=>{composingRef.current=true;setComposing(true);}}
      onCompositionEndCapture={()=>{composingRef.current=false;setComposing(false);}}
      onDragOver={event=>{if(Array.from(event.dataTransfer.types).includes('Files')){event.preventDefault();event.dataTransfer.dropEffect=blocked||uploading||!state.features?.draftUpload||state.upgrade.phase!=='running'?'none':'copy';}}}
      onDrop={event=>{if(event.defaultPrevented)return;const files=Array.from(event.dataTransfer.files);if(files.length){event.preventDefault();void selectAttachments(files);}}}>
    {!answerEditing&&(scheduleContext||taskReferences||quotes[0]||chipReferences.length>0||draftAttachments.length>0)&&<div className="composer-context">
    <div className="composer-reference-strip" role="region" aria-label="引用、批注与附件，横向滚动查看更多" tabIndex={0}>
    {scheduleContext&&<ScheduleChip value={scheduleContext} onRemove={()=>{setScheduleContext(undefined);focusInput();}}/>}
    {(()=>{
      const items=new Map<string,ReactNode>();
      for(const task of taskReferences??[]){
        const key=contextKey('task',task.taskId);
        items.set(key,<ReferenceCard key={key} summary={{
          icon:<ListTodoIcon size={15} aria-hidden/>,title:task.title,subtitle:'事项引用',
          remove:boundTask?undefined:{'aria-label':'移除事项引用：'+task.title,onClick:()=>{
            setTaskReferences(selectedTasksRef.current?.filter(ref=>ref.taskId!==task.taskId));focusInput();
          }},
        }}/>);
      }
      for(const reference of chipReferences)for(const note of reference.annotations??[{id:'legacy'}]){
        const key=contextKey('ref',referenceKey(reference),note.id);
        items.set(key,<AnnotationChips key={key} references={[reference]} noteId={note.id} preparingKeys={preparingKeys} onOpen={(ref,id)=>{if(isDraftImageReference(ref)){openScreenshot(ref,id);return;}const source=ref.source;if(window.homerBrowserPreview){browserPreview.openReference(ref,id);return;}if(source.kind==='attachment')openReferenceArtifact({...source,id:JSON.stringify([source.messageId,source.assetId,source.revision])},undefined,{key:referenceKey(ref),id});else browserPreview.openReference(ref,id);}} onRemove={(_,id)=>!blocked&&void removeComposerNote(reference,id).catch(error=>setDraftNotice(error.message))}/>);
      }
      quotes.forEach((quote,i)=>{const key=contextKey('quote',quote.draftId),comment=quote.annotation?.trim();items.set(key,<ReferenceCard key={key} summary={{
        icon:<MessageCirclePlus size={15} aria-hidden/>,title:comment||quote.text,subtitle:comment?'消息批注':'消息引用',
        open:{'aria-label':'编辑引用 '+(i+1),disabled:blocked,onClick:event=>editQuote(quote,event.currentTarget),title:quote.text+'\n'+quote.annotation},
        remove:{'aria-label':'删除引用 '+(i+1),disabled:blocked,onClick:()=>{if(quoteEditorRef.current){setDraftNotice('请先保存或取消引用批注。');return;}replaceQuotes(quotesRef.current.filter(q=>q.draftId!==quote.draftId));focusInput();}},
      }}/>);});
      draftAttachments.forEach((attachment,index)=>{
        const asset=attachmentAsset(attachment),key=contextKey('attachment',asset?.assetId??attachment.id);
        const reference=savedReferences.find((ref):ref is Extract<ResourceReference,{kind:'image'}>=>
          ref.kind==='image'&&ref.image.assetId===asset?.assetId&&ref.image.revision===asset.revision);
        items.set(key,<HomerAttachmentByIndex key={key} index={index} check={attachmentCheck(attachment)}
          retryDisabled={state.upgrade.phase!=='running'}
          retry={!asset&&attachment.status.type==='incomplete'?()=>retryAttachment(attachment):undefined}
          recheck={connected&&attachmentCheck(attachment)==='unconfirmed'?()=>{
            const signal=attachmentCheckAbort.current?.signal;
            if(signal&&attachmentCheck(attachment)==='unconfirmed')checkRestoredAttachment(attachment,signal);
          }:undefined} edit={asset?.kind==='image'&&openDraftImage?trigger=>previewDraftImage(attachment,undefined,trigger):reference&&isDraftImageReference(reference)?()=>openScreenshot(reference):undefined}
          annotationCount={asset=>savedReferences.filter(r=>r.kind==='image'&&r.image.assetId===asset.assetId&&r.image.revision===asset.revision).reduce((count,r)=>count+(r.annotations?.length??1),0)} blocked={blocked} busy={uploading} removing={attachmentRemoval} removed={id=>{contextOrder.current.remove(contextKey('attachment',id));focusInput();}}/>);
      });
      const ordered=contextOrder.current.snapshot().flatMap(key=>{const item=items.get(key);if(!item)return [];items.delete(key);return [item];});
      return [...ordered,...items.values()];
    })()}
    </div>
    {draftNotice.startsWith('本地图片来源无法核验。')&&<button type="button" onClick={()=>void keepLocalImageComments().catch(()=>setDraftNotice('图片附件移除未确认，请检查当前草稿。'))}>只保留本地图片批注备注</button>}
    </div>}
    {!answerEditing&&uploading&&pairedUpload&&draftAttachments.some(item=>item.file.size>8*1024*1024&&item.status.type==='running')&&
      <div className="composer-upload-actions"><button type="button" onClick={()=>attachmentOwner.cancelPairedUpload()}>取消上传</button></div>}
    {!answerEditing&&!uploading&&!retryAttachments.length&&(missingUploads||hasLegacyUploads||hasPendingUploads)&&<div className="composer-upload-actions">
      <span role="status">{hasLegacyUploads?'有上传属于先前请求，请移除后重新选择。':missingUploads?'有附件未能恢复，请移除后按需重新选择。':'有附件尚未确认，可继续编辑草稿。'}</span>
      <button type="button" disabled={uploading||blocked} onClick={()=>void discardUnconfirmed()}>{missingUploads||hasLegacyUploads?'移除未恢复的附件':'移除未确认的附件'}</button>
    </div>}
    <SkillDraftSources.Provider value={skillDraft}>
    <HomerComposerInput ref={skillAnchor} skillEditor={skillEditor} skillPopover={skillPopover} onSkillsChange={onSkillsChange} className="composer-input" aria-label={boundTask?'给事项发消息':'给荷马发消息'} placeholder={boundTask?'补充这项事项…':answerEditing?'回答上面的问题…':accountRequired?'请先连接账号':connected ? quotes.length ? "说说你对这段原文的要求…" : state.queueDispatch?.awaitingUser ? "发送消息，说明如何继续…" : "说说你想办的事…" : "连接恢复后继续发送，草稿会保留"} autoFocus={!boundTask} disabled={blocked} onFiles={(files,source)=>void(source==='drop'?selectAttachments(files):uploadFiles(files))} onPaste={answerEditing?event=>{if(event.clipboardData?.files.length){event.preventDefault();setDraftNotice('答复时不能添加附件，原普通草稿已保留。');}}:undefined}/>
    </SkillDraftSources.Provider>
    {!blocked&&!answerEditing&&state.features?.composerSkills&&state.history&&<ComposerSkillPicker
      key={state.history.readEpoch+':'+(state.composerSkillContext??'')} scope={{threadId:state.threadId,readEpoch:state.history.readEpoch}}
      anchor={skillAnchor} popover={skillPopover} editorRef={skillEditor} composing={composing} onResolving={onResolvingSkill}
      onFailure={()=>setDraftNotice('此 Skill 暂时无法选中，已保留输入文字。')}/>}
    <div className="composer-toolbar">
      {!answerEditing&&state.features?.draftUpload&&<><input ref={node=>{fileInput.current=node;if(node)node.oncancel=()=>pickerBusy(false);}} type="file" multiple hidden aria-label="选择附件" onChange={event=>{pickerBusy(false);void uploadFiles(Array.from(event.target.files??[]));}}/><button type="button" className="attach-button" aria-label="添加附件" title="添加附件" aria-busy={uploading||undefined} disabled={blocked||uploading||hasLegacyUploads||state.upgrade.phase!=='running'} onClick={()=>void selectAttachments()}><ComposerIcon name="paperclip"/></button></>}
      <div className="composer-actions">
      <button type={controlButton?'button':'submit'} className="send-button" aria-label={sendLabel} title={sendLabel} aria-busy={stopping||undefined} disabled={sendDisabled}
        onClick={controlButton?event=>{
          // A queued send can replace this button's action between clicks.
          if(pausing&&event.detail>1)return;
          void controlMain();
        }:undefined}>
        {stopping?<LoaderCircle size={18} className="composer-loading" aria-hidden/>:pausing?<Square size={13} fill="currentColor" aria-hidden/>:
          resuming?<Play size={16} fill="currentColor" aria-hidden/>:<ComposerIcon name="arrow"/>}
      </button>
    </div></div>
  </ComposerPrimitive.Root>
  </ComposerPrimitive.TriggerPopoverRoot>
  </div>;
}
function interactionTaskTitle({workTitle,taskId}:WebInteraction,openTask?:(id:string,trigger:HTMLElement)=>void){
  if(!workTitle||!taskId&&workTitle==='主对话')return null;
  return <div className="message-task-title">
    {taskId&&openTask?<button type="button" className="message-task-open" data-message-task={taskId}
      onClick={event=>openTask(taskId,event.currentTarget)}><ListTodoIcon size={15} aria-hidden/><span>{workTitle}</span></button>
      :<span className="message-task-open">{workTitle}</span>}
  </div>;
}
function InteractionCard({ item, threadId, readEpoch, messages, acceptedRequestIds, onError,onNotLive,verified,desktopDraft,onOpenTask,onReveal,onShowPreview,onSource,onSettled,onRecheckApproval,checkingApproval=false,structuredAnswers=true }: { verified:boolean; item: WebInteraction; threadId: string;readEpoch?:string; messages: WebState["messages"]; acceptedRequestIds:string[]; onError: (message: string) => void;onNotLive:(item:WebInteraction)=>void;desktopDraft?:DesktopComposerDrafts;onOpenTask?:(id:string,trigger:HTMLElement)=>void;onReveal?:(card:Element)=>void;onShowPreview?:(pageId:string)=>void;onSource?:(id:string)=>void;onSettled?:(item:WebInteraction,refused?:true)=>void;onRecheckApproval?:()=>void;checkingApproval?:boolean;structuredAnswers?:boolean }) {
  const key = "homer-interaction:" + threadId + ":" + item.id;
  const answerKey='answer:'+item.id;
  const composerApproval=!!onSettled;
  const free=item.kind==='question'&&(!item.questions?.length||item.questions.length===1&&item.questions[0]!.allowOther);
  const readInline=()=>desktopDraft?.read<InlineAnswerDraft>(answerKey)??storage.read<InlineAnswerDraft>(key+':draft');
  const legacyPending=()=>desktopDraft?.read<UnconfirmedInput[]>('pending')?.find(entry=>entry.input.interactionId===item.id)?.input;
  const readPending=():InteractionReply|undefined=>readInline()?.pending??storage.read<InteractionReply>(key+':pending')??(free?legacyPending():undefined);
  const [legacyInline]=useState(()=>{
    const legacy=interactionDraft(key),questionId=item.questions?.length===1?item.questions[0]?.id:undefined;
    return {text:legacy.text||(questionId?legacy.answers[questionId]??'':''),
      consume:legacy.text||questionId&&Object.keys(legacy.answers).every(id=>id===questionId)?legacy.consume:undefined};
  });
  const [inline,setInline]=useState(()=>{
    const draft=readInline();
    return {text:typeof draft?.text==='string'?draft.text:legacyInline.text,revision:draft?.revision??crypto.randomUUID()};
  });
  const composing=useRef(false);
  const writeInline=async(value:InlineAnswerDraft|undefined)=>{
    if(!desktopDraft)return storage.write(key+':draft',value);
    const saved=await desktopDraft.write(answerKey,value);
    if(saved&&value&&value.text===legacyInline.text)legacyInline.consume?.();
    return saved;
  };
  function updateInline(text:string){
    const draft={text,revision:crypto.randomUUID()};
    setInline(draft);
    void writeInline(draft).then(saved=>{if(!desktopDraft&&!saved&&responseOwner.current.live)onError('草稿保存失败，当前答复仅保留在此页面。');});
  }
  const [answers,setAnswers]=useState(()=>interactionDraft(key).answers);
  const [sending,setSending]=useState(false),[received,setReceived]=useState(false);
  const submission=useRef<InteractionReply|undefined>(undefined);
  const responseOwner=useRef({key,live:false,submitting:false,verified,acceptedRequestIds});
  useLayoutEffect(()=>{const owner={key,live:true,submitting:false,verified,acceptedRequestIds};responseOwner.current=owner;return()=>{owner.live=false;};},[key,readEpoch]);
  useLayoutEffect(()=>{responseOwner.current.verified=verified;responseOwner.current.acceptedRequestIds=acceptedRequestIds;},[verified,acceptedRequestIds]);
  const pending=readPending();
  const accepted=received||!composerApproval&&!!pending&&acceptedRequestIds.includes(pending.requestId),busy=sending||accepted;
  const [receiptCheck,setReceiptCheck]=useState(0);
  const [inactive,setInactive]=useState(false);
  useEffect(()=>{
    if(!composerApproval||!verified||sending||accepted||!pending||!readEpoch)return;
    const controller=new AbortController();
    const requestId=pending.requestId;
    void fetch('/api/history/receipts',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
      body:JSON.stringify({requestIds:[requestId],interactionId:item.id,threadId,readEpoch})}).then(async response=>{
      if(!response.ok)return;
      const receipt:QueueReceipts=await response.json();
      if(controller.signal.aborted||!receipt.acceptedRequestIds.includes(requestId)||readPending()?.requestId!==requestId)return;
      setReceived(true);
      onSettled?.(item);
    }).catch(()=>{});
    return ()=>controller.abort();
  },[composerApproval,verified,sending,accepted,pending?.requestId,readEpoch,threadId,item.id,receiptCheck]);
  function clearInlineReceipt(requestId:string){
    const draft=readInline();
    if(draft?.pending?.requestId===requestId&&draft.revision===inline.revision)
      void writeInline(undefined);
    if(storage.read<InteractionReply>(key+':pending')?.requestId===requestId)
      storage.write(key+':pending',undefined);
  }
  useEffect(()=>{
    if(free&&accepted&&pending){setReceived(true);clearInlineReceipt(pending.requestId);}
  },[key,free,accepted,pending?.requestId]);
  useEffect(()=>{
    if(accepted){if(!free)storage.write(key+':draft',undefined);try{const old=interactionDraft(key).legacy;if(Object.keys(old).every(id=>item.questions?.some(q=>q.id===id)))localStorage.removeItem(key+':questions');}catch{};return;}
    if(item.questions&&item.questions.length>1&&item.questions.some(q=>q.allowOther))storage.write(key+':draft',{answers});
  },[key,answers,accepted]);
  useEffect(()=>{
    if(composerApproval||!pending||accepted||!verified)return;
    const controller=new AbortController();
    void fetch('/api/history/receipts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestIds:[pending.requestId],threadId,readEpoch}),signal:controller.signal}).then(async response=>{
      if(!response.ok)return;const receipt=await response.json();if(!controller.signal.aborted&&receipt.acceptedRequestIds?.includes(pending.requestId))setReceived(true);
    }).catch(()=>{});return()=>controller.abort();
  },[pending?.requestId,accepted,verified,threadId,readEpoch,acceptedRequestIds]);
  async function respond(event?:FormEvent,decision="",questionAnswers?:ConversationInput['questionAnswers'],optionId?:string):Promise<void>{
    event?.preventDefault();const owner=responseOwner.current;
    if(!decision.trim()||accepted||!owner.verified||!owner.live||owner.submitting||checkingApproval)throw Error('当前问题暂不可提交，请核对连接和原请求。');
    const previous=readPending();
    if((item.kind==='question'||composerApproval)&&previous)throw Error('上次答复的送达情况尚未确认。');
    const input={
      ...prepareInteractionResponse(decision,item.id,previous?.optionId===optionId?previous:undefined,()=>crypto.randomUUID(),questionAnswers),
      ...(optionId?{optionId}:{}),
    };
    submission.current=input;
    const sameSubmission=()=>responseOwner.current.live&&responseOwner.current.key===key&&submission.current===input;
    owner.submitting=true;setSending(true);onError('');
    try{
      const replyDraft={...inline,...(optionId?{answers:{[item.id]:optionId}}:{}),pending:input};
      const saved=free?await writeInline(replyDraft):storage.write(key+':pending',input);
      if(!saved||!owner.live||!owner.verified){
        const draft=readInline();
        if(draft?.pending?.requestId===input.requestId)await writeInline(inline);
        else if(storage.read<InteractionReply>(key+':pending')?.requestId===input.requestId)storage.write(key+':pending',undefined);
        throw Error('interaction_response_not_sent');
      }
      await post('/api/interactions/'+item.id,input.optionId?{requestId:input.requestId,optionId:input.optionId}:{requestId:input.requestId,text:input.text,...(input.questionAnswers?{questionAnswers:input.questionAnswers}:{})});
      if(free)clearInlineReceipt(input.requestId);
      if(sameSubmission()){
        setReceived(true);
        onSettled?.(item);
      }
    }catch(error){
      if(!composerApproval&&(owner.live?owner:responseOwner.current).acceptedRequestIds.includes(input.requestId)){
        if(free)clearInlineReceipt(input.requestId);
        if(sameSubmission())setReceived(true);
        return;
      }
      const code=error instanceof Error?error.message:'web_request_failed';
      const refused=code==='interaction_response_not_sent'||isInteractionRefusal(code,composerApproval||item.kind==='question');
      const draft=readInline();
      if(refused&&free&&draft?.pending?.requestId===input.requestId){
        await writeInline({...inline,...(optionId?{answers:{[item.id]:optionId}}:{})});
      }
      const questionError=refused?'原问题未接收这次答复，选择已保留。':'暂时无法确认这次答复是否送达。';
      if((owner.live||item.kind==='question'||composerApproval)&&refused&&storage.read<ConversationInput>(key+':pending')?.requestId===input.requestId){
        // Record the recheck in the conversation before releasing the stored
        // submission lock. The card that sent the decision may have unmounted.
        if(composerApproval)onSettled?.(item,true);
        storage.write(key+':pending',undefined);
      }
      if(owner.live){owner.submitting=false;setSending(false);
        const inactive=['interaction_not_live','interaction_not_waiting_user','interaction_already_resolved'].includes(code);
        if(inactive&&composerApproval)setInactive(true);
        else if(inactive&&owner.verified)onNotLive(item);
        if(owner.verified&&code!=='interaction_not_live'&&(!composerApproval||refused))onError(item.kind==='authorization'
          ?composerApproval?'宿主未接收这次决定。重新核对原请求后可再次选择。':'答复尚未确认，输入已保留；可核对并重试原答复：'+code:questionError);
      }
      throw Error(item.kind==='question'?questionError:'暂时无法确认这次答复是否送达。');
    }finally{
      owner.submitting=false;
      if(sameSubmission()){submission.current=undefined;setSending(false);}
    }
  }
  const source=!composerApproval&&item.sourceRequestId?messages.find(message=>message.role==='user'&&message.requestId===item.sourceRequestId):undefined;
  const taskTitle=interactionTaskTitle(item,onOpenTask);
  if(item.kind==='authorization'){
    const approval:NonNullable<WebInteraction['approval']>=item.approval??{title:'需要你确认',scope:item.reason??'',details:item.question};
    const sourceId=source?.id??item.sourceMessageId;
    return <section className="interaction-approval">{taskTitle}<ApprovalCard
      id={'task-interaction-'+item.id} tabIndex={-1} state="request" title={approval.title}
      subtitle={approval.context&&<span className="approval-copy">{approval.context}</span>}
      description={<>
        {approval.explanation&&<span className="approval-copy"><strong>申请说明</strong> {approval.explanation}</span>}
        {item.reason&&item.approval&&!item.runId.startsWith('main-native:')&&<span className="approval-copy"><strong>请你决定的原因</strong> {item.reason}</span>}
        {approval.scope&&<span className="approval-copy"><strong>授权范围</strong> {approval.scope}</span>}
      </>}
      reviewDetails={<div className="approval-review">
        {approval.details&&<details onToggle={event=>{
          const card=event.currentTarget.closest('[data-slot="approval-card"]');
          if(event.currentTarget.open&&card)onReveal?.(card);
        }}>
          <summary>{approval.detailLabel??'查看操作详情'}</summary>
          <pre className="approval-review-text" tabIndex={0} aria-label="完整操作详情">{approval.details}</pre>
        </details>}
        {sourceId&&<a href={'#message-'+sourceId} onClick={onSource?event=>{event.preventDefault();onSource(sourceId);}:undefined}>查看原请求</a>}
        {approval.previewPageId&&onShowPreview&&<button type="button" onClick={()=>onShowPreview(approval.previewPageId!)}>查看原网页</button>}
      </div>}
      disabled={inactive||busy||!verified||checkingApproval||composerApproval&&!!pending} aria-busy={busy}
      statusLabel={!verified?'正在核对当前请求，暂不能提交。':checkingApproval?'需重新核对原请求，暂不能提交。':inactive?'原请求已处理或失效。':accepted?'决定已送达，等待处理；尚未确认执行结果。':sending?'决定已提交，等待确认。':pending?(composerApproval?'上次决定的接收情况尚未确认。':'上次决定尚未确认；重试相同决定会沿用原请求标识。'):undefined}
      allowOnceLabel="允许本次操作" denyLabel="拒绝本次操作"
      alwaysAllowLabel="记住此站点"
      onAlwaysAllow={approval.rememberLocation?()=>{void respond(undefined,'记住此站点').catch(()=>{});}:undefined}
      onAllowOnce={approval.canApprove===false?undefined:()=>{void respond(undefined,'允许本次操作').catch(()=>{});}}
      onDeny={()=>{void respond(undefined,'拒绝本次操作').catch(()=>{});}}/>
      {checkingApproval&&verified&&<button type="button" className="approval-receipt-check" onClick={onRecheckApproval}>核对原请求</button>}
      {composerApproval&&pending&&!busy&&verified&&<button type="button" className="approval-receipt-check" onClick={()=>setReceiptCheck(value=>value+1)}>核对原决定</button>}
    </section>;
  }
  const questions=item.questions,closed=!!questions?.length&&questions.every(q=>q.options.length&&!q.allowOther);
  let receiptAnswers=accepted?pending?.questionAnswers:undefined;
  if(accepted&&closed&&pending&&!receiptAnswers)try{
    // Older services accept exact native JSON in text. Decode only that schema,
    // never the old prose summary or an unrelated conversation message.
    const value=JSON.parse(pending.text);
    if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===questions!.length&&questions!.every(q=>Array.isArray(value[q.id])&&value[q.id].length&&value[q.id].every((label:unknown)=>q.options.some(o=>o.label===label))))receiptAnswers=value;
  }catch{}
  const complete=(values:Record<string,string>)=>{
    let input;try{input=questionReply(questions!,values,structuredAnswers);}catch{throw Error('请完整填写当前问题，答复合计不能超过 16000 字符。');}
    if(closed)storage.write(key+':draft',{answers:values});
    return respond(undefined,input.text,input.questionAnswers);
  };
  const legacy=interactionDraft(key).legacy,unmapped=Object.entries(legacy).filter(([id])=>!questions?.some(q=>q.id===id));
  const single=questions?.[0],optionalChoices=free&&!item.options?single?.options:undefined;
  const choiceSteps=item.options?[{id:item.id,question:item.question,options:item.options}]
    :optionalChoices?.length?[{id:single!.id,question:single!.question,options:optionalChoices.map(option=>({...option,id:option.label}))}]:undefined;
  const canReply=verified&&!busy&&!pending;
  async function submitInline(){
    if(!canReply||composing.current||!inline.text.trim())return;
    let reply:{text:string;questionAnswers?:ConversationInput['questionAnswers']};
    try{
      reply=single?questionReply(questions!,{[single.id]:inline.text},structuredAnswers):{text:inline.text};
      if(reply.text.length>16000)throw Error('invalid_message');
    }catch{onError('答复不符合当前问题，请核对后发送。');return;}
    await respond(undefined,reply.text,reply.questionAnswers).catch(()=>{});

  }
  const inlineField=free&&!accepted&&<div className="interaction-answer-field">
    <textarea aria-label="填写答复" placeholder="填写答复" rows={1} maxLength={16000}
      value={inline.text} disabled={!canReply} onChange={event=>updateInline(event.currentTarget.value)}
      onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
      onKeyDown={event=>{
        if(event.key!=='Enter'||event.shiftKey||event.nativeEvent.isComposing||event.nativeEvent.keyCode===229||composing.current)return;
        event.preventDefault();void submitInline();
      }}/>
    {!!inline.text.trim()&&<button type="button" disabled={!canReply} onClick={()=>void submitInline()}>完成</button>}
  </div>;
  return <section className="interaction-question interaction-question-card" id={'task-interaction-'+item.id} tabIndex={-1} aria-busy={sending}>
    {taskTitle}
    {item.reason&&item.reason!=='答复交给荷马继续处理，不授予操作权限。'&&<p>{item.reason}</p>}
    {unmapped.length>0&&<details><summary>旧版未提交内容已保留</summary>{unmapped.map(([id,value])=><p key={id}>{value}</p>)}</details>}
    {choiceSteps&&<fieldset className="interaction-controls interaction-single" disabled={!canReply}>
      <QuestionFlow steps={choiceSteps} footer={inlineField} defaultValue={answers[item.id]?{[item.id]:[answers[item.id]]}:undefined} onComplete={values=>{
        const selected=values[choiceSteps[0]!.id]?.[0];
        if(!selected)throw Error('当前选项不可用。');
        if(!item.options)return complete({[single!.id]:selected});
        const option=item.options.find(option=>option.id===selected);
        if(!option)throw Error('当前选项不可用。');
        setAnswers({[item.id]:option.id});
        if(desktopDraft)storage.write(key+':draft',{answers:{[item.id]:option.id}});
        return respond(undefined,option.label+'\n'+option.description,undefined,option.id);
      }}/>
    </fieldset>}
    {free&&!choiceSteps&&!accepted&&<div className="interaction-question-paper"><p>{single?.question??item.question}</p>{inlineField}</div>}
    {free&&desktopDraft&&<DraftStorageNotice key={answerKey} store={desktopDraft} draftKey={answerKey}/>}
    {free&&accepted&&<p role="status">答复已接收，待荷马处理。</p>}
    {pending&&!accepted&&!sending&&<p role="status">上次答复尚未确认，请核对原请求。</p>}
    {!free&&<fieldset className={questions!.length===1?"interaction-controls interaction-single":"interaction-controls"} disabled={!verified||sending||!!pending&&!accepted}>
      {closed?<QuestionFlow steps={questions!.map(q=>({id:q.id,question:q.question,options:q.options.map(o=>({...o,id:o.label}))}))}
        defaultValue={Object.fromEntries(Object.entries(answers).map(([id,value])=>[id,[value]]))}
        choice={receiptAnswers}
        onComplete={accepted?undefined:values=>complete(Object.fromEntries(Object.entries(values).map(([id,list])=>[id,list[0]??''])))}/>
      :<ElicitationForm server="荷马" message={'请补充本轮所需的信息。'+questions!.flatMap(q=>q.options.filter(o=>o.description||q.allowOther).map(o=>'\n'+q.question+'：'+o.label+(o.description?'，'+o.description:''))).join('')}
        fields={questions!.map(q=>({name:q.id,label:q.question,value:answers[q.id]??'',kind:q.allowOther?'text':'choice',options:q.options.map(o=>o.label),required:true}))}
        state={accepted?'accepted':'request'} submitDisabled={!verified} onFieldChange={(id,value)=>setAnswers(old=>({...old,[id]:value}))}
        onAccept={()=>{void complete(answers).catch(error=>onError(error.message));}}/>}
    </fieldset>}
    {!verified&&<p role="status">正在核对原问题，暂不能提交。</p>}
    {!free&&accepted&&<p role="status">本轮输入已接收，荷马继续处理。</p>}
  </section>;
}
function readerContentSignature(message:WebState['messages'][number]){
  if(message.id.startsWith('input-outcome:')||message.process&&message.process.sourceKind!=='user'||!isVisibleConversationMessage(message))return '';
  let hash=2166136261,length=0;const add=(text:string)=>{length+=text.length;for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);hash=Math.imul(hash^0,16777619);};
  const parts=message.finalAnswers;
  if(parts)for(const part of parts){if(part.text.trim()){add(part.id);add(part.text);}}else add(message.text);
  for(const asset of message.media??[])add(asset.assetId+':'+asset.revision);
  return length?length+':'+(hash>>>0):'';
}
// The runtime and the provider store commit separately. A prepend can expose
// a new runtime index before the provider has that index; wait for its ID.
function runtimeConversationMessage(message:WebState['messages'][number],notes?:WebState['inactiveInteractions'],claimPosition?:PositionClaim,preview?:string):ThreadMessageLike{
 const projected=projectProcessMessage(preview?{...message,text:preview}:message);
 return {
    id: message.id, role: message.role, content: projected.content, createdAt: new Date(message.createdAt),
    metadata: { custom: { original:message,claimPosition,activityPresentation:projected.presentation,liveAnswer:!!preview,inactiveInteractions:notes,sourceLabel:message.sourceLabel,sourceMessageId:message.sourceMessageId,quote: message.quote, quotes: message.quotes,resourceReference:message.resourceReference,resourceReferences:message.resourceReferences,media:message.media,messageId:message.id,inputState:message.inputState,queued:!isVisibleConversationMessage(message) } },
    ...(message.role === "assistant" ? { status: message.status === "running" ? { type: "running" as const } : message.status === "completed" ? { type: "complete" as const, reason: "stop" as const } : { type: "incomplete" as const, reason: message.process?.status === "unknown" ? "other" as const : message.status === "interrupted" ? "cancelled" as const : "error" as const } } : {}),
 };}

function useMessageOrigin(view:React.RefObject<HTMLDivElement|null>,original:TaskReaderProps['original']){
 const [status,setStatus]=useState<{text:string;pendingId?:string}>();
 const attempt=useRef<{id:string;pending:boolean}>(null);
 function open(id:string,quote?:MessageQuote){
  if(!view.current||!quote&&attempt.current?.pending&&attempt.current.id===id)return;
  const current={id,pending:true};
  attempt.current=current;
  setStatus(undefined);
  const request=original(id,view.current,()=>{
   if(attempt.current===current)setStatus({text:'暂时无法在主对话查看这条消息。'});
  },quote);
  if(!request){current.pending=false;return;}
  setStatus({text:'正在查找原消息…',pendingId:id});
  void request.finally(()=>{
   current.pending=false;
   if(attempt.current===current)setStatus(value=>value?.pendingId?undefined:value);
  });
 }
 return {status,actions:{open,pendingId:status?.pendingId}};
}

type FavoriteScrollPosition='bottom'|{row:HTMLElement;offset:number};

function FavoriteReader({original,openFile,openLink}:{original:TaskReaderProps['original'];openFile:TaskReaderProps['openFile'];openLink:TaskReaderProps['openLink']}){
 const {page,error,busy,connected,notice,load}=useFavoritePage();
 const view=useRef<HTMLDivElement>(null),origin=useMessageOrigin(view,original);
 const pendingScroll=useRef<FavoriteScrollPosition|null>('bottom');
 const scrollAnchor=useRef<{position:FavoriteScrollPosition;scrollTop:number}|null>(null);
 const placeScroll=useCallback((viewport:HTMLDivElement,position:FavoriteScrollPosition)=>{
  if(position==='bottom')viewport.scrollTop=viewport.scrollHeight;
  else if(viewport.contains(position.row))
   viewport.scrollTop+=position.row.getBoundingClientRect().top-viewport.getBoundingClientRect().top-position.offset;
  else{scrollAnchor.current=null;return;}
  scrollAnchor.current={position,scrollTop:viewport.scrollTop};
 },[]);
 const loaded=!!page;
 useLayoutEffect(()=>{
  if(!loaded){
   pendingScroll.current='bottom';
   scrollAnchor.current=null;
   return;
  }
  const viewport=view.current,content=viewport?.querySelector('.messages');
  if(!viewport||!content)return;
  const observer=new ResizeObserver(()=>{
   const anchor=scrollAnchor.current;
   if(!anchor)return;
   // Keep the last placement through late layout changes until the reader scrolls.
   const previous=Math.min(anchor.scrollTop,viewport.scrollHeight-viewport.clientHeight);
   if(Math.abs(viewport.scrollTop-previous)>1)scrollAnchor.current=null;
   else placeScroll(viewport,anchor.position);
  });
  observer.observe(content);
  observer.observe(viewport);
  return ()=>observer.disconnect();
 },[loaded,placeScroll]);
 const restoreScroll=useCallback(()=>{
  const viewport=view.current,position=pendingScroll.current;
  if(!viewport||!position)return;
  pendingScroll.current=null;
  placeScroll(viewport,position);
 },[placeScroll]);
 function loadEarlier(){
  const before=page?.before;
  if(!before)return;
  void load({before},()=>{
   const viewport=view.current,row=viewport?.querySelector<HTMLElement>('[data-conversation-message],.favorite-revoked');
   if(!viewport||!row)return;
   scrollAnchor.current=null;
   pendingScroll.current={row,offset:row.getBoundingClientRect().top-viewport.getBoundingClientRect().top};
   if(document.activeElement?.matches('.favorite-more')&&viewport.contains(document.activeElement))viewport.focus({preventScroll:true});
  });
 }
 const messages=useMemo(()=>page?.items.flatMap(item=>item.message?[item.message]:[])??[],[page]);
 const messageMap=useMemo(()=>new Map(messages.map(message=>[message.id,message])),[messages]);
 const status=useMemo(()=>Object.fromEntries(messages.map(message=>[message.id,true])),[messages]);
 const rows=useMemo(()=>messages.map(message=>runtimeConversationMessage(message)),[messages]);
 const browser=useContext(BrowserPreviewContext),resources=page?.artifacts??[];
 const runtime=useExternalStoreRuntime({messages:rows,convertMessage:useCallback((message:ThreadMessageLike)=>message,[]),onNew:async()=>{}});
 return <AssistantRuntimeProvider runtime={runtime}><MessageIdPrefixContext.Provider value="favorite-message-">
  <QuoteNavigationContext.Provider value={quote=>origin.actions.open(quote.messageId,quote)}>
  <ProcessMessagesContext.Provider value={messageMap}><ArtifactsContext.Provider value={{files:resources,open:openFile}}>
   <BrowserPreviewContext.Provider value={{...browser,openLink:(href,trigger)=>openLink(href,trigger,resources)}}>
   <FavoriteStatusContext.Provider value={{values:status,verified:true}}><TaskMessageOriginContext.Provider value={origin.actions}>
    <div className="thread-viewport favorite-history" ref={view} tabIndex={0} role="region" aria-label="收藏消息"
     onClick={event=>{
      const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#message-"]');
      if(link){event.preventDefault();origin.actions.open(decodeURIComponent(link.hash.slice(9)));}
     }}>
     {(origin.status||notice)&&<p className="task-history-notice task-origin-status" role="status">{origin.status?.text??notice}</p>}
     {!connected?<p className="favorite-history-note" role="status">连接后重新核对收藏。</p>:<>
      {error&&<p className="favorite-history-note" role="status">收藏未能读取。 <button type="button" onClick={()=>page?.before?loadEarlier():void load(page?.after?{after:page.after}:undefined)}>重试</button></p>}
      {busy&&!page&&<p className="favorite-history-note" role="status">正在读取收藏…</p>}
      {page&&!page.items.length&&!page.before&&!page.after&&<p className="favorite-history-note">暂无收藏消息。</p>}
      {page?.before&&!error&&<button type="button" className="favorite-more" disabled={busy} onClick={loadEarlier}>加载更早的收藏</button>}
      {page&&<div className="messages"><MessageTimestamps messages={messages}><FavoriteRows items={page.items} onRows={restoreScroll}/></MessageTimestamps></div>}
      {page?.after&&!error&&<button type="button" className="favorite-more" disabled={busy} onClick={()=>void load({after:page.after!})}>加载更多收藏</button>}
     </>}
    </div>
   </TaskMessageOriginContext.Provider></FavoriteStatusContext.Provider>
   </BrowserPreviewContext.Provider>
  </ArtifactsContext.Provider></ProcessMessagesContext.Provider></QuoteNavigationContext.Provider>
 </MessageIdPrefixContext.Provider></AssistantRuntimeProvider>;
}

function FavoriteRows({items,onRows}:{items:import('../src/web-contract').FavoritePage['items'];onRows:()=>void}){
 const messages=useAuiState(state=>state.thread.messages);
 const indices=new Map(messages.map((message,index)=>[message.id,index]));
 // The assistant runtime publishes new row indices after the page commit.
 useLayoutEffect(()=>{
  if(messages.length===items.filter(item=>item.message).length&&items.every(item=>!item.message||indices.has(item.messageId)))onRows();
 },[items,messages,onRows]);
 return items.map(({messageId,message})=>{
  if(!message)return <div className="favorite-revoked" key={messageId}>原消息已撤回<FavoriteBookmark messageId={messageId}/></div>;
  const index=indices.get(messageId);
  if(index===undefined)return null;
  return <div key={messageId}><ThreadPrimitive.MessageByIndex index={index} components={{UserMessage,AssistantMessage}}/></div>;
 });
}

type TaskReaderProps={
  page:Pick<import('../src/web-history-pages').HistoryPage,'messages'|'artifacts'>;view:React.RefObject<HTMLDivElement|null>;
  locate:(id:string,quote?:MessageQuote)=>void; original:(id:string,source:HTMLElement,onUnavailable:()=>void,quote?:MessageQuote)=>Promise<void>|void;task:OverviewTask;
  state:WebState;connected:boolean;onApproval:(id:string)=>void;onSend:(input:ConversationInput)=>Promise<void>;submitScoped:SubmitScoped;taskUploads:TaskUploads;
  desktopDraft?:DesktopComposerDrafts;draftReadFailed?:boolean;scopeReceipts:ReadonlyMap<string,ScopedReceipt>;refresh:()=>void;onScroll:()=>void;onRows:()=>void;
  openFile:(file:CanvasArtifact,trigger?:HTMLElement,focus?:{key:string;id:string})=>void;
  openLink:(link:string,trigger:HTMLAnchorElement,resources:WebArtifact[])=>boolean;
};
function TaskReader({page,view,locate,original,task,state,connected,onApproval,onSend,submitScoped,taskUploads,desktopDraft,draftReadFailed,scopeReceipts,refresh,onScroll,onRows,openFile,openLink}:TaskReaderProps){
 const context=useRef<()=>DraftContext>(()=>({threadId:'',requestId:'',enabled:false,notice:()=>{}}));
 const attachmentOwner=useMemo(()=>createHomerAttachmentAdapter(()=>context.current()),[]);
 const annotationDraft=useMemo(()=>createAnnotationDraft(),[]);
 const focus=useRef<((atEnd?:boolean)=>void)|null>(null);
 const composer=useRef<PreviewComposer|null>(null);
 const origin=useMessageOrigin(view,original);
 const browser=useContext(BrowserPreviewContext);
 const resources=page.artifacts??[];
 const pendingApproval=state.pendingApprovals?.items.find(item=>item.taskId===task.id);
 const messageMap=useMemo(()=>new Map(page.messages.map(m=>[m.id,m])),[page.messages]);
 const messages=useMemo(()=>page.messages.map(message=>runtimeConversationMessage(message)),[page.messages]);
 const runtime=useExternalStoreRuntime({messages,convertMessage:useCallback((message:ThreadMessageLike)=>message,[]),
  adapters:{attachments:attachmentOwner},isSendDisabled:!canAcceptInput(connected,state.upgrade), onNew:async()=>{}});
 const localPreview={...browser,openLink:(href:string,trigger:HTMLAnchorElement)=>openLink(href,trigger,resources),openReference:browser.openReference};
 return <AssistantRuntimeProvider runtime={runtime}><ComposerInputFocusContext.Provider value={focus}>
  <MessageIdPrefixContext.Provider value="task-message-"><QuoteNavigationContext.Provider value={quote=>locate(quote.messageId,quote.whole===true?undefined:quote)}>
  <ProcessMessagesContext.Provider value={messageMap}><ArtifactsContext.Provider value={{files:resources,open:openFile}}>
  <BrowserPreviewContext.Provider value={localPreview}><PreviewActionsContext.Provider value={{
   canQuote:()=>composer.current?.canQuote()??false,openQuote:(snapshot,trigger)=>composer.current?.openQuote(snapshot,trigger)??false,
   quoteNotice:message=>composer.current?.quoteNotice(message),appendQuote:quote=>composer.current?.appendQuote(quote)}}>
   {origin.status&&<p className="task-history-notice task-origin-status" role="status">{origin.status.text}</p>}
   <div className="thread-viewport" ref={view} tabIndex={0} role="region" aria-label="事项消息" onScroll={onScroll}
    onClick={event=>{const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#message-"]');if(link){event.preventDefault();locate(decodeURIComponent(link.hash.slice(9)));}}}>
    <div className="messages"><MessageTimestamps messages={page.messages}>
     <FavoriteMessageScope messages={page.messages}><TaskMessageOriginContext.Provider value={origin.actions}><TaskMessageRows onRows={onRows}/></TaskMessageOriginContext.Provider></FavoriteMessageScope>
    </MessageTimestamps></div>
   </div>
   <MainComposer state={state} connected={connected} onSend={onSend} desktopDraft={desktopDraft} draftReadFailed={draftReadFailed}
    approvalContent={pendingApproval&&<button type="button" className="task-approval-link" disabled={!connected} onClick={()=>onApproval(pendingApproval.id)}>查看待审批</button>}
    boundTask={{taskId:task.id,version:task.headVersion,title:taskName(task).text}} scopeReceipts={scopeReceipts} submitScoped={submitScoped} taskUploads={taskUploads} onTaskStale={refresh}
    composerRuntime={runtime.thread.composer} attachmentOwner={attachmentOwner} annotationDraft={annotationDraft}
    bindAttachments={read=>{context.current=read;}} bindPreview={value=>{composer.current=value;}} bindFeedback={()=>{}} onAnswerTarget={()=>{}} interactionsVerified={false} splitPreview/>
   <HomerSelectionToolbar viewport={view}/>
  </PreviewActionsContext.Provider></BrowserPreviewContext.Provider></ArtifactsContext.Provider></ProcessMessagesContext.Provider>
  </QuoteNavigationContext.Provider></MessageIdPrefixContext.Provider></ComposerInputFocusContext.Provider></AssistantRuntimeProvider>;
}
function TaskMessageRows({onRows}:{onRows:()=>void}){
 const rows=useAuiState(state=>state.thread.messages),messages=useContext(ProcessMessagesContext);
 const shown=rows.flatMap((row,index)=>messages.has(row.id)?[{id:row.id,index}]:[]);
 useLayoutEffect(()=>{if(shown.length===messages.size)onRows();},[rows,messages,onRows]);
 return shown.map(({id,index})=><div key={id}>
  <ThreadPrimitive.MessageByIndex index={index} components={{UserMessage,AssistantMessage}}/>
 </div>);
}
function VirtualMessage({id,index,measure}:{id:string;index:number;measure:(element:HTMLDivElement|null)=>void}){
  const ready=useAuiState(state=>state.thread.messages[index]?.id===id);
  useLayoutEffect(()=>{if(ready){const row=document.getElementById('message-'+id)?.parentElement;if(row)measure(row as HTMLDivElement);}},[ready,id,index,measure]);
  return ready?<ThreadPrimitive.MessageByIndex index={index} components={{UserMessage,AssistantMessage}}/>:null;
}

type OpenPreviewTab=PreviewTab&{trigger?:HTMLElement;returnTo?:string;returnMessageId?:string};

function placePreviewTab(tabs:OpenPreviewTab[],tab:OpenPreviewTab,fromHome=false){
  if(tabs.some(item=>item.id===tab.id))return fromHome?tabs.filter(item=>item.id!==previewHomeTab.id):tabs;
  if(fromHome&&tabs.some(item=>item.id===previewHomeTab.id))return tabs.map(item=>item.id===previewHomeTab.id?tab:item);
  return [...tabs,tab];
}

function HomerApp() {
  const overlay=(navigator as Navigator&{windowControlsOverlay?:EventTarget&{visible:boolean}}).windowControlsOverlay;
  const [nativeTitlebar,setNativeTitlebar]=useState(()=>overlay?.visible===true);
  useEffect(()=>{
    if(!overlay||nativeTitlebar)return;
    // Detect a late first geometry, then latch capability through fullscreen.
    const detect=()=>{if(overlay.visible){overlay.removeEventListener('geometrychange',detect);setNativeTitlebar(true);}};
    overlay.addEventListener('geometrychange',detect);detect();
    return()=>overlay.removeEventListener('geometrychange',detect);
  },[overlay,nativeTitlebar]);
  const attachmentContext=useRef<()=>DraftContext>(()=>({threadId:'',requestId:'',enabled:false,notice:()=>{}}));
  const attachmentOwner=useMemo(()=>createHomerAttachmentAdapter(()=>attachmentContext.current()),[]);
  const [editDraft,setEditDraft]=useState<{text:string;id:string;source?:'welcome'}>();
  const [answerTarget,setAnswerTarget]=useState<WebInteraction&{historyThreadId:string}>();
  const [composerBusy,setComposerBusy]=useState(false);
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [captureShortcutRecording,setCaptureShortcutRecording]=useState(false);
  const feedbackDraft=useRef<StartFeedback|null>(null);
  const startFeedback:StartFeedback=close=>feedbackDraft.current?feedbackDraft.current(close):'暂时无法输入，请稍后重试。';
  const [invalidCustom,setInvalidCustom]=useState<number>(),[deferredCustom,setDeferredCustom]=useState<number>();
  const accountSettings=useRef<{openAccount:(editCustom?:boolean)=>void;openMobile:(id:string)=>void;close:()=>void}>(null);
  const [canvasOpen,setCanvasOpen]=useState(false);
  const hostStateFrame=useRef(0);
  const [statusContainer,setStatusContainer]=useState<HTMLDivElement|null>(null);
  const canvasTrigger=useRef<HTMLElement|null>(null);
  const previewComposer=useRef<PreviewComposer|null>(null);
  const scopedSend=useRef<SubmitScoped|null>(null);
  const transfers=useRef(new Map<string,TaskUpload>());
  const [transferRevision,setTransferRevision]=useState(0);
  const uploads:TaskUploads={active:transfers.current,revision:transferRevision,notify:()=>setTransferRevision(value=>value+1)};
  const [scopeReceipts,setScopeReceipts]=useState<ReadonlyMap<string,ScopedReceipt>>(()=>new Map());
  const taskViews=useRef(new Map<string,TaskConversationWindow>());
  const [previewLayout,setPreviewLayout]=useState<HTMLDivElement|null>(null);
  const [narrowPreview,setNarrowPreview]=useState(()=>window.innerWidth<700);
  const [statusPinned,setStatusPinned]=useState(false);
  const [compactStatus,setCompactStatus]=useState(false);
  const desktopSplit=canvasOpen&&!narrowPreview&&!mobileView;
  const statusBoundary=statusContainer?.closest('.preview-main-panel');
  const statusWide=!narrowPreview&&(!desktopSplit||!compactStatus);
  const splitNativePreview=!!window.homerBrowserPreview&&canvasOpen&&!narrowPreview;
  const [state, setState] = useState<WebState>(empty);
  const draftBridge=mobileView?undefined:window.homerMainDraft;
  const draftScope=useMemo(()=>({threadId:state.threadId}),[state.threadId]);
  const [loadedDraft,setLoadedDraft]=useState<{scope:typeof draftScope;store?:DesktopComposerDrafts}>();
  const draftReady=!draftBridge||loadedDraft?.scope===draftScope;
  const desktopDraft=draftReady?loadedDraft?.store:undefined;
  const draftReadFailed=!!draftBridge&&draftReady&&!desktopDraft;
  useEffect(()=>{
    if(!draftBridge||!draftScope.threadId)return;
    let alive=true;
    void openDesktopComposerDrafts(draftBridge,draftScope.threadId).then(store=>{
      if(alive)setLoadedDraft({scope:draftScope,store});
    },()=>{
      if(alive)setLoadedDraft({scope:draftScope});
    });
    return ()=>{alive=false;};
  },[draftBridge,draftScope]);

  const statusDocked=statusWide&&statusPinned&&!!state.features?.taskOverview;
  const [scheduleSelection,setScheduleSelection]=useState<{id:string;readEpoch:string}>();
  const scheduleTrigger=useRef<HTMLElement|null>(null);
  const openScheduleDetail=(id:string,trigger:HTMLElement)=>{
    if(!state.history)return;
    scheduleTrigger.current=trigger;
    setScheduleSelection({id,readEpoch:state.history.readEpoch});
  };
  const browser=useBrowserPages(state.threadId);
  const closingPages=useRef(new Set<string>());
  const [previewTabs,setPreviewTabs]=useState<{threadId:string;tabs:OpenPreviewTab[];activeId:string|null}>({threadId:state.threadId,tabs:[],activeId:null});
  if(previewTabs.threadId!==state.threadId){
    setPreviewTabs({threadId:state.threadId,tabs:[],activeId:null});setScopeReceipts(new Map());taskViews.current.clear();transfers.current.clear();setCanvasOpen(false);canvasTrigger.current=null;
  }
  const previewCount=previewTabs.threadId===state.threadId?previewTabs.tabs.filter(tab=>tab.id!==previewHomeTab.id).length:0;
  const activePreviewTab=previewTabs.threadId===state.threadId?previewTabs.tabs.find(tab=>tab.id===previewTabs.activeId)??null:null;
  useEffect(()=>{
    if(!window.homerBrowserPreview)return;
    // The native list can drop a page before its close promise settles.
    const pending=new Set(closingPages.current);
    setPreviewTabs(old=>{
      if(old.threadId!==state.threadId)return old;
      const files=old.tabs.filter(tab=>!('kind'in tab)||tab.kind!=='browser');
      const pages=browser.pages.filter(p=>p.resource||!files.some(tab=>!('kind'in tab)&&!tab.resource&&p.source.kind==='attachment'&&tab.assetId===p.source.assetId&&tab.revision===p.source.revision));
      const byId=new Map(pages.map(page=>[page.id,page]));
      const tabs=old.tabs.flatMap((tab):OpenPreviewTab[]=>{
        if(!('kind'in tab)||tab.kind!=='browser')return [tab];
        const page=byId.get(tab.id);if(!page)return pending.has(tab.id)?[tab]:[];
        byId.delete(tab.id);
        return [{...tab,title:page.title,page}];
      });
      for(const page of byId.values())tabs.push({kind:'browser',id:page.id,title:page.title,page});
      const activeId=old.activeId===null||tabs.some(tab=>tab.id===old.activeId)?old.activeId:tabs[0]?.id??null;
      const signature=(items:typeof tabs,selected:string|null)=>JSON.stringify([items.map(tab=>({...tab,trigger:undefined})),selected]);
      return signature(tabs,activeId)===signature(old.tabs,old.activeId)?old:{...old,tabs,activeId};
    });
  },[browser.pages,state.threadId]);
  const activeBrowser=activePreviewTab&&'kind'in activePreviewTab&&activePreviewTab.kind==='browser'?activePreviewTab.page:undefined;
  const canvasArtifact=activePreviewTab&&!('kind' in activePreviewTab)?activePreviewTab:activeBrowser?.source.kind==='attachment'?{...activeBrowser.source,id:JSON.stringify([activeBrowser.source.messageId,activeBrowser.source.assetId,activeBrowser.source.revision])}:null;
  const annotationDraft=useMemo(()=>createAnnotationDraft(),[state.threadId]);
  type PreviewFocus={key:string;id:string;history?:PreviewRequest}|{heading:string};
  const [previewFocus,setAnnotationFocus]=useState<(PreviewFocus&{nonce:string})>();
  const focusEditor=useMemo<{current:((atEnd?:boolean)=>void)|null}>(()=>({current:null}),[state.threadId]);
  const imagePreviewControl=useRef<ImagePreviewControl|null>(null);
  const canLeaveImage=()=>imagePreviewControl.current?.canLeave()??true;
  const captureImageDraft=()=>previewComposer.current?.annotationDraftScope()??(()=>false);
  const previewScope=useRef({key:'',generation:0});
  function updatePreviewScope(open:boolean,id:string|null){
    const key=JSON.stringify([state.threadId,open,id]);
    if(previewScope.current.key!==key)previewScope.current={key,generation:previewScope.current.generation+1};
  }
  updatePreviewScope(canvasOpen,activePreviewTab?.id??null);
  const {generation:previewGeneration,key:previewKey}=previewScope.current;
  const isCurrentPreview=()=>previewGeneration===previewScope.current.generation;
  useEffect(()=>{
    const bridge=window.homerBrowserPreview;
    return bridge?.onShow((page,origin)=>{
      if(page.threadId!==state.threadId)return;
      if(!origin){showBrowser(page);return;}
      if(canvasOpen&&previewKey===previewScope.current.key&&activeBrowser?.id===origin.pageId){
        const current=claimPreviewOpen();if(!current)return;
        void bridge.list(page.threadId).then(pages=>{
          const child=pages.find(item=>item.id===page.id);
          if(current()&&child&&pages.some(source=>source.id===origin.pageId&&source.document===origin.document&&source.control==='user'))showBrowser(child);
        }).catch(()=>{});
      }
    });
  },[state.threadId,previewTabs,canvasOpen]);
  useEffect(()=>window.homerBrowserPreview?.onLink?.(({page,href})=>{
    if(canvasOpen&&page.threadId===state.threadId&&activeBrowser?.id===page.id)
      openDocumentLink(page.source,href,async()=> (await window.homerBrowserPreview?.list(page.threadId))?.some(item=>item.id===page.id&&item.document===page.document&&item.control==='user')===true,page);
  }),[state.threadId,previewTabs,canvasOpen]);
  const previewFocusGesture=useRef(0);
  useEffect(()=>{
    if(mobileView)return;
    const changed=(event:Event)=>{if(!(event instanceof KeyboardEvent&&event.repeat))previewFocusGesture.current++;};
    document.addEventListener('pointerdown',changed,true);
    document.addEventListener('keydown',changed,true);
    document.addEventListener('wheel',changed,{capture:true,passive:true});
    const off=window.homerBrowserPreview?.onNativePointer?.(()=>{previewFocusGesture.current++;});
    return ()=>{
      document.removeEventListener('pointerdown',changed,true);
      document.removeEventListener('keydown',changed,true);
      document.removeEventListener('wheel',changed,true);
      off?.();
    };
  },[]);
  function previewSaveHandoff(draftIsCurrent:()=>boolean,focus:()=>void,returnTo?:string):PreviewSaveHandoff|undefined{
    if(mobileView)return;
    const generation=previewScope.current.generation,gesture=previewFocusGesture.current;
    const startingFocus=document.activeElement;
    const current=()=>{
      const active=document.activeElement;
      return generation===previewScope.current.generation&&gesture===previewFocusGesture.current&&draftIsCurrent()
        &&(active===startingFocus||active===document.body||!!active?.closest('#canvas-panel'))
        &&![...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].some(dialog=>!dialog.closest('#canvas-panel')&&dialog.getClientRects().length>0);
    };
    return {current,focus:()=>requestAnimationFrame(()=>{
      if(!document.hasFocus()||!current()||document.activeElement?.matches('.office-preview iframe'))return;
      if(returnTo&&activePreviewTab)flushSync(()=>{void closeArtifact(activePreviewTab.id);});
      else if(document.querySelector('#canvas-panel[aria-modal="true"]')){
        canvasTrigger.current=null;
        flushSync(closeCanvas);
      }
      focus();
    })};
  }
  const addPreviewReference:SavePreviewReference=async(reference,file,isCurrent=()=>true,htmlNotes,capture,preview)=>{
    const composer=previewComposer.current;
    if(!composer)throw Error('输入框尚未就绪，请重试。');
    const generation=previewScope.current.generation;
    const handoff=previewSaveHandoff(composer.annotationFocusScope(),()=>focusEditor.current?.());
    const saved=await composer.add(reference,file,()=>generation===previewScope.current.generation&&isCurrent(),htmlNotes,capture,preview);
    return saved?handoff:undefined;
  };
  const latestElicitations=useRef<WebState['elicitationInteractions']>(undefined);
  const [elicitationReceipt,setElicitationReceipt]=useState<{id:string;text:string}>();
  const nativeElicitationReceipt=!elicitationReceipt||elicitationReceipt.id===state.elicitationReceipt?.id?state.elicitationReceipt:undefined;
  const activePages=useRef({queue:new ActiveReadPage<NonNullable<WebState['queue']>[number]>(),interactions:new ActiveReadPage<WebInteraction>()});
  const activeReads=useRef<{disposed:boolean;timers:Set<ReturnType<typeof setTimeout>>;controllers:Set<AbortController>}>({disposed:false,timers:new Set(),controllers:new Set()});
  useEffect(()=>()=>{activeReads.current.disposed=true;for(const timer of activeReads.current.timers)clearTimeout(timer);for(const controller of activeReads.current.controllers)controller.abort();},[]);
  const history=useRef(new HistoryWindow()),viewport=useRef<HTMLDivElement>(null),userScroll=useRef(0);
  const [pageBusy,setPageBusy]=useState(false),[pageNotice,setPageNotice]=useState('');
  const [taskOpenFailure,setTaskOpenFailure]=useState<string>();
  const pageRead=useRef(0),originHighlight=useRef<Animation|undefined>(undefined);
  useEffect(()=>()=>originHighlight.current?.cancel(),[]);
  const anchor=useRef<{id:string;top:number;version:number;next?:{id:string;top:number}}|null>(null);
  type ReadingPoint={id:string;top:number};
  const [returnPoint,setReturnPoint]=useState<ReadingPoint|null>(null);
  const [isAtBottom,setIsAtBottom]=useState(false),[hasNewContent,setHasNewContent]=useState(false);
  const reader=useRef<{gesture:boolean;top:number;height:number;viewHeight:number;frame?:number;initializedThread?:string;connected:boolean;taskReferenceVersion?:1|2;
    pending?:{kind:'latest'|'initialize'|'around'|'preserve'|'selection'|'resume';from?:ReadingPoint|null;retryAround?:boolean;positioned?:boolean;focused?:boolean;scope:string;navigation:number;user:number;recent?:HistoryWindow['recent'];id?:string;quote?:NavigatedQuote;origin?:TaskMessageOrigin};
    summary:Map<string,{source:object;signature:string}>;
  }>({gesture:false,top:0,height:0,viewHeight:0,connected:false,summary:new Map()});
  const navigation=useRef(0),beforeAttempt=useRef(''),protection=useRef(''),messageList=useRef<HTMLDivElement>(null);
  const [listTop,setListTop]=useState(0);
  const positionScope=()=>JSON.stringify([history.current.thread,history.current.epoch]);
  const visibleIds=()=>new Set(Array.from(viewport.current?.querySelectorAll<HTMLElement>('[data-conversation-message]')??[]).filter(element=>{const box=element.getBoundingClientRect(),view=viewport.current!.getBoundingClientRect();return box.height>0&&box.bottom>view.top&&box.top<view.bottom;}).map(element=>element.dataset.conversationMessage!));
  function readingPins(){
    const pins=visibleIds(),saved=anchor.current;if(saved){pins.add(saved.id);if(saved.next)pins.add(saved.next.id);}
    const trigger=canvasTrigger.current?.closest<HTMLElement>('[data-conversation-message]');
    if(trigger&&canvasOpen)pins.add(trigger.dataset.conversationMessage!);
    for(const control of viewport.current?.querySelectorAll<HTMLElement>('[aria-haspopup][aria-expanded="true"],.aui-image-zoom-trigger[aria-expanded="true"]')??[]){const message=control.closest<HTMLElement>('[data-conversation-message]');if(message)pins.add(message.dataset.conversationMessage!);}
    for(const media of viewport.current?.querySelectorAll<HTMLMediaElement>('audio,video')??[]){if(!media.paused&&!media.ended){const message=media.closest<HTMLElement>('[data-conversation-message]');if(message)pins.add(message.dataset.conversationMessage!);}}
    const selected=window.getSelection();for(const node of [selected?.anchorNode,selected?.focusNode,document.activeElement]){const e=node instanceof Element?node:node?.parentElement;const message=e?.closest<HTMLElement>('[data-conversation-message]');if(message)pins.add(message.dataset.conversationMessage!);}return pins;
  }
  function measureReader(){const view=viewport.current;if(!view||view.clientHeight<=0)return;
    Object.assign(reader.current,{top:view.scrollTop,height:view.scrollHeight,viewHeight:view.clientHeight});
    const atBottom=isViewportAtBottom(view);setIsAtBottom(atBottom);
    // A snapshot may precede the external runtime's body commit. Do not
    // clear its cue against the previous body, even if that body fits.
    const actual=runtime.thread.getState().messages,expected=history.current.messages;
    const committed=expected.length===actual.length&&expected.every((message,i)=>{const projected=messageCache.current.get(message.id)?.value;return projected&&actual[i]?.id===message.id&&actual[i].metadata.custom===projected.metadata?.custom;});
    // This is a local visual cue, not a read receipt or permission to follow.
    if(atBottom&&!history.current.archived&&committed){
      setHasNewContent(false);
      if(!reader.current.pending)setReturnPoint(null);
    }
  }
  function captureAnchor(){const view=viewport.current;if(!view||view.clientHeight<=0)return;
    const box=view.getBoundingClientRect(),positions:{id:string;top:number}[]=[];
    for(const element of view.querySelectorAll<HTMLElement>('[data-conversation-message]')){
      const row=element.getBoundingClientRect();
      if(row.bottom<=row.top||row.bottom<=box.top||row.top>=box.bottom)continue;
      positions.push({id:element.dataset.conversationMessage!,top:row.top-box.top});
      if(positions.length===2)break;
    }
    const [first,next]=positions;
    anchor.current=first?{...first,next,version:userScroll.current}:null;measureReader();
  }
  const captureLayoutAnchor=useRef(captureAnchor);captureLayoutAnchor.current=captureAnchor;
  function beforeStatusLayoutChange(){
    captureLayoutAnchor.current();
    if(document.getElementById('task-status-panel')?.contains(document.activeElement))requestAnimationFrame(()=>{
      if(document.querySelector('#canvas-panel[aria-modal="true"]'))return;
      if(document.activeElement===document.body||!document.activeElement?.isConnected)
        document.getElementById('task-status-trigger')?.focus({preventScroll:true});
    });
  }
  useLayoutEffect(()=>{
    if(!previewLayout)return;
    let narrow=narrowPreview;
    const measure=()=>{
      const next=previewLayout.clientWidth<700;
      if(next===narrow)return;
      narrow=next;
      beforeStatusLayoutChange();
      setNarrowPreview(next);
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(previewLayout);
    return()=>observer.disconnect();
  },[previewLayout]);
  function invalidatePosition(){virtualizer?.cancelScroll();navigation.current++;reader.current.pending=undefined;if(reader.current.frame!==undefined)cancelAnimationFrame(reader.current.frame);reader.current.frame=undefined;}
  function guardPosition(){
    const scope=positionScope(),nav=navigation.current,user=userScroll.current;
    return (write:()=>void)=>{if(scope!==positionScope()||nav!==navigation.current||user!==userScroll.current)return false;write();captureAnchor();return true;};
  }
  // Stable metadata callback: all asynchronous quote/page/latest writes share this owner.
  const claimPosition=useCallback(()=>{
    invalidatePosition();captureAnchor();return guardPosition();
  },[]);
  function noteReaderGesture(event:{type?:string;key?:string;target?:EventTarget|null;currentTarget?:EventTarget|null}){
    invalidatePosition();userScroll.current++;
    const input=(event.target as Element|null)?.closest?.('input,textarea,[contenteditable="true"],[role="textbox"]');
    reader.current.gesture=event.type==='wheel'||event.type==='touchmove'||event.type==='pointerdown'&&event.target===event.currentTarget||event.type==='keydown'&&!input&&['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' ','Tab'].includes(event.key??'');
    // Chrome can apply the wheel delta before dispatching the passive event.
    if(reader.current.gesture&&viewport.current?.scrollTop!==reader.current.top)recordReaderScroll();
    else captureAnchor();
    if(reader.current.gesture&&(viewport.current?.scrollTop??Infinity)<=300&&history.current.before)setState(old=>({...old}));
  }
  function noteOutsideReaderGesture(event:{target:EventTarget|null;type:string;key?:string}){if(!viewport.current?.contains(event.target as Node))noteReaderGesture(event);}
  function updateReturnPoint(from?:ReadingPoint|null){
    const current=anchor.current;
    setReturnPoint(saved=>{
      const point=saved??from;
      if(!point||!current)return point??null;
      if(current.id===point.id)return current.top<=point.top+1?null:point;
      const target=rows.findIndex(row=>row.id===point.id);
      return target>=0&&rows.findIndex(row=>row.id===current.id)>target?null:point;
    });
  }
  function recordReaderScroll(){
    const view=viewport.current;if(!view||view.clientHeight<=0)return;const previous=reader.current;
    if(Math.abs(view.scrollTop-previous.top)>=1&&previous.gesture&&previous.frame===undefined){
      const from=anchor.current,up=view.scrollTop<previous.top;
      captureAnchor();
      updateReturnPoint(up?from:null);
    }
    measureReader();
  }
  function restoreAnchor(){
    const view=viewport.current,saved=anchor.current,element=saved&&document.getElementById('message-'+saved.id);
    if(!view||!saved||!element||saved.version!==userScroll.current)return;
    const delta=element.getBoundingClientRect().top-view.getBoundingClientRect().top-saved.top;
    if(Math.abs(delta)>=1){virtualizer.scrollToOffset(view.scrollTop+delta);}measureReader();
  }
  useLayoutEffect(()=>{
    const view=viewport.current;if(!view)return;
    let width=view.clientWidth,height=view.clientHeight,observedFrame:number|undefined;
    const observe=()=>{
      const nextTop=messageList.current?messageList.current.getBoundingClientRect().top-view.getBoundingClientRect().top+view.scrollTop:0;
      if(Math.abs(virtualizer.options.scrollMargin-nextTop)>=1&&anchor.current&&!reader.current.pending)reader.current.pending={kind:'preserve',scope:positionScope(),navigation:navigation.current,user:userScroll.current,id:anchor.current.id};
      setListTop(old=>Math.abs(old-nextTop)>=1?nextTop:old);
      const pending=reader.current.pending;
      // Renderer mutations can feed back into this observer. Yield before another render.
      if(pending&&reader.current.frame===undefined&&observedFrame===undefined){
        observedFrame=requestAnimationFrame(()=>{
          observedFrame=undefined;
          if(reader.current.pending===pending&&reader.current.frame===undefined)setState(old=>({...old}));
        });
      }
      // Row ResizeObserver compensation belongs to the virtualizer. Only a
      // viewport reflow or explicit prepend needs Homer's saved pixel anchor.
      if(width!==view.clientWidth||height!==view.clientHeight){
        const remeasure=width!==view.clientWidth;width=view.clientWidth;height=view.clientHeight;
        if(anchor.current&&!reader.current.pending)reader.current.pending={kind:'preserve',scope:positionScope(),navigation:navigation.current,user:userScroll.current,id:anchor.current.id};
        if(remeasure)virtualizer.measure();setState(old=>({...old}));
      }
      const saved=anchor.current,root=saved&&document.getElementById('message-'+saved.id);
      if(saved?.next&&root&&root.getBoundingClientRect().bottom===root.getBoundingClientRect().top){anchor.current={...saved.next,version:saved.version};if(!reader.current.pending)reader.current.pending={kind:'preserve',scope:positionScope(),navigation:navigation.current,user:userScroll.current,id:saved.next.id};setState(old=>({...old}));}
      measureReader();
    };
    const disconnect=observeContentResize(view,observe);
    const protect=()=>{
      const selection=window.getSelection(),id=(node:Node|null|undefined)=>{const element=node instanceof Element?node:node?.parentElement;return element?.closest<HTMLElement>('[data-conversation-message]')?.dataset.conversationMessage??'';};
      const signature=JSON.stringify([id(selection?.anchorNode),id(selection?.focusNode),selection?.isCollapsed??true,id(document.activeElement),...Array.from(view.querySelectorAll<HTMLMediaElement>('audio,video')).filter(media=>!media.paused&&!media.ended).map(media=>id(media))]);
      if(protection.current===signature)return;protection.current=signature;setState(old=>({...old}));
    };
    document.addEventListener('selectionchange',protect);for(const event of ['focusin','focusout','play','pause','ended'])view.addEventListener(event,protect,true);
    observe();
    return()=>{disconnect();if(observedFrame!==undefined)cancelAnimationFrame(observedFrame);document.removeEventListener('selectionchange',protect);for(const event of ['focusin','focusout','play','pause','ended'])view.removeEventListener(event,protect,true);invalidatePosition();};
  },[]);
  function publishHistory(){const cache=history.current;setState(old=>({...old,messages:cache.messages,artifacts:cache.artifacts,inactiveInteractions:cache.inactiveInteractions}));}
  function prepareLatest(){const pending=reader.current.pending;
    if(!pending||pending.kind!=='latest'&&pending.kind!=='initialize'||!reader.current.connected||!history.current.recent)return;
    pending.recent=history.current.recent;publishHistory();
  }
  function observeContent(next:WebState,baseline:boolean){
    const previous=reader.current.summary,summary=new Map<string,{source:object;signature:string}>();let changed=false;
    for(const message of history.current.recent?.messages??[]){
      const old=previous.get(message.id),signature=old?.source===message?old.signature:readerContentSignature(message);
      summary.set(message.id,{source:message,signature});if(signature&&old?.signature!==signature)changed=true;
    }
    for(const file of next.artifacts??[]){const key='artifact:'+file.id,signature=file.sha256;summary.set(key,{source:file,signature});if(!previous.has(key)||previous.get(key)!.signature!==signature)changed=true;}
    reader.current.summary=summary;if(baseline)setHasNewContent(false);else if(changed)setHasNewContent(true);
  }
  function currentOrigin(origin:TaskMessageOrigin){
    return origin.generation===previewScope.current.generation&&(!origin.source||origin.source.isConnected);
  }
  async function loadPage(direction:'before'|'around'|'resume',id?:string,quote?:NavigatedQuote,positionCommit?:ReturnType<PositionClaim>,allowReplyOwner=false,origin?:TaskMessageOrigin,messageLink=false){
    if(pageBusy&&direction==='before')return;
    const pageDirection=direction==='resume'?'around':direction;
    const cache=history.current,epoch=cache.epoch,position=pageDirection==='around'?id:cache.before;if(!position)return;
    const commit=positionCommit??claimPosition(),viewNavigation=navigation.current,read=++pageRead.current;
    const from=direction==='resume'?returnPoint:anchor.current;
    setPageBusy(true);setPageNotice('');
    try{
      const page=await post('/api/history/page',{readEpoch:epoch,request:{[pageDirection]:position,...(origin?.favorite?{favoriteOrigin:true}:{}),...(messageLink?{messageLink:true}:{})}});
      if(viewNavigation!==navigation.current||origin&&!currentOrigin(origin))return;
      const pins=readingPins();
      if(direction!=='before'){
        const messages:WebState['messages']=page.messages;
        const target=messages.find(message=>message.id===id)?id:allowReplyOwner?messages.findLast(message=>message.process?.replyMessageId===id)?.id:undefined;
        if(!target)throw Error('history_message_not_found');
        id=target;
      }
      if(!cache.add(page,epoch,pageDirection,pins)){origin?.onUnavailable();setPageNotice('读取期间记录已更新，请重新加载这一页。');return;}
      commit(()=>{reader.current.pending={kind:direction==='before'?'preserve':direction,from,scope:positionScope(),navigation:navigation.current,user:userScroll.current,id:direction==='before'?anchor.current?.id:id,quote,origin};publishHistory();});
    }catch(e){if(viewNavigation!==navigation.current)return;if(origin){if(currentOrigin(origin))origin.onUnavailable();return;}const code=e instanceof Error?e.message:'';
      if(direction==='resume'&&code==='history_message_not_found')setReturnPoint(null);
      setPageNotice(code==='history_cache_pinned'?'当前选择或焦点需要保留，请取消选择后继续加载。':code==='history_message_not_found'?(messageLink?'原消息已不可用。':'原消息不存在于当前对话，成果原答复可从授权入口只读打开。'):code==='history_epoch_changed'||code==='history_cursor_expired'?'读取位置已过期，草稿已保留，请回到最新后重试。':'这一页未能读取，已有消息和草稿已保留。');}
    finally{if(read===pageRead.current)setPageBusy(false);}
  }
  function jumpToReadingPoint(){
    const owner=tailRead.current,cache=history.current;
    // An older quote already has a forward read. Share it while it closes the gap.
    if(returnPoint&&(owner.blocked||!cache.archived)&&!rows.some(row=>row.id===returnPoint.id)){
      void loadPage('resume',returnPoint.id);
      return;
    }
    if(owner.blocked&&!returnPoint)cache.latest();
    else if(cache.archived&&!owner.controller)owner.attempt=undefined;
    claimPosition();
    reader.current.pending={
      kind:returnPoint?'resume':'latest',id:returnPoint?.id,from:returnPoint,retryAround:owner.blocked,
      scope:positionScope(),navigation:navigation.current,user:userScroll.current,
    };
    if(!returnPoint||!owner.blocked)setPageNotice(reader.current.connected?'':'正在等待有效的最新消息；当前阅读位置已保留。');
    if(returnPoint)publishHistory();
    else prepareLatest();
  }

  async function readActivePage(kind:'queue'|'interactions',after?:number,id?:string,pointPage?:import('../src/web-contract').ActiveReadResult<WebInteraction|NonNullable<WebState['queue']>[number]>&{cursor?:number}){
    const selected=activePages.current[kind];if(id)selected.invalidate();
    const token=selected.begin(after);if(!token||activeReads.current.disposed)return;
    const controller=new AbortController();activeReads.current.controllers.add(controller);
    setState(old=>({...old}));let retry=false;
    try{
      const response=pointPage?undefined:await fetch('/api/history/'+kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({after:token.after,readEpoch:token.readEpoch,...(id?{id}:{})}),signal:controller.signal});
      const page=pointPage??await response!.json();
      if(response&&!response.ok)throw Error(page.error??'history_read_failed');
      if(controller.signal.aborted||activeReads.current.disposed)return;
      if(!selected.complete(token,page)){retry=true;return;}
      setState(old=>!old.history||old.threadId!==page.threadId||old.history.readEpoch!==page.readEpoch?old:{...old,[kind]:selected.items,history:{...old.history,[kind==='queue'?'moreQueue':'moreInteractions']:selected.more}});
      return true;
    }catch(error){
      if(id&&!controller.signal.aborted){
        retry=true;
        if(error instanceof Error&&error.message==='interaction_not_live')return 'inactive' as const;
        return;
      }
      if(!controller.signal.aborted)setError(kind==='queue'?'待发送记录未能核对，草稿已保留；暂不能提交修改。':'待答事项未能核对，草稿已保留；暂不能提交答复。');}
    finally{selected.finish(token);activeReads.current.controllers.delete(controller);if(!activeReads.current.disposed)setState(old=>({...old}));
      if(retry&&selected.needsRead&&!activeReads.current.disposed){const timer=setTimeout(()=>{activeReads.current.timers.delete(timer);void readActivePage(kind);},150);activeReads.current.timers.add(timer);}
    }
  }
  function loadMore(kind:'queue'|'interactions'){const after=activePages.current[kind].more;if(after!==null)void readActivePage(kind,after);}
  const [readQuote,setReadQuote]=useState<{quote:NavigatedQuote;row:HTMLElement;range?:Range;scope:string}>();
  function showQuoteNote(quote:NavigatedQuote,range?:Range){
    const row=document.getElementById('message-'+quote.messageId);
    if(quote.annotation?.trim()&&row)setReadQuote({quote,row,range,scope:positionScope()});
  }
  async function selectQuote(quote:NavigatedQuote,commit:ReturnType<PositionClaim>){
    try{
      const range=await locateSourceQuote(quote);
      commit(()=>{
        showQuoteNote(quote,range);
        if(!range){setPageNotice(value=>value.startsWith('后续消息')?value:'原消息已定位；原文暂无法准确定位，摘录与批注已保留。');return;}
        const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
        const view=viewport.current;if(view){const box=view.getBoundingClientRect(),rect=range.getBoundingClientRect();if(rect.top<box.top||rect.bottom>box.bottom)virtualizer.scrollToOffset(view.scrollTop+rect.top-box.top-view.clientHeight/3);}
        setPageNotice(value=>value.startsWith('后续消息')?value:'');
      });
    }catch{commit(()=>setPageNotice(value=>value.startsWith('后续消息')?value:'原消息已定位；原文暂无法准确定位，摘录与批注已保留。'));}
  }
  function locateMessage(id:string,quote?:NavigatedQuote,origin?:TaskMessageOrigin,messageLink=false){
    setReadQuote(undefined);
    const commit=claimPosition();
    if(!messageLink&&!origin?.favorite&&history.current.messages.some(message=>message.id===id)){reader.current.pending={kind:'around',from:anchor.current,scope:positionScope(),navigation:navigation.current,user:userScroll.current,id,quote,origin};setState(old=>({...old}));}
    else return loadPage('around',id,quote,commit,false,origin,messageLink);
  }

  const [connected, setConnected] = useState(false);
  const favorites=useFavorites(state.features?.messageFavorites&&state.history?{threadId:state.threadId,readEpoch:state.history.readEpoch}:undefined,connected,state.favoriteVisibilityRevision);
  useEffect(()=>{if(!connected)setScheduleSelection(undefined);},[connected]);
  const [notificationTarget,setNotificationTarget]=useState<DesktopNotice>();
  const [interactionFocus,setInteractionFocus]=useState<string>();
  const [approvalSelection,setApprovalSelection]=useState<{scope:string;item:WebInteraction;focus?:{request:number;revision:number}}>();
  const selectedRead=useRef(0);
  const approvalRechecks=useRef(new Map<string,symbol|'inactive'>());
  const snapshotApprovals=state.pendingApprovals;
  const approvalItems=snapshotApprovals?.items.filter(item=>approvalRechecks.current.get(item.id)!=='inactive');
  const firstId=approvalItems?.[0]?.id;
  const approvals=snapshotApprovals&&approvalItems&&approvalItems.length!==snapshotApprovals.items.length?{
    items:approvalItems,
    first:snapshotApprovals.first?.id===firstId?snapshotApprovals.first:state.interactions.find(item=>item.id===firstId),
  }:snapshotApprovals;
  const approvalScope=JSON.stringify([state.threadId,state.history?.readEpoch]);
  const selectedSource=approvalSelection?.scope===approvalScope&&(!approvalSelection.focus||approvalSelection.focus.request===selectedRead.current)?approvals?.items.find(item=>item.id===approvalSelection.item.id):undefined;
  const currentApproval=approvalSelection&&selectedSource?{
    ...approvalSelection.item,taskId:selectedSource.taskId,workTitle:selectedSource.workTitle,sourceMessageId:selectedSource.sourceMessageId,
  }:approvals?.first;
  const approvalContext=useRef({scope:approvalScope,connected,approvals});
  useLayoutEffect(()=>{approvalContext.current={scope:approvalScope,connected,approvals};},[approvalScope,connected,approvals]);
  useLayoutEffect(()=>{
    if(!approvalSelection)return;
    const {scope,item,focus}=approvalSelection;
    if(scope!==approvalScope||focus&&focus.request!==selectedRead.current){
      setApprovalSelection(undefined);
    }else if(focus&&selectedSource&&connected){
      setApprovalSelection({scope,item});
      setInteractionFocus(item.id);
    }else if(!selectedSource&&(!focus||(state.history?.page.revision??-1)>=focus.revision)){
      if(focus)setPageNotice('原请求已处理、失效或不可访问。');
      setApprovalSelection(undefined);
    }
  },[approvalSelection,approvalScope,selectedSource,connected,state.history?.page.revision]);
  useEffect(()=>{
    if(connected&&firstId&&!currentApproval)void recheckApproval(firstId,true);
  },[approvalScope,connected,firstId,currentApproval?.id]);
  const approvalHadFocus=useRef(false);
  const priorApproval=useRef<string|undefined>(undefined);
  useLayoutEffect(()=>{
    const previous=priorApproval.current;
    priorApproval.current=currentApproval?.id;
    if(!previous||previous===currentApproval?.id||!approvalHadFocus.current||document.activeElement!==document.body)return;
    const replacement=currentApproval&&document.getElementById('task-interaction-'+currentApproval.id);
    if(replacement)replacement.focus();
    else if(!currentApproval)focusEditor.current?.();
  },[currentApproval?.id]);
  async function locateInteraction(id:string,onlyApproval=false){
    const request=++selectedRead.current,scope=approvalScope;
    const current=()=>request===selectedRead.current&&approvalContext.current.scope===scope&&approvalContext.current.connected;
    if(!connected||!state.history)return;
    if(state.elicitationInteractions?.some(item=>item.id===id)){setInteractionFocus(id);return;}
    try{
      const after=activePages.current.interactions.cursor;
      const page=approvals?await post('/api/history/interactions',{after,id,readEpoch:state.history.readEpoch}):undefined;
      if(!current())return;
      if(page&&(page.threadId!==state.threadId||page.readEpoch!==state.history.readEpoch))throw Error('history_epoch_changed');
      if(page?.approval?.id===id){
        setApprovalSelection({scope,item:page.approval,focus:{request,revision:page.revision}});
        return;
      }
      if(onlyApproval)throw Error('interaction_not_live');
      const found=await readActivePage('interactions',after,id,page);
      if(!current())return;
      if(found===true)setInteractionFocus(id);
      else throw Error(found==='inactive'?'interaction_not_live':'history_read_failed');
    }catch(error){
      if(current())setPageNotice(error instanceof Error&&error.message==='interaction_not_live'?'原请求已处理、失效或不可访问。':'暂时无法核对原请求。');
    }
  }
  const visibilityChecks=useRef(new Map<string,{notice:DesktopNotice;timer:number}>());
  const [,updateVisibilityChecks]=useState(0);
  useEffect(()=>{
    if(mobileView)return;
    const bridge=window.homerDesktopNotifications;
    if(!bridge)return;
    const checks=visibilityChecks.current;
    const unsubscribe=bridge.subscribe((id,notice)=>{
      const timer=window.setTimeout(()=>{
        checks.delete(id);
        void bridge.visibility(id,false).catch(()=>{});
      },300);
      checks.set(id,{notice,timer});
      updateVisibilityChecks(value=>value+1);
    },notice=>{
      selectedRead.current++;
      invalidatePosition();
      setInteractionFocus(undefined);
      setNotificationTarget(notice);
    });
    return ()=>{
      unsubscribe();
      for(const {timer} of checks.values())clearTimeout(timer);
      checks.clear();
    };
  },[mobileView]);
  useLayoutEffect(()=>{
    const bridge=window.homerDesktopNotifications;
    if(!bridge)return;
    for(const [id,{notice,timer}] of visibilityChecks.current){
      const pairing=notice.kind==='pairing';
      const card=document.getElementById((pairing?'pairing-':'task-interaction-')+notice.id);
      if(!card)continue;
      const scrollBounds=(card.closest('.composer-area')??viewport.current)?.getBoundingClientRect();
      const top=pairing?0:scrollBounds?.top??0;
      const bottom=pairing?innerHeight:scrollBounds?.bottom??0;
      const actionable=Array.from(card.querySelectorAll(card.closest('.composer-area')
        ?'[data-slot^="approval-card-"]:is(button:not(:disabled))'
        :'button:not(:disabled),textarea:not(:disabled),input:not(:disabled)')).some(control=>{
        const box=control.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
        return box.height>0&&box.top>=top&&box.bottom<=bottom&&control.contains(hit);
      });
      const visible=document.visibilityState==='visible'&&actionable&&
        (pairing?settingsOpen:notice.threadId===state.threadId&&connected&&!settingsOpen&&!(canvasOpen&&narrowPreview));
      clearTimeout(timer);
      visibilityChecks.current.delete(id);
      void bridge.visibility(id,visible).catch(()=>{});
    }
  });
  useEffect(()=>{
    const notice=notificationTarget;
    if(!notice)return;
    if(notice.kind==='pairing'){
      accountSettings.current?.openMobile(notice.id);
      setNotificationTarget(undefined);
      return;
    }
    if(!connected||!state.history||!state.threadId)return;
    setNotificationTarget(undefined);
    if(notice.threadId!==state.threadId){setPageNotice('原通知不适用于当前对话。');return;}
    accountSettings.current?.close();
    if(narrowPreview&&canvasOpen)closeCanvas();
    if(notice.kind==='message'){
      void loadPage('around',notice.id,undefined,undefined,true);
      return;
    }
    void locateInteraction(notice.id);
  },[notificationTarget,connected,state.threadId,state.history,state.elicitationInteractions]);
  useLayoutEffect(()=>{
    if(!interactionFocus)return;
    const card=document.getElementById('task-interaction-'+interactionFocus);
    if(!draftReady||settingsOpen||narrowPreview&&canvasOpen)return;
    if(card){
      const focus=()=>{card.scrollIntoView({block:'nearest',behavior:'instant'});card.focus({preventScroll:true});};
      if(card.closest('.composer-area'))focus();
      else claimPosition()(focus);
    }else setPageNotice('原请求已处理或失效。');
    setInteractionFocus(undefined);
  },[interactionFocus,currentApproval?.id,state.interactions,draftReady,settingsOpen,narrowPreview,canvasOpen]);

  const tailRead=useRef<{controller?:AbortController;scope?:string;attempt?:number;observed?:number;blocked?:boolean}>({});
  useEffect(()=>()=>{const owner=tailRead.current;owner.controller?.abort();owner.controller=undefined;owner.attempt=undefined;},[]);
  // Retry on a new observed revision or reconnection, never by polling.
  useEffect(()=>{
    const owner=tailRead.current,cache=history.current,scope=JSON.stringify([cache.epoch,cache.range]);
    owner.observed=state.history?.page.revision;
    if(owner.scope!==scope){owner.controller?.abort();owner.controller=undefined;owner.attempt=undefined;owner.blocked=false;owner.scope=scope;}
    if(!connected){owner.controller?.abort();owner.controller=undefined;owner.attempt=undefined;return;}
    if(!cache.archived||owner.controller||owner.attempt===owner.observed||owner.blocked)return;
    const controller=new AbortController(),epoch=cache.epoch,range=cache.range;
    owner.controller=controller;owner.attempt=owner.observed;
    const current=()=>!controller.signal.aborted&&reader.current.connected&&cache.epoch===epoch&&cache.range===range;
    void cache.fillTail(async request=>{
      const response=await fetch('/api/history/page',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({readEpoch:epoch,request}),signal:controller.signal});
      const page=await response.json();if(!current())throw Error('history_read_cancelled');
      if(!response.ok){if([400,401,403,404,410].includes(response.status))owner.blocked=true;throw Error(page.error??'history_read_failed');}
      return page;
    },current,()=>{captureAnchor();publishHistory();}).then(complete=>{
      if(current()&&complete)setPageNotice(value=>value.startsWith('后续消息')?'':value);
    }).catch(error=>{
      if(!current())return;
      if(/cursor|epoch|forbidden|denied|not_found/.test(String(error)))owner.blocked=true;
      setPageNotice(owner.blocked?'后续消息读取位置已失效，已有消息和草稿已保留；可重新定位或回到最新。':'后续消息暂未读全，连接恢复或记录更新后会自动继续；当前阅读位置已保留。');
    }).finally(()=>{
      if(owner.controller===controller)owner.controller=undefined;
      if(current()&&cache.archived&&owner.attempt!==owner.observed)publishHistory();
    });
  });
  const queueOperations=useQueueOperations(state,connected);
  const [stateRefresh,setStateRefresh]=useState(0);
  const [connectionNotice,setConnectionNotice]=useState<ConnectionNotice|null>();
  const [uiUpdate, setUiUpdate] = useState(false);
  const [desktopUpdate,setDesktopUpdate]=useState<DesktopUpdateState>(null);
  useLayoutEffect(()=>{
    const bridge=window.homerDesktopUpdate;if(mobileView||!bridge)return;
    let disposed=false,revision=0;
    const receive=()=>{const current=++revision;void bridge.state().then(value=>{
      if(disposed||current!==revision)return;
      captureAnchor();setDesktopUpdate(value);
    }).catch(()=>{});};
    const unsubscribe=bridge.onChange(receive);receive();
    return()=>{disposed=true;unsubscribe();};
  },[]);
  useLayoutEffect(()=>{restoreAnchor();},[desktopUpdate]);
  function desktopUpdateIntent(action:'check'|'dismiss'|'restart',returnFocus=false){
    const bridge=window.homerDesktopUpdate;if(!bridge?.[action])return;
    // Main emits the authoritative snapshot; action responses must not overwrite newer events.
    void (action==='check'?bridge.check!():bridge[action](desktopUpdate?.version??'')).then(value=>{if(returnFocus&&value?.noticeHidden)focusEditor.current?.();}).catch(()=>{
      captureAnchor();setDesktopUpdate(value=>value&&value===desktopUpdate?{...value,error:'update_action_unconfirmed'}:value);
    });
  }
  const [mobileUpdate,setMobileUpdate]=useState<{version:string;openError:boolean}|null>(null);
  useLayoutEffect(()=>{
    if(!mobileView||!window.ReactNativeWebView)return;
    const receive=()=>{const value=window.__homerMobileUpdate;captureAnchor();setMobileUpdate(value&&typeof value.version==='string'&&/^\d+(?:\.\d+)*$/.test(value.version)&&typeof value.openError==='boolean'?{version:value.version,openError:value.openError}:null);};
    window.addEventListener('homer-mobile-update',receive);receive();
    return()=>window.removeEventListener('homer-mobile-update',receive);
  },[]);
  useLayoutEffect(()=>{restoreAnchor();},[mobileUpdate]);
  function updateIntent(type:'update-open'|'update-dismiss'){window.ReactNativeWebView?.postMessage(JSON.stringify({type,nonce:window.__homerMobileNonce}));}
  const [error, setError] = useState("");
  const visibleRead=useRef<{timer?:ReturnType<typeof setTimeout>;controller?:AbortController;pending?:boolean;disposed?:boolean}>({});
  useEffect(()=>{
    if(!connected){clearTimeout(visibleRead.current.timer);visibleRead.current.timer=undefined;visibleRead.current.pending=false;visibleRead.current.controller?.abort();return;}
    if(!history.current.pages.length)return;
    visibleRead.current.pending=true;
    const schedule=()=>{if(visibleRead.current.disposed||visibleRead.current.timer||visibleRead.current.controller)return;
    visibleRead.current.timer=setTimeout(()=>{
      visibleRead.current.pending=false;
      visibleRead.current.timer=undefined;const ids=[...visibleIds()];if(!ids.length)return;
      const epoch=history.current.epoch,nav=navigation.current,user=userScroll.current,controller=new AbortController();visibleRead.current.controller=controller;
      void fetch('/api/history/page',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({readEpoch:epoch,request:{around:ids.at(-1),limit:Math.min(80,ids.length+2)}}),signal:controller.signal}).then(async response=>{if(!response.ok)return;const page=await response.json();if(controller.signal.aborted||nav!==navigation.current||user!==userScroll.current)return;
        captureAnchor();if(history.current.updateExisting(page,epoch))setState(old=>({...old,messages:history.current.messages,artifacts:history.current.artifacts,inactiveInteractions:history.current.inactiveInteractions}));
      }).catch(()=>{}).finally(()=>{if(visibleRead.current.controller===controller)visibleRead.current.controller=undefined;if(visibleRead.current.pending)schedule();});
    },500);
    };schedule();
  },[connected,state.history?.page.revision]);
  useEffect(()=>()=>{visibleRead.current.disposed=true;clearTimeout(visibleRead.current.timer);visibleRead.current.controller?.abort();},[]);
  const verifiedThread = useRef("");
  const loadedVersion = useRef("");
  const sendChain=useRef<Promise<void>>(Promise.resolve());
  useLayoutEffect(()=>{
    if(mobileView&&canAcceptInput(connected,state.upgrade))markMobileRecovery('send-ready');
  },[connected,state]);
  useEffect(() => {
    let disposed = false, retryMs = 500;
    let activeEvents: ConnectionEvents | undefined, retryTimer: ReturnType<typeof setTimeout> | undefined;
    const showRecovery=(code:string,hasThread=!!verifiedThread.current)=>{
      const notice=connectionRecoveryNotice(code,hasThread,mobileView);
      // A temporary read or transport failure cannot resolve an incompatible view.
      setConnectionNotice(previous=>notice&&previous?.refresh?previous:notice);
    };
    const connect = () => {
    if (disposed) return;
    const events = new ConnectionEvents("/api/history/events"); activeEvents = events;
    events.addEventListener("state", event => {
      if (disposed || activeEvents !== events) return;
      const next = JSON.parse((event as MessageEvent<string>).data) as WebState;
      latestElicitations.current=undefined;
      if (!next.threadId || next.upgrade.phase==='management') {
        if(next.upgrade.phase==='management')setState(next);
        reader.current.connected=false;setConnected(false);
        const startupError=next.upgrade.code==='desktop_account_required'?'荷马尚未连接账号，请完成账号连接后重新打开。':next.upgrade.code==='desktop_operation_mode_unavailable'?'所选操作权限无法生效。请在设置中切换操作权限并重启。':next.upgrade.code==='main_tools_migration_required'?'原主会话使用旧版工具。请用原版本继续，或使用独立资料目录开始新会话。原记录已保留。':next.upgrade.code?'荷马启动未完成，请核对后重新打开。':'';
        if(startupError)setConnectionNotice({tone:'error',text:startupError});
        else showRecovery('service_not_ready',false);
        return;
      }
      if (verifiedThread.current && next.threadId !== verifiedThread.current) {
        for(const controller of activeReads.current.controllers)controller.abort();for(const timer of activeReads.current.timers)clearTimeout(timer);activeReads.current.timers.clear();
        activePages.current.queue.invalidate();activePages.current.interactions.invalidate();
        invalidatePosition();anchor.current=null;setConnectionNotice(null);setError("主对话标识发生变化，已暂停发送。请检查服务配置。"); reader.current.connected=false;setConnected(false); disposed = true; events.close(); return;
      }
      if(next.history?.protocol!==3||next.conversationView!==CONVERSATION_VIEW){reader.current.connected=false;setConnected(false);setConnectionNotice({tone:'error',text:'对话界面版本不匹配，请保存草稿后刷新界面。',refresh:true});return;}
      retryMs = 500;
      const uiVersion = next.upgrade.uiVersion ?? next.upgrade.version;
      if (uiVersion) {
        if (loadedVersion.current && loadedVersion.current !== uiVersion) setUiUpdate(true);
        loadedVersion.current = uiVersion;
      }
      verifiedThread.current = next.threadId;
      reader.current.taskReferenceVersion=next.features?.taskReference;
      latestElicitations.current=next.elicitationInteractions;
      const newScope=history.current.thread!==next.threadId||history.current.epoch!==next.history.readEpoch;
      const firstThread=reader.current.initializedThread!==next.threadId;
      if(newScope){if(reader.current.initializedThread===next.threadId&&anchor.current&&!next.messages.some(m=>m.id===anchor.current!.id))setPageNotice('原阅读位置已变化，可查看最新消息');invalidatePosition();anchor.current=null;}
      if(!history.current.snapshot(next,readingPins())){setPageNotice('当前阅读位置需要保留，最新页尚未替换。');return;}
      if(newScope){setReturnPoint(null);approvalRechecks.current.clear();}
      reader.current.connected=true;observeContent(next,newScope);
      if(firstThread){const allow=!!reader.current.initializedThread||navigation.current===(newScope?1:0)&&userScroll.current===0;reader.current.initializedThread=next.threadId;
        if(allow&&next.messages.length)reader.current.pending={kind:'initialize',scope:positionScope(),navigation:navigation.current,user:userScroll.current};
      }
      prepareLatest();
      const version={threadId:next.threadId,readEpoch:next.history.readEpoch,revision:next.history.page.revision};
      if(activePages.current.queue.version.readEpoch!==version.readEpoch||activePages.current.queue.version.threadId!==version.threadId){for(const controller of activeReads.current.controllers)controller.abort();for(const timer of activeReads.current.timers)clearTimeout(timer);activeReads.current.timers.clear();}
      activePages.current.queue.snapshot(version,next.queue??[],next.history.moreQueue);
      activePages.current.interactions.snapshot(version,next.interactions,next.history.moreInteractions);
      hostStateFrame.current++;
      setState({...next,queue:activePages.current.queue.items,interactions:activePages.current.interactions.items,messages:history.current.messages,artifacts:history.current.artifacts,inactiveInteractions:history.current.inactiveInteractions,history:{...next.history,moreQueue:activePages.current.queue.more,moreInteractions:activePages.current.interactions.more}});
      for(const kind of ['queue','interactions'] as const)if((kind!=='queue'||!next.features?.queueDispatch)&&activePages.current[kind].needsRead)void readActivePage(kind);
      setConnected(true);setConnectionNotice(undefined);
      events.stateApplied();
      // Neither an inactive callback nor absence from a bounded page erases
      // user drafts or immutable unconfirmed requests. Recovery is explicit.

    });
    events.addEventListener("unavailable", () => { if(disposed||activeEvents!==events)return; reader.current.connected=false;setConnected(false); showRecovery("web_state_unavailable"); });
    events.onerror = code => {
      if (disposed || activeEvents !== events) return;
      if(code==='state_refresh_delayed'){
        if(!reader.current.connected)showRecovery(code);
        if(mobileView)return;
        events.close();activeEvents=undefined;
        retryTimer=setTimeout(connect,retryMs);retryMs=Math.min(retryMs*2,10000);
        return;
      }
      if(code==='history_protocol_required'||code==='route_not_found'){setConnectionNotice({tone:'error',text:'对话界面版本不匹配，请保存草稿后刷新界面。',refresh:true});reader.current.connected=false;setConnected(false);events.close();return;}
      if(code==='mobile_device_denied'){reader.current.connected=false;setConnected(false);setConnectionNotice({tone:'error',text:'此设备未获授权或已停用。请在主端核对，或在 App 中重新扫码。草稿已保留。'});if(!mobileView){events.close();activeEvents=undefined;retryTimer=setTimeout(connect,10000);}return;}
      reader.current.connected=false;setConnected(false); showRecovery(code);
      if(mobileView)return;
      events.close(); activeEvents = undefined;
      retryTimer = setTimeout(connect, retryMs); retryMs = Math.min(retryMs * 2, 10000);
    };
    };
    connect();
    return () => { disposed = true;clearTimeout(retryTimer); activeEvents?.close(); };
  }, [stateRefresh]);
  function interactionNotLive(item:WebInteraction){
    // This exact server refusal invalidates only this callback. An unknown
    // transport error keeps the original pending request and draft instead.
    setState(previous=>{
      const source=previous.messages.find(message=>message.role==='user'&&message.requestId===item.sourceRequestId);
      const inactive=previous.inactiveInteractions??[];
      return {...previous,interactions:previous.interactions.filter(i=>i.id!==item.id),inactiveInteractions:source?[...inactive.filter(i=>i.id!==item.id),{id:item.id,kind:item.kind,state:'expired',sourceRequestId:item.sourceRequestId!,messageId:source.id}]:inactive};
    });
    setStateRefresh(n=>n+1);
  }
  async function recheckApproval(id:string,loadFirst=false){
    const scope=approvalScope,readEpoch=state.history?.readEpoch;
    if(!readEpoch||approvalContext.current.scope!==scope||approvalRechecks.current.get(id)==='inactive')return;
    const token=Symbol();
    approvalRechecks.current.set(id,token);
    const current=()=>approvalContext.current.scope===scope&&approvalRechecks.current.get(id)===token;
    try{
      // RTC pushes from an earlier read can arrive on a new listener.
      // Only a reply to this point read can confirm the original request.
      const page=await post('/api/history/interactions',{id,readEpoch});
      if(!current()||page.threadId!==state.threadId||page.readEpoch!==readEpoch||page.approval?.id!==id||
         page.revision<activePages.current.interactions.version.revision)return;
      approvalRechecks.current.delete(id);
      setState(old=>{
        const pending=old.pendingApprovals;
        if(loadFirst&&pending&&old.threadId===page.threadId&&old.history?.readEpoch===page.readEpoch&&
           pending.items.find(item=>approvalRechecks.current.get(item.id)!=='inactive')?.id===id){
          return {...old,pendingApprovals:{...pending,first:page.approval}};
        }
        return {...old};
      });
    }catch(error){
      if(!current())return;
      if(!(error instanceof Error)||error.message!=='interaction_not_live'){
        setPageNotice('暂时无法核对原请求。');
        return;
      }
      // Keep the exact invalid ID out of subsequent snapshots in this scope.
      approvalRechecks.current.set(id,'inactive');
      setState(old=>({...old}));
      setPageNotice('原请求已处理、失效或不可访问。');

    }
  }
  function approvalSettled(item:WebInteraction,refused?:true){
    const current=approvalContext.current;
    if(current.scope!==approvalScope||!current.approvals?.items.some(approval=>approval.id===item.id))return;
    if(refused)void recheckApproval(item.id);
    setStateRefresh(n=>n+1);
  }
  const sendInput=useCallback((input:ConversationInput,target?:UnconfirmedInput['target'],scope?:WebSendScope,isCurrent?:()=>boolean,resume?:{pauseId:string;onResumed:()=>void})=>{
    const notSent=(code:string)=>new Error(code,{cause:'before_transport'});
    if(!connected||!verifiedThread.current)return Promise.reject(notSent('service_not_ready'));
    if(input.scheduleReference&&!state.features?.scheduleReference)return Promise.reject(notSent('schedule_reference_transport_unavailable'));
    const ownerThread=verifiedThread.current;
    if(!scope&&!isCurrent)setError('');
    const send=async()=>{
      if(isCurrent&&!isCurrent())throw notSent('draft_scope_changed');
      if(!reader.current.connected||verifiedThread.current!==ownerThread||scope&&history.current.epoch!==scope.readEpoch)throw notSent('history_epoch_changed');
      if(input.taskReferences&&reader.current.taskReferenceVersion!==2)throw notSent('task_reference_scope_denied');
      try{if(resume){
        const receipt=await post('/api/main/control',{...scope,action:'resume',pauseId:resume.pauseId,input});
        if(receipt?.fresh===true)resume.onResumed();
      }
      else await post(input.interactionId?'/api/interactions/'+input.interactionId:target?'/api/messages/interrupt':'/api/messages',target?{input,target}:scope?{input,scope}:input);if(input.interactionId&&(!isCurrent||isCurrent())&&verifiedThread.current===ownerThread)setState(old=>old.threadId===ownerThread?({...old,acceptedRequestIds:[...new Set([...(old.acceptedRequestIds??[]),input.requestId])]}):old);}
      catch(error){
        if(!scope&&!isCurrent&&verifiedThread.current===ownerThread){
          const code=error instanceof Error?error.message:'web_request_failed';
          setError(code==='request_too_large'?'整条消息超过96KiB，未获接收；原请求内容已保留，请减少内容后发送。':
            rejectedFileSource(code)&&referencesOf(input).some(ref=>ref.kind==='text')?'文件来源已变化或不可用，消息未接收。':
            '发送未确认，消息和引用已逐条保留；可核对并重试：'+code);
        }
        throw error;
      }
    };const task=input.interactionId?send():sendChain.current.catch(()=>{}).then(send);if(!input.interactionId)sendChain.current=task;return task;
  },[connected,state.features?.scheduleReference]);
  const onNew = useCallback(async (message: AppendMessage) => {
    const text = message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
    const custom = message.metadata?.custom as { quote?: MessageQuote; quotes?: AnnotatedQuote[] } | undefined;
    const input = prepareMessage(text, custom?.quotes ?? custom?.quote, undefined, () => crypto.randomUUID());
    await sendInput(input);
  }, [sendInput]);
  const alive=useMemo(()=>new Set(state.messages.map(message=>message.id)),[state.messages]);
  const messageCache=useRef(new Map<string,{source:WebState['messages'][number];key:string;value:ThreadMessageLike}>());
  for(const id of messageCache.current.keys())if(!alive.has(id))messageCache.current.delete(id);
  const receipt=connected&&state.upgrade.phase==='running'&&state.mainActivity?.source==='internal'&&state.mainActivity.stage!=='unknown'?state.mainActivity:undefined;
  const messages:ThreadMessageLike[]=useMemo(()=>{
    const decisions=new Set(state.messages.flatMap(row=>row.interaction?.kind==='authorization'?[row.interaction.id]:[]));
    return state.messages.map(message=>{
    const notes=state.inactiveInteractions?.filter(i=>!decisions.has(i.id)&&(i.processId?i.processId===message.process?.id:i.messageId===message.id));
    const preview=receipt?.finalText&&message.process?.id===receipt.processId&&message.status==='running'&&message.process.turnIds.at(-1)===receipt.turnId?receipt.finalText:undefined;
    const key=JSON.stringify([notes,preview]);
    const cached=messageCache.current.get(message.id);if(cached?.source===message&&cached.key===key)return cached.value;
    const value=runtimeConversationMessage(message,notes,claimPosition,preview);
    messageCache.current.set(message.id,{source:message,key,value});return value;});
  },[state.messages,state.inactiveInteractions,claimPosition,receipt]);
  const runtime = useExternalStoreRuntime({ messages, convertMessage: useCallback((message: ThreadMessageLike) => message,[]), isRunning: state.isRunning, isSendDisabled: !canAcceptInput(connected,state.upgrade),
    adapters:{attachments:attachmentOwner},
    onNew,
  });
  useLayoutEffect(()=>{let previous=runtime.thread.getState().messages;
    return runtime.thread.subscribe(()=>{const actual=runtime.thread.getState().messages;
      const idsChanged=actual.length!==previous.length||actual.some((m,i)=>m.id!==previous[i]?.id);
      const changed=idsChanged||actual.some((m,i)=>m.metadata.custom!==previous[i]?.metadata.custom);previous=actual;
      if(changed)setState(old=>({...old}));
    });
  },[runtime]);
  const runtimeMessages=runtime.thread.getState().messages;
  const canOpenTask=!!(connected&&state.history&&state.features?.taskConversation);
  const messagesWithFiles=useMemo(()=>new Set(state.artifacts?.filter(isStandaloneArtifact).map(file=>file.messageId)),[state.artifacts]);
  const rows=useMemo(()=>{
    let previous:ReplyPosition|undefined;
    let entryVisible=false;
    return runtimeMessages.flatMap((row,index)=>{
      const metadata=row.metadata.custom;
      const message=metadata.original as WebState['messages'][number]|undefined;
      if(!alive.has(row.id)||message?.id!==row.id||!isVisibleConversationMessage(message))return [];
      const presentation=metadata.activityPresentation as ActivityPresentation|undefined;
      const current=replyPosition(message,row.content.some(part=>isAnswerPart(part,presentation)));
      const notes=metadata.inactiveInteractions as WebState['inactiveInteractions'];
      const hasFiles=messagesWithFiles.has(row.id);
      if(message.process?.sourceKind==='scheduled'&&['running','completed'].includes(message.status)&&
         !hasAssistantBubble(message,current.hasBody,hasFiles)&&!message.archiveSource&&
         !message.createdTasks?.length&&!message.receipts?.length&&!message.interaction&&!notes?.length&&
         !message.process.items.some(processStartFailure)&&!hasRuntimeMessageActions(message)&&!visibleMessageSources(message.sources).length)return [];
      const continuesTask=continuesReplyTask(previous,current,entryVisible,canOpenTask);
      if(!emptyWorkerProcess(current,notes,hasFiles)){
        if(!continuesTask)entryVisible=canOpenTask&&!!current.task;
        previous=current;
      }
      return [{id:row.id,index,continuesTask}];
    });
  },[runtimeMessages,alive,messagesWithFiles,canOpenTask]);
  const virtualizer=useVirtualizer({count:rows.length,getScrollElement:()=>viewport.current,
    getItemKey:index=>rows[index].id,estimateSize:()=>180,overscan:8,scrollMargin:listTop,
    anchorTo:'start',followOnAppend:false,
    rangeExtractor:range=>{
      const indexes=new Set(defaultRangeExtractor(range));
      const pins=readingPins(),pending=reader.current.pending;
      if(pending?.id)pins.add(pending.id);
      if(pending&&(pending.kind==='latest'||pending.kind==='initialize')&&rows.length)indexes.add(rows.length-1);
      rows.forEach((row,index)=>{if(pins.has(row.id))indexes.add(index);});
      // Keep the entire native selection span mounted, including its interior.
      const selection=window.getSelection(),selected=[selection?.anchorNode,selection?.focusNode].map(node=>{
        const element=node instanceof Element?node:node?.parentElement;
        return rows.findIndex(row=>row.id===element?.closest<HTMLElement>('[data-conversation-message]')?.dataset.conversationMessage);
      });
      if(selection&&!selection.isCollapsed&&selected.every(index=>index>=0))for(let i=Math.min(...selected);i<=Math.max(...selected);i++)indexes.add(i);
      return [...indexes].sort((a,b)=>a-b);
    },
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange=(item,_delta,instance)=>{const index=rows.findIndex(row=>row.id===anchor.current?.id);return index>=0?item.index<index:item.end<=(instance.scrollOffset??0);};
  const virtualRows=virtualizer.getVirtualItems();
  const favoriteRows=virtualRows.flatMap(({index})=>{
    const message=runtimeMessages[rows[index]?.index]?.metadata.custom.original as WebState['messages'][number]|undefined;
    return message?[message]:[];
  });
  useLayoutEffect(()=>{
    const view=viewport.current;
    if(!view||view.clientHeight<=0)return;
    const saved=anchor.current,next=saved?.next;
    const position=reader.current.pending;
    // The preview can disappear with its row. Use the next visible row's saved offset.
    if(saved&&next&&saved.version===userScroll.current&&alive.has(saved.id)&&
       (!position||position.kind==='preserve'&&position.id===saved.id)&&
       !rows.some(row=>row.id===saved.id)&&rows.some(row=>row.id===next.id)){
      anchor.current={...next,version:saved.version};
      reader.current.pending={kind:'preserve',scope:positionScope(),navigation:navigation.current,user:saved.version,id:next.id};
    }
    const pending=reader.current.pending;
    if(!pending)return;
    const origin=pending.origin;
    if(pending.scope!==positionScope()||pending.navigation!==navigation.current||pending.user!==userScroll.current||origin&&!currentOrigin(origin)){reader.current.pending=undefined;return;}
    if(pending.kind==='selection')return;
    const target=history.current.messages,actual=runtime.thread.getState().messages;
    const committed=runtimeMessages===actual&&state.messages.length===target.length&&state.messages.every((m,i)=>m===target[i])&&messages.length===actual.length&&messages.every((m,i)=>actual[i]?.id===m.id&&actual[i].metadata.custom===m.metadata?.custom);
    const latest=pending.kind==='latest'||pending.kind==='initialize';
    if(!committed||latest&&(!reader.current.connected||history.current.archived||pending.recent!==history.current.recent))return;
    const index=latest?rows.length-1:rows.findIndex(row=>row.id===pending.id);
    const element=index>=0?document.getElementById('message-'+rows[index].id):null;
    if(index>=0&&!element)return;
    const resume=pending.kind==='resume'?pending.from:null;
    if(!latest&&pending.id&&index<0){
      if(resume&&history.current.archived)return;
      if(resume)setReturnPoint(null);
      reader.current.pending=undefined;
      if(origin)origin.onUnavailable();
      else setPageNotice('原阅读位置已变化，可查看最新消息');
      return;
    }
    const wake=()=>{if(reader.current.frame!==undefined)return;
      reader.current.frame=requestAnimationFrame(()=>{reader.current.frame=undefined;
        if(reader.current.pending===pending&&pending.scope===positionScope()&&pending.navigation===navigation.current&&pending.user===userScroll.current)setState(old=>({...old}));
      });
    };
    if(reader.current.frame!==undefined)return;
    const height=element?.getBoundingClientRect().height??0;
    const center=(view.clientHeight-height)/2;
    const offset=resume?(resume.top<=-height?0:resume.top)
      :pending.kind==='preserve'?anchor.current?.top??0:origin?Math.max(20,center):center;
    const raw=latest?view.scrollHeight-view.clientHeight:element?view.scrollTop+element.getBoundingClientRect().top-view.getBoundingClientRect().top-offset:view.scrollTop;
    // A detached page may end at the target. Wait for more rows before clamping.
    if(resume&&history.current.archived&&raw>view.scrollHeight-view.clientHeight+1){
      if(pending.retryAround)void loadPage('resume',resume.id);
      return;
    }
    // Content can shrink past the saved offset. Confirm the reachable position.
    const desired=Math.min(Math.max(0,raw),Math.max(0,view.scrollHeight-view.clientHeight));
    if(!pending.positioned){
      pending.positioned=true;reader.current.gesture=false;
      if(element&&!latest)anchor.current={id:rows[index].id,top:offset,version:userScroll.current};
      if(latest&&index>=0)virtualizer.scrollToIndex(index,{align:'end'});
      else virtualizer.scrollToOffset(desired);
      wake();return;
    }
    // The command's native readback and newly mounted rows can arrive after
    // this commit. Keep the same transaction through measurement/calibration.
    if(Math.abs(view.scrollTop-desired)>=1){virtualizer.scrollToOffset(desired);wake();return;}
    if(Math.abs((virtualizer.scrollOffset??view.scrollTop)-view.scrollTop)>=1){wake();return;}
    virtualizer.cancelScroll();
    if(origin&&height&&narrowPreview&&canvasOpen){
      canvasTrigger.current=null;
      closeCanvas();
      origin.generation=previewScope.current.generation;
      origin.source=undefined;
      pending.positioned=false;
      return;
    }
    if(origin&&height&&element&&!pending.focused){
      pending.focused=true;
      element.focus({preventScroll:true});
      // Focus can remount measured neighbors. Keep the same target through that reflow.
      wake();
      return;
    }
    reader.current.pending=undefined;
    if(latest||resume){
      if(latest)setHasNewContent(false);
      setReturnPoint(null);anchor.current=null;captureAnchor();
      if(!history.current.archived)setPageNotice('');
    }
    else if(pending.kind==='around'&&element){
      if(origin&&!height){origin.onUnavailable();return;}
      if(!origin)(height?element:view).focus({preventScroll:true});
      setPageNotice(value=>value.startsWith('后续消息')?value:'');
      if(height){
        const bubble=element.querySelector('.message-bubble-row > :is(.user-message-bubble,.assistant-message-bubble)')??element;
        originHighlight.current?.cancel();
        const colors=window.matchMedia('(forced-colors: active)').matches;
        const hold=colors?{outline:'2px solid Highlight',outlineOffset:'-2px'}:{backgroundColor:'var(--marked)',boxShadow:'inset 0 0 0 1px var(--marked-edge)'};
        const reduced=colors||window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const appearance=getComputedStyle(bubble);
        originHighlight.current=bubble.animate(reduced?[hold,hold]:[
          hold,{...hold,offset:4200/4900,easing:'ease-out'},
          {backgroundColor:appearance.backgroundColor,boxShadow:appearance.boxShadow},
        ],{id:'task-original',duration:4900});
      }
      if(pending.quote&&!pending.quote.whole){
        pending.kind='selection';reader.current.pending=pending;
        const commit=guardPosition();
        void selectQuote(pending.quote,write=>{
          if(reader.current.pending!==pending)return false;
          const applied=commit(()=>{reader.current.pending=undefined;write();setState(old=>({...old}));});
          if(applied&&height)updateReturnPoint(pending.from);
          return applied;
        });
      }else{
        if(pending.quote)showQuoteNote(pending.quote);
        captureAnchor();
        if(height)updateReturnPoint(pending.from);
      }
    }
    else if(pending.kind==='preserve')captureAnchor();
    else measureReader();
  });
  useEffect(()=>{beforeAttempt.current='';},[connected]);
  useEffect(()=>{
    const view=viewport.current,cache=history.current;
    if(!connected||!view||view.scrollTop>300||!reader.current.initializedThread||reader.current.pending||pageBusy||!cache.before)return;
    const selection=window.getSelection();
    if(!reader.current.gesture&&selection&&!selection.isCollapsed&&view.contains(selection.anchorNode))return;
    const attempt=JSON.stringify([positionScope(),cache.range,cache.before,state.history?.page.revision,userScroll.current]);
    if(beforeAttempt.current===attempt)return;beforeAttempt.current=attempt;void loadPage('before');
  });
  const artifacts=state.artifacts??[];
  const closeCanvas=()=>{
    if(!canLeaveImage())return;
    setTaskOpenFailure(undefined);
    const tabs=previewTabs.tabs.filter(tab=>!('kind'in tab)||tab.kind!=='draft-image');
    const draftTab=activePreviewTab&&'kind'in activePreviewTab&&activePreviewTab.kind==='draft-image'?activePreviewTab:undefined;
    const activeId=draftTab?(draftTab.returnTo??tabs.at(-1)?.id??null):activePreviewTab?.id??null;
    if(tabs.length!==previewTabs.tabs.length)setPreviewTabs(old=>({...old,tabs,activeId}));
    updatePreviewScope(false,activeId);setAnnotationFocus(undefined);captureAnchor();setCanvasOpen(false);
  };
  const activeCloseButton=useRef<HTMLButtonElement>(null);
  const closeFromMenu=useEffectEvent(()=>{
    if(previewBlockedByModal())return;
    if(!canvasOpen)return 'hide' as const;
    if(!previewTabs.tabs.length)return closeCanvas();
    activeCloseButton.current?.click();
  });
  useLayoutEffect(()=>window.homerBrowserPreview?.onCloseCurrent?.(closeFromMenu),[]);
  const selectArtifact=(id:string)=>{
    const tab=previewTabs.tabs.find(tab=>tab.id===id);if(!tab||id===previewTabs.activeId||!canLeaveImage())return;
    setTaskOpenFailure(undefined);
    updatePreviewScope(true,id);canvasTrigger.current=tab.trigger??null;setAnnotationFocus(undefined);
    setPreviewTabs(old=>({...old,activeId:id}));
  };
  const closeArtifact=async(id:string,onClosed?:(refocus:boolean)=>void)=>{
    const tab=previewTabs.tabs.find(tab=>tab.id===id);
    const page=tab&&'kind'in tab&&tab.kind==='browser'?tab.page:tab&&!('kind'in tab)&&!tab.resource?browser.pages.find(p=>!p.resource&&p.source.kind==='attachment'&&p.source.assetId===tab.assetId&&p.source.revision===tab.revision):undefined;
    const gesture=previewFocusGesture.current,focused=document.activeElement;
    if(page&&closingPages.current.has(page.id))return;
    if(page&&id===previewTabs.activeId)previewScope.current.generation++;
    const scope=previewScope.current.generation;
    if(page){
      closingPages.current.add(page.id);
      try{await window.homerBrowserPreview?.control({pageId:page.id,threadId:state.threadId,action:'close'});}
      catch{setPageNotice('网页关闭未确认，已保留预览。');return;}
      finally{closingPages.current.delete(page.id);}
    }
    const remove=(old:typeof previewTabs)=>{
      const at=old.tabs.findIndex(tab=>tab.id===id);if(at<0)return old;
      const tabs=old.tabs.filter(tab=>tab.id!==id);
      return {...old,tabs,activeId:id===old.activeId?(tabs.find(tab=>tab.id===old.tabs[at]?.returnTo)??tabs[Math.min(at,tabs.length-1)])?.id??null:old.activeId};
    };
    const {tabs,activeId}=remove(previewTabs);if(tabs===previewTabs.tabs)return;
    const returnsToMain=tab&&'kind'in tab&&tab.kind==='task'&&!!tab.returnMessageId&&!tab.returnTo;
    const closeForFocus=narrowPreview&&returnsToMain;
    const current=scope===previewScope.current.generation;
    if(current&&!closeForFocus)onClosed?.(gesture===previewFocusGesture.current&&focused===document.activeElement);
    if(id===previewTabs.activeId&&current){
      setTaskOpenFailure(undefined);
      updatePreviewScope(tabs.length>0&&!closeForFocus,activeId);setAnnotationFocus(undefined);
      if(returnsToMain){
        const trigger=tab.trigger;
        canvasTrigger.current=trigger??null;
        if(activeId&&!closeForFocus){
          const generation=previewScope.current.generation;
          requestAnimationFrame(()=>{
            const focused=document.activeElement;
            if(generation===previewScope.current.generation&&trigger?.getClientRects().length
              &&(focused===document.body||focused?.matches('#canvas-panel [role=tab][aria-selected=true]')))trigger.focus({preventScroll:true});
          });
        }
      }else if(activeId)canvasTrigger.current=tabs.find(tab=>tab.id===activeId)?.trigger??null;
      if(!activeId||closeForFocus){captureAnchor();setCanvasOpen(false);}
    }
    if(tab&&'kind'in tab&&tab.kind==='task')taskViews.current.delete(JSON.stringify([state.history?.readEpoch,tab.task.id]));
    setPreviewTabs(remove);
  };
  function openPreviewHome(trigger:HTMLElement){
    if(!canLeaveImage())return;
    canvasTrigger.current=trigger;
    if(!canvasOpen)captureAnchor();
    setAnnotationFocus(undefined);
    updatePreviewScope(true,previewHomeTab.id);
    setPreviewTabs(old=>({...old,tabs:placePreviewTab(old.tabs,{...previewHomeTab,trigger}),activeId:previewHomeTab.id}));
    setCanvasOpen(true);
  }
  function reopenPreview(trigger:HTMLElement){
    if(!activePreviewTab){openPreviewHome(trigger);return;}
    canvasTrigger.current=trigger;
    updatePreviewScope(true,activePreviewTab.id);
    captureAnchor();
    setCanvasOpen(true);
  }
  function claimPreviewOpen(){
    if(!canLeaveImage())return;
    const generation=++previewScope.current.generation,scope=positionScope();
    return ()=>generation===previewScope.current.generation&&scope===positionScope();
  }
  async function openTaskConversation(taskId:string,trigger:HTMLElement,summary?:OverviewTask){
    if(!state.history)return;
    const current=claimPreviewOpen();if(!current||canvasOpen&&activePreviewTab?.id==='task:'+taskId)return;
    const unavailable='暂时无法打开事项，请重试。';
    setPageNotice(notice=>notice===unavailable?'':notice);
    setTaskOpenFailure(undefined);
    const id='task:'+taskId;
    const origin=trigger.closest('#canvas-panel')?activePreviewTab?.id:undefined;
    const returnTo=origin===id?undefined:origin;
    const returnMessageId=trigger.closest('[data-task-reference], #canvas-panel [data-message-task]')
      ?.closest<HTMLElement>('[data-conversation-message]')?.dataset.conversationMessage;
    const existing=previewTabs.tabs.find(tab=>tab.id===id);
    let task=existing&&'kind'in existing&&existing.kind==='task'?existing.task:summary;
    if(!task){
      try{
        const response=await fetch('/api/tasks/'+encodeURIComponent(taskId)+'/summary');
        const result:TaskDetail=await response.json();
        if(!current()||!reader.current.connected)return;
        if(!response.ok||result.overview?.id!==taskId)throw Error('task_overview_unavailable');
        task=result.overview;
      }catch{
        if(current()&&reader.current.connected){
          if(origin)setTaskOpenFailure(origin);
          else setPageNotice(unavailable);
        }
        return;
      }
    }
    if(!canLeaveImage())return;
    canvasTrigger.current=trigger;updatePreviewScope(true,id);if(!canvasOpen)captureAnchor();
    setAnnotationFocus(undefined);
    const tab={kind:'task' as const,id,title:taskName(task).text,task,trigger,returnTo,returnMessageId};
    setPreviewTabs(old=>({...old,tabs:old.tabs.some(item=>item.id===id)
      ?old.tabs.map(item=>item.id===id&&origin!==id?{...item,trigger,returnTo,returnMessageId}:item):[...old.tabs,tab],activeId:id}));
    setCanvasOpen(true);
  }
  function taskOrigin(trigger:Element|null|undefined){
    return trigger?.closest('[data-task-conversation]')&&activePreviewTab&&'kind'in activePreviewTab&&activePreviewTab.kind==='task'?activePreviewTab.id:undefined;
  }
  const openSchedules=(trigger:HTMLElement,fromHome=false)=>{
    if(!claimPreviewOpen())return;
    canvasTrigger.current=trigger;updatePreviewScope(true,'schedules');setAnnotationFocus(undefined);if(!canvasOpen)captureAnchor();
    setPreviewTabs(old=>({...old,tabs:placePreviewTab(old.tabs,{id:'schedules',kind:'schedules',title:'定时任务',trigger},fromHome),activeId:'schedules'}));setCanvasOpen(true);
  };
  function openFavorites(trigger:HTMLElement,fromHome=false){
    if(!claimPreviewOpen())return;
    if(canvasOpen&&previewTabs.activeId==='favorites')favorites.refresh();
    canvasTrigger.current=trigger;updatePreviewScope(true,'favorites');setAnnotationFocus(undefined);
    if(!canvasOpen)captureAnchor();
    setPreviewTabs(old=>({...old,tabs:placePreviewTab(old.tabs,{id:'favorites',kind:'favorites',title:'收藏',trigger},fromHome),activeId:'favorites'}));
    setCanvasOpen(true);
  }
  async function openFromPreviewHome(trigger:HTMLElement,url?:string){
    const bridge=window.homerBrowserPreview;
    if(!bridge?.openHome)return;
    const current=claimPreviewOpen();if(!current)return;
    const result=await bridge.openHome({threadId:state.threadId,url});
    if(!result)return;
    const target={pageId:result.page.id,threadId:result.page.threadId};
    if(!current()){
      if(result.created)await bridge.control({...target,action:'close'});
      return;
    }
    if(result.created)await bridge.control({...target,action:'accept-home'});
    if(current())showBrowser(result.page,undefined,false,undefined,trigger,{created:result.created});
  }
  function requestBrowserPage(source:Parameters<typeof openBrowserPreview>[1],show:(page:BrowserPage)=>void,url?:string,onError?:(error:Error)=>void,origin?:import('../src/browser-preview').PreviewWebOrigin){
    const current=claimPreviewOpen();if(!current)return;
    void openBrowserPreview(state.threadId,source,url,false,origin)
      .then(page=>{if(current())show(page);}).catch(error=>{if(current()){if(onError)onError(error);else setPageNotice(error.message);}});
  }
  function artifactOriginal(file:CanvasArtifact){
    if(file.localOriginal)return '/api/media/'+[file.messageId,file.assetId,file.revision].map(encodeURIComponent).join('/');
  }
  const openArtifact=(input:CanvasArtifact,trigger?:HTMLElement,annotation?:PreviewFocus,fixedText=false)=>{
    if(!claimPreviewOpen())return;
    const {kind:_kind,...file}=input as CanvasArtifact&{kind?:'attachment'};
    const destination=window.homerBrowserPreview&&!mobileView&&!fixedText&&!file.sourceView&&!file.imageHistory?artifactOriginal(file):undefined;
    if(destination){
      openLocalFile(file.messageId,destination,file.title,trigger,annotation);
      return;
    }
    const active=trigger??document.activeElement;
    const returnTo=taskOrigin(active);
    const origin=active instanceof HTMLElement&&!active.closest('#canvas-panel')?active:undefined;
    if(origin)canvasTrigger.current=origin;
    const native=browser.pages.find(p=>!p.resource&&p.source.kind==='attachment'&&p.source.messageId===file.messageId&&p.source.assetId===file.assetId&&p.source.revision===file.revision&&p.source.sha256===file.sha256);
    if(window.homerBrowserPreview&&!fixedText&&!file.sourceView&&(native||!window.homerBrowserPreview.file&&/\.html?$/i.test(file.title))){
      if(native)showBrowser(native,annotation,false,returnTo);
      else requestBrowserPage({kind:'attachment',messageId:file.messageId,assetId:file.assetId,revision:file.revision,sha256:file.sha256,title:file.title},
        page=>showBrowser(page,annotation,false,returnTo));
      return;
    }
    setAnnotationFocus(annotation?{...annotation,nonce:crypto.randomUUID()}:undefined);
    if(canvasOpen&&canvasArtifact?.id===file.id&&canvasArtifact.sourceView===file.sourceView&&!file.imageHistory&&!canvasArtifact.imageHistory)return;
    if(!canvasOpen)captureAnchor();
    updatePreviewScope(true,file.id);
    setPreviewTabs(old=>{
      const existing=old.tabs.some(tab=>tab.id===file.id);
      return {...old,tabs:existing?old.tabs.map(tab=>tab.id===file.id?{...tab,sourceView:file.sourceView,nativeSource:file.nativeSource,imageHistory:file.imageHistory,trigger:origin,returnTo}:tab):[...old.tabs,{...file,trigger:origin,returnTo}],activeId:file.id};
    });setCanvasOpen(true);
  };
  function showBrowser(page:BrowserPage,focus?:PreviewFocus,keepFileTab=false,returnTo?:string,trigger?:HTMLElement,fromHome?:{created:boolean}){
    if(page.threadId!==state.threadId||!canLeaveImage())return;
    if(trigger?.isConnected)canvasTrigger.current=trigger;
    const id=page.id;updatePreviewScope(true,id);if(!canvasOpen)captureAnchor();
    setAnnotationFocus(focus?{...focus,nonce:crypto.randomUUID()}:undefined);
    setPreviewTabs(old=>{
      const source=page.source;
      const tabs=old.tabs.filter(tab=>{
        if(source.kind==='attachment'&&!page.resource&&!('kind'in tab)&&!tab.resource)return tab.messageId!==source.messageId||tab.assetId!==source.assetId||tab.revision!==source.revision||tab.sha256!==source.sha256;
        if(!keepFileTab&&source.kind==='message-file'&&'kind'in tab&&tab.kind==='message-file')return tab.messageId!==source.messageId||tab.destination!==source.destination||tab.resource!==source.resource;
        return true;
      });
      const existing=tabs.find(tab=>tab.id===id);
      const tab=existing??{kind:'browser',id,title:page.title,page,trigger,returnTo};
      // Native page notifications can arrive before the homepage open returns.
      const next=placePreviewTab(fromHome?.created?tabs.filter(item=>item.id!==id):tabs,tab,!!fromHome);
      return {...old,tabs:existing&&(trigger||returnTo)?next.map(tab=>tab.id===id?{...tab,...(trigger?{trigger,returnTo}:{returnTo})}:tab):next,activeId:id};
    });setCanvasOpen(true);
  }
  function openLocalFile(messageId:string,destination:string,title:string,trigger?:HTMLElement,annotation?:PreviewFocus,resource?:string,sourceView?:true,nativeSource?:{pageId:string;document:number},navigation?:import('../src/browser-preview').PreviewFileNavigation,provider?:true,inlineImage?:true){
    if(!claimPreviewOpen())return;
    const id=JSON.stringify(['message-file',messageId,destination,resource,...(inlineImage?['inline-image']:[])]);
    if(trigger)canvasTrigger.current=trigger;
    updatePreviewScope(true,id);setAnnotationFocus(annotation?{...annotation,nonce:crypto.randomUUID()}:undefined);if(!canvasOpen)captureAnchor();
    setPreviewTabs(old=>{
      const existing=old.tabs.find(tab=>tab.id===id);
      const tab={kind:'message-file' as const,id,title,trigger,sourceView,returnTo:taskOrigin(trigger),messageId,destination,resource,nativeSource,navigation,provider,inlineImage,reload:existing&&'kind'in existing&&existing.kind==='message-file'?existing.reload+1:0};
      return {...old,tabs:existing?old.tabs.map(item=>item.id===id?tab:item):[...old.tabs,tab],activeId:id};
    });setCanvasOpen(true);
  }
  function openDocumentLink(source:Parameters<typeof openPreviewLink>[1],href?:string,sourceCurrent?:()=>Promise<boolean>,nativePage?:BrowserPage){
    if(previewKey!==previewScope.current.key)return;
    const claimed=claimPreviewOpen();if(!claimed)return;
    const current=async()=> (!sourceCurrent||await sourceCurrent())&&claimed();
    setPageNotice('');
    if(href===undefined){
      const existing=browser.pages.find(page=>page.source.kind===source.kind&&(
        source.kind==='message-file'&&page.source.kind==='message-file'&&source.messageId===page.source.messageId&&source.destination===page.source.destination&&source.resource===page.source.resource||
        source.kind==='attachment'&&page.source.kind==='attachment'&&source.messageId===page.source.messageId&&source.assetId===page.source.assetId&&source.revision===page.source.revision&&source.sha256===page.source.sha256));
      if(existing){showBrowser(existing,undefined,true);return;}
      void openBrowserPreview(state.threadId,source,undefined,false).then(async page=>{
        if(await current())showBrowser(page,undefined,true);
      }).catch(async error=>{if(await current())setPageNotice(error.message);});
      return;
    }
    if(/^https?:/i.test(href)&&window.homerBrowserPreview?.openWeb&&(source.kind==='message-file'||source.kind==='attachment')){
      void current().then(valid=>{
        const url=new URL(href);
        const browserSource={kind:'browser' as const,url:url.href,title:url.hostname};
        if(valid)requestBrowserPage(source.messageId==='local-preview'?browserSource:{...browserSource,messageId:source.messageId},
          page=>showBrowser(page),undefined,undefined,nativePage?{pageId:nativePage.id,document:nativePage.document,href}:undefined);
      }).catch(()=>{if(claimed())setPageNotice('链接无法打开。');});
      return;
    }
    const desktop=window.homerBrowserPreview;
    const directLink=source.kind==='message-file'&&(!nativePage||nativePage.directFile)&&desktop?.fileLink&&
      (isMessageFileLink(source.destination)||messageAttachmentDestination(source.destination))?desktop.fileLink:undefined;
    let destinations:string[]=[],linkedArtifacts:CanvasArtifact[]=[];
    if(directLink&&source.kind==='message-file'){
      const pages=[...taskViews.current.values()].flatMap(view=>view.pages);
      const message=state.messages.find(item=>item.id===source.messageId)??pages.flatMap(page=>page.messages).find(item=>item.id===source.messageId);
      linkedArtifacts=[...artifacts,...pages.flatMap(page=>page.artifacts??[])].filter(file=>file.messageId===source.messageId);
      const listed=linkedArtifacts.flatMap(file=>file.destination?[file.destination]:[]);
      destinations=[...new Set([...(message?(message.finalAnswers?.map(answer=>answer.text)??[message.text]).flatMap(messageFileDestinations):[]),...listed])].slice(0,200);
    }
    const result=directLink&&source.kind==='message-file'
      ?directLink({threadId:state.threadId,source,href,destinations,...(nativePage?.directFile?{page:{pageId:nativePage.id,document:nativePage.document}}:{})}).catch(async error=>{
        if(!String(error.message).includes('message_file_scope_denied')||!linkedArtifacts.some(file=>!file.destination))throw error;
        const target=await openPreviewLink(state.threadId,source,href);
        if('attachment'in target||'page'in target&&target.page.source.kind==='attachment')return target;
        throw error;
      })
      :openPreviewLink(state.threadId,source,href);
    void result.then(async result=>{
      if(!await current()||!canLeaveImage())return;
      const focus='heading'in result&&result.heading?{heading:result.heading}:undefined;
      if('page'in result){showBrowser(result.page,focus);return;}
      if('attachment'in result){
        const file=result.attachment;
        if(!file.resource&&file.sha256){
          openArtifact({...file,id:JSON.stringify([file.messageId,file.assetId,file.revision]),sha256:file.sha256},undefined,focus);
          return;
        }
        const tab={...file,id:JSON.stringify([file.messageId,file.assetId,file.revision,file.resource]),sha256:''};
        setAnnotationFocus(undefined);updatePreviewScope(true,tab.id);
        setPreviewTabs(old=>({...old,tabs:old.tabs.some(item=>item.id===tab.id)?old.tabs:[...old.tabs,tab],activeId:tab.id}));
        return;
      }
      const linked=!result.resource&&linkedArtifacts.find(file=>file.destination&&sameFileLink(file.destination,result.destination));
      if(linked){
        const heading=markdownFragment(result.destination)?.heading;
        openArtifact(linked,undefined,heading?{heading}:undefined);return;
      }
      openLocalFile(result.messageId,result.destination,result.title,undefined,undefined,result.resource,undefined,undefined,result.navigation,directLink?undefined:true);
    }).catch(error=>{
      if(claimed())setPageNotice(error.message==='message_file_scope_denied'?'这个文件未单独交付或链接，无法在预览中打开。':'链接无法打开（'+error.message+'）。');
    });
  }
  function openImageTab(tab:DraftImageTab|Extract<PreviewTab,{kind:'linked-image'}>,trigger?:HTMLElement){
    const active=trigger??(document.activeElement instanceof HTMLElement?document.activeElement:undefined);
    const returnTo=taskOrigin(active);
    if(!claimPreviewOpen())return;
    updatePreviewScope(true,tab.id);setAnnotationFocus(undefined);
    canvasTrigger.current=active??null;
    if(!canvasOpen)captureAnchor();
    setPreviewTabs(old=>({...old,tabs:[...old.tabs.filter(item=>item.id!==tab.id),{...tab,trigger:active,returnTo}],activeId:tab.id}));
    setCanvasOpen(true);
  }
  function openLinkedImage(src:string,title:string,trigger:HTMLElement){
    openImageTab({kind:'linked-image',id:JSON.stringify(['linked-image',src]),title,src},trigger);
  }
  function openInlineImage(messageId:string,destination:string,title:string,trigger:HTMLElement){
    openLocalFile(messageId,destination,title,trigger,undefined,undefined,undefined,undefined,undefined,undefined,true);
  }
  function openImageAttachment(messageId:string,asset:MediaView,trigger:HTMLElement,imageHistory?:ImagePreviewNotes){
    if(asset.state!=='ready'||asset.kind!=='image'||!asset.sha256){setPageNotice('图片的原件版本不可用。');return;}
    openArtifact({id:JSON.stringify([messageId,asset.assetId,asset.revision]),messageId,assetId:asset.assetId,revision:asset.revision,
      sha256:asset.sha256,title:asset.filename,size:asset.size,imageHistory},trigger,undefined,true);
  }
  function openFileAttachment(messageId:string,asset:MediaView,trigger:HTMLElement){
    openArtifact({id:JSON.stringify([messageId,asset.assetId,asset.revision]),messageId,assetId:asset.assetId,revision:asset.revision,
      sha256:asset.sha256??'',title:asset.filename,size:asset.size,localOriginal:asset.local},trigger);
  }
  function openBrowserLink(destination:string,trigger:HTMLAnchorElement,resources=artifacts){
    const returnTo=taskOrigin(trigger);
    const messageId=trigger.closest<HTMLElement>('[data-conversation-message]')?.dataset.conversationMessage;
    if(messageId&&(isMessageFileLink(destination)||messageAttachmentDestination(destination))){
      const attachment=messageAttachmentDestination(destination);
      if(attachment){
        const file=resources.find(item=>item.messageId===messageId&&(item.destination&&sameFileLink(item.destination,destination)||item.assetId===attachment.assetId&&item.revision===attachment.revision&&item.messageId===attachment.messageId));
        if(file)openArtifact(file,trigger);
        else setPageNotice('这个文件的交付版本不可用。');
        return true;
      }
      if(pairedFile){
        const title=(decodeMessageLink(destination)??destination).split(/[\\/]/).pop()||destination;
        openLocalFile(messageId,destination,title,trigger);
        return true;
      }
      if(!window.homerBrowserPreview||mobileView){
        setPageNotice('请在电脑端打开此本地文件。');
        return true;
      }
    }
    const local=!mobileView&&isMessageFileLink(destination);
    if(!window.homerBrowserPreview||!messageId||!local&&!/^https?:/.test(trigger.href))return false;
    canvasTrigger.current=trigger;
    if(local){
      const title=(decodeMessageLink(destination)??destination).split(/[\\/]/).pop()||destination;
      const existing=!window.homerBrowserPreview.file&&browser.pages.find(page=>page.source.kind==='message-file'&&
        page.source.messageId===messageId&&page.source.destination===destination&&!page.source.resource);
      if(existing)requestBrowserPage(existing.source,page=>showBrowser(page,undefined,false,returnTo),undefined,
        ()=>openLocalFile(messageId,destination,title,trigger));
      else openLocalFile(messageId,destination,title,trigger);
      return true;
    }
    requestBrowserPage({kind:'browser',messageId,url:trigger.href,title:trigger.textContent?.trim().slice(0,500)||new URL(trigger.href).hostname},
      page=>showBrowser(page,undefined,false,returnTo));
    return true;
  }
  function openBrowserSource(page:BrowserPage){
    const {source}=page;
    if(source.kind==='message-file')openLocalFile(source.messageId,source.destination,source.title,undefined,undefined,source.resource,true,page.directFile?{pageId:page.id,document:page.document}:undefined,undefined,page.directFile?undefined:true);
    else if(source.kind==='attachment')openArtifact({...source,id:JSON.stringify([source.messageId,source.assetId,source.revision]),sourceView:true,nativeSource:page.directFile?{pageId:page.id,document:page.document}:undefined});
  }
  function openBrowserReference(reference:PreviewRequest,id?:string,history=false,trigger?:HTMLElement,known?:CanvasArtifact){
    const native=!!window.homerBrowserPreview;
    const office=reference.kind==='text'&&reference.annotations?.[0]?.anchor?.representation==='office';
    const source=reference.source;
    const pairedImage=pairedFile&&history&&reference.kind==='image'&&source.kind==='message-file'&&
      messageAttachmentDestination(source.destination)?.messageId===source.messageId;
    const fixedHtml=reference.kind==='web'&&history&&source.kind==='attachment';
    if(!native&&!pairedImage&&!fixedHtml&&!(reference.kind==='text'&&(source.kind==='attachment'||office&&pairedOfficeReadEpoch)))return;
    const showImageGroup=history&&reference.kind==='image'&&reference.source.kind==='message-file';
    const focus=id===undefined&&!showImageGroup?undefined:{key:referenceKey(reference),id:id??'',...(history?{history:reference}:{})};
    if(reference.source.kind==='message-file'&&reference.source.messageId==='local-preview'){
      const {destination}=reference.source;
      const existing=browser.pages.find(page=>page.source.kind==='message-file'&&page.source.messageId==='local-preview'&&page.source.destination===destination);
      if(existing){if(!claimPreviewOpen())return;showBrowser(existing,focus,false,taskOrigin(trigger),trigger);return;}
    }
    if(reference.kind!=='web'&&reference.source.kind==='message-file'){
      const {messageId,destination,title}=reference.source;
      const activated=trigger?.closest<HTMLElement>('[data-preview-target]')?.dataset.previewTarget===destination;
      const anchor=reference.kind==='text'?reference.annotations?.find(note=>note.id===id)?.anchor:undefined;
      const sourceView=reference.kind==='text'&&!office&&(!messageAttachmentDestination(destination)||anchor?.representation!=='markdown');
      openLocalFile(messageId,destination,title,trigger,focus,reference.source.resource,sourceView?true:undefined,
        undefined,undefined,activated?undefined:reference.source.inlineImage,reference.source.inlineImage);
      return;
    }
    if(reference.source.kind==='attachment'){
      const source=reference.source;
      const matches=(item:CanvasArtifact)=>item.messageId===source.messageId&&item.assetId===source.assetId&&item.revision===source.revision&&item.sha256===source.sha256;
      const file=known??artifacts.find(matches);
      if(!file){
        const current=claimPreviewOpen();if(!current)return;
        const path='/api/media/'+[source.messageId,source.assetId,source.revision].map(encodeURIComponent).join('/')+'/origin';
        void fetch(path).then(async response=>{
          if(!response.ok)throw Error('preview_source_unavailable');
          const origin=await response.json() as import('../src/web-contract').ArtifactOrigin;
          const resolved=origin.files.find(matches);
          if(current())openBrowserReference(reference,id,history,trigger,resolved??{...source,id:JSON.stringify([source.messageId,source.assetId,source.revision])});
        }).catch(()=>{if(current())setPageNotice('批注来源已不可用，原备注仍保留。');});
        return;
      }
      const destination=artifactOriginal(file);
      if(native&&destination&&reference.kind!=='text'){
        const local={...reference,source:{kind:'message-file' as const,messageId:source.messageId,destination,title:source.title,...(reference.kind==='image'?{sha256:source.sha256}:{})}};
        openBrowserReference(local,id,history,trigger);
        return;
      }
      if(reference.kind!=='web'||!native&&fixedHtml||window.homerBrowserPreview?.file&&!browser.pages.some(page=>page.id===reference.page?.id&&page.url===reference.page.url)){
        openArtifact(reference.kind==='text'&&!office?{...file,sourceView:true}:file,trigger,focus,reference.kind==='text');return;
      }
    }
    if(reference.kind!=='web')return;
    const keepFileTab=reference.source.kind==='message-file'&&!markdownFragment(reference.source.destination)&&messageFileLineSuffix.test(decodeMessageLink(reference.source.destination)??'');
    const show=(page:BrowserPage)=>showBrowser(page,focus,keepFileTab,taskOrigin(trigger),trigger);
    const existing=browser.pages.find(page=>page.id===reference.page?.id&&page.url===reference.page.url);
    if(existing&&reference.source.kind!=='message-file'){if(!claimPreviewOpen())return;show(existing);return;}
    if(reference.source.kind==='message-file'&&window.homerBrowserPreview?.file){
      const {messageId,destination,title,resource}=reference.source;
      openLocalFile(messageId,destination,title,trigger,focus,resource);return;
    }
    requestBrowserPage(reference.source,show,reference.source.kind!=='message-file'&&reference.page?.url.startsWith('http')?reference.page.url:undefined);
  }
  const [,refreshInlineReceipts]=useState(0);
  const inlineEpoch=state.history?.readEpoch;
  useEffect(()=>{
    if(!draftReady||!connected||!state.threadId||activePages.current.interactions.checking)return;
    const prefix='homer-interaction:'+state.threadId+':';
    const active=new Set(state.interactions.map(item=>item.id));
    let records:{id:string;key:string}[];
    try{
      records=desktopDraft?desktopDraft.answers().map(({id})=>({id,key:'answer:'+id}))
        :Object.keys(sessionStorage).filter(key=>key.startsWith(prefix)&&key.endsWith(':draft'))
          .map(key=>({id:key.slice(prefix.length,-':draft'.length),key}));
    }catch{return;}
    const read=(key:string)=>desktopDraft?desktopDraft.read<InlineAnswerDraft>(key):storage.read<InlineAnswerDraft>(key);
    const pending=records.flatMap(({id,key})=>{
      const draft=read(key);
      return !active.has(id)&&draft?.pending?.interactionId===id&&draft.pending.requestId
        ?[{key,revision:draft.revision,requestId:draft.pending.requestId}]:[];
    });
    if(!pending.length)return;
    const controller=new AbortController();
    for(let start=0;start<pending.length;start+=80){
      const batch=pending.slice(start,start+80);
      const requestIds=batch.map(row=>row.requestId);
      void fetch('/api/history/receipts',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({requestIds,threadId:state.threadId,readEpoch:inlineEpoch})}).then(async response=>{
        if(!response.ok)return;
        const receipt=await response.json();
        if(controller.signal.aborted)return;
        const confirmed=new Set<string>(receipt.acceptedRequestIds);
        const cleared=batch.filter(row=>{
          const draft=read(row.key);
          if(!confirmed.has(row.requestId)||draft?.revision!==row.revision||draft.pending?.requestId!==row.requestId)return false;
          if(desktopDraft)void desktopDraft.write(row.key,undefined);
          else storage.write(row.key,undefined);
          return true;
        });
        if(cleared.length)refreshInlineReceipts(value=>value+1);
      }).catch(()=>{});
    }
    return()=>controller.abort();
  },[desktopDraft,draftReady,connected,state.threadId,inlineEpoch,state.interactions]);
  function renderInteraction(item:WebInteraction,docked=false){
    return <InteractionCard key={state.threadId+':'+item.id+(item.kind==='question'?':'+draftReady:'')}
      verified={(item.kind!=='question'||draftReady)&&connected&&state.upgrade.phase==='running'&&(docked||!activePages.current.interactions.checking)}
      item={item} threadId={state.threadId} readEpoch={state.history?.readEpoch} messages={state.messages}
      acceptedRequestIds={state.acceptedRequestIds??[]} onError={setError} onNotLive={interactionNotLive}
      desktopDraft={desktopDraft} onOpenTask={canOpenTask?openTaskConversation:undefined}
      onReveal={card=>{const reveal=()=>card.scrollIntoView({block:'nearest',behavior:'instant'});if(docked)reveal();else claimPosition()(reveal);}}
      onShowPreview={window.homerBrowserPreview?id=>{const page=browser.pages.find(value=>value.id===id);if(page)showBrowser(page);else setPageNotice('原网页已关闭。');}:undefined}
      structuredAnswers={!!state.features?.nativeQuestionAnswers}
      onSource={docked?id=>locateMessage(id):undefined} onSettled={docked?approvalSettled:undefined} checkingApproval={docked&&approvalRechecks.current.has(item.id)} onRecheckApproval={docked?()=>void recheckApproval(item.id):undefined}/>;
  }
  const approvalIndex=currentApproval?approvals?.items.findIndex(item=>item.id===currentApproval.id)??-1:-1;
  const approvalCount=approvals?.items.length??0;
  const approvalContent=currentApproval?<div className="composer-approval"
    onFocusCapture={()=>{approvalHadFocus.current=true;}}
    onBlurCapture={event=>{if(event.relatedTarget&&!event.currentTarget.contains(event.relatedTarget))approvalHadFocus.current=false;}}>
    {renderInteraction(currentApproval,true)}
    {approvalCount>1&&approvals&&<div className="approval-switch">
      <span role="status">待审批 {approvalIndex+1}/{approvalCount}</span>
      <button type="button" disabled={!connected||approvalIndex<=0} onClick={()=>void locateInteraction(approvals.items[approvalIndex-1]!.id,true)}>上一张</button>
      <button type="button" disabled={!connected||approvalIndex>=approvalCount-1} onClick={()=>void locateInteraction(approvals.items[approvalIndex+1]!.id,true)}>下一张</button>
    </div>}
  </div>:firstId&&<div className="composer-approval">
    <button type="button" className="approval-receipt-check" disabled={!connected||state.upgrade.phase!=='running'}
      onClick={()=>void recheckApproval(firstId,true)}>重新核对审批</button>
  </div>;
  const queueDrafts=(()=>{try{return Object.keys(sessionStorage).filter(key=>key.startsWith('homer-queue-edit:')).flatMap(key=>{const draft=storage.read<Pick<ConversationInput,'taskReferences'|'text'|'quote'|'quotes'|'resourceReference'|'resourceReferences'|'attachments'>>(key);return draft?[{key,...draft}]:[];});}catch{return [];}})();
  const questionDrafts=(state.inactiveInteractions??[]).filter(item=>item.kind==='question').flatMap(item=>{
    const key='homer-interaction:'+state.threadId+':'+item.id,draft=interactionDraft(key),pending=storage.read<ConversationInput>(key+':pending');
    const saved=desktopDraft?.read<UnconfirmedInput[]>('pending')?.filter(entry=>entry.input.interactionId===item.id).map(entry=>entry.input.text)??[];
    const text=[...new Set([draft.text,...Object.values(draft.answers),pending?.text??'',...saved].filter(value=>value.trim()))].join('\n\n');
    return text?[{id:item.id,text,expired:true}]:[];
  });
  for(const draft of desktopDraft?.answers()??[]){
    if(!draft.text||state.interactions.some(item=>item.id===draft.id))continue;
    const known=questionDrafts.find(item=>item.id===draft.id);
    if(known)known.text=[...new Set([known.text,draft.text])].join('\n\n');
    else questionDrafts.push({id:draft.id,text:draft.text,expired:false});
  }
  try{
    const prefix='homer-interaction:'+state.threadId+':';
    for(let n=0;n<localStorage.length;n++){
      const key=localStorage.key(n);if(!key?.startsWith(prefix)||!key.endsWith(':questions'))continue;
      const id=key.slice(prefix.length,-':questions'.length);
      if(state.interactions.some(item=>item.id===id)||questionDrafts.some(item=>item.id===id))continue;
      const text=Object.values(interactionDraft(prefix+id).legacy).join('\n\n');
      if(text.trim())questionDrafts.push({id,text,expired:false});
    }
  }catch{/* Old local drafts remain optional and never cause submission. */}

  const accountRequired=!mobileView&&!!window.homerDesktopAccount&&!connected&&state.upgrade.phase==='management'&&state.upgrade.code==='desktop_account_required';
  const processing=showMainProcessing(state,connected);
  const processingInline=processing&&!history.current.archived;
  const tailMessage=state.messages.at(-1);
  const hiddenScheduleTail=tailMessage?.process?.sourceKind==='scheduled'&&tailMessage.status==='running'&&
    rows.at(-1)?.id!==tailMessage.id;
  const indicator=useMainProcessingIndicator(processing,processingInline,viewport,messageList);
  const featureTour = mobileView ? undefined : window.homerDesktopFeatureTour;
  const customRecovery=invalidCustom!==undefined&&!mobileView&&!!window.homerDesktopAccount;
  const currentConnectionNotice=connected||accountRequired||customRecovery&&state.upgrade.phase==='management'&&state.upgrade.code==='desktop_chat_unavailable'?null:
    connectionNotice===undefined?connectionRecoveryNotice('',!!state.threadId,mobileView):connectionNotice;
  const feedback=connectionFeedback(currentConnectionNotice,error);
  const nativeFileBridge=useSyncExternalStore(subscribePairedBridge,pairedBridgeReady,()=>false);
  const pairedFile=mobileView&&connected&&state.features?.pairedFile===1;
  useEffect(()=>{
    if(!mobileView)return;
    window.addEventListener('homer-mobile-connect',probePairedBridge);
    probePairedBridge();
    return ()=>window.removeEventListener('homer-mobile-connect',probePairedBridge);
  },[]);
  useEffect(()=>{if(pairedFile&&state.features?.pairedTransfer===1)probePairedBridge();},[pairedFile,state.features?.pairedTransfer]);
  const pairedOfficeReadEpoch=pairedFile&&state.features?.pairedOffice===1?state.history?.readEpoch:undefined;
  const pairedTransfer=pairedFile&&nativeFileBridge&&state.features?.pairedTransfer===1;
  const previewActions:import('react').ContextType<typeof PreviewActionsContext>={
    canQuote:()=>previewComposer.current?.canQuote()??false,
    openQuote:(snapshot,trigger)=>previewComposer.current?.openQuote(snapshot,trigger)??false,
    quoteNotice:message=>previewComposer.current?.quoteNotice(message),
    appendQuote:quote=>previewComposer.current?.appendQuote(quote),
  };
  return <FavoritesProvider value={favorites}><BrowserPreviewContext.Provider value={{mobileOffline:mobileView&&!connected,pairedFile,pairedTransfer,pairedOfficeReadEpoch,pairedHtmlAvailable:pairedFile&&nativeFileBridge&&state.features?.pairedHtml===1,pairedHtmlReadEpoch:pairedFile&&state.features?.pairedHtml===1?state.history?.readEpoch:undefined,openLink:openBrowserLink,openReference:openBrowserReference,openFileAttachment,openImageAttachment,openDraftImage:openImageTab,openLinkedImage,openInlineImage}}><QuoteNavigationContext.Provider value={quote=>locateMessage(quote.messageId,quote.whole===true&&!quote.annotation?.trim()?undefined:quote)}><ScheduleNavigationContext.Provider value={connected?openScheduleDetail:undefined}><ArtifactsContext.Provider value={{files:artifacts,selectedId:canvasOpen?canvasArtifact?.id:undefined,open:openArtifact}}><AssistantRuntimeProvider runtime={runtime}><MessageLinkNavigation.Provider value={state.features?.historyMessageLink?id=>void locateMessage(id,undefined,undefined,true):undefined}><PreviewActionsContext.Provider value={previewActions}>
    <div className={canvasOpen?"app-shell canvas-open":"app-shell"} data-preview-settings-open={settingsOpen||undefined} data-android-chat={mobileView&&/\bAndroid\b/.test(navigator.userAgent)||undefined} data-native-titlebar={nativeTitlebar||undefined} data-narrow-preview={narrowPreview||undefined}>
      {featureTour && <DesktopFeatureTour bridge={featureTour}
        ready={accountRequired || (connected && !!state.threadId && state.upgrade.phase === 'running')}
        settingsActive={settingsOpen}
        returnFocus={() => (accountRequired
          ? viewport.current?.querySelector<HTMLButtonElement>('.desktop-account-onboarding .primary-button:enabled')
          : viewport.current?.closest('main')?.querySelector<HTMLElement>('.composer-input [contenteditable="true"]')) ?? viewport.current} />}
      <Group className="preview-layout" elementRef={setPreviewLayout} orientation="horizontal" disabled={narrowPreview} defaultLayout={{conversation:50,preview:50}}><Panel id="conversation" className="preview-main-panel" onResize={mobileView?undefined:({inPixels})=>{
        const compact=(statusBoundary?.getBoundingClientRect().width??inPixels)<620;
        if(compact===compactStatus)return;
        if(desktopSplit&&state.features?.taskOverview)beforeStatusLayoutChange();
        setCompactStatus(compact);
      }} minSize={desktopSplit?'300px':narrowPreview?'0px':statusDocked?'501px':nativeTitlebar?(state.features?.messageFavorites?'287px':'241px'):(state.features?.messageFavorites?'225px':'201px')}><div className="conversation-panel">
        <header className="conversation-header">
          <span className="header-name"><img src={homerLogo64} srcSet={`${homerLogo64} 64w, ${homerLogo256} 256w`} sizes="24px" alt="荷马" width={24} height={24} style={{borderRadius:0,objectFit:"contain"}} /><span className="header-brand-label" aria-hidden>荷马</span></span>
          <div className="header-actions">{mobileView?<MobileSettings startFeedback={startFeedback}/>:<DesktopSettings customInvalid={customRecovery} onCustomLater={()=>setDeferredCustom(invalidCustom)} desktopUpdate={window.homerDesktopUpdate?.check?desktopUpdate:null} onDesktopUpdate={desktopUpdateIntent} startFeedback={startFeedback} key={state.threadId} ref={accountSettings} onVisibilityChange={setSettingsOpen} onCaptureRecordingChange={setCaptureShortcutRecording}/>}{state.features?.taskOverview&&<TaskStatusPopover state={state} activeTaskId={canvasOpen&&activePreviewTab&&'kind'in activePreviewTab&&activePreviewTab.kind==='task'?activePreviewTab.task.id:undefined} wide={statusWide} collisionBoundary={desktopSplit?statusBoundary??undefined:undefined} pinned={statusPinned} onPinnedChange={setStatusPinned} previewModal={narrowPreview&&canvasOpen} onReference={connected?value=>previewComposer.current?.selectTask(value)??false:undefined} refreshKey={hostStateFrame.current} connected={connected} asideContainer={statusContainer} onBeforeLayoutChange={captureAnchor} onOpen={state.features.taskConversation?(task,trigger)=>void openTaskConversation(task.id,trigger,task):undefined}/>}{state.features?.messageFavorites&&<button type="button" aria-label="收藏" title="收藏" aria-expanded={canvasOpen&&activePreviewTab?.id==='favorites'} onClick={event=>openFavorites(event.currentTarget)}><Bookmark aria-hidden fill={canvasOpen&&activePreviewTab?.id==='favorites'?'currentColor':'none'}/></button>}<button type="button" aria-label="定时任务" title="定时任务" disabled={!state.history} onClick={event=>openSchedules(event.currentTarget)}><Clock3 size={18}/></button><button type="button" hidden={canvasOpen} {...(activePreviewTab&&'kind'in activePreviewTab&&activePreviewTab.kind==='message-file'?previewTargetProps(activePreviewTab):undefined)} aria-expanded={false} aria-controls="canvas-panel" onClick={event=>reopenPreview(event.currentTarget)} aria-label={previewCount?`预览，已打开 ${previewCount} 个标签`:'预览'} title="预览">
            <PanelRightIcon size={18}/>{previewCount>0&&<span className="status-entry-count" aria-hidden="true">{previewCount>99?'99+':previewCount}</span>}
          </button></div>
        </header>
      {!mobileView&&window.homerDesktopAccount&&<MemberNotice onCustomInvalid={setInvalidCustom}/>}
      {desktopUpdate?.status==='ready'&&!desktopUpdate.noticeHidden&&typeof desktopUpdate.version==='string'&&/^\d+\.\d+\.\d+$/.test(desktopUpdate.version)&&<aside className="mobile-update-notice" aria-label="桌面版本更新"><div className="mobile-update-row"><span role="status">{desktopUpdate.downloadPending?'发现新版本 ':'新版本 '}{desktopUpdate.version}{desktopUpdate.downloadPending?'':' 已准备好'}</span><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>desktopUpdateIntent('restart')}>{desktopUpdate.downloadPending?'下载并更新':'重启并更新'}</button><button type="button" aria-label="关闭更新提示" onMouseDown={event=>event.preventDefault()} onClick={event=>desktopUpdateIntent('dismiss',event.currentTarget.parentNode?.contains(document.activeElement)===true)}>×</button></div>{desktopUpdate.error&&<p role="status">{desktopUpdate.error==='update_busy'?'当前工作尚未结束，请稍后重试。':desktopUpdate.error==='update_unsaved'?'请先保存未提交的编辑，再重试。':['update_service_stopped','update_install_unconfirmed'].includes(desktopUpdate.error)?'服务已停止，更新尚未确认。请重新打开荷马后核对。':desktopUpdate.error==='update_metadata_unconfirmed'?'更新版本信息未确认，请核对安装包。':'未能确认重启更新，请重试。'}</p>}</aside>}
      {mobileUpdate&&<aside className="mobile-update-notice" aria-label="版本更新"><div className="mobile-update-row"><span role="status">有新版本 {mobileUpdate.version}</span><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>updateIntent('update-open')}>前往更新</button><button type="button" aria-label="关闭更新提示" onMouseDown={event=>event.preventDefault()} onClick={()=>updateIntent('update-dismiss')}>×</button></div>{mobileUpdate.openError&&<p role="status">未能打开下载页，请重试。</p>}</aside>}
      <div className="conversation-workspace"><main className="conversation">
        {state.orderWarning&&<div className="upgrade-banner" role="status">{state.orderWarning}</div>}
        {state.upgrade.reviewRequired && <div className="upgrade-banner" role="status">更新涉及用户身份或私有运行数据，当前版本继续可用。<a href="/settings/update">审阅更新</a></div>}
        {uiUpdate && !feedback?.refresh && <div className="upgrade-banner" role="status">界面更新已就绪，当前工作继续。<button type="button" onClick={()=>window.location.reload()}>刷新界面</button></div>}
        {feedback && <div className={feedback.tone==='error'?'error-banner':'connection-banner'} data-tone={feedback.tone} role={feedback.tone==='error'?undefined:'status'}>
          {feedback.tone==='waiting'&&<LoaderCircle size={15} aria-hidden/>}
          <span role={feedback.tone==='error'?'alert':undefined}>{feedback.text}</span>
          {feedback.refresh&&<button className="connection-refresh" onClick={()=>window.location.reload()}>刷新界面</button>}
          {error&&!feedback.refresh&&<button onClick={()=>setError("")} aria-label="关闭错误提示">×</button>}
        </div>}
        {state.threadId && state.upgrade.phase !== "running" && <div className="upgrade-banner" role="status">{serviceActivityNotice(state.upgrade)}</div>}
        <ComposerInputFocusContext.Provider value={focusEditor}><ThreadPrimitive.Root className="thread" onPointerDownCapture={noteOutsideReaderGesture} onKeyDownCapture={noteOutsideReaderGesture}>
          <div ref={viewport} className="thread-viewport" tabIndex={-1} style={{overflowAnchor:'none'}} onScroll={recordReaderScroll} onWheel={noteReaderGesture} onTouchStart={noteReaderGesture} onTouchMove={noteReaderGesture} onPointerDown={noteReaderGesture} onKeyDown={noteReaderGesture}
            onClickCapture={event=>{const target=event.target as Element,control=target.closest('[aria-expanded], summary');if(target.closest('[data-conversation-message]')&&control&&(control.tagName==='SUMMARY'?!control.parentElement?.hasAttribute('open'):control.getAttribute('aria-expanded')==='false'&&(control.getAttribute('aria-haspopup')??'false')==='false'&&control.getAttribute('role')!=='combobox'))captureAnchor();}}
            onClick={event=>{const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#message-"]');if(link){event.preventDefault();locateMessage(decodeURIComponent(link.hash.slice(9)));}}}>
            {readQuote&&readQuote.scope===positionScope()&&readQuote.row.isConnected&&<AnnotationReadPopover title="消息批注"
              excerpt={readQuote.quote.whole?undefined:readQuote.quote.text} comment={readQuote.quote.annotation??''}
              anchor={readQuote.range?{getBoundingClientRect:()=>readQuote.range!.getBoundingClientRect()}:readQuote.row}
              returnFocus={readQuote.row} boundary={viewport.current} initialFocus={false} onClose={()=>setReadQuote(undefined)}/>}
            {state.history&&<nav className="history-navigation" aria-label="对话记录分页">
              {history.current.before&&pageBusy&&<span role="status">正在读取更早消息…</span>}
              {history.current.archived&&connected&&!pageNotice&&!tailRead.current.blocked&&<span role="status">正在补齐后续消息…</span>}
              {history.current.stale&&<span role="status">较早记录可能已有更新。</span>}
              {history.current.inactiveMore&&<span role="status">本页还有失效交互记录未加载；旧提问和授权回调均不可继续提交，请从原事项核对。</span>}
              {pageNotice&&<p role="status">{pageNotice}</p>}
              {favorites.notice&&!(canvasOpen&&activePreviewTab?.id==='favorites')&&<p role="status">{favorites.notice}</p>}
            </nav>}

            {accountRequired&&<DesktopAccount onboarding/>}
            {connected && state.threadId && <ThreadPrimitive.Empty><div className="welcome"><img src={homerLogo256} srcSet={`${homerLogo64} 64w, ${homerLogo256} 256w`} sizes="(max-width: 480px) 58px, 70px" alt="" width={70} height={70} style={{borderRadius:0,objectFit:"contain"}} />
              <h1 className="welcome-title">一语成真。</h1>
              <p className="welcome-description">把想法告诉我，一起把它变成现实。</p>
              <div className="welcome-examples" aria-label="试试这样开始">
                {['帮我整理一份资料','和我一起规划一件事','帮我核对一份结果'].map(example => <button key={example} type="button" onClick={() => {setEditDraft({text:example,id:crypto.randomUUID(),source:'welcome'});focusEditor.current?.();}}>{example}</button>)}
              </div>
            </div></ThreadPrimitive.Empty>}
            <div className="messages" ref={messageList}><TaskPreviewNavigationContext.Provider value={canOpenTask?openTaskConversation:undefined}><MessageTimestamps messages={state.messages}><FavoriteMessageScope messages={favoriteRows}>
              {virtualRows.map((row,i)=><Fragment key={row.key}>
                <div aria-hidden="true" style={{height:Math.max(0,row.start-(virtualRows[i-1]?.end??listTop))}}/>
                <div data-index={row.index} data-processing-tail={processingInline&&row.index===rows.length-1||undefined}
                  data-continues-task={rows[row.index].continuesTask||undefined} ref={element=>{if(!element||element.querySelector('[data-conversation-message]'))virtualizer.measureElement(element);}} style={{display:'flow-root'}}><VirtualMessage id={rows[row.index].id} index={rows[row.index].index} measure={virtualizer.measureElement}/></div>
              </Fragment>)}
              <div aria-hidden="true" style={{height:Math.max(0,virtualizer.getTotalSize()-((virtualRows.at(-1)?.end??listTop)-listTop))}}/>
            </FavoriteMessageScope></MessageTimestamps></TaskPreviewNavigationContext.Provider>
              {processingInline&&<div className="processing-inline" style={hiddenScheduleTail?{marginTop:0}:undefined} ref={indicator.marker} aria-hidden="true"><span>AI 正在处理</span></div>}
            </div>
            {(['queue','interactions'] as const).map(kind=>(kind!=='queue'||!state.features?.queueDispatch)&&activePages.current[kind].checking&&<p key={kind} role="status">{kind==='queue'?'待发送页':'待答页'}正在核对；编辑草稿保留，提交暂不可用。<button type="button" disabled={!activePages.current[kind].needsRead} onClick={()=>void readActivePage(kind)}>重新核对</button></p>)}
            {!state.features?.queueDispatch&&activePages.current.queue.cursor>0&&<button type="button" disabled={activePages.current.queue.checking} onClick={()=>void readActivePage('queue',0)}>返回待发送首页</button>}
            {activePages.current.interactions.cursor>0&&<button type="button" disabled={activePages.current.interactions.checking} onClick={()=>void readActivePage('interactions',0)}>返回待答首页</button>}
            {!state.features?.queueDispatch&&state.history?.moreQueue&&<button type="button" disabled={activePages.current.queue.checking} onClick={()=>loadMore('queue')}>还有待发送记录，查看下一页</button>}
            {state.history?.moreInteractions&&<button type="button" disabled={activePages.current.interactions.checking} onClick={()=>loadMore('interactions')}>还有待答事项，查看下一页</button>}
            {queueDrafts.map(draft=><details className="queue-draft-recovery" key={draft.key}><summary>未提交的排队编辑草稿</summary><p style={{whiteSpace:'pre-wrap'}}>{draft.text}</p><MessageQuotes quotes={draftQuotes(draft)} tasks={taskReferencesOf(draft)}/>{referencesOf(draft).map(reference=><ResourceReferenceBlock key={referenceKey(reference)} reference={reference}/>)} {!!draft.attachments?.length&&<p>已保留 {draft.attachments.length} 个原附件引用；如另发消息，请重新添加文件。</p>}<button type="button" onClick={()=>setEditDraft({text:[draft.text,...draftQuotes(draft).map(quote=>quote.text+(quote.annotation?'\n批注：'+quote.annotation:''))].filter(Boolean).join('\n\n'),id:crypto.randomUUID()})}>{referencesOf(draft).length?'复制正文到输入草稿':'复制文字与引用到输入草稿'}</button></details>)}
            {questionDrafts.map(draft=><details className="queue-draft-recovery" key={draft.id}><summary>已保留的答复内容</summary><p>{draft.expired?'原问题已失效':'当前未找到有效的原问题'}；内容不会自动发送，接收情况以原请求回执为准。</p><p style={{whiteSpace:'pre-wrap'}}>{draft.text}</p><button type="button" onClick={()=>setEditDraft({text:draft.text,id:crypto.randomUUID()})}>复制到普通消息草稿</button></details>)}
            <div className="interaction-list">{state.interactions.filter(item=>!approvals||item.kind!=='authorization').map(item=>renderInteraction(item))}{state.elicitationInteractions?.map(item=>item.elicitation&&
              <div className="interaction-elicitation" key={state.threadId+':'+item.id}>
              {interactionTaskTitle(item,canOpenTask?openTaskConversation:undefined)}
              <McpElicitationCard id={item.id} form={item.elicitation} claimed={item.elicitationClaimed} verified={connected}
                isCurrent={()=>latestElicitations.current?.some(current=>current.id===item.id)===true}
                respond={elicitation=>post('/api/interactions/'+item.id,{elicitation})} onReceipt={text=>setElicitationReceipt({id:item.id,text})}/></div>)}
              {(nativeElicitationReceipt||elicitationReceipt)&&<p className="mcp-receipt" role="status">
                {nativeElicitationReceipt?.state==='resolved'?(nativeElicitationReceipt.action==='cancel'?'MCP 等待已结束。':'Codex 已结束本次回调。'):
                  nativeElicitationReceipt?.state==='awaiting_main'?'已接收本次决定，等待荷马回复原请求。':
                  nativeElicitationReceipt?.state==='expired'?'原 MCP 请求已失效。':
                  nativeElicitationReceipt?.state==='uncertain'?'本次决定的回传结果未确认。':
                  elicitationReceipt?.text||'已提交本次决定，等待 Codex 回调结束。'}</p>}</div>
            {!accountRequired&&<button type="button" className="scroll-latest" disabled={!history.current.archived&&isAtBottom&&!hasNewContent} onClick={jumpToReadingPoint}>↓ {hasNewContent&&'有新内容 · '}{returnPoint?'回到上次位置':'跳到底部'}</button>}
          </div>
          {processing&&<>
            <span className="sr-only" role="status">AI 正在处理</span>
            <img ref={indicator.sprite} className="processing-sprite" data-docked={indicator.docked} src={homerProcessing} width={40} height={40} alt=""/>
          </>}
          {customRecovery&&<CustomServiceNotice revision={invalidCustom} later={deferredCustom===invalidCustom}
           onAccount={edit=>accountSettings.current?.openAccount(edit)} onLater={()=>setDeferredCustom(invalidCustom)}/>}
          {draftReady&&<MainComposer desktopDraft={desktopDraft} draftReadFailed={draftReadFailed} receiptRevision={hostStateFrame.current} splitPreview={splitNativePreview} settingsOpen={settingsOpen} captureShortcutRecording={captureShortcutRecording} onAccount={!mobileView&&window.homerDesktopAccount?()=>accountSettings.current?.openAccount():undefined} annotationDraft={annotationDraft} bindPreview={value=>{previewComposer.current=value;}} bindFeedback={start=>{feedbackDraft.current=start;}} bindScopedSend={send=>{scopedSend.current=send;}}
           onScopedReceipt={result=>setScopeReceipts(old=>{
            const previous=old.get(result.input.requestId);
            if(previous?.input===result.input&&previous.state===result.state&&previous.code===result.code)return old;
            const next=new Map(old);
            if(previous?.state==='accepted'&&result.state!=='accepted')return old;
            if(result.state!=='pending')for(const [id,receipt] of next)if(id!==result.input.requestId&&receipt.state===result.state&&scopedTask(receipt.input)?.taskId===scopedTask(result.input)?.taskId)next.delete(id);
            next.set(result.input.requestId,result);return next;
           })} key={state.threadId} answerTarget={answerTarget?.historyThreadId===state.threadId?answerTarget:undefined} onAnswerTarget={item=>setAnswerTarget(item?{...item,historyThreadId:state.threadId}:undefined)} interactionsVerified={connected&&!activePages.current.interactions.checking} attachmentOwner={attachmentOwner} composerRuntime={runtime.thread.composer} bindAttachments={read=>{attachmentContext.current=read;}} state={state} connected={connected} onSend={sendInput} editDraft={editDraft} onQueueBusy={setComposerBusy} approvalContent={approvalContent} queueContent={<HomerMessageQueue processing={processing?{docked:indicator.docked,anchor:indicator.setQueueAnchor}:undefined} state={state} connected={connected} operations={queueOperations} editorBusy={composerBusy||(!state.features?.queueDispatch&&activePages.current.queue.checking)}/>}/>}
          <HomerSelectionToolbar key={'quote-'+state.threadId} viewport={viewport} />
        </ThreadPrimitive.Root></ComposerInputFocusContext.Provider>
      </main><div className="status-aside-slot" ref={setStatusContainer}/></div></div></Panel>{canvasOpen&&<><Separator className="preview-separator"/><Panel id="preview" className="preview-side-panel" minSize={narrowPreview?'0px':'181px'}><CanvasPanel activeCloseButton={activeCloseButton} narrow={narrowPreview} annotationDraft={annotationDraft} key={state.threadId} threadId={state.threadId} tabs={previewTabs.tabs} activeId={previewTabs.activeId} onOpenHome={openPreviewHome} homeActions={{
       schedules:state.history?trigger=>openSchedules(trigger,true):undefined,
       favorites:state.features?.messageFavorites?trigger=>openFavorites(trigger,true):undefined,
       open:!mobileView&&window.homerBrowserPreview?.openHome?openFromPreviewHome:undefined,
      }} taskContent={tab=>{
       if(!state.history||!draftReady)return null;
       const historyKey=JSON.stringify([state.history.readEpoch,tab.task.id]);
       let cache=taskViews.current.get(historyKey);
       if(!cache){cache={pages:[],before:null,revision:-1,details:false,task:tab.task};taskViews.current.set(historyKey,cache);}
       const original=(id:string,quote?:MessageQuote)=>{if(narrowPreview){canvasTrigger.current=null;closeCanvas();}locateMessage(id,quote);};
       const versions=state.taskHistoryRevisions;
       const taskRevision=versions?.byTask&&Number.isSafeInteger(versions.common)&&versions.common>=0?
        Math.max(versions.common,Object.hasOwn(versions.byTask,tab.task.id)?versions.byTask[tab.task.id]!:0):undefined;
       return <TaskConversation key={historyKey} cache={cache} readEpoch={state.history.readEpoch} threadId={state.threadId}
        revision={history.current.revision} taskRevision={taskRevision} taskTitleRevision={state.taskTitleRevision} overviewRevision={state.taskOverviewRevision} connected={connected} hostStateFrame={hostStateFrame.current}
        onTask={task=>setPreviewTabs(old=>({...old,tabs:old.tabs.map(item=>item.id===tab.id&&'kind'in item&&item.kind==='task'&&(item.task.revision!==task.revision||item.title!==taskName(task).text)?{...item,task,title:taskName(task).text}:item)}))}
        onOriginal={original} onOpenTask={canOpenTask?openTaskConversation:undefined} render={(page,view,locate,task,refresh,onScroll,onRows)=><TaskPreviewNavigationContext.Provider value={canOpenTask?openTaskConversation:undefined}><TaskReader key={task.id} page={page} view={view} locate={(id,quote)=>{invalidatePosition();locate(id,quote);}}
         original={(id,source,onUnavailable)=>locateMessage(id,undefined,{generation:previewScope.current.generation,source,onUnavailable})} task={task} state={state}
         connected={connected} onApproval={id=>{if(narrowPreview)closeCanvas();void locateInteraction(id,true);}} onSend={sendInput} submitScoped={(...args)=>scopedSend.current?scopedSend.current(...args):args[3](false)} taskUploads={uploads} desktopDraft={desktopDraft} draftReadFailed={draftReadFailed} scopeReceipts={scopeReceipts} refresh={refresh} onScroll={onScroll} onRows={onRows} openFile={openArtifact} openLink={openBrowserLink}/></TaskPreviewNavigationContext.Provider>}/>;
      }} favoriteContent={<TaskPreviewNavigationContext.Provider value={canOpenTask?openTaskConversation:undefined}>
        <PreviewActionsContext.Provider value={{...previewActions,favoriteQuote:{
          append:quote=>previewComposer.current?.appendFavoriteQuote(quote)??false,
          focus:()=>{
            if(narrowPreview){
              canvasTrigger.current=null;
              flushSync(closeCanvas);
            }
            focusEditor.current?.();
          },
        }}}>
          <FavoriteReader openFile={openArtifact} openLink={openBrowserLink} original={(id,source,onUnavailable,quote)=>
            locateMessage(id,quote?.whole===true?undefined:quote,{generation:previewScope.current.generation,source,onUnavailable,favorite:quote?undefined:true})}/>
        </PreviewActionsContext.Provider>
      </TaskPreviewNavigationContext.Provider>} scheduleContent={connected&&state.history?<ScheduledMessages key={state.history.readEpoch} threadId={state.threadId} readEpoch={state.history.readEpoch} refreshKey={hostStateFrame.current} onDetails={openScheduleDetail} onExample={example=>{
        const composer=previewComposer.current;
        if(!composer)return '暂时无法输入，请稍后重试。';
        return composer.insertScheduleExample(example,narrowPreview?()=>{canvasTrigger.current=null;closeCanvas();}:undefined);
      }} onReference={value=>{if(previewComposer.current?.selectSchedule(value)&&narrowPreview){canvasTrigger.current=null;closeCanvas();}}}/>:<p role="status" className="schedule-note">{connectionNotice?.text||"主对话暂不可用。"}</p>} notice={taskOpenFailure&&taskOpenFailure===activePreviewTab?.id?'暂时无法打开事项，请重试。':undefined} artifact={canvasArtifact} onSelectArtifact={selectArtifact} onCloseArtifact={closeArtifact} isCurrent={isCurrentPreview} onOpenLink={openDocumentLink} onSourceView={openBrowserSource} onNativeFile={page=>showBrowser(page,previewFocus,false,activePreviewTab?.returnTo,activePreviewTab?.trigger)} annotationFocus={previewFocus&&'key'in previewFocus?previewFocus:undefined} headingFocus={previewFocus&&'heading'in previewFocus?previewFocus:undefined} onLocationApproval={id=>{if(narrowPreview)closeCanvas();void locateInteraction(id);}} onClose={closeCanvas} imageControl={imagePreviewControl} captureImageDraft={captureImageDraft} draftImageHandoff={(tab,returnTo)=>previewSaveHandoff(tab.draftCurrent,tab.focusDraft,returnTo)} returnFocusTo={()=>canvasTrigger.current??false} onReference={addPreviewReference} referencesEnabled={!!state.features?.previewReferenceCollections} pdfAnnotations={!!state.features?.pdfAnnotations}/></Panel></>}</Group>
    </div>
    {connected&&state.history&&<ScheduleDetail threadId={state.threadId} readEpoch={state.history.readEpoch} refreshKey={hostStateFrame.current} scheduleId={scheduleSelection?.readEpoch===state.history.readEpoch?scheduleSelection?.id:undefined} onClose={()=>setScheduleSelection(undefined)} finalFocus={()=>scheduleTrigger.current?.isConnected?scheduleTrigger.current:document.querySelector<HTMLElement>('.canvas-tab[aria-selected=true], .header-actions button[aria-label="定时任务"]')}/>}
  </PreviewActionsContext.Provider></MessageLinkNavigation.Provider></AssistantRuntimeProvider></ArtifactsContext.Provider></ScheduleNavigationContext.Provider></QuoteNavigationContext.Provider></BrowserPreviewContext.Provider></FavoritesProvider>;
}
const mount=()=>createRoot(document.getElementById("homer-root")!).render(<HomerApp />);
const appearance=initializeAppearance();
if(appearance)void appearance.then(mount);else mount();
