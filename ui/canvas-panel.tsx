import {officeFormat,officeMime} from '../src/preview-office';
import {SqlitePreview} from './sqlite-preview';
import {OfficePreview} from './office-preview';
import {PdfPreview} from './pdf-preview';
import {canDecodePreviewText,decodePreviewText,isPatchFile,markdownPreview,MAX_PATCH_BYTES,PATCH_PREFIX_BYTES} from '../src/preview-text';
import {parsePreviewDiff} from '../src/preview-diff';
import {previewFileCanReveal,type MessageFileInfo,type PreviewFileNavigation,type PreviewFileResult} from '../src/browser-preview';
import {LazyMarkdownImage} from './lazy-media';
import {deliverPairedFile,mobileFileSaveReady,subscribePairedBridge} from './mobile-file-transfer';
import type {MobileFileOperation} from '../src/paired-transfer-contract';
import {mobileTransferConnection} from './mobile-connection';
import {BrowserPreviewContext,previewTargetProps} from './browser-preview';
import {MOBILE_DOWNLOAD_LIMIT_NOTICE,mobileDownloadNotice,saveBlob} from './file-download';
import {MOBILE_PACKET_BYTES} from '../src/mobile-channel';
import {useAnnotationDraft,type AnnotationDraft} from './annotation-draft';
import {referenceKey,referencesOf} from '../src/preview-reference';
import {Dialog} from '@base-ui/react/dialog';
import {Tabs} from '@base-ui/react/tabs';
import {Bookmark,ChevronRight,Clock3,FileIcon,Globe,PanelRight,Plus,XIcon} from 'lucide-react';
import {DialogContent,DialogTitle,DialogTrigger} from './vendor/assistant-ui/attachment-dialog';
import {createPortal} from 'react-dom';
import type {Annotation} from './vendor/agentation-3.1.2/index.mjs';
import {previewAnnotations,type PreviewSource} from '../src/preview-reference';
import {imageNotes,type PreviewRequest,type WebPreviewSource} from './preview-reference';
import {Component,useContext,useEffect,useSyncExternalStore,useLayoutEffect,useMemo,useRef,useState,type RefObject,type ReactNode} from 'react';
import {connectionFetch,mobileView} from './web-connection-client';
import {mobileFetch} from './mobile-request.js';
import {htmlPreviewKind} from './paired-html-session.js';
import {PairedHtmlPreview} from './paired-html-preview.js';
import {htmlPreviewShell} from '../src/html-preview';
import GithubSlugger from 'github-slugger';
import ReactMarkdown,{defaultUrlTransform,type Components} from 'react-markdown';
import {decodeMessageLink,isMessageFileLink,messageAttachmentDestination,messageFileLineSuffix} from '../src/message-links';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Highlight, SourceCodePreview } from './markdown-code';
import './canvas-panel.css';
import {ImageRoot,ImagePreview} from './vendor/assistant-ui/image';
import {FileDownload} from './vendor/assistant-ui/file';
import {CanvasSplitDocument,CanvasSplitBody} from './vendor/assistant-ui/canvas-split';
import {WebPreview} from './vendor/assistant-ui/web-preview';
import {remarkPreviewMath} from './preview-selection';
import {PreviewSelectionToolbar} from './preview-selection-toolbar';
import{BrowserPreview,AttachmentBrowserPreview}from'./browser-preview';
import{PreviewToolbar}from'./preview-toolbar';
import{PreviewImageViewport}from'./preview-image-viewport';
import{attachmentMoreItems,attachmentResourceItems,localFallbackReason,localMoreItems,PreviewFileFallback,PreviewMoreMenu,runPreviewMore,type PreviewMoreItem,type PreviewMenuCommand}from'./preview-more';
import{AnnotationButton}from'./annotation-button';
import type{BrowserPage}from'../src/browser-preview';
import {WebAnnotationHistory} from './web-annotation-history';
import {editableImage,PreviewImageEditor,type ImagePreviewNotes,type ImagePreviewControl,type SaveImageNotes} from './preview-image-editor';
import type {Element as HastElement,ElementContent,Root,RootContent} from 'hast';
import type {PreviewImportGuard,PreviewSaveHandoff,SavePreviewReference} from './preview-reference';
import {DiffViewer} from './vendor/assistant-ui/diff-viewer';
class PatchPreviewBoundary extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){return this.state.failed?this.props.fallback:this.props.children;}
}

export type CanvasArtifact = {id:string;title:string;messageId:string;assetId:string;revision:number;sha256:string;size?:number;resource?:string;destination?:string;localOriginal?:true;sourceView?:true;nativeSource?:{pageId:string;document:number};imageHistory?:ImagePreviewNotes};
type MessageFileTab={kind:'message-file';id:string;title:string;messageId:string;destination:string;reload:number;resource?:string;sourceView?:true;localPicked?:true;nativeSource?:{pageId:string;document:number};navigation?:PreviewFileNavigation;provider?:true;inlineImage?:true};
// A menu command cannot authorize a new disk read. Keep only this open tab's last result.
const tabReads=new WeakMap<MessageFileTab,{result:PreviewFileResult;restore?:boolean}>();
export type DraftImageTab={kind:'draft-image';id:string;title:string;read:(signal:AbortSignal)=>Promise<Blob>;annotationDraft:AnnotationDraft;image:{assetId:string;revision:number};highlight?:string;save:SaveImageNotes;focusDraft:()=>void;draftCurrent:PreviewImportGuard};
export const previewHomeTab={kind:'home',id:'preview-home',title:'打开内容'} as const;
export type PreviewTab=typeof previewHomeTab|DraftImageTab|{kind:'linked-image';id:string;title:string;src:string}|{kind:'task';id:string;title:string;task:import('../src/task-overview').OverviewTask}|CanvasArtifact|MessageFileTab|{kind:'schedules';id:'schedules';title:string}|{kind:'favorites';id:'favorites';title:string}|{kind:'browser';id:string;title:string;page:BrowserPage};
type LocalFileInfo=Extract<MessageFileInfo,{kind:'local'}>;
const messageFileErrors:Record<string,string>={
  artifact_missing:'找不到本地文件。恢复原路径后可以重试。',
  artifact_path_denied:'本地文件访问受限。如有权限，可在系统文件管理器中自行查找。',
  file_type_or_size_denied:'只能预览不超过 50 MiB 的普通文件。',
  preview_file_timeout:'本地文件读取超时，请重试。',
  artifact_changed:'文件在读取时发生变化，请重试。',
  message_file_path_unsupported:'当前系统不支持此本地文件路径。',
  message_file_scope_denied:'此消息或链接已不可读。',
  preview_source_mismatch:'此文件的交付版本不可用。',
  media_scope_denied:'此文件的交付版本不可用。',
  media_asset_not_found:'此文件的交付版本不可用。',
  media_file_missing:'此文件的交付版本不可用。',
  media_file_denied:'此文件的交付版本不可用。',
  media_integrity_failed:'此文件的交付版本不可用。',
  preview_reveal_unavailable:'系统定位暂不可用。',
  preview_unavailable:'桌面预览暂不可用。',
  web_desktop_auth_required:'此本地文件只能在荷马桌面中读取。',
};
const unavailableFileCodes=new Set(['artifact_path_denied','message_file_scope_denied','message_file_path_unsupported',
  'file_type_or_size_denied','media_scope_denied','media_asset_not_found','media_file_missing','media_file_denied','media_integrity_failed','preview_source_mismatch','web_desktop_auth_required']);
class FileReadFailure extends Error{
  constructor(message:string,readonly retryable:boolean,readonly code?:string){super(message);}
}
const readFailure=(code:string|undefined,message:string)=>new FileReadFailure(
  code&&Object.hasOwn(messageFileErrors,code)?messageFileErrors[code]!:message,!code||!unavailableFileCodes.has(code),code,
);
async function fileResponseError(response:Response){
  const result=await response.json().catch(()=>null);
  return typeof result?.error==='string'?result.error as string:undefined;
}
export function canvasWebUrl(value:string):string {
  const url=new URL(value);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('请输入不含账号密码的 http(s) 网页地址。');
  return url.href;
}
type SourceLines={start:number;end:number};
const markdownSourceText=/^(?:p|h[1-6])$/;
const markdownSourceBlocks=/^(?:pre|tr|hr)$/;
const listInlineElements=/^(?:a|br|code|del|em|img|input|span|strong|sup)$/;
function rehypeSourceLines({start,end}:SourceLines){
  return ()=>(tree:Root)=>{
    const overlaps=({position}:RootContent)=>!!position&&position.start.line<=end&&
      (position.end.line>start||position.end.line===start&&position.end.column>1);
    const displayMath=(node:RootContent)=>node.type==='element'&&node.tagName==='span'&&'data-preview-math'in node.properties&&
      node.children.some(child=>child.type==='element'&&child.tagName==='pre');
    const inline=(node:RootContent)=>node.type==='text'||node.type==='element'&&listInlineElements.test(node.tagName)&&!displayMath(node);
    const paintText=(children:ElementContent[]):HastElement=>({
      type:'element',tagName:'span',properties:{className:['preview-source-text']},children,
    });
    function mark(node:RootContent){
      if(node.type!=='element')return;
      const hit=overlaps(node);
      const textBlock=markdownSourceText.test(node.tagName);
      if(hit&&(textBlock||markdownSourceBlocks.test(node.tagName)||displayMath(node))){
        node.properties['data-preview-source-target']='';
        if(textBlock)node.children=[paintText(node.children)];
        return;
      }
      node.children.forEach(mark);
      if(!hit||node.tagName!=='li')return;
      // Tight list items render their text without paragraphs. Mark each run
      // of inline content separately from the intervening blocks and sublists.
      const children=node.children;
      for(let index=0;index<children.length;){
        if(!inline(children[index]!)){index++;continue;}
        const from=index++;
        while(index<children.length&&inline(children[index]!))index++;
        const run=children.slice(from,index);
        if(!run.some(overlaps))continue;
        const text=paintText(run);
        if(from===0&&index===children.length){
          node.properties['data-preview-source-target']='';
          node.children=[text];
          return;
        }
        text.properties['data-preview-source-target']='';
        children.splice(from,index-from,text);
        index=from+1;
      }
    }
    tree.children.forEach(mark);
  };
}
function fileLineRange(text:string,{start,end}:SourceLines){
  const breaks=/\r\n|\n|\r/g;
  let offset=0,from=0;
  for(let number=1;;number++){
    const next=breaks.exec(text);
    if(number===start)from=offset;
    if(number===end)return {from,to:next?.index??text.length};
    if(!next)return {lineCount:number};
    offset=breaks.lastIndex;
  }
}
function scrollToBlock(reader:HTMLElement,target:Element){
  const offset=target.getBoundingClientRect().top-reader.getBoundingClientRect().top;
  reader.scrollTop+=offset-reader.clientHeight/4;
}

function scrollToHeading(reader:HTMLElement,heading:string){
  const slugger=new GithubSlugger();
  for(const title of reader.querySelectorAll('.canvas-markdown :is(h1,h2,h3,h4,h5,h6)')){
    if(slugger.slug(title.textContent.trim())===heading){
      scrollToBlock(reader,title);
      return;
    }
  }
}

const markdownComponents:Components={
 pre:({children,node})=><div data-preview-source-target={node?.properties['data-preview-source-target']===''?'':undefined}>{children}</div>,
 code:({className,children})=>{
  const code=String(children).replace(/\n$/,''),language=/language-(\S+)/.exec(className??'')?.[1];
  return language?<Highlight language={language} code={code}/>:String(children).includes('\n')?<pre><code>{children}</code></pre>:<code>{children}</code>;
 },
 img:LazyMarkdownImage,
};
type CanvasPanelProps={headingFocus?:{heading:string};annotationDraft:AnnotationDraft;annotationFocus?:{key:string;id:string;nonce:string;history?:PreviewRequest};artifact:CanvasArtifact|null;webSource?:WebPreviewSource;onClose:()=>void;onLocationApproval?:(id:string)=>void;onSourceView?:(page:BrowserPage)=>void;onNativeFile?:(page:BrowserPage)=>void;returnFocusTo?:HTMLElement|null|(()=>HTMLElement|false|null);onReference:SavePreviewReference;referencesEnabled?:boolean;pdfAnnotations?:boolean;threadId?:string;tabs?:readonly (PreviewTab&{returnTo?:string;returnMessageId?:string})[];activeId?:string|null;scheduleContent?:ReactNode;favoriteContent?:ReactNode;taskContent?:(tab:Extract<PreviewTab,{kind:'task'}>)=>ReactNode;onSelectArtifact?:(id:string)=>void;onCloseArtifact?:(id:string,onClosed?:(refocus:boolean)=>void)=>void;onOpenLink?:(source:PreviewSource,href?:string,sourceCurrent?:()=>Promise<boolean>)=>void;isCurrent?:PreviewImportGuard;captureImageDraft?:()=>PreviewImportGuard;draftImageHandoff?:(tab:DraftImageTab,returnTo?:string)=>PreviewSaveHandoff|undefined};

type PreviewHomeActions={
  schedules?:(trigger:HTMLElement)=>void;
  favorites?:(trigger:HTMLElement)=>void;
  open?:(trigger:HTMLElement,url?:string)=>Promise<void>;
};

function PreviewHome({schedules,favorites,open}:PreviewHomeActions){
  const webButton=useRef<HTMLButtonElement>(null);
  const addressInput=useRef<HTMLInputElement>(null);
  const [addressOpen,setAddressOpen]=useState(false);
  const [addressError,setAddressError]=useState('');
  const [fileError,setFileError]=useState('');
  const [opening,setOpening]=useState(false);
  const entries=[
    {icon:Clock3,title:'定时任务',detail:'查看计划和下次运行',onClick:schedules},
    {icon:Bookmark,title:'收藏',detail:'查找收藏过的消息',onClick:favorites},
  ];
  function label(Icon:typeof Clock3,title:string,detail:string){
    return <><span className="preview-home-icon"><Icon size={18} aria-hidden/></span><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={14} aria-hidden/></>;
  }
  return <div className="preview-home-scroll"><div className="preview-home">
    <h2>打开内容</h2>
    <p>也可以从对话中打开链接或成果。</p>
    <div className="preview-home-actions">
      {entries.filter(entry=>entry.onClick).map(({icon,title,detail,onClick})=>
        <button key={title} type="button" onClick={event=>onClick?.(event.currentTarget)}>{label(icon,title,detail)}</button>)}
      {open&&<><Dialog.Root open={addressOpen} onOpenChange={next=>{
        if(opening)return;
        setAddressError('');setAddressOpen(next);
      }}>
        <DialogTrigger ref={webButton}>{label(Globe,'打开网页','输入网址，在这里浏览')}</DialogTrigger>
        <DialogContent className="preview-address-dialog" showCloseButton={false} initialFocus={addressInput} finalFocus={webButton}>
          <DialogTitle>打开网页</DialogTitle>
          <form onSubmit={async event=>{
            event.preventDefault();
            if(opening||!webButton.current)return;
            const input=addressInput.current?.value.trim()??'';
            const explicitScheme=/^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i.test(input);
            const url=input&&URL.parse(explicitScheme?input:'https://'+input);
            if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password){
              setAddressError('请输入有效的 HTTP 或 HTTPS 网址。');return;
            }
            setAddressError('');setOpening(true);
            try{await open(webButton.current,url.href);setAddressOpen(false);}
            catch{setAddressError('网页未能打开，请重试。');}
            finally{setOpening(false);}
          }}>
            <label>网页地址<input ref={addressInput} placeholder="https://example.com" inputMode="url" autoComplete="off" maxLength={16000} required aria-invalid={!!addressError}/></label>
            {addressError&&<p role="alert">{addressError}</p>}
            <div className="preview-address-actions">
              <Dialog.Close type="button" disabled={opening}>取消</Dialog.Close>
              <button type="submit" disabled={opening}>打开</button>
            </div>
          </form>
        </DialogContent>
      </Dialog.Root>
      <button type="button" aria-disabled={opening} onClick={async event=>{
        if(opening)return;
        const trigger=event.currentTarget;
        setFileError('');setOpening(true);
        try{await open(trigger);}
        catch{setFileError('文件未能打开，请重试。');}
        finally{setOpening(false);if(trigger.isConnected)trigger.focus();}
      }}>{label(FileIcon,'查看文件','从电脑选择文件')}</button></>}
    </div>
    {fileError&&<p role="alert">{fileError}</p>}
  </div></div>;
}

export function CanvasPanel({activeCloseButton,tabs,activeId,scheduleContent,favoriteContent,taskContent,notice,threadId='',onSelectArtifact,onCloseArtifact,returnFocusTo,narrow,homeActions,onOpenHome,imageControl:sharedImageControl,...readerProps}:CanvasPanelProps&{activeCloseButton:RefObject<HTMLButtonElement|null>;narrow:boolean;notice?:string;imageControl?:RefObject<ImagePreviewControl|null>;homeActions?:PreviewHomeActions;onOpenHome?:(trigger:HTMLElement)=>void}) {
  const {artifact,webSource,onClose}=readerProps;
  const selected=activeId??artifact?.id??null;
  const host=useRef<HTMLDivElement>(null),panel=useRef<HTMLDivElement>(null),collapseButton=useRef<HTMLButtonElement>(null);
  const [rail,setRail]=useState<HTMLDivElement|null>(null);
  const [actions,setActions]=useState<HTMLDivElement|null>(null);
  const [moreActions,setMoreActions]=useState<HTMLDivElement|null>(null);
  const focusNextView=useRef<string|true|undefined>(undefined);
  const localImageControl=useRef<ImagePreviewControl|null>(null),focusSelectedTab=useRef(false),pointerFocus=useRef(false);
  const previous=useRef<{tabs:typeof tabs;selected:typeof selected}>(null);
  const tabStatus=useRef<HTMLSpanElement>(null);
  const imageControl=sharedImageControl??localImageControl;
  const returnFocus=useRef<{tab:string;selector:string}|undefined>(undefined);
  const hasTabs=!!tabs?.length&&!webSource;
  const homeSelected=selected===previewHomeTab.id;
  const showHome=homeSelected||!!homeActions&&!hasTabs&&!artifact&&!webSource;
  const wasHome=useRef(showHome);
  useLayoutEffect(()=>{
    if(narrow&&document.hasFocus()&&!panel.current?.contains(document.activeElement)){
      (rail?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')??collapseButton.current)?.focus({preventScroll:true});
    }
  },[narrow]);
  function ensureVisible(target:Element|null,behavior:ScrollBehavior='instant'){
    const list=rail,item=target?.closest<HTMLElement>('.canvas-tab-item');if(!list||!item||!list.contains(item))return;
    const active=list.querySelector<HTMLElement>('.canvas-tab-item:has([aria-selected=true])');
    let {left,right}=list.getBoundingClientRect();
    // A pinned tab can obscure a neighbour on either side. Measure its natural position when selecting it.
    if(active===item)item.style.position='static';
    else if(active&&getComputedStyle(active).position==='sticky'){
      const style=getComputedStyle(list);
      const covered=active.getBoundingClientRect().width+parseFloat(style.paddingLeft)+parseFloat(style.columnGap);
      if(active.compareDocumentPosition(item)&Node.DOCUMENT_POSITION_FOLLOWING)left+=covered;
      else right-=covered;
    }
    const rect=item.getBoundingClientRect();
    if(active===item)item.style.removeProperty('position');
    const delta=rect.left<left?rect.left-left:Math.max(0,rect.right-right);
    if(Math.abs(delta)>.5||behavior==='instant')list.scrollBy({left:delta,behavior});
  }
  useLayoutEffect(()=>{
    const replacedHome=wasHome.current&&!tabs?.some(tab=>tab.id===previewHomeTab.id);
    wasHome.current=showHome;
    const list=rail,old=previous.current;
    previous.current=list?{tabs,selected}:null;
    if(!list||!tabs)return;
    const active=list.querySelector<HTMLElement>('[role=tab][aria-selected=true]');
    if(!active)return;
    const restore=focusSelectedTab.current||replacedHome&&document.activeElement===document.body;
    focusSelectedTab.current=false;
    if(restore)active.focus({preventScroll:true});
    const added=old?.selected?tabs.flatMap((tab,index)=>
      'kind'in tab&&tab.kind==='browser'&&tab.page.popupParentId===old.selected&&
      !old.tabs?.some(item=>item.id===tab.id)?[index]:[]):[];
    const last=added.at(-1);
    if(last!==undefined&&(old?.selected===selected||added.some(index=>tabs[index]?.id===selected))){
      const item=list.children[last]!;
      const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
      const highlight={backgroundColor:'var(--marked)',borderColor:'var(--marked-edge)'};
      item.animate(reduced?[highlight,highlight]:[highlight,{...highlight,offset:.55},{}],1000);
      tabStatus.current?.replaceChildren(added.map(index=>'已新建第 '+(index+1)+' 个标签').join('。'));
      const focused=document.activeElement?.closest('.canvas-tab-item');
      if(focused&&list.contains(focused)&&(!focused.contains(active)||getComputedStyle(focused).position!=='sticky')){
        ensureVisible(focused);
      }else{
        ensureVisible(item,reduced?'instant':'smooth');
      }
    }else if(restore||old?.selected!==selected){
      ensureVisible(active);
    }
  },[selected,tabs,showHome,rail]);
  useLayoutEffect(()=>{
    const list=rail;if(!list)return;
    const observer=new ResizeObserver(()=>ensureVisible(list.contains(document.activeElement)
      ?document.activeElement:list.querySelector('[role=tab][aria-selected=true]')));
    observer.observe(list);return()=>observer.disconnect();
  },[rail]);
  useLayoutEffect(()=>{
    const pending=returnFocus.current;
    if(!pending||!panel.current)return;
    if(pending.tab!==selected){returnFocus.current=undefined;return;}
    const root=panel.current,selector=pending.selector,fallback=rail?.querySelector('[role=tab][aria-selected=true]');
    const observer=new MutationObserver(restore);
    function stop(){observer.disconnect();document.removeEventListener('focusin',changedFocus);if(returnFocus.current===pending)returnFocus.current=undefined;}
    function changedFocus(event:FocusEvent){if(event.target!==fallback)stop();}
    function restore(){
      const visible=root.querySelector('.canvas-tab-panel:not([hidden])');
      const button=visible?.querySelector<HTMLElement>(selector);
      if(button?.getClientRects().length){stop();button.focus();}
    }
    document.addEventListener('focusin',changedFocus);
    observer.observe(root,{childList:true,subtree:true});
    restore();
    return stop;
  },[selected]);
  const title=showHome?'预览':'预览：'+(webSource?.title??tabs?.find(tab=>tab.id===selected)?.title??artifact?.title??'从对话中选择成果');
  const collapse=<button type="button" ref={collapseButton} className="canvas-collapse" aria-controls="canvas-panel" aria-expanded={true} aria-label="收起预览" title="收起预览" onClick={onClose}><PanelRight size={18} aria-hidden/></button>;
  const newTab=onOpenHome&&<button type="button" className="canvas-tab-new" aria-label="新建标签页" title="新建标签页" onClick={event=>{
    if(homeSelected)rail?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus({preventScroll:true});
    else{focusSelectedTab.current=true;onOpenHome(event.currentTarget);}
  }}><Plus size={18} aria-hidden/></button>;
  const browser=tabs?.find(tab=>tab.id===selected&&'kind'in tab&&tab.kind==='browser');
  const fileReader=browser&&'kind'in browser&&browser.kind==='browser'&&browser.page.fileReader&&!browser.page.loading?browser.page:undefined;
  const nativeSource=fileReader&&{pageId:fileReader.id,document:fileReader.document};
  const local=fileReader?.source.kind==='message-file'
    ?{...fileReader.source,id:fileReader.id,reload:fileReader.document,nativeSource,localPicked:fileReader.localPicked}
    :tabs?.find((tab):tab is MessageFileTab=>tab.id===selected&&'kind'in tab&&tab.kind==='message-file');
  const nativeArtifact=fileReader?.source.kind==='attachment'&&artifact?{...artifact,nativeSource}:artifact;
  const imageTab=tabs?.find(tab=>tab.id===selected&&'kind'in tab&&(tab.kind==='draft-image'||tab.kind==='linked-image'));
  const webHistory=readerProps.annotationFocus?.history?.kind==='web'?readerProps.annotationFocus.history:undefined;
  const historyIndex=webHistory?.annotations.findIndex(note=>note.id===readerProps.annotationFocus?.id)??-1;
  const reader=showHome?<PreviewHome {...homeActions}/>:imageTab&&'kind'in imageTab&&(imageTab.kind==='draft-image'||imageTab.kind==='linked-image')?
    <ImageTabReader key={imageTab.id} tab={imageTab} actions={actions} control={imageControl}
      save={imageTab.kind==='draft-image'&&readerProps.referencesEnabled?async(notes,size,current)=>{
        const handoff=readerProps.draftImageHandoff?.(imageTab,imageTab.returnTo);
        await imageTab.save(notes,size,current);
        return handoff;
      }:undefined}/>:selected==='schedules'?scheduleContent:selected==='favorites'?favoriteContent:browser&&'kind'in browser&&browser.kind==='browser'&&!fileReader?<BrowserPreview onLocationApproval={readerProps.onLocationApproval} onSourceView={readerProps.onSourceView&&(page=>{focusNextView.current=true;readerProps.onSourceView?.(page);})} page={browser.page} annotationDraft={readerProps.annotationDraft} onReference={readerProps.onReference} enabled={!!readerProps.referencesEnabled} isCurrent={readerProps.isCurrent} focusId={readerProps.annotationFocus?.id} focusKey={readerProps.annotationFocus?.key} focusRequest={readerProps.annotationFocus?.nonce} historySha256={readerProps.annotationFocus?.history?.source.kind==='message-file'?readerProps.annotationFocus.history.source.sha256:undefined} historyNote={webHistory?.annotations[historyIndex]} historyNumber={historyIndex+1}/>:<CanvasReader {...readerProps} artifact={nativeArtifact} local={local} threadId={threadId} key={JSON.stringify([threadId,local?.id??artifact?.id??(webSource?[webSource.messageId,webSource.sourceId,webSource.url]:'empty')])} actions={actions} moreActions={moreActions} onSourceTransition={pageId=>{focusNextView.current=pageId;}} imageControl={imageControl}/>;
  const activeTitle=webSource?.title??tabs?.find(tab=>tab.id===selected)?.title??artifact?.title??'预览';
  const nativeBrowser=!!browser&&!fileReader;
  const loadingNative=browser&&'kind'in browser&&browser.kind==='browser'&&browser.page.loading;
  const nativeDocument=browser&&'kind'in browser&&browser.kind==='browser'?browser.page.document:undefined;
  useLayoutEffect(()=>{
    const target=focusNextView.current;
    if(!target)return;
    if(target!==true&&target!==selected){focusNextView.current=undefined;return;}
    if(loadingNative)return;
    const frame=requestAnimationFrame(()=>{
      focusNextView.current=undefined;
      if(!document.hasFocus()||document.activeElement!==document.body)return;
      const menus=panel.current?.querySelectorAll<HTMLElement>('.preview-toolbar-more button');
      const next=Array.from(menus??[]).find(button=>button.getClientRects().length)
        ??rail?.querySelector<HTMLElement>('[role=tab][aria-selected=true]');
      next?.focus({preventScroll:true});
    });
    return()=>cancelAnimationFrame(frame);
  },[selected,loadingNative,nativeDocument]);
  const draftOwner=imageTab&&'kind'in imageTab&&imageTab.kind==='draft-image'?imageTab.returnTo:undefined;
  const navigationNotice=notice&&<p className="canvas-note canvas-navigation-notice" role="status">{notice}</p>;
  const statusBar=!showHome&&!nativeBrowser&&<PreviewToolbar moreRef={setMoreActions} title={activeTitle} detail={webSource?new URL(webSource.url).host:undefined}><div ref={setActions} className="canvas-tab-actions"/></PreviewToolbar>;
  return <div ref={host} className="canvas-host" data-narrow-preview={narrow||undefined}><Dialog.Root open modal={narrow} disablePointerDismissal onOpenChange={(open,details)=>{
    if(details.reason==='escape-key'&&imageControl.current?.escape()){details.cancel();return;}
    if(details.reason==='escape-key'&&(panel.current?.querySelector('.preview-selection-positioner')||document.activeElement?.closest('.office-annotation-positioner'))){details.cancel();details.allowPropagation();return;}
    if(!open)onClose();
  }}><Dialog.Portal container={host}>
    {narrow&&<Dialog.Backdrop className="canvas-backdrop"/>}
    <Dialog.Popup ref={panel} id="canvas-panel" className="canvas-panel" role={narrow?'dialog':'complementary'} aria-modal={narrow||undefined} aria-label={title} initialFocus={()=>panel.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')??collapseButton.current??panel.current} finalFocus={()=>{
      const target=typeof returnFocusTo==='function'?returnFocusTo():returnFocusTo;
      return target===false?false:target?.isConnected&&target.getClientRects().length&&getComputedStyle(target).visibility==='visible'?target:document.querySelector<HTMLElement>('.conversation-header [aria-controls="canvas-panel"]');
    }}>
    <Dialog.Title className="sr-only">{title}</Dialog.Title>
    {hasTabs?<Tabs.Root className="canvas-tabs" value={selected} onValueChange={id=>{if(typeof id==='string')onSelectArtifact?.(id);}}>
      <div className="canvas-tab-bar">
      <Tabs.List className="canvas-tab-rail" ref={setRail} aria-label="预览标签" activateOnFocus={false} loopFocus onPointerDownCapture={()=>{pointerFocus.current=true;}} onPointerUpCapture={()=>{pointerFocus.current=false;}} onPointerCancelCapture={()=>{pointerFocus.current=false;}} onFocusCapture={event=>{if(!pointerFocus.current)ensureVisible(event.target);}}>
        {tabs.map((tab,index)=>{
          const next=tab.id===selected?(tabs.find(item=>item.id===tab.returnTo)??(tabs[index+1]??tabs[index-1])):undefined;
          const target=tab&&'kind'in tab&&tab.kind==='message-file'?previewTargetProps(tab):undefined;
          const closeTarget=next&&'kind'in next&&next.kind==='message-file'?previewTargetProps(next):undefined;
          let label=tab.title;
          if('kind'in tab&&tab.kind==='browser'&&tabs.some(other=>other.id!==tab.id&&other.title===tab.title))label+=' · 第 '+(index+1)+' 个标签';
          if(!('kind' in tab)){
            const sameName=tabs.filter((item):item is CanvasArtifact=>!('kind' in item)&&item.title===tab.title);
            const repeatedAsset=new Set(sameName.map(item=>item.assetId)).size!==sameName.length;
            const sourceKey=(item:CanvasArtifact)=>repeatedAsset?item.messageId.replace(/^message-/,'')+':'+item.revision+':'+item.assetId.slice(6):item.assetId.slice(6);
            const key=sourceKey(tab);
            let length=8;while(length<key.length&&sameName.some(item=>item.id!==tab.id&&sourceKey(item).slice(0,length)===key.slice(0,length)))length++;
            label=tab.title+(sameName.length>1?' · '+key.slice(0,length):'');
          }
          return <div key={tab.id} className="canvas-tab-item" role="presentation" data-browser={'kind'in tab&&tab.kind==='browser'&&['web','browser'].includes(tab.page.source.kind)||undefined}>
            <Tabs.Tab {...target} value={tab.id} className="canvas-tab" title={tab.title+' · '+tab.id} aria-label={label}><span>{label}</span></Tabs.Tab>
            <button type="button" className="canvas-tab-close" ref={tab.id===selected?activeCloseButton:undefined} {...closeTarget} aria-label={('kind' in tab?'关闭':'关闭文件：')+label} title={('kind' in tab?'关闭':'关闭文件：')+label} onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key))event.stopPropagation();}} onClick={event=>{
              if(imageControl.current?.canLeave()===false)return;
              const refocus=tab.id===selected||event.currentTarget===document.activeElement;
              if(tab.id===selected&&next&&tab.returnTo===next.id&&tab.returnMessageId&&'kind'in tab&&tab.kind==='task')
                returnFocus.current={tab:next.id,selector:'[data-conversation-message='+CSS.escape(tab.returnMessageId)+'] :is([data-task-reference='+CSS.escape(tab.task.id)+'] button, [data-message-task='+CSS.escape(tab.task.id)+'])'};
              const read=next&&'kind'in next&&next.kind==='message-file'&&tabReads.get(next);
              onCloseArtifact?.(tab.id,unchanged=>{
                focusSelectedTab.current=refocus&&unchanged;
                if(read&&!event.isTrusted)read.restore=true;
              });
            }}><XIcon size={14} aria-hidden/></button>
          </div>;
        })}
      </Tabs.List>
      {newTab}{collapse}</div>
      <span ref={tabStatus} className="sr-only" role="status"/>
      {navigationNotice}
      {tabs.map(tab=><Tabs.Panel className="canvas-tab-panel" key={tab.id} value={tab.id} keepMounted hidden={tab.id!==selected}>{'kind'in tab&&tab.kind==='task'&&(tab.id===selected||tab.id===draftOwner)?taskContent?.(tab):
        tab.id===selected?<>{statusBar}{reader}</>:null}</Tabs.Panel>)}
    </Tabs.Root>:<><div className="canvas-tab-bar"><span className="canvas-preview-label" title={webSource?.title??artifact?.title??'预览'}>{webSource?.title??artifact?.title??'预览'}</span>{newTab}{collapse}</div>{navigationNotice}{statusBar}{reader}</>}
    </Dialog.Popup>
  </Dialog.Portal></Dialog.Root></div>;
}

function ImageTabReader({tab,actions,control,save}:{
 tab:DraftImageTab|Extract<PreviewTab,{kind:'linked-image'}>;actions:HTMLElement|null;control:RefObject<ImagePreviewControl|null>;save?:SaveImageNotes;
}){
 const [image,setImage]=useState<{tab:DraftImageTab;url:string;mime:string}>();
 const [failed,setFailed]=useState<typeof tab>();
 useEffect(()=>{
  if(tab.kind!=='draft-image')return;
  const abort=new AbortController();let url='';
  void Promise.resolve().then(()=>tab.read(abort.signal)).then(blob=>{
   if(abort.signal.aborted)return;
   url=URL.createObjectURL(blob);setImage({tab,url,mime:blob.type});
  }).catch(()=>{if(!abort.signal.aborted)setFailed(tab);});
  return()=>{abort.abort();if(url)URL.revokeObjectURL(url);};
 },[tab]);
 const url=tab.kind==='linked-image'?tab.src:image?.tab===tab?image.url:undefined;
 return <CanvasSplitBody className="canvas-image-body">
  {failed===tab?<p role="alert">原图不可用，已保存的备注仍可在原有位置查看。</p>:!url?<p role="status">正在读取图片…</p>:
   tab.kind==='draft-image'&&image&&editableImage(image.mime)&&actions?
   <DraftImageEditor url={url} tab={tab} actions={actions} control={control} save={save}/>:
   <PreviewImageViewport actions={actions}><ImageRoot className="canvas-image-root"><ImagePreview src={url} draggable={false}
    alt={tab.title} onStatusChange={status=>{if(status==='error')setFailed(tab);}}/></ImageRoot></PreviewImageViewport>}
 </CanvasSplitBody>;
}

function DraftImageEditor({url,tab,actions,control,save}:{
 url:string;tab:DraftImageTab;actions:HTMLElement;control:RefObject<ImagePreviewControl|null>;save?:SaveImageNotes;
}){
 const state=useAnnotationDraft(tab.annotationDraft);
 const reference=referencesOf(state).find(item=>item.kind==='image'&&item.image.assetId===tab.image.assetId&&item.image.revision===tab.image.revision);
 const draft=reference?.kind==='image'?{width:reference.width,height:reference.height,notes:imageNotes(reference),highlight:tab.highlight}:undefined;
 return <PreviewImageEditor url={url} title={tab.title} actions={actions} control={control} draft={draft} save={save}/>;
}

function CanvasReader({annotationDraft,annotationFocus,headingFocus,artifact:tabArtifact,local,webSource,threadId='',onClose,onReference:saveReference,onOpenLink,onNativeFile,referencesEnabled:referenceCapability=false,pdfAnnotations=false,isCurrent=()=>true,actions,moreActions,onSourceTransition,imageControl,captureImageDraft}:CanvasPanelProps&{local?:MessageFileTab;actions:HTMLElement|null;moreActions:HTMLElement|null;onSourceTransition:(pageId:string|undefined)=>void;imageControl:RefObject<ImagePreviewControl|null>}) {
  const draft=useAnnotationDraft(annotationDraft);
  const localDraft=local?.messageId==='local-preview'&&referencesOf(draft).some(({source})=>
    source.kind==='message-file'&&source.draftAttachment&&source.destination===local.destination);
  const canReference=referenceCapability&&(local?.messageId!=='local-preview'||!!window.homerDesktopFiles?.addPreview&&(local.localPicked||localDraft));
  const referencesEnabled=canReference&&!draft.frozen;
  const generation=useRef(0),alive=useRef(true),owner=useRef(isCurrent);owner.current=isCurrent;
  const readerCurrent=()=>alive.current&&owner.current();
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++;};},[]);
  async function onReference(reference:PreviewRequest,file?:File,extra:PreviewImportGuard=()=>true,htmlNotes?:Annotation[],capture?:import('../src/browser-preview').BrowserCaptureRegion,preview?:import('../src/browser-preview').PreviewDocument){
    const epoch=generation.current;
    const current=()=>readerCurrent()&&generation.current===epoch&&extra();
    if(!current()||!source||referenceKey(reference)!==referenceKey({...reference,source}))throw Error('草稿或来源已变化，请重新保存。');
    return saveReference(reference,file,current,htmlNotes,capture,preview??local?.nativeSource);
  }
  const [imageActions,setImageActions]=useState<HTMLSpanElement|null>(null);
  const [htmlActions,setHtmlActions]=useState<HTMLDivElement|null>(null);
  const body=useRef<HTMLDivElement>(null),webFrame=useRef<HTMLIFrameElement>(null);
  const bridge=useRef({onReference});bridge.current={onReference};
  const [readError,setReadError]=useState<FileReadFailure>(),[retry,setRetry]=useState(0),[notice,setNotice]=useState('');
  const [file,setFile]=useState<{url:string;mime:string;text:string;decoded?:string;name:string;blob:Blob;htmlConnection?:ReturnType<typeof mobileTransferConnection>;htmlReadEpoch?:string;sha256:string|null;identity?:string;sourceLines?:SourceLines;heading?:string;htmlPageId?:string}|null>(null),[loading,setLoading]=useState(false);
  const [sourceView,setSourceView]=useState<boolean>();
  const artifact=tabArtifact;
  const {pairedFile,pairedTransfer,pairedHtmlAvailable,pairedHtmlReadEpoch,pairedOfficeReadEpoch}=useContext(BrowserPreviewContext);
  const supportsSave=useSyncExternalStore(subscribePairedBridge,mobileFileSaveReady,()=>false);
  const desktopFile=!mobileView&&window.homerBrowserPreview?.file;
  const directLocal=!!(desktopFile&&local&&!local.provider&&(isMessageFileLink(local.destination)||messageAttachmentDestination(local.destination)||local.nativeSource));
  const directAttachment=!!(desktopFile&&artifact?.sha256&&!artifact.resource);
  const desktopMore=!mobileView&&window.homerBrowserPreview?.more;
  const fixedAttachment=desktopMore&&file?.sha256&&artifact&&!artifact.resource;
  const localFile=!!local&&!local.inlineImage||!!artifact?.resource;
  const [mediaError,setMediaError]=useState('');
  const [localInfo,setLocalInfo]=useState<LocalFileInfo>();
  const [acting,setActing]=useState(false);
  const actionPending=useRef(false);
  const canTransfer=pairedTransfer&&!local?.inlineImage&&!local?.resource&&!artifact?.resource&&!!(local||artifact);
  const transferAbort=useRef<AbortController|null>(null);
  useEffect(()=>()=>transferAbort.current?.abort(),[canTransfer,local?.id,local?.reload,artifact?.id]);
  const downloadNotice=canTransfer?'':mobileDownloadNotice(file?.blob.size);
  const mobileTransferLimit=canTransfer?'文件超过手机即时预览上限。':'此交付版本超过手机传输上限，请在电脑端下载。';
  async function requestLocal(action:''|'/info',signal?:AbortSignal){
    return connectionFetch('/api/preview/message-file'+action,{signal,method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({threadId,messageId:local!.messageId,destination:local!.destination,resource:local!.resource,inlineImage:local!.inlineImage})});
  }
  const attachmentLink=local&&messageAttachmentDestination(local.destination);
  const pairedSelection=pairedFile?(local?attachmentLink&&attachmentLink.messageId===local.messageId
    ?{...attachmentLink,...(local.resource?{resource:local.resource}:{})}
    :{threadId,messageId:local.messageId,destination:local.destination,resource:local.resource,inlineImage:local.inlineImage}
    :artifact&&!artifact.resource?{messageId:artifact.messageId,assetId:artifact.assetId,revision:artifact.revision}:undefined):undefined;
  function requestPaired(signal?:AbortSignal,connection?:ReturnType<typeof mobileTransferConnection>,readEpoch?:string){
    const request=new Request(new URL('/api/preview/message-file',window.location.href),{
      signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...pairedSelection,readEpoch}),
    });
    return mobileFetch(request,connection?.call);
  }
  async function loadLocalInfo(signal:AbortSignal){
    const response=await requestLocal('/info',signal);
    if(!response.ok)throw readFailure(await fileResponseError(response),'文件信息暂不可用。');
    return await response.json() as MessageFileInfo;
  }
  function invalidateFile(error:FileReadFailure){
    if(local)tabReads.delete(local);
    transferAbort.current?.abort();
    if(file)URL.revokeObjectURL(file.url);
    setFile(null);setLocalInfo(undefined);setNotice('');setReadError(error);
    if(body.current?.contains(document.activeElement))body.current.focus();
  }

  const mediaElement=useRef<HTMLMediaElement|null>(null);
  const [runtime,setRuntime]=useState(''),[ready,setReady]=useState(false),[frameRevision,setFrameRevision]=useState(0),[selection,setSelection]=useState<'idle'|'connecting'|'active'|'error'>('idle');
  const interactive=!!runtime,annotationLoading=selection==='connecting';
  const annotationLabel=annotationLoading?'取消批注加载，返回预览':interactive?'退出批注，返回预览':'启用批注';
  const token=useMemo(()=>crypto.randomUUID(),[artifact?.id,local?.reload,webSource?.url,retry,interactive,runtime,frameRevision]);
  const attachmentPath=artifact?'/api/media/'+[artifact.messageId,artifact.assetId,artifact.revision].map(encodeURIComponent).join('/') : '';
  const source=useMemo<PreviewSource|undefined>(()=>webSource??(artifact&&file?.sha256?{kind:'attachment',messageId:artifact.messageId,assetId:artifact.assetId,revision:artifact.revision,sha256:file.sha256,title:file.name}:local&&file?{kind:'message-file',messageId:local.messageId,destination:local.destination,resource:local.resource,title:file.name,...(file.sha256?{sha256:file.sha256}:{}),...(local.inlineImage?{inlineImage:true as const}:{})}:undefined),[webSource,artifact?.id,file,local]);
  const openLink=useRef(onOpenLink);openLink.current=onOpenLink;
  const canOpenLinks=!!onOpenLink&&!!window.homerBrowserPreview;
  const previewMarkdownComponents=useMemo<Components>(()=>({...markdownComponents,
    ...(local&&!local.resource?{img:({src,alt})=>src&&!/^(?:[a-z][a-z\d+.-]*:|[\\/]|[?#])/i.test(src)
      ?(local.messageId==='local-preview'?<span>{alt||'图片'}</span>
      :<LazyMarkdownImage src="/api/preview/message-file" alt={alt} body={JSON.stringify({threadId,messageId:local.messageId,destination:local.destination,resource:src})}/>)
      :<LazyMarkdownImage src={src} alt={alt}/>} : {}),
    ...(attachmentPath?{img:({src,alt})=>{
      const relative=src&&!/^(?:[a-z][a-z\d+.-]*:|[\\/]|[?#])/i.test(src);
      if(relative&&file?.identity==='current'&&pairedSelection)
        return <LazyMarkdownImage src="/api/preview/message-file" alt={alt} body={JSON.stringify({...pairedSelection,resource:src})}/>;
      return <LazyMarkdownImage src={relative?attachmentPath+'/resource/'+encodeURIComponent(src):src} alt={alt}/>;
    }} : {}),
    a:({href,children,node})=>{
      const raw=node?.properties.href;
      if(href?.startsWith('#'))return <a href={href} onClick={event=>{
        event.preventDefault();
        const heading=decodeMessageLink(href.slice(1));
        if(heading&&body.current&&readerCurrent())scrollToHeading(body.current,heading);
      }}>{children}</a>;
      if(!source||!canOpenLinks||typeof raw!=='string'||(!isMessageFileLink(raw)&&/^(?!https?:)[a-z][a-z\d+.-]*:/i.test(raw)))return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
      return <a {...previewTargetProps(source,raw)} href={isMessageFileLink(raw)?'#':href||'#'} onClick={event=>{event.preventDefault();if(event.isTrusted)openLink.current?.(source,raw);}}>{children}</a>;
    },
  }),[attachmentPath,source,canOpenLinks,local,threadId]);
  const renderAfterRead=useRef(false);
  function renderHtml(pageId:string){
    const epoch=generation.current;
    void window.homerBrowserPreview?.control({threadId,pageId,action:'render'})
      .then(page=>{
        if(!page||!readerCurrent()||generation.current!==epoch)return;
        if(document.activeElement===document.body||moreActions?.contains(document.activeElement))onSourceTransition(page.id);
        onNativeFile?.(page);
      })
      .catch(()=>setNotice('网页显示未确认，请重新打开。'));
  }
  const documentRefresh=tabArtifact&&(officeFormat(tabArtifact.title)||annotationFocus?.history?.kind==='text'&&annotationFocus.history.annotations?.some(note=>note.pdf))?annotationFocus?.nonce:undefined;
  const imageFile=useMemo(()=>file&&source&&(source.kind==='attachment'||source.kind==='message-file'&&source.sha256)?new File([file.blob],file.name,{type:file.mime}):undefined,[file,source]);
  useLayoutEffect(()=>{
    generation.current++;setFile(null);setSourceView(local?.sourceView??artifact?.sourceView);setLocalInfo(undefined);setReadError(undefined);setMediaError('');actionPending.current=false;setActing(false);setNotice('');setRuntime('');setReady(false);setSelection('idle');
    if(!artifact&&!local||webSource){setLoading(false);return;}
    const render=renderAfterRead.current;renderAfterRead.current=false;
    const controller=new AbortController();let objectUrl='',readId:string|undefined;setLoading(true);
    void (async()=>{try{
      if(mobileView&&!pairedSelection&&artifact?.size!==undefined&&Math.ceil(artifact.size/3)*4>=MOBILE_PACKET_BYTES)
        throw new FileReadFailure(mobileTransferLimit,false);
      const connection=pairedSelection?mobileTransferConnection():undefined;
      let response:Response,htmlPageId:string|undefined;
      if(desktopFile&&(directLocal||directAttachment)){
        const stamp=local?.nativeSource??artifact?.nativeSource;
        readId=stamp?undefined:crypto.randomUUID();
        const tab=local&&!stamp&&window.homerBrowserPreview?.platform==='darwin'?local:undefined;
        const saved=tab&&tabReads.get(tab);
        if(tab)tabReads.delete(tab);
        const result=saved?.restore?saved.result:await desktopFile({threadId,...(stamp?{page:stamp}:local?{
          source:{kind:'message-file',messageId:local.messageId,destination:local.destination,resource:local.resource,title:local.title,...(local.inlineImage?{inlineImage:true as const}:{})},sourceView:local.sourceView,readId,navigation:local.navigation,
        }:{
          source:{...artifact!,kind:'attachment'},sourceView:artifact?.sourceView,readId,
        })});
        if(controller.signal.aborted||!readerCurrent()){
          if(readId)void window.homerBrowserPreview?.cancelFile?.(readId).catch(()=>{});
          return;
        }
        if('page'in result||!result.htmlPageId)readId=undefined;
        if('page'in result){onNativeFile?.(result.page);return;}
        // The unloaded HTML page is released on unmount. Restore only its source.
        if(tab&&(result.bytes||result.info))tabReads.set(tab,{result:{...result,htmlPageId:undefined}});
        htmlPageId=result.htmlPageId;
        if(render&&htmlPageId)renderHtml(htmlPageId);
        if(result.info){
          const platform=window.homerBrowserPreview?.platform??'';
          setLocalInfo({...result.info,kind:'local',overLimit:result.error==='file_type_or_size_denied',reveal:previewFileCanReveal(platform),platform});
        }
        if(!result.bytes){
          if(result.info&&['file_preview_directory','file_type_or_size_denied','file_preview_unsupported'].includes(result.error??''))return;
          if(local&&!result.info&&result.error==='file_type_or_size_denied')throw new FileReadFailure('此文件暂不支持预览。',false);
          throw readFailure(result.error,local?'本地文件读取失败，请重试。':'此文件的交付版本不可用，请重试。');
        }
        response=new Response(result.bytes,{headers:{'Content-Type':result.mime??'application/octet-stream',
          'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(result.filename??local?.title??artifact!.title),
          ...(result.sha256?{'X-Homer-Artifact-Hash':result.sha256}:{}),
          ...(result.heading?{'X-Homer-Heading':encodeURIComponent(result.heading)}:{}),
          ...(result.sourceLine?{'X-Homer-Source-Line':result.sourceLine}:{}),
        }});
      }else{
        response=pairedSelection?await requestPaired(controller.signal,connection,pairedOfficeReadEpoch??pairedHtmlReadEpoch):local?await requestLocal('',controller.signal):await connectionFetch(attachmentPath+(artifact?.resource?'/resource/'+encodeURIComponent(artifact.resource):''),{signal:controller.signal});
      }
      if(!response.ok){
        const error=await fileResponseError(response);
        if(!pairedSelection&&local&&!local.nativeSource&&(error==='file_type_or_size_denied'||error==='file_preview_unsupported')){
          const info=await loadLocalInfo(controller.signal);
          if(info.kind==='local'){
            if(!controller.signal.aborted&&readerCurrent())setLocalInfo(info);
            return;
          }
        }
        if(mobileView&&error==='mobile_packet_size_limit')throw new FileReadFailure(mobileTransferLimit,false,'mobile_packet_size_limit');
        throw readFailure(error,local?'本地文件读取失败，请重试。':'成果读取失败（'+response.status+'），请重新连接后重试。');
      }
      let sha256=response.headers.get('X-Homer-Artifact-Hash');
      const identity=response.headers.get('X-Homer-File-Identity')??undefined;
      if(tabArtifact&&!tabArtifact.resource&&(tabArtifact.imageHistory||identity!=='current')&&sha256!==tabArtifact.sha256)throw new FileReadFailure('此文件的交付版本不可用，请重新打开。',false);
      if(artifact?.resource)sha256=null;
      const blob=await response.blob(),mime=(response.headers.get('Content-Type')??blob.type).split(';')[0]!.trim().toLowerCase();
      if(local?.inlineImage&&!['image/png','image/jpeg','image/webp','image/gif'].includes(mime))throw readFailure('file_preview_unsupported','图片无法预览。');
      let name=local?.title??artifact!.title;try{const encoded=response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];if(encoded)name=decodeURIComponent(encoded);}catch{}
      const patch=isPatchFile(name,mime);
      const previewBlob=patch&&blob.size>MAX_PATCH_BYTES?blob.slice(0,PATCH_PREFIX_BYTES):blob;
      const decoded=await (canDecodePreviewText(name,mime)
        ?previewBlob.arrayBuffer().then(bytes=>decodePreviewText(new Uint8Array(bytes),mime,name,blob.size)):undefined);
      const text=decoded??(patch?await previewBlob.text():'');
      if(local&&blob.size<=8*1024*1024&&['image/png','image/jpeg','image/webp','image/gif'].includes(mime)){
        const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
        sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      }
      if(controller.signal.aborted||!readerCurrent())return;
      const coordinate=(':'+response.headers.get('X-Homer-Source-Line')).match(messageFileLineSuffix);
      const start=Number(coordinate?.[1]),end=Number(coordinate?.[3]??coordinate?.[1]);
      const sourceLines=coordinate?.index===0&&start>0&&end>=start&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)?{start,end}:undefined;
      if((mime==='text/html'||mime===officeMime(name))&&connection&&!connection.current())
        throw new FileReadFailure('连接已变化，请重新读取 HTML。',true);
      const heading=decodeURIComponent(response.headers.get('X-Homer-Heading')??'');
      objectUrl=URL.createObjectURL(blob);setFile({url:objectUrl,mime,text,decoded,name,blob,sha256,identity,sourceLines,heading,htmlPageId,htmlConnection:connection,htmlReadEpoch:pairedOfficeReadEpoch??pairedHtmlReadEpoch});
    }catch(error){if(!controller.signal.aborted&&readerCurrent())setReadError(error instanceof FileReadFailure?error:new FileReadFailure('成果读取失败，请重试。',true));}
    finally{if(!controller.signal.aborted&&readerCurrent())setLoading(false);}})();
    return()=>{
      controller.abort();
      if(readId)void window.homerBrowserPreview?.cancelFile?.(readId).catch(()=>{});
      // React may detach the ref before this cleanup. Keep the last non-null
      // node so pause/resource release still precedes revoking this read's URL.
      const media=mediaElement.current;mediaElement.current=null;
      if(media){media.pause();media.removeAttribute('src');media.load();}
      if(objectUrl)URL.revokeObjectURL(objectUrl);
    };
  },[tabArtifact?.id,tabArtifact?.sourceView,tabArtifact?.nativeSource?.document,local?.id,local?.reload,webSource?.url,retry,threadId,pairedFile,documentRefresh,pairedOfficeReadEpoch]);
  const noteKey=source?referenceKey({kind:'image',source}):'';
  const htmlKey=source?referenceKey({kind:'web',source}):'';
  const textReference=referencesOf(draft).find(r=>r.kind==='text'&&source&&referenceKey(r)===referenceKey({kind:'text',source}));
  const imageReference=referencesOf(draft).find(r=>r.kind==='image'&&referenceKey(r)===noteKey);
  const imageHistory=annotationFocus?.history?.kind==='image'?annotationFocus.history:undefined;
  const historicImage=imageHistory&&annotationFocus?.key===noteKey?imageHistory:undefined;
  const savedCount=referencesOf(draft).find(r=>r.kind==='web'&&referenceKey(r)===htmlKey)?.annotations?.length??0;
  const focusId=annotationFocus&&source&&[referenceKey({kind:isImageSource()?'image':'text',source}),htmlKey].includes(annotationFocus.key)?annotationFocus.id:undefined;
  const historicImageNotes=historicImage?imageNotes(historicImage):[];
  const displayedImageHistory=useMemo(()=>artifact?.imageHistory??(historicImage?{
    width:historicImage.width,height:historicImage.height,notes:imageNotes(historicImage),highlight:focusId
  }:undefined),[artifact?.imageHistory,historicImage,focusId]);
  const imageHistoryFocus=historicImageNotes.find(note=>note.id===focusId)?.id;
  const pdfHistory=annotationFocus?.history?.kind==='text'?annotationFocus.history.annotations?.find(note=>note.id===annotationFocus.id&&note.pdf):undefined;
  const pdfChanged=!!pdfHistory&&!!file?.sha256&&!focusId;

  const historyTextNotes=focusId&&annotationFocus?.history?.kind==='text'?annotationFocus.history.annotations:undefined;
  const historyText=historyTextNotes?.find(note=>note.id===focusId);
  const webHistory=focusId&&annotationFocus?.history?.kind==='web'?annotationFocus.history:undefined;
  const webHistoryIndex=webHistory?.annotations.findIndex(note=>note.id===focusId)??-1;
  const historyWebNote=webHistory?.annotations[webHistoryIndex];
  const focusedText=historyText??(textReference?.kind==='text'?textReference.annotations?.find(note=>note.id===focusId):undefined);
  useEffect(()=>{if(annotationFocus&&source&&(imageHistory?(!historicImage||!!focusId&&!imageHistoryFocus):!focusId)&&!(file?.mime==='text/html'&&window.homerBrowserPreview))setNotice('当前预览无法准确定位这条批注，原摘录与备注已保留。');},[annotationFocus?.nonce,source,focusId,imageHistory,imageHistoryFocus]);
  function isImageSource(){return !!file&&file.mime.startsWith('image/');}
  useEffect(()=>{if(focusId&&!historyWebNote&&!focusedText&&file?.mime==='text/html'&&!runtime)setNotice('已打开来源；点击“批注”后定位这条网页批注。');},[focusId,annotationFocus?.nonce,runtime,historyWebNote]);
  function stopHtmlAnnotation(error=false){
    generation.current++;setRuntime('');setReady(false);setSelection(error?'error':'idle');
    if(error)setNotice('批注加载失败，已返回预览；请点击批注重试。');
  }
  useEffect(()=>{
    if(selection!=='connecting')return;
    const timer=setTimeout(()=>stopHtmlAnnotation(true),10000);
    return()=>clearTimeout(timer);
  },[selection]);
  useEffect(()=>{if(!referencesEnabled)stopHtmlAnnotation();},[referencesEnabled]);
  useEffect(()=>{if(historyWebNote&&runtime)stopHtmlAnnotation();},[historyWebNote,runtime]);
  function nativeNotes():Annotation[]{
    const state=annotationDraft.read();
    const reference=referencesOf(state).find(r=>r.kind==='web'&&referenceKey(r)===htmlKey);
    return reference?.kind==='web'?reference.annotations.map(note=>({...state.htmlMetadata[htmlKey]?.[note.id],...note,timestamp:0})):[];
  }
  useEffect(()=>{
    if(!runtime||!ready||historyWebNote)return;
    const state=annotationDraft.read();
    webFrame.current?.contentWindow?.postMessage({type:'homer-preview-replace',token,sourceKey:htmlKey,notes:nativeNotes(),revision:state.revision,epoch:state.epoch,focusId},'*');
  },[draft.revision,runtime,ready,token,htmlKey,focusId,annotationFocus?.nonce,historyWebNote]);
  useEffect(()=>{
    setReady(false);let connected=false,active=false,disposed=false;
    let pendingFocus:{id:string;handoff:PreviewSaveHandoff}|undefined;
    const receive=(event:MessageEvent)=>{
      const child=webFrame.current?.contentWindow;
      if(disposed||!readerCurrent()||!child||event.source!==child||webSource||!runtime||!source||historyWebNote)return;
      const data=event.data;
      if(data?.type==='homer-preview-ready'){
        const state=annotationDraft.read();
        child.postMessage({type:'homer-preview-connect',token,sourceKey:htmlKey,notes:nativeNotes(),revision:state.revision,epoch:state.epoch},'*');return;
      }
      if(data?.token!==token||data.sourceKey!==htmlKey)return;
      if(data.type==='homer-preview-connected'){connected=true;setReady(true);return;}
      if(!connected)return;
      if(data.type==='homer-preview-saved'){
        if(pendingFocus&&pendingFocus.id===data.changeId){
          pendingFocus.handoff.focus();
          pendingFocus=undefined;
        }
        return;
      }
      if(data.type==='homer-preview-runtime-error'){stopHtmlAnnotation(true);return;}
      if(data.type==='homer-preview-location-missing'){setNotice('网页中无法唯一定位这条批注，已保留原备注与位置记录。');return;}
      if(data.type==='homer-preview-active'&&typeof data.active==='boolean'){
        active=data.active;if(active)setSelection('active');else stopHtmlAnnotation();return;
      }
      if(!active||data.type!=='homer-preview-notes'||!Array.isArray(data.notes)||typeof data.changeId!=='string')return;
      const result=(error?:string)=>{
        if(disposed||!readerCurrent())return;const state=annotationDraft.read();
        child.postMessage({type:'homer-preview-replace',token,sourceKey:htmlKey,notes:nativeNotes(),revision:state.revision,epoch:state.epoch,changeId:data.changeId,...(error?{error}:{})},'*');
      };
      pendingFocus=undefined;
      const before=annotationDraft.read();
      if(data.epoch!==before.epoch||data.baseRevision!==before.revision){result('草稿已变化，当前输入已保留，请重新保存。');return;}
      try{
        if(!referencesEnabled)throw Error('当前界面不支持保存批注，请刷新后重试。');
        const annotations=data.notes.length?previewAnnotations(data.notes):[];
        // Retain only metadata used by the native renderer. Full paths, styles,
        // surrounding content and library diagnostics are never draft data.
        const notes:Annotation[]=annotations.map(note=>{
          const native=data.notes.find((item:Annotation)=>item.id===note.id);
          return {...note,timestamp:0,...(typeof native?.isFixed==='boolean'?{isFixed:native.isFixed}:{}),...(typeof native?.selectedText==='string'&&native.selectedText.length<=16000?{selectedText:native.selectedText}:{}),...(native?.isMultiSelect?{isMultiSelect:true}:{}),...(Array.isArray(native?.elementBoundingBoxes)&&native.elementBoundingBoxes.length<=20?{elementBoundingBoxes:native.elementBoundingBoxes.map((box:{x:number;y:number;width:number;height:number})=>({x:box.x,y:box.y,width:box.width,height:box.height}))}:{})};
        });
        const saved=referencesOf(before).find(ref=>ref.kind==='web'&&referenceKey(ref)===htmlKey);
        const removing=saved?.kind==='web'&&saved.annotations.some(note=>!annotations.some(candidate=>candidate.id===note.id));
        void bridge.current.onReference({kind:'web',source,annotations},undefined,()=>!disposed&&readerCurrent()&&annotationDraft.read().epoch===before.epoch,notes).then(handoff=>{
          if(handoff&&!removing)pendingFocus={id:data.changeId,handoff};
          result();
        }).catch(error=>{if(readerCurrent()){setNotice(error.message);result(error.message);}});
      }catch(error){const message=error instanceof Error&&error.message!=='invalid_resource_reference'?error.message:'批注内容无效或超出限制：最多20条，每条16000字符，合计48000字符。';setNotice(message);result(message);}
    };
    addEventListener('message',receive);return()=>{disposed=true;removeEventListener('message',receive);};
  },[token,source,referencesEnabled,runtime,webSource,htmlKey,annotationDraft,historyWebNote]);
  useEffect(()=>{if(webSource)webFrame.current?.contentWindow?.postMessage({type:'homer-preview-connect',token},'*');},[token,webSource]);
  async function enableWebAnnotation(){
    if(annotationLoading||!referencesEnabled||!source||webSource)return;
    const current=++generation.current;
    setNotice('');setSelection('connecting');
    try{
      const bundle=await import('../dist/preview-annotation/runtime.js?raw');
      if(readerCurrent()&&current===generation.current)setRuntime(bundle.default);
    }catch{if(readerCurrent()&&current===generation.current)stopHtmlAnnotation(true);}
  }
  const isPatch=!!file&&isPatchFile(file.name,file.mime);
  const diffFiles=useMemo(()=>isPatch&&file?.decoded!==undefined&&file.blob.size<=MAX_PATCH_BYTES?parsePreviewDiff(file.decoded):undefined,[file,isPatch]);
  const patchFallback=file?.blob.size&&file.blob.size>MAX_PATCH_BYTES?'补丁较大，仅显示开头 128 KiB 的解码文本；可用默认应用查看原件。':
    file?.decoded===undefined?'无法按 UTF-8 读取补丁，显示解码结果。':'无法以彩色差异准确显示此补丁，显示原文。';
  const patchDetails=useRef<HTMLDetailsElement>(null);
  useLayoutEffect(()=>{
    if(focusedText?.anchor?.representation==='patch'&&patchDetails.current)patchDetails.current.open=true;
    if(focusedText?.anchor?.representation==='source')setSourceView(true);
    if(focusedText?.anchor?.representation==='markdown')setSourceView(false);
  },[file,annotationFocus?.nonce,focusedText?.anchor?.representation]);
  const patchRaw=file&&<>{!supportsSave&&!localFile&&!downloadNotice&&!fixedAttachment&&<a href={file.url} download={file.name} onClick={event=>{event.preventDefault();void saveBlob(file.blob,file.name).then(()=>{if(readerCurrent())setNotice('');},()=>{if(readerCurrent())setNotice('下载未完成，请重新连接后重试。');});}}>下载原文件</a>}{file.decoded===undefined?<pre>{file.text}</pre>:<SourceCodePreview name={file.name} code={file.text} size={file.blob.size} representation="patch"/>}</>;
  const mediaKind=file?.mime.startsWith('audio/')?'audio':file?.mime.startsWith('video/')?'video':null;
  const isText=file?.decoded!==undefined;
  const sqlite=!mobileView&&file&&(file.mime==='application/vnd.sqlite3'||file.mime==='application/x-sqlite-journal');
  const office=file&&file.mime===officeMime(file.name)?officeFormat(file.name):undefined;
  const officeConnection=file?.htmlConnection;
  const officeMobile=office&&pairedOfficeReadEpoch&&file?.htmlReadEpoch===pairedOfficeReadEpoch&&officeConnection?
    {connection:officeConnection,readEpoch:pairedOfficeReadEpoch}:undefined;
  const officeAvailable=window.homerBrowserPreview||officeMobile?office:undefined;
  const officeChanged=annotationFocus?.history?.kind==='text'&&!!source&&!focusId&&annotationFocus.history.annotations?.some(note=>note.id===annotationFocus.id&&note.anchor?.representation==='office');
  const htmlKind=htmlPreviewKind(isText?file?.mime:undefined,mobileView&&!!window.ReactNativeWebView,!!pairedSelection);
  const isHtml=htmlKind==='web';
  const pairedHtml=htmlKind==='app'&&!local?.resource&&!artifact?.resource;
  const pairedHtmlSource=local?{threadId,messageId:local.messageId,destination:local.destination}:artifact
    ?{messageId:artifact.messageId,assetId:artifact.assetId,revision:artifact.revision}:undefined;
  const isMarkdown=isText&&!!file&&markdownPreview(file.name,file.mime);
  const sourceLines=isText&&!isPatch&&!annotationFocus?file?.sourceLines:undefined;
  const location=useMemo(()=>file&&sourceLines?fileLineRange(file.text,sourceLines):undefined,[file,sourceLines]);
  const sourceRange=location?.from===undefined?undefined:location;
  const hasMarkdownTarget=!!(isMarkdown&&file&&sourceRange&&/\S/.test(file.text.slice(sourceRange.from,sourceRange.to)));
  const markdownLinePlugin=useMemo(()=>hasMarkdownTarget&&sourceLines?rehypeSourceLines(sourceLines):undefined,[hasMarkdownTarget,sourceLines]);
  const showSource=(isHtml||pairedHtml||isMarkdown)&&(sourceView??(!!sourceLines&&(isHtml||!!sourceRange&&!hasMarkdownTarget)));
  const reviewingHtml=!!historyWebNote&&isHtml&&!showSource&&!window.homerBrowserPreview;
  const [readRuntime,setReadRuntime]=useState('');
  useEffect(()=>{
    if(!reviewingHtml||readRuntime)return;
    let current=true;
    void import('../dist/preview-annotation/runtime.js?raw').then(bundle=>{if(current)setReadRuntime(bundle.default);})
      .catch(()=>{if(current)setNotice('原网页位置暂无法确认，原备注已保留。');});
    return()=>{current=false;};
  },[reviewingHtml,readRuntime]);
  useEffect(()=>{
    if(!reviewingHtml||!readRuntime||!historyWebNote||!annotationFocus?.nonce)return;
    const request=annotationFocus.nonce;
    const child=webFrame.current?.contentWindow;
    const review=()=>{
      child?.postMessage({type:'homer-preview-review',token,sourceKey:htmlKey,request,
        target:{path:historyWebNote.elementPath,number:webHistoryIndex+1}},'*');
    };
    function receive(event:MessageEvent){
      if(event.source!==child||!readerCurrent())return;
      if(event.data?.type==='homer-preview-ready')review();
      else if(event.data?.type==='homer-preview-location-missing'&&event.data.token===token&&event.data.sourceKey===htmlKey&&event.data.request===request)
        setNotice('网页中无法唯一定位这条批注，原备注已保留。');
    }
    addEventListener('message',receive);review();
    return()=>removeEventListener('message',receive);
  },[reviewingHtml,readRuntime,historyWebNote,token,htmlKey,webHistoryIndex,annotationFocus?.nonce]);
  useLayoutEffect(()=>{
    if(headingFocus)setSourceView(false);
  },[headingFocus]);
  useLayoutEffect(()=>{
    const heading=headingFocus?.heading??file?.heading;
    if(isMarkdown&&heading&&!annotationFocus&&!showSource&&body.current&&readerCurrent())
      scrollToHeading(body.current,heading);
  },[file,headingFocus,isMarkdown,annotationFocus,showSource]);
  const locationLabel=sourceLines&&(sourceLines.start===sourceLines.end?String(sourceLines.start):`${sourceLines.start}–${sourceLines.end}`);
  useLayoutEffect(()=>{
    const reader=body.current;
    if(!reader||!sourceRange||!readerCurrent())return;
    const target=reader.querySelector('[data-preview-source-target]');
    if(!target){
      if(isMarkdown&&sourceView===undefined&&!showSource)setSourceView(true);
      return;
    }
    scrollToBlock(reader,target);
  },[file,sourceRange,showSource,sourceView]);
  const rawText=file&&<SourceCodePreview name={file.name} code={file.text} size={file.blob.size} range={sourceRange}/>;
  const imagePreview=!!file&&file.mime.startsWith('image/');
  const isImage=!!file&&editableImage(file.mime);
  const nativeHtml=isHtml&&!showSource&&window.homerBrowserPreview&&source;
  const fileFallback=!loading&&!readError&&(!!localInfo&&!file||!!file&&
    (!!mediaError||!(sqlite||officeAvailable||isPatch||isHtml||isMarkdown||isText||mediaKind||file.mime.startsWith('image/')||file.mime==='application/pdf')));
  useEffect(()=>{
    if(directLocal||(!fileFallback&&readError?.code!=='artifact_path_denied')||!local||local.inlineImage||artifact||localInfo||!desktopMore)return;
    const controller=new AbortController(),epoch=generation.current;
    const current=()=>!controller.signal.aborted&&readerCurrent()&&epoch===generation.current;
    void loadLocalInfo(controller.signal).then(info=>{
      if(current()&&info.kind==='local'){
        setLocalInfo(info);
        if(readError)setReadError(new FileReadFailure('无法读取本地文件。',false));
      }
    },error=>{
      if(current())invalidateFile(error instanceof FileReadFailure?new FileReadFailure(error.message,error.retryable):new FileReadFailure('文件信息暂不可用。',true));
    });
    return ()=>controller.abort();
  },[fileFallback,local?.id,localInfo,artifact,file,desktopMore,readError]);
  const fixedSource=file?.sha256&&artifact&&!artifact.resource?{
    kind:'attachment' as const,messageId:artifact.messageId,assetId:artifact.assetId,revision:artifact.revision,title:file.name,sha256:file.sha256,
  }:undefined;
  let moreItems:PreviewMoreItem[]=[];
  if(desktopMore&&!nativeHtml){
    const platform=window.homerBrowserPreview?.platform;
    if(fixedSource)moreItems=attachmentMoreItems({threadId,attachment:fixedSource});
    else if(file&&artifact?.resource){
      const {messageId,assetId,revision,resource}=artifact;
      moreItems=attachmentResourceItems({threadId,attachment:{messageId,assetId,revision},resource},file.name,platform);
    }
    else if(local&&!local.inlineImage&&!artifact&&(file||localInfo))
      moreItems=localMoreItems({threadId,file:{messageId:local.messageId,destination:local.destination,resource:local.resource},
        ...(localInfo?.dev!==undefined&&localInfo.ino!==undefined?{localIdentity:{dev:localInfo.dev,ino:localInfo.ino,directory:localInfo.directory}}:{})},
        localInfo?.filename??file!.name,platform,fileFallback||readError?!!localInfo?.reveal:undefined,!!localInfo?.directory||!!readError);
    if(readError&&!localInfo)moreItems=moreItems.filter(item=>item.input.action==='reveal');
  }
  async function savePaired(operation:MobileFileOperation){
    if(transferAbort.current){transferAbort.current.abort();return;}
    if(!pairedSelection||!readerCurrent()||actionPending.current)return;
    const controller=new AbortController();transferAbort.current=controller;
    actionPending.current=true;setActing(true);setNotice('正在接收文件…');
    try{
      await deliverPairedFile(pairedSelection,file?.sha256||undefined,controller.signal,operation);
      if(readerCurrent()&&!controller.signal.aborted)setNotice(supportsSave?'':'已请求系统分享。');
    }catch(error){
      if(readerCurrent()){
        const code=error instanceof Error?error.message:undefined;
        if(controller.signal.aborted)setNotice('已取消文件接收。');
        else if(code==='artifact_changed'||code&&unavailableFileCodes.has(code))invalidateFile(readFailure(code,'文件不可用，请重新打开。'));
        else setNotice('文件接收未完成，请重新连接后重试。');
      }
    }finally{
      transferAbort.current=null;actionPending.current=false;
      if(readerCurrent())setActing(false);
    }
  }
  function mobileFileButtons(run:(operation:MobileFileOperation)=>Promise<void>,cancellable=false){
    if(acting&&cancellable)return <button type="button" onClick={event=>{if(event.isTrusted)void run('share');}}>取消接收</button>;
    if(!supportsSave)return <button type="button" disabled={acting} onClick={event=>{if(event.isTrusted)void run('share');}}>保存或分享</button>;
    return <><button type="button" disabled={acting} onClick={event=>{if(event.isTrusted)void run('save');}}>保存</button>
      <button type="button" disabled={acting} onClick={event=>{if(event.isTrusted)void run('share');}}>分享</button></>;
  }
  const pairedSave=canTransfer&&(file||readError?.code==='mobile_packet_size_limit')?mobileFileButtons(savePaired,true):null;
  function localRevealFailed(input:PreviewMoreItem['input'],message:string,code?:string){
    if(input.action!=='reveal'||!('localIdentity'in input)||!input.localIdentity||
       !code||!['artifact_missing','artifact_changed','artifact_path_denied'].includes(code))return false;
    invalidateFile(readFailure(code,message));
    return true;
  }
  async function runFallback(item?:PreviewMoreItem,operation:MobileFileOperation='save'){
    if(actionPending.current||!readerCurrent())return;
    actionPending.current=true;setActing(true);setNotice('');
    const controller=new AbortController(),connection=supportsSave?mobileTransferConnection():undefined;
    if(supportsSave)transferAbort.current=controller;
    const epoch=generation.current;
    const current=()=>readerCurrent()&&epoch===generation.current&&!controller.signal.aborted&&(!connection||connection.current());
    try{
      if(item){
        await runPreviewMore(item.input,current,(message,code)=>{
          if(localRevealFailed(item.input,message,code))return;
          if(item.input.action==='open'&&'file'in item.input&&code==='artifact_path_denied')
            setNotice('无法用默认应用打开此文件。');
          else if(code==='file_type_or_size_denied')invalidateFile(new FileReadFailure(message,false));
          else if(code&&(unavailableFileCodes.has(code)||code==='artifact_missing'))invalidateFile(readFailure(code,message));
          else setNotice(message);
        });
      }else if(pairedSelection&&file){
        const response=await requestPaired(controller.signal);
        if(!current())return;
        if(!response.ok){
          const code=await fileResponseError(response);
          if(current())invalidateFile(readFailure(code,'文件暂不可用，请重新打开。'));
          return;
        }
        if(response.headers.get('X-Homer-Artifact-Hash')!==file.sha256){
          invalidateFile(new FileReadFailure('文件内容已变化，请重新打开。',true));
          return;
        }
        await saveBlob(await response.blob(),file.name,current,operation,controller.signal);
        if(current())setNotice(supportsSave?'':'已请求系统分享。');
      }else if(fixedSource){
        const path='/api/media/'+[fixedSource.messageId,fixedSource.assetId,fixedSource.revision].map(encodeURIComponent).join('/');
        const response=await connectionFetch(path);
        if(!current())return;
        if(!response.ok){
          const code=await fileResponseError(response);
          if(current()){
            if((code&&unavailableFileCodes.has(code))||[401,403,404,410].includes(response.status))
              invalidateFile(new FileReadFailure('此文件的交付版本不可用。',false));
            else setNotice('文件保存未完成，请重新连接后重试。');
          }
          return;
        }
        if(response.headers.get('X-Homer-Artifact-Hash')!==fixedSource.sha256){
          invalidateFile(new FileReadFailure('此文件的交付版本不可用，请重新打开。',false));
          return;
        }
        await saveBlob(await response.blob(),fixedSource.title,current,operation,controller.signal);
        if(current())setNotice(supportsSave?'':mobileShare?'已向手机发送分享请求。':'已请求下载当前版本。');
      }else if(supportsSave&&file&&!localFile){
        await saveBlob(file.blob,file.name,current,operation,controller.signal);
      }
    }catch(error){
      if(current())setNotice(error instanceof Error&&error.message==='mobile_file_size_limit'
        ?MOBILE_DOWNLOAD_LIMIT_NOTICE:mobileShare&&!supportsSave?'未能发送分享请求，请重试。':'下载未完成，请重新连接后重试。');
    }finally{
      if(transferAbort.current===controller)transferAbort.current=null;
      if(readerCurrent()&&epoch===generation.current){actionPending.current=false;setActing(false);}
    }
  }
  const mobileShare=mobileView&&!!window.ReactNativeWebView;
  const fallbackName=localInfo?.filename??file?.name??local?.title??tabArtifact?.title;
  const fallbackSize=localInfo?.directory?undefined:localInfo?.size??file?.blob.size;
  const currentOriginal=file?.identity?file.identity==='current':artifact?.localOriginal;
  const fallbackSource=currentOriginal?'电脑原件':artifact&&!artifact.resource?'交付附件':local?'本地文件':'文件';
  const fallbackHint=localFallbackReason(localInfo,localInfo?.platform,localInfo?.overLimit)||mediaError||
    (!mobileView&&/\.(db|sqlite3?)$/i.test(fallbackName??'')?'未识别到 SQLite 文件头。请确认文件格式或使用未加密的快照。':
    local&&!artifact&&!moreItems.length&&(localInfo||!desktopMore)?'请在电脑的文件管理器中查看此文件。':'此文件暂不支持预览。');
  const onImageError=()=>{if(readerCurrent())setMediaError('此图片无法在当前预览中显示。');};
  const moreCommands:PreviewMenuCommand[]=[];
  if(directLocal||directAttachment)moreCommands.push({
    label:'重新读取',disabled:loading,changesView:!!local?.nativeSource&&!local.sourceView,target:local?previewTargetProps(local):undefined,run:()=>{
      if(imageControl.current?.canLeave()===false)return;
      if(local?.nativeSource&&!local.sourceView){
        const pageId=local.nativeSource.pageId;
        onSourceTransition(pageId);
        void window.homerBrowserPreview?.control({threadId,pageId,action:'reload'}).catch(()=>{
          if(readerCurrent()){onSourceTransition(undefined);setNotice('文件刷新未确认。');}
        });
      }else setRetry(value=>value+1);
    },
  });
  if(isMarkdown||pairedHtml||isHtml&&!canOpenLinks)moreCommands.push({
    label:showSource?(isMarkdown?'查看排版':'查看预览'):'查看源码',run:()=>setSourceView(!showSource),
  });
  if(isHtml&&showSource&&source&&canOpenLinks)moreCommands.push({label:'查看页面',target:local?previewTargetProps(local):undefined,changesView:!!(file?.htmlPageId||directLocal||artifact?.nativeSource),run:()=>{
    const epoch=generation.current;
    if(file?.htmlPageId)return renderHtml(file.htmlPageId);
    if(directLocal&&!local?.nativeSource){
      renderAfterRead.current=true;setRetry(value=>value+1);return;
    }
    const pageId=(local?.nativeSource??artifact?.nativeSource)?.pageId;
    if(pageId&&openLink.current)onSourceTransition(pageId);
    openLink.current?.(source,undefined,async()=>readerCurrent()&&generation.current===epoch);
  }});
  for(const {label,input} of moreItems)moreCommands.push({label,run:()=>{
    const epoch=generation.current;
    void runPreviewMore(input,()=>readerCurrent()&&generation.current===epoch,(message,code)=>{
      if(!localRevealFailed(input,message,code))setNotice(message);
    });
  }});
  return <CanvasSplitDocument>
    {actions&&pairedSave&&!fileFallback&&!readError&&createPortal(pairedSave,actions)}
    {actions&&!canTransfer&&pairedSelection&&file&&!fileFallback&&!downloadNotice&&createPortal(mobileFileButtons(operation=>runFallback(undefined,operation)),actions)}
    {actions&&supportsSave&&!canTransfer&&!pairedSelection&&file&&!fileFallback&&!localFile&&!downloadNotice&&createPortal(mobileFileButtons(operation=>runFallback(undefined,operation)),actions)}
    {actions&&!supportsSave&&!pairedSelection&&file&&!fileFallback&&!localFile&&!downloadNotice&&!fixedAttachment&&createPortal(<FileDownload data={file.url} mimeType={file.mime} filename={file.name} onClick={event=>{
      event.preventDefault();
      void saveBlob(file.blob,file.name).then(()=>{if(readerCurrent())setNotice('');},error=>{
        if(readerCurrent())setNotice(error instanceof Error&&error.message==='mobile_file_size_limit'
          ?MOBILE_DOWNLOAD_LIMIT_NOTICE:'下载未完成，请重新连接后重试。');
      });
    }}/>,actions)}
    {actions&&locationLabel&&createPortal(<div className="canvas-source-location">
      <span role="status">{sourceRange?`源文件第 ${locationLabel} 行`:`第 ${locationLabel} 行超出范围（共 ${location?.lineCount} 行）`}</span>
    </div>,actions)}
    {actions&&!fileFallback&&createPortal(isHtml&&!showSource&&!window.homerBrowserPreview&&referencesEnabled&&source?<div ref={setHtmlActions} className="html-preview-actions aui-attachment-surface">
      <AnnotationButton active={selection==='active'} className="html-annotation-toggle" tooltipContainer={htmlActions} aria-pressed={selection==='active'} aria-busy={annotationLoading} disabled={!!historyWebNote} aria-label={annotationLabel} tooltip={annotationLabel} onClick={()=>{if(interactive||annotationLoading)stopHtmlAnnotation();else void enableWebAnnotation();}}/>
    </div>:imagePreview?<span ref={setImageActions} className="image-preview-actions aui-attachment-surface"/>:null,actions)}
    {moreActions&&!fileFallback&&!readError&&createPortal(<PreviewMoreMenu items={moreCommands}/>,moreActions)}
    <CanvasSplitBody ref={body} tabIndex={-1} className={sqlite?'sqlite-body-panel':isHtml&&!showSource?'html-preview-body':isPatch?'patch-preview-body':imagePreview&&!fileFallback?'canvas-image-body':undefined}>
    {historyWebNote&&!showSource&&(reviewingHtml||pairedHtml)&&<WebAnnotationHistory key={annotationFocus?.nonce}
      note={historyWebNote} number={webHistoryIndex+1}/>}
    {!fileFallback&&!readError&&(notice||downloadNotice)&&<p role="status" className="canvas-note">{notice||downloadNotice}</p>}
    {webSource&&<p className="canvas-note canvas-web-narrow-note">网页元素批注暂限桌面使用。</p>}
    {local&&isImage&&file&&file.blob.size>8*1024*1024&&<p role="status" className="canvas-note">图片超过草稿附件的 8 MiB 上限，可预览。</p>}
    {(referencesEnabled||historyTextNotes)&&source&&!webSource&&isText&&(!isHtml||showSource)&&(!isPatch||file?.sha256)&&<PreviewSelectionToolbar key={JSON.stringify([artifact?.id,file?.sha256])} body={body} source={source} annotations={textReference?.kind==='text'?textReference.annotations??[]:[]} diffFiles={diffFiles} onReference={async reference=>{(await onReference(reference))?.focus();}} onRemove={id=>annotationDraft.remove(referenceKey({kind:'text',source}),id)} onNotice={setNotice} focusAnnotation={focusId} focusRequest={annotationFocus?.nonce} editingEnabled={referencesEnabled} historyNotes={historyTextNotes}/>}
    {webSource?<><p className="canvas-note">{ready?'网页已接入批注器，可使用页面内工具栏选择元素。':'网站可能禁止嵌入；未接入批注器的网页只能预览。'}</p><WebPreview origin={webSource.url} loading={false} onReload={()=>{setReady(false);if(webFrame.current)webFrame.current.src=webSource.url;}} onOpenExternal={()=>window.open(webSource.url,'_blank','noopener,noreferrer')}><iframe ref={webFrame} key={webSource.url} title="网页预览" onLoad={()=>setFrameRevision(value=>value+1)} src={webSource.url} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer"/></WebPreview></>:
    loading?<p role="status">{local?'正在读取本地文件…':'正在读取成果…'}</p>:readError||fileFallback?<PreviewFileFallback
      name={fallbackName} size={fallbackSize} source={fallbackSource}
      reason={readError?.message??fallbackHint} alert={!!(readError||mediaError)} notice={notice||undefined}
      actions={<>
        {pairedSave}
        {readError?.retryable&&<button type="button" {...(local?previewTargetProps(local):undefined)} onClick={event=>{if(local&&!event.isTrusted)return;setRetry(value=>value+1);}}>重试读取</button>}
        {moreItems.length?moreItems.map(item=><button type="button" key={item.input.action} aria-disabled={acting||undefined}
          {...(localInfo?.directory&&local?previewTargetProps(local):undefined)} onClick={event=>{if(event.isTrusted)void runFallback(item);}}>
            {item.input.action==='download'?'下载文件':item.label}
          </button>):!canTransfer&&!readError&&(fixedSource||pairedSelection&&file||supportsSave&&file&&!localFile)&&!downloadNotice&&
            (mobileShare?mobileFileButtons(operation=>runFallback(undefined,operation)):
              <button type="button" disabled={acting} onClick={event=>{if(event.isTrusted)void runFallback();}}>下载文件</button>)}
      </>}>
      {!readError&&downloadNotice&&<p>{downloadNotice}</p>}
    </PreviewFileFallback>:file?<>
      {sqlite?file.mime==='application/x-sqlite-journal'
        ?<p role="alert">无法确认 SQLite 主文件完整。检测到 WAL 或回滚日志，或无法检查日志。请先导出一致快照再打开。</p>
        :<SqlitePreview key={file.url} blob={file.blob}/>:
      officeAvailable&&source?<OfficePreview key={file.url} blob={file.blob} format={officeAvailable} source={source} mobile={officeMobile}
        enabled={referencesEnabled&&!!file.sha256} notes={textReference?.kind==='text'?textReference.annotations??[]:[]}
        focus={officeChanged?undefined:focusedText} focusRequest={annotationFocus?.nonce} changed={officeChanged}
        historyNumber={historyText&&annotationFocus?.history?.kind==='text'
          ?(annotationFocus.history.annotations?.indexOf(historyText)??-1)+1:undefined}
        onSave={reference=>onReference(reference,undefined,()=>!officeConnection||officeConnection.current())}
        onRemove={id=>annotationDraft.remove(referenceKey({kind:'text',source}),id)}/>:pairedHtml&&!showSource?<>{pairedSelection&&pairedHtmlSource&&file.htmlConnection&&file.htmlReadEpoch&&file.htmlReadEpoch===pairedHtmlReadEpoch&&pairedHtmlAvailable
        ?<PairedHtmlPreview source={pairedHtmlSource} title={file.name} blob={file.blob} connection={file.htmlConnection} readEpoch={file.htmlReadEpoch} onReopen={()=>setRetry(value=>value+1)}/>
        :pairedHtmlAvailable&&pairedHtmlReadEpoch&&file.htmlReadEpoch!==pairedHtmlReadEpoch
          ?<button type="button" onClick={()=>setRetry(value=>value+1)}>重新读取 HTML</button>
          :<p className="canvas-note">请在电脑端打开 HTML 预览。</p>}</>:showSource?rawText:isPatch?!diffFiles?<><p role="status" className="canvas-note">{patchFallback}</p>{patchRaw}</>:
      <PatchPreviewBoundary key={JSON.stringify([artifact?.id,file.sha256,retry])} fallback={<><p role="status" className="canvas-note">差异预览失败，显示原文。</p>{patchRaw}</>}>
        <details ref={patchDetails}><summary>原始补丁文本</summary>{patchRaw}</details>
        <DiffViewer previewFiles={diffFiles} annotationFocus={focusedText?.anchor?.representation==='diff'&&annotationFocus?{file:focusedText.anchor.file,request:annotationFocus.nonce}:undefined} maxCollapsedLines={200}/>
      </PatchPreviewBoundary>:isHtml?window.homerBrowserPreview&&source?<AttachmentBrowserPreview onFileError={local&&!artifact?code=>invalidateFile(readFailure(code,'无法打开本地 HTML。')):undefined} threadId={threadId} source={source} annotationDraft={annotationDraft} onReference={onReference} enabled={referencesEnabled} isCurrent={readerCurrent} focusId={annotationFocus?.id} focusKey={annotationFocus?.key} focusRequest={annotationFocus?.nonce} historyNote={historyWebNote} historyNumber={webHistoryIndex+1}
        historySha256={webHistory?.source.kind==='message-file'?webHistory.source.sha256:undefined}/>:<><iframe ref={webFrame} key={reviewingHtml?token+':review:'+Boolean(readRuntime):token} title="隔离 HTML 成果" sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" {...(mobileView?{srcDoc:htmlPreviewShell}:{src:'/preview/interactive'})} onLoad={event=>event.currentTarget.contentWindow?.postMessage({type:'homer-html-preview',html:file.text,runtime:reviewingHtml?readRuntime:runtime},'*')}/>
      {savedCount>0&&!interactive&&<p className="canvas-note html-notes-status">已保存 {savedCount} 条网页批注到输入草稿</p>}</>:
      mediaKind?<div className="canvas-media">
        <p className="canvas-note">{file.name}</p>
        {mediaKind==='audio'?<audio ref={node=>{if(node)mediaElement.current=node;}} controls controlsList={localFile?'nodownload':undefined} preload="none" src={file.url} aria-label={'音频预览：'+file.name} onError={event=>{
          if(readerCurrent()&&mediaElement.current===event.currentTarget&&event.currentTarget.getAttribute('src')===file.url)setMediaError('此音频无法在当前预览中播放。');
        }}/>:<video ref={node=>{if(node)mediaElement.current=node;}} controls playsInline preload="none" src={file.url} aria-label={'视频预览：'+file.name} onError={event=>{
          if(readerCurrent()&&mediaElement.current===event.currentTarget&&event.currentTarget.getAttribute('src')===file.url)setMediaError('此视频无法在当前预览中播放。');
        }}/>}
        {!supportsSave&&!localFile&&!downloadNotice&&!fixedAttachment&&<a href={file.url} download={file.name} onClick={event=>{event.preventDefault();void saveBlob(file.blob,file.name).catch(()=>setNotice('下载未完成，请重新连接后重试。'));}}>下载文件</a>}
      </div>:
      isMarkdown?<div data-preview-text="markdown" className="markdown canvas-markdown"><ReactMarkdown remarkPlugins={[remarkGfm,remarkMath,remarkPreviewMath]} rehypePlugins={markdownLinePlugin?[markdownLinePlugin,rehypeKatex]:[rehypeKatex]} urlTransform={(url,key)=>key==='href'&&source&&canOpenLinks&&isMessageFileLink(url)?url:defaultUrlTransform(url)} components={previewMarkdownComponents}>{file.text}</ReactMarkdown></div>:
      isText?rawText:
      imagePreview?isImage&&imageActions&&(displayedImageHistory||canReference&&source&&imageFile)?<PreviewImageEditor key={file.url+':'+(annotationFocus?.nonce??'')} url={file.url} title={source?.title??file.name}
        actions={imageActions} control={imageControl} history={displayedImageHistory}
        draft={imageReference?.kind==='image'?{width:imageReference.width,height:imageReference.height,notes:imageNotes(imageReference),highlight:focusId}:undefined}
        captureDraft={captureImageDraft} save={canReference&&source&&imageFile?(annotations,size,current)=>
          onReference({kind:'image',source,...size,annotations},annotationDraft.imageFile(noteKey,imageFile),current)
        :undefined} onLoadError={onImageError}/>:<PreviewImageViewport key={file.url} actions={imageActions}><ImageRoot className="canvas-image-root"><ImagePreview draggable={false} onStatusChange={status=>{if(status==='error')onImageError();}} src={file.url} alt={local?file.name:artifact?.title??'成果图片'}/></ImageRoot></PreviewImageViewport>:
      file.mime==='application/pdf'?pdfAnnotations&&!mobileView&&window.homerBrowserPreview&&source&&!artifact?.resource&&!local?.resource?
        <PdfPreview key={file.url} blob={file.blob} fallback={file.url+(localFile?'#toolbar=0':'')} actions={actions}
          enabled={referencesEnabled&&!!file.sha256} notes={textReference?.kind==='text'?textReference.annotations?.filter(note=>note.pdf)??[]:[]}
          focus={pdfHistory??focusedText} focusRequest={annotationFocus?.nonce} history={!!pdfHistory} changed={pdfChanged}
          save={async annotations=>{(await onReference({kind:'text',source,annotations}))?.focus();}}
          remove={id=>annotationDraft.remove(referenceKey({kind:'text',source}),id)}/>:<iframe title="PDF 成果" src={file.url+(localFile?'#toolbar=0':'')}/>:null}
    </>:<p className="canvas-note">从对话中选择网页或成果进行预览。</p>}
    {webSource&&<div className="canvas-frame-exit">
      <p className="canvas-note">预览内部的快捷键由网页处理，可用 Tab 移到“收起预览”按钮。</p>
      <button type="button" onClick={onClose}>收起预览</button>
    </div>}
    </CanvasSplitBody></CanvasSplitDocument>;
}
