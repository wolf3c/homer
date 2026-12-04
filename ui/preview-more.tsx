import{Menu}from'@base-ui/react/menu';
import{EllipsisVertical}from'lucide-react';
import{useEffect,useRef,useState,type KeyboardEvent}from'react';
import{previewFileCanOpen,previewFileCanReveal,type PreviewMoreAction}from'../src/browser-preview';
import{saveBlob}from'./file-download';

export type PreviewMoreItem={label:string;input:PreviewMoreAction};
type LocalInput=Extract<PreviewMoreAction,{file:unknown}>;
type AttachmentInput=Extract<PreviewMoreAction,{action:'download';attachment:unknown}>;
type AttachmentReveal=Extract<PreviewMoreAction,{action:'reveal'|'open';attachment:unknown}>;

const folderLabel=(platform?:string)=>platform==='darwin'?'在 Finder 中显示':platform==='win32'?'在文件资源管理器中显示':'在文件夹中显示';

export function localMoreItems(input:Omit<LocalInput,'action'>,filename:string,platform?:string,reveal=previewFileCanReveal(platform)):PreviewMoreItem[]{
 const items:PreviewMoreItem[]=[];
 if(reveal)items.push({
  label:folderLabel(platform),input:{...input,action:'reveal'},
 });
 if(previewFileCanOpen(filename,platform))items.push({label:'用默认应用打开',input:{...input,action:'open'}});
 return items;
}
export function attachmentMoreItems(input:Omit<AttachmentInput,'action'>):PreviewMoreItem[]{
 return [{label:'下载',input:{...input,action:'download'}}];
}

export function attachmentResourceItems(input:Omit<AttachmentReveal,'action'>,filename:string,platform?:string):PreviewMoreItem[]{
 const items:PreviewMoreItem[]=[];
 if(previewFileCanReveal(platform))items.push({label:folderLabel(platform),input:{...input,action:'reveal'}});
 if(previewFileCanOpen(filename,platform))items.push({label:'用默认应用打开',input:{...input,action:'open'}});
 return items;
}

const actionErrors:Record<string,string>={
 artifact_missing:'找不到本地原件。',
 artifact_source_unavailable:'本地原件位置不可用。',
 file_type_or_size_denied:'本地路径已无法打开为普通文件。',
 artifact_path_denied:'本地文件访问受限。',
 message_file_scope_denied:'此消息或链接已不可读。',
 media_file_missing:'此文件的交付版本不可用。',
 media_scope_denied:'此文件的交付版本不可用。',
 preview_source_mismatch:'此文件的交付版本不可用，请重新打开。',
 preview_page_unavailable:'网页已关闭。',
 preview_document_changed:'预览内容已切换，请从当前页面重试。',
 preview_file_open_unsupported:'此文件类型暂不支持用默认应用打开。',
 preview_system_open_failed:'系统未能打开目标，请核对默认应用或浏览器设置。',
};
export async function runPreviewMore(input:PreviewMoreAction,isCurrent:()=>boolean,onNotice:(text:string,error?:string)=>void){
 const bridge=window.homerBrowserPreview;
 if(!isCurrent()||!bridge?.more)return;
 try{
  const result=await bridge.more(input);
  if(!isCurrent())return;
  if('download'in result){
   const {bytes,mime,filename}=result.download;
   await saveBlob(new Blob([bytes],{type:mime}),filename);
  }
  if(isCurrent())onNotice(input.action==='reveal'?'已请求在系统中显示文件。':input.action==='download'?'已请求下载当前版本。':'已向系统发送打开请求。');
 }catch(error){
  if(!isCurrent())return;
  const message=error instanceof Error?error.message:'';
  const code=Object.keys(actionErrors).find(key=>message.endsWith(key));
  onNotice(code?actionErrors[code]!:input.action==='download'?'下载未完成，请重新打开附件后重试。':'系统操作未确认，请核对后重试。',code);
 }
}

export type PreviewMenuCommand={label:string;run:()=>void;disabled?:boolean;changesView?:boolean;target?:{'data-preview-target':string;'data-preview-message'?:string}};

// Let a file-target button produce the trusted native Space click required by preload.
function keepNativeSpace(event:KeyboardEvent<HTMLButtonElement>){
 if(event.key===' ')event.stopPropagation();
}

export function PreviewMoreMenu({items,nativePageId,onPopup}:{items:PreviewMenuCommand[];nativePageId?:string;onPopup?:(element:HTMLDivElement|null)=>void}){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null),skipReturnFocus=useRef(false);
 useEffect(()=>{
  if(!open||!nativePageId)return;
  return window.homerBrowserPreview?.onNativePointer?.(id=>{if(id===nativePageId)setOpen(false);});
 },[open,nativePageId]);
 if(!items.length)return null;
 function activate(command:PreviewMenuCommand){
  if(command.changesView){
   skipReturnFocus.current=true;
   trigger.current?.focus({preventScroll:true});
  }
  command.run();
 }
 return <Menu.Root modal={false} open={open} onOpenChange={(next,{reason})=>{
   if(next)skipReturnFocus.current=false;
   else if(reason==='outside-press'||reason==='focus-out')skipReturnFocus.current=true;
   setOpen(next);
  }}>
  <Menu.Trigger ref={trigger} className="aui-button-icon" aria-label="更多" title="更多"><EllipsisVertical size={16} aria-hidden/></Menu.Trigger>
  <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} collisionAvoidance={{side:'none',align:'shift'}} className="preview-more-positioner">
   <Menu.Popup finalFocus={()=>!skipReturnFocus.current} ref={onPopup} data-preview-native-more={nativePageId} className="preview-more-menu" aria-label="更多操作">
    {items.map(command=><Menu.Item key={command.label} nativeButton disabled={command.disabled} className="preview-more-item"
     render={<button type="button" {...command.target} onKeyDownCapture={command.target?keepNativeSpace:undefined} onKeyUpCapture={command.target?keepNativeSpace:undefined}/>}
     onKeyDown={event=>{
      if(command.disabled||event.key!==' '||!event.isTrusted||event.repeat)return;
      // Base UI synthesizes Space clicks even for native menu buttons.
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
      activate(command);
     }}
     onClick={event=>{if(!command.disabled&&event.isTrusted)activate(command);}}>{command.label}</Menu.Item>)}
   </Menu.Popup>
  </Menu.Positioner></Menu.Portal>
 </Menu.Root>;
}
