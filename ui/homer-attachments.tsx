import {ReferenceCard} from './reference-card';
import {CircleAlert,LoaderCircle} from 'lucide-react';
import {createContext,useContext,useEffect,useState} from 'react';
import {ComposerPrimitive,useAui,useAuiState} from '@assistant-ui/react';
import {attachmentAsset,uploadIssueText,type HomerAttachment} from './homer-attachment-adapter';
import {AttachmentUI} from './vendor/assistant-ui/attachment';
import {connectionFetch} from './web-connection-client';

export type DraftAttachmentCheck='checking'|'available'|'unavailable'|'unconfirmed';
const Controls=createContext({recheck:undefined as (()=>void)|undefined,check:undefined as DraftAttachmentCheck|undefined,blocked:false,busy:false,retryDisabled:false,retry:undefined as (()=>void)|undefined,removing:(_busy:boolean):boolean=>true,removed:(_id:string)=>{},annotationCount:(_asset:{assetId:string;revision:number}):number=>0,edit:undefined as ((trigger:HTMLElement)=>void)|undefined});
export async function readDraftAttachmentImage(attachment:HomerAttachment,signal:AbortSignal):Promise<Blob>{
 const {file,homer}=attachment;
 if(file.size)return file;
 const {threadId,requestId,asset}=homer;
 if(!asset)throw Error('preview_unavailable');
 const response=await connectionFetch('/api/uploads/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId,requestId,assetId:asset.assetId,revision:asset.revision}),signal});
 if(!response.ok)throw Error('preview_unavailable');
 return response.blob();
}
function DraftAttachment(){
 const aui=useAui(),attachment=useAuiState(s=>s.attachment) as HomerAttachment;
 const controls=useContext(Controls),[preview,setPreview]=useState('');
 const asset=attachmentAsset(attachment);
 useEffect(()=>{
  if(!asset||!attachment.file?.type.startsWith('image/')||controls.check&&controls.check!=='available')return;
  const controller=new AbortController();let url='';
  setPreview('');
  const show=(blob:Blob)=>{if(controller.signal.aborted)return;url=URL.createObjectURL(blob);setPreview(url);};
  void readDraftAttachmentImage(attachment,controller.signal).then(show).catch(()=>{});
  return()=>{controller.abort();if(url)URL.revokeObjectURL(url);};
 },[attachment.id,asset?.assetId,controls.check]);
 async function remove(){if(!controls.removing(true))return;try{await aui.composer().attachment({id:attachment.id}).remove();controls.removed(asset?.assetId??attachment.id);}catch{/* Adapter reports the error; runtime retains the exact attachment. */}finally{controls.removing(false);}}
 // The installed Remove primitive drops its Promise; keep rejection handling
 // here so a failed discard retains the exact attachment and original identity.
 const check=controls.check;
 if(!asset&&(attachment.status.type==='incomplete'||attachment.status.type==='running')){
  const running=attachment.status.type==='running',disabled=controls.busy||controls.blocked;
  const description=uploadIssueText(attachment.status);
  return <ReferenceCard className="composer-upload-card" summary={{
   icon:running?<LoaderCircle size={15} className="composer-loading" aria-hidden/>:<CircleAlert size={15} className="composer-issue-icon" aria-hidden/>,
   title:attachment.name,subtitle:description,
   open:controls.retry?{'aria-label':`重试上传 ${attachment.name}，${description}`,title:`${description} · 点击重试`,disabled:disabled||controls.retryDisabled,onClick:controls.retry}:undefined,
   remove:{'aria-label':'移除附件 '+attachment.name,disabled,onClick:()=>void remove()},
  }}/>;
 }
 const description=check==='unavailable'?'原件不可用 · 请移除或重新选择':check==='unconfirmed'?'暂无法核验原件':
  check==='checking'?'正在核验原件':asset?'已准备 · '+(asset.size/1024).toFixed(1)+' KB':attachment.status.type==='running'?'正在准备':'准备未确认';
 return <ReferenceCard compact className="context-attachment-item"><AttachmentUI src={preview||undefined} removeDisabled={controls.busy||controls.blocked} onRemove={remove}
  onPreview={check&&check!=='available'?undefined:controls.edit}
  removeLabel={asset&&controls.annotationCount(asset)?`移除原图及 ${controls.annotationCount(asset)} 条批注` :undefined}
  description={description}/><div className="context-attachment-copy"><span title={attachment.name}>{attachment.name}</span><span>{attachment.type==='image'?'图片附件':'文件附件'} · {description}</span>{controls.recheck&&<button type="button" disabled={controls.busy||controls.blocked} onClick={controls.recheck}>重新核验附件</button>}</div></ReferenceCard>;
}
export function HomerAttachmentByIndex({index,blocked,busy,removing,removed,annotationCount,edit,check,recheck,retry,retryDisabled=false}:{index:number;retryDisabled?:boolean;recheck?:()=>void;retry?:()=>void;check?:DraftAttachmentCheck;annotationCount:(asset:{assetId:string;revision:number})=>number;blocked:boolean;busy:boolean;removing:(busy:boolean)=>boolean;removed:(id:string)=>void;edit?:(trigger:HTMLElement)=>void}){
 return <Controls.Provider value={{blocked,busy,removing,removed,annotationCount,edit,check,recheck,retry,retryDisabled}}><ComposerPrimitive.AttachmentByIndex index={index} components={{Attachment:DraftAttachment}}/></Controls.Provider>;
}
