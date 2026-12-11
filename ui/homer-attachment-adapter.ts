import type {Attachment,AttachmentAdapter,CompleteAttachment,PendingAttachment} from '@assistant-ui/react';
import type {MediaView} from '../src/media-store.js';
import {PAIRED_UPLOAD_BYTES} from '../src/paired-transfer-contract.js';
import {pairedUploadReceipt,uploadPairedFile} from './mobile-file-transfer.js';
import {connectionFetch} from './web-connection-client.js';

type Identity={threadId:string;requestId:string;uploadId:string;asset?:MediaView;attempted?:boolean;committing?:boolean;restored?:boolean};
export type HomerAttachment=PendingAttachment & {homer:Identity};
export type DraftContext={threadId:string;requestId:string;enabled:boolean;pairedUpload?:boolean;onPairedCommit?:(uploadId:string)=>void;notice:(text:string)=>void;removed?:(identity:Identity,file:File)=>void};
export const attachmentAsset=(value:Attachment)=>(value as HomerAttachment).homer?.asset;

const uploadNotices:ReadonlyMap<string,string>=new Map([
 ['media_storage_full','磁盘空间不足'],
 ['media_storage_unavailable','附件存储暂不可用'],
 ['media_disk_quota','附件存储已达上限'],
 ['web_upload_size_limit','附件超过大小限制'],
 ['media_size_limit','附件超过大小限制'],
 ['media_message_size_limit','附件总大小超过限制'],
 ['media_decode_failed','无法读取图片'],
 ['upload_cancelled','上传已停止'],
 ['web_upload_busy','上传繁忙'],
 ['service_upgrading','服务正在切换'],
]);
const uploadUnknownCodes=new Set(['engine_protocol_error','web_receipt_unconfirmed','web_request_failed',
 'web_upload_failed','service_disconnected','media_prepare_failed']);
function publicUploadCode(error:unknown){
 if(error instanceof DOMException&&error.name==='AbortError')return 'upload_cancelled';
 const code=error instanceof Error?error.message:'';
 return uploadNotices.has(code)||uploadUnknownCodes.has(code)?code:undefined;
}
export function uploadIssueText(status:PendingAttachment['status']){
 if(status.type==='running')return '正在准备附件';
 if(status.type==='incomplete'){
  if(status.reason==='upload-paused')return '尚未上传';
  if(status.reason==='error'&&status.message){
   const known=uploadNotices.get(status.message);
   if(known)return known;
   if(uploadUnknownCodes.has(status.message))return '未确认 · '+status.message;
  }
 }
 return '准备未确认';
}

/** The composer owns the only draft collection. This adapter owns upload identity,
 * not a second queue. Its WeakMaps disappear with the draft's File objects. */
export function createHomerAttachmentAdapter(context:()=>DraftContext,request:typeof connectionFetch=connectionFetch){
 const identities=new WeakMap<File,Identity>(),deferred=new WeakSet<File>(),unavailable=new WeakSet<File>(),submitted=new Set<string>();
 let pairedUpload:AbortController|undefined;
 const identityKey=(identity:Identity)=>JSON.stringify([identity.threadId,identity.requestId,identity.uploadId]);
 function identityFor(file:File):Identity{
  const c=context();let identity=identities.get(file);if(!identity||identity.threadId!==c.threadId||identity.requestId!==c.requestId){identity={threadId:c.threadId,requestId:c.requestId,uploadId:crypto.randomUUID()};identities.set(file,identity);}return identity;
 }
 const pendingAttachment=(file:File,identity:Identity,status:PendingAttachment['status']):HomerAttachment=>
  ({id:identity.uploadId,type:file.type.startsWith('image/')?'image':'file',name:file.name,contentType:file.type,file,status,homer:identity});
 const owner={
  accept:'*',
  cancelPairedUpload(){pairedUpload?.abort();},
  uploadId(file:File){return identityFor(file).uploadId;},
  forget(file:File){identities.delete(file);},
  confirmed(file:File){return !!identities.get(file)?.asset;},
  asset(file:File){return identityFor(file).asset;},
  retryFile(attachment:HomerAttachment){identities.set(attachment.file,attachment.homer);return attachment.file;},
  snapshot(file:File){
   const identity=identities.get(file);
   if(identity)return pendingAttachment(file,identity,identity.asset?{type:'requires-action',reason:'composer-send'}:{type:'incomplete',reason:'upload-paused'});
  },
  setUnavailable(file:File,value:boolean){if(value)unavailable.add(file);else unavailable.delete(file);},
  restore(asset:MediaView,restored=false){
   const file=new File([],asset.filename,{type:asset.mime??''}),c=context();
   identities.set(file,{threadId:c.threadId,requestId:c.requestId,uploadId:asset.assetId,asset,restored});
   return file;
  },
  defer(file:File){deferred.add(file);},
  markSubmitted(attachments:readonly Attachment[]){for(const attachment of attachments)submitted.add(identityKey((attachment as HomerAttachment).homer));},
  async *add({file}:{file:File}):AsyncGenerator<HomerAttachment,void>{
   const c=context();let identity=identityFor(file);
   const pending=(status:PendingAttachment['status'])=>pendingAttachment(file,identity,status);
   if(identity.asset){yield pending({type:'requires-action',reason:'composer-send'});return;}
   if(!file.size&&file.type.startsWith('image/')){c.notice('Homer 无法解码空图片，空普通文件可上传。');throw Error('media_decode_failed');}
   const maxSize=c.pairedUpload?PAIRED_UPLOAD_BYTES:8*1024*1024;
   if(file.size>maxSize||/[\x00-\x1f/\\]/.test(file.name)){c.notice(`Homer 每个上传文件最多 ${maxSize/1048576} MiB，文件名不能包含路径或控制字符。`);throw Error('upload_invalid_file');}
   if(deferred.delete(file)){yield pending({type:'incomplete',reason:'upload-paused'});return;}
   if(!c.enabled){c.notice('暂时无法添加附件，请等待连接恢复后重试。');throw Error('upload_unavailable');}
   yield pending({type:'running',reason:'uploading',progress:0});
   identity.attempted=true;
   try{
    let result:MediaView;
    if(c.pairedUpload&&file.size>8*1024*1024){
     const transfer=new AbortController();
     pairedUpload=transfer;
     try{
      const receipt=identity.committing?await pairedUploadReceipt(identity):undefined;
      result=receipt??await uploadPairedFile(file,identity,()=>{identity.committing=true;c.onPairedCommit?.(identity.uploadId);},transfer.signal);
     }finally{if(pairedUpload===transfer)pairedUpload=undefined;}
    }else{
     const response=await request('/api/uploads',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Homer-Thread':identity.threadId,'X-Homer-Request':identity.requestId,'X-Homer-Upload':identity.uploadId,'X-Homer-Filename':encodeURIComponent(file.name)},body:file});
     const value=await response.json();if(!response.ok)throw Error(value.error??'web_upload_failed');
     result=value as MediaView;
    }
    identity={...identity,asset:result};identities.set(file,identity);
    yield pending({type:'requires-action',reason:'composer-send'});
    c.notice('');
   }catch(error){
    yield pending({type:'incomplete',reason:'error',message:publicUploadCode(error)});
   }
  },
  async remove(attachment:Attachment){
   const {homer:identity,file}=attachment as HomerAttachment;
   if(!identity)throw Error('attachment_identity_missing');
   // Runtime clients may return a decorated copy. Consume the handoff marker
   // by original upload identity, never by the current object reference.
   if(submitted.delete(identityKey(identity)))return;
   if(unavailable.has(file)){context().removed?.(identity,file);return;}
   if(!identity.asset&&!identity.attempted)return;
   try{
    const response=await request('/api/uploads/discard',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId:identity.threadId,requestId:identity.requestId,...(identity.asset?{assetId:identity.asset.assetId,revision:identity.asset.revision}:{uploadId:identity.uploadId})})});
    const result=await response.json();if(!response.ok)throw Error(result.error??'web_upload_failed');
    if(identities.get(file)?.uploadId===identity.uploadId)identities.delete(file);
    context().removed?.(identity,file);
   }catch(error){context().notice('附件移除未确认，已保留附件。');throw error;}
  },
  async send(attachment:PendingAttachment):Promise<CompleteAttachment>{
   if(!attachmentAsset(attachment))throw Error('attachment_upload_unconfirmed');
   // The original prepareMessage path sends only confirmed asset/revision refs.
   return {...attachment,status:{type:'complete'},content:[]};
  },
 } satisfies AttachmentAdapter & Record<string,unknown>;
 return owner;
}
export type HomerAttachmentAdapter=ReturnType<typeof createHomerAttachmentAdapter>;
