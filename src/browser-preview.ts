import type{PreviewAnnotation,PreviewSource,PreviewScreenshot}from'./preview-reference.js';

// Page state is owned by Electron, annotation notes by the existing composer.
export type BrowserPage={id:string;popupParentId?:string;threadId:string;owner:string;url:string;title:string;document:number;control:'user'|'agent';locked?:boolean;agentAssigned?:boolean;source:PreviewSource;resource?:string;hasOriginal?:true;directFile?:true;fileReader?:true;fileSha256?:string;localPicked?:true;loading?:boolean;error?:string;fileError?:string;fileInfo?:LocalPreviewFileInfo;locationDenied?:true;locationApproval?:string};
export type PreviewLinkResult={page:BrowserPage;heading?:string}|{messageId:string;destination:string;title:string;resource?:string;navigation?:PreviewFileNavigation}|{heading?:string;attachment:{messageId:string;assetId:string;revision:number;resource?:string;sha256?:string;title:string}};
export type BrowserAnnotationState={document:number;active:boolean;revision:number;epoch:number;notes:PreviewAnnotation[];focusId?:string;focusRequest?:string;historyNote?:PreviewAnnotation;historyNumber?:number;skipCapture?:true};
export type BrowserCaptureImage={data:string;hash:string;width:number;height:number};
export type BrowserCaptureRegion=Omit<PreviewScreenshot,'assetId'|'revision'>&{noteId:string;hash:string};
export type BrowserAnnotationCapture=BrowserCaptureRegion&{data:string};
export type BrowserAnnotationChange={pageId:string;document:number;baseRevision:number;epoch:number;changeId:string;notes:PreviewAnnotation[];expiresAt:number;focusRevision?:number;capture?:BrowserAnnotationCapture;captureFailed?:true};
export type BrowserAnnotationReply=BrowserAnnotationState&{changeId?:string;error?:string};
export type PreviewDocument={pageId:string;document:number};
export type PreviewFileNavigation=PreviewDocument&{ticket:string};
export type PreviewWebOrigin=PreviewDocument&{href:string};
export type PreviewMoreAction={threadId:string}&(
 {action:'browser';page:PreviewDocument}|
 {action:'reveal'|'open';file:{messageId:string;destination:string;resource?:string};page?:PreviewDocument;localIdentity?:LocalPreviewFileIdentity}|
 {action:'download';attachment:Extract<PreviewSource,{kind:'attachment'}>;page?:PreviewDocument}|
 {action:'reveal'|'open';attachment:{messageId:string;assetId:string;revision:number;sha256?:string};resource?:string;page?:PreviewDocument}
);
export type PreviewMoreResult={requested:true}|{download:{filename:string;mime:string;bytes:ArrayBuffer}};
export type MessageFileOperation=boolean|'open';
type LocalPreviewFileIdentity={dev:number;ino:number;directory?:true};
type LocalPreviewFileInfo=LocalPreviewFileIdentity&{filename:string;size:number};
export type MessageFileInfo=Partial<LocalPreviewFileIdentity>&{kind:'local';filename:string;size:number;overLimit:boolean;reveal:boolean;platform:string}|{kind:'attachment'};

export function previewFileCanReveal(platform?:string){
 return platform==='darwin'||platform==='win32'||platform==='linux';
}

export function previewFileCanOpen(filename:string,platform?:string){
 const name=filename.replace(/[. ]+$/,'');
 const launcher=/\.(?:app|appimage|application|appref-ms|bat|cmd|com|command|cpl|deb|desktop|exe|flatpak|flatpakref|hta|jar|lnk|msc|msi|msix|msixbundle|msp|pkg|pif|ps1|reg|rpm|scf|scpt|scr|sh|snap|url|vbe|vbs|webloc|workflow|wsc|wsf|wsh)$/i;
 const windowsScript=/\.(?:js|jse|py[wc]?)$/i;
 return !launcher.test(name)&&(platform!=='win32'||!windowsScript.test(name))&&(platform!=='darwin'||!/\.tool$/i.test(name));
}
export type PreviewFileResult={page:BrowserPage}|{
 info?:LocalPreviewFileInfo;error?:string;
 filename?:string;mime?:string;sourceLine?:string;heading?:string;htmlPageId?:string;bytes?:Uint8Array<ArrayBuffer>;sha256?:string;
};
export type BrowserPreviewBridge={
 platform?:string;
 file?(input:{threadId:string}&(
  {source:Extract<PreviewSource,{kind:'message-file'|'attachment'}>;sourceView?:boolean;readId?:string;navigation?:PreviewFileNavigation}|
  {page:PreviewDocument}
 )):Promise<PreviewFileResult>;
 cancelFile?(readId:string):Promise<void>;
 fileLink?(input:{threadId:string;source:Extract<PreviewSource,{kind:'message-file'}>;page?:PreviewDocument;href:string;destinations:string[]}):Promise<PreviewLinkResult>;
 openWeb?(input:{threadId:string;source:Extract<PreviewSource,{kind:'browser'|'web'}>;url?:string;origin?:PreviewWebOrigin}):Promise<BrowserPage>;
 openHome?(input:{threadId:string;url?:string}):Promise<{page:BrowserPage;created:boolean}|null>;
 more?(input:PreviewMoreAction):Promise<PreviewMoreResult>;
 onCloseCurrent?(listener:()=>void|'hide'):()=>void;
 onNativePointer?(listener:(pageId:string)=>void):()=>void;
 list(threadId:string):Promise<BrowserPage[]>;
 locationGrants?():Promise<string[]>;
 revokeLocation?(key:string):Promise<string[]>;
 present(input:{pageId:string;threadId:string;revision:number;bounds:{x:number;y:number;width:number;height:number}|null}):Promise<boolean>;
 control(input:{pageId:string;threadId:string;action:'takeover'|'close'|'back'|'forward'|'reload'|'render'|'accept-home'}):Promise<BrowserPage|void>;
 annotations(input:{pageId:string;threadId:string;state:BrowserAnnotationState}):Promise<void>;
 reply(input:{pageId:string;changeId:string;state:BrowserAnnotationReply;focusComposer?:true}):Promise<true|void>;
 onChanged(listener:()=>void):()=>void;
 onAnnotation(listener:(change:BrowserAnnotationChange)=>void):()=>void;
 onShow(listener:(page:BrowserPage,origin?:{pageId:string;document:number})=>void):()=>void;
 onLink?(listener:(link:{page:BrowserPage;href:string})=>void):()=>void;
};
export type BrowserOwner={threadId:string;owner:string;requestId?:string;runId?:string;turnId?:string};
export type BrowserTransport=(owner:BrowserOwner,action:string,input:Record<string,unknown>)=>Promise<unknown>;
