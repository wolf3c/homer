import type{PreviewAnnotation,PreviewSource,PreviewScreenshot}from'./preview-reference.js';

// Page state is owned by Electron, annotation notes by the existing composer.
export type BrowserPage={id:string;threadId:string;owner:string;url:string;title:string;document:number;control:'user'|'agent';locked?:boolean;agentAssigned?:boolean;source:PreviewSource;resource?:string;hasOriginal?:true;localHtml?:true;loading?:boolean;error?:string;fileError?:string;locationDenied?:true;locationApproval?:string};
export type PreviewLinkResult={page:BrowserPage}|{messageId:string;destination:string;title:string;resource?:string}|{attachment:{messageId:string;assetId:string;revision:number;resource?:string;sha256?:string;title:string}};
export type BrowserAnnotationState={document:number;active:boolean;revision:number;epoch:number;notes:PreviewAnnotation[];focusId?:string;focusRequest?:string;historyNote?:PreviewAnnotation};
export type BrowserCaptureImage={data:string;hash:string;width:number;height:number};
export type BrowserCaptureRegion=Omit<PreviewScreenshot,'assetId'|'revision'>&{noteId:string;hash:string};
export type BrowserAnnotationCapture=BrowserCaptureRegion&{data:string};
export type BrowserAnnotationChange={pageId:string;document:number;baseRevision:number;epoch:number;changeId:string;notes:PreviewAnnotation[];expiresAt:number;capture?:BrowserAnnotationCapture;captureFailed?:true};
export type BrowserAnnotationReply=BrowserAnnotationState&{changeId?:string;error?:string};
type PreviewDocument={pageId:string;document:number};
export type PreviewMoreAction={threadId:string}&(
 {action:'browser';page:PreviewDocument}|
 {action:'reveal'|'open';file:{messageId:string;destination:string;resource?:string};page?:PreviewDocument}|
 {action:'download';attachment:Extract<PreviewSource,{kind:'attachment'}>;page?:PreviewDocument}|
 {action:'reveal'|'open';attachment:{messageId:string;assetId:string;revision:number;sha256?:string};resource?:string;page?:PreviewDocument}
);
export type PreviewMoreResult={requested:true}|{download:{filename:string;mime:string;bytes:ArrayBuffer}};
export type MessageFileOperation=boolean|'open';
export type MessageFileInfo={kind:'local';filename:string;size:number;overLimit:boolean;reveal:boolean;platform:string}|{kind:'attachment'};

export function previewFileCanReveal(platform?:string){
 return platform==='darwin'||platform==='win32'||platform==='linux';
}

export function previewFileCanOpen(filename:string){
 return /\.(?:txt|md|markdown|csv|tsv|json|ts|tsx|jsx|css|xml|yaml|yml|toml|ini|log|c|h|cpp|hpp|rs|go|java|patch|diff|zip|7z|rar|tar|gz|bz2|xz|docx|xlsx|pptx|odt|ods|odp|pdf|html?|png|jpe?g|gif|webp|bmp|tiff?|mp3|wav|m4a|ogg|flac|mp4|m4v|mov|webm|mkv|avi)$/i.test(filename);
}
export type BrowserPreviewBridge={
 platform?:string;
 openLocalHtml?(input:{threadId:string;messageId:string;destination:string;title:string}):Promise<BrowserPage>;
 localHtmlSource?(input:{threadId:string;pageId:string;document:number}):Promise<{text:string;filename:string}|{error:string}>;
 more?(input:PreviewMoreAction):Promise<PreviewMoreResult>;
 onNativePointer?(listener:(pageId:string)=>void):()=>void;
 list(threadId:string):Promise<BrowserPage[]>;
 locationGrants?():Promise<string[]>;
 revokeLocation?(key:string):Promise<string[]>;
 present(input:{pageId:string;threadId:string;revision:number;bounds:{x:number;y:number;width:number;height:number}|null}):Promise<boolean>;
 control(input:{pageId:string;threadId:string;action:'takeover'|'close'|'back'|'forward'|'reload'}):Promise<void>;
 annotations(input:{pageId:string;threadId:string;state:BrowserAnnotationState}):Promise<void>;
 reply(input:{pageId:string;changeId:string;state:BrowserAnnotationReply}):Promise<void>;
 onChanged(listener:()=>void):()=>void;
 onAnnotation(listener:(change:BrowserAnnotationChange)=>void):()=>void;
 onShow(listener:(page:BrowserPage,origin?:{pageId:string;document:number})=>void):()=>void;
 onLink?(listener:(link:{page:BrowserPage;href:string})=>void):()=>void;
};
export type BrowserOwner={threadId:string;owner:string;requestId?:string;runId?:string;turnId?:string};
export type BrowserTransport=(owner:BrowserOwner,action:string,input:Record<string,unknown>)=>Promise<unknown>;
