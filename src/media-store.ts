import type { DatabaseSync } from 'node:sqlite';
import {checkPairedFile,openPairedFile,readPairedChunk,PAIRED_CHUNK_BYTES} from './paired-transfer.js';
import { createHash,randomUUID } from 'node:crypto';
import { mkdirSync,writeFileSync,renameSync,readFileSync,unlinkSync,lstatSync,realpathSync,readdirSync,openSync,closeSync,fstatSync,constants } from 'node:fs';
import { basename,join,resolve } from 'node:path';
import { MEDIA_POLICY,mediaLimit,type MediaKind } from './media-policy.js';
export type AttachmentRef={assetId:string;revision:number};
export type MediaView=AttachmentRef&{kind:MediaKind;state:string;mime:string|null;local?:true;sha256?:string;size:number;filename:string;error:string|null};
export type MediaAsset={id:string;requestId:string|null;bindingId:string|null;kind:MediaKind;revision:number;state:string;mime:string|null;size:number;hash:string|null;filename:string;error:string|null;attempt:number;lease:string|null;createdAt:number;expiresAt:number;originOperationKey:string|null;sourcePath:string|null};
const filenameOf=(name:string)=>name.replace(/[\x00-\x1f/\\]/g,'_');
export class MediaStore{
 constructor(readonly db:DatabaseSync,readonly directory?:string){
  const schema=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_schema'").get();
  const assets=db.prepare('PRAGMA table_info(media_assets)').all();
  if(schema?db.prepare('SELECT version FROM media_schema').get()?.version!==2||!assets.some(column=>column.name==='originOperationKey'):assets.length)throw Error('media_schema_unsupported');
  db.exec('SAVEPOINT media_schema_initialize');
  try{
   db.exec(`CREATE TABLE IF NOT EXISTS media_assets(id TEXT PRIMARY KEY,requestId TEXT,bindingId TEXT,kind TEXT NOT NULL,revision INTEGER NOT NULL,state TEXT NOT NULL,mime TEXT,size INTEGER NOT NULL,hash TEXT,filename TEXT NOT NULL,error TEXT,attempt INTEGER NOT NULL,lease TEXT,createdAt INTEGER NOT NULL,expiresAt INTEGER NOT NULL,originOperationKey TEXT,
   CHECK((originOperationKey IS NULL AND requestId IS NOT NULL AND bindingId IS NOT NULL) OR (originOperationKey IS NOT NULL AND requestId IS NULL AND bindingId IS NULL)));
   CREATE INDEX IF NOT EXISTS media_origin_operation ON media_assets(originOperationKey) WHERE originOperationKey IS NOT NULL;
   CREATE TABLE IF NOT EXISTS media_derivatives(assetId TEXT NOT NULL REFERENCES media_assets(id),revision INTEGER NOT NULL,sourceHash TEXT NOT NULL,transform TEXT NOT NULL,hash TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,PRIMARY KEY(assetId,revision,transform));
   CREATE TABLE IF NOT EXISTS media_schema(version INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS media_optional(assetId TEXT PRIMARY KEY REFERENCES media_assets(id));
   DROP TABLE IF EXISTS media_pins;
   CREATE TABLE IF NOT EXISTS media_web_uploads(uploadId TEXT PRIMARY KEY,threadId TEXT NOT NULL,requestId TEXT NOT NULL,filename TEXT NOT NULL,hash TEXT NOT NULL,assetId TEXT NOT NULL UNIQUE REFERENCES media_assets(id));
   INSERT INTO media_schema SELECT 2 WHERE NOT EXISTS(SELECT 1 FROM media_schema);
   UPDATE media_assets SET state='ready',error=NULL,lease=NULL
      WHERE error='media_derivative_missing' AND hash IS NOT NULL AND mime IS NOT NULL;
   UPDATE media_assets SET state='failed',error='media_prepare_interrupted',lease=NULL
      WHERE state IN ('received','downloading','retryable_failed') AND error IS NOT 'media_web_transfer_pending';`);
   if(!assets.some(column=>column.name==='sourcePath'))db.exec('ALTER TABLE media_assets ADD COLUMN sourcePath TEXT');
   db.exec('RELEASE media_schema_initialize');
  }catch(error){
   db.exec('ROLLBACK TO media_schema_initialize');
   db.exec('RELEASE media_schema_initialize');
   throw error;
  }
  if(directory){
   mkdirSync(directory,{recursive:true,mode:0o700});
   if(lstatSync(directory).isSymbolicLink()||realpathSync(directory)!==resolve(directory))throw Error('media_directory_denied');
   for(const name of readdirSync(directory))if(/^paired-[a-f0-9-]{36}\.part$/.test(name))this.removePairedPath(join(directory,name));
   for(const row of db.prepare("SELECT id,revision FROM media_assets WHERE state='received' AND error='media_web_transfer_pending'").all())
    this.abortPairedUpload({assetId:String(row.id),revision:Number(row.revision)});
  }
 }
 intent(requestId:string,bindingId:string,kind:MediaKind,filename='附件',required=true,id='asset-'+randomUUID()):AttachmentRef{
  const now=Date.now();
  this.db.prepare("INSERT INTO media_assets(id,requestId,bindingId,kind,revision,state,size,filename,attempt,createdAt,expiresAt) VALUES(?,?,?,?,1,'received',0,?,0,?,?)").run(id,requestId,bindingId,kind,filenameOf(filename),now,0);
  if(!required)this.db.prepare('INSERT INTO media_optional VALUES(?)').run(id);
  return {assetId:id,revision:1};
 }
 webIntent(input:{uploadId:string;threadId:string;requestId:string;filename:string;hash:string;kind:MediaKind}):AttachmentRef{
  const prior=this.db.prepare('SELECT * FROM media_web_uploads WHERE uploadId=?').get(input.uploadId);
  if(prior){
   if(['threadId','requestId','filename','hash'].some(k=>prior[k]!==input[k as keyof typeof input]))throw Error('web_upload_conflict');
   const ref={assetId:String(prior.assetId),revision:1};this.validate(input.requestId,[ref]);return ref;
  }
  this.assertWebDraft(input);
  const ref=this.intent(input.requestId,'web:'+input.threadId,input.kind,input.filename);
  this.db.prepare('INSERT INTO media_web_uploads VALUES(?,?,?,?,?,?)').run(input.uploadId,input.threadId,input.requestId,input.filename,input.hash,ref.assetId);
  return ref;
 }
 assertWebDraft(input:{threadId:string;requestId:string}){
  if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_inputs'").get()&&this.db.prepare('SELECT 1 FROM conversation_inputs WHERE requestId=?').get(input.requestId))throw Error('web_upload_request_closed');
  if(this.db.prepare('SELECT 1 FROM media_assets WHERE requestId=? AND bindingId!=? LIMIT 1').get(input.requestId,'web:'+input.threadId))throw Error('media_scope_denied');
 }
 pairedUploadFile(){
  if(!this.directory)throw Error('media_storage_unavailable');
  const path=join(this.directory,'paired-'+randomUUID()+'.part');
  return {path,fd:openSync(path,'wx+',0o600)};
 }
 removePairedPath(path:string){
  try{unlinkSync(path);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 pairedUploadReceipt(input:{threadId:string;requestId:string;uploadId:string}){
  const row=this.db.prepare('SELECT * FROM media_web_uploads WHERE uploadId=?').get(input.uploadId);
  if(!row)return;
  if(row.threadId!==input.threadId||row.requestId!==input.requestId)throw Error('web_upload_conflict');
  const ref={assetId:String(row.assetId),revision:1},asset=this.asset(ref);
  if(asset.state!=='ready'||asset.sourcePath||asset.hash!==row.hash)return;
  const path=this.path(ref.assetId),expected=lstatSync(path,{throwIfNoEntry:false});
  if(!expected||expected.size!==asset.size)return;
  const file=openPairedFile(path,expected,MEDIA_POLICY.audiovisualBytes);
  try{
   const hash=createHash('sha256');
   for(let offset=0;offset<asset.size;offset+=PAIRED_CHUNK_BYTES)
    hash.update(readPairedChunk(file.fd,offset,Math.min(PAIRED_CHUNK_BYTES,asset.size-offset)));
   checkPairedFile(file);
   if(hash.digest('hex')!==asset.hash)throw Error('media_integrity_failed');
   return this.view(ref);
  }finally{closeSync(file.fd);}
 }
 abortPairedUpload(ref:AttachmentRef){
  const row=this.asset(ref);
  if(row.state!=='received'||row.error!=='media_web_transfer_pending')return;
  this.removePairedPath(this.path(ref.assetId));
  this.db.exec('SAVEPOINT media_paired_recovery');
  try{
   this.db.prepare('DELETE FROM media_web_uploads WHERE assetId=?').run(ref.assetId);
   this.db.prepare('DELETE FROM media_assets WHERE id=?').run(ref.assetId);
   this.db.exec('RELEASE media_paired_recovery');
  }catch(error){this.db.exec('ROLLBACK TO media_paired_recovery; RELEASE media_paired_recovery');throw error;}
 }
 publishPairedUpload(ref:AttachmentRef,input:{path:string;mime:string;size:number;hash:string}){
  const row=this.asset(ref);
  if(row.state!=='received'||row.error!=='media_web_transfer_pending')throw Error('media_not_ready');
  if(this.diskUsage()>MEDIA_POLICY.diskBytes)throw Error('media_disk_quota');
  const messageSize=Number(this.db.prepare("SELECT COALESCE(SUM(size),0) AS n FROM media_assets WHERE requestId=? AND state='ready'").get(row.requestId)!.n);
  if(messageSize+input.size>MEDIA_POLICY.messageBytes)throw Error('media_message_size_limit');
  const path=this.path(ref.assetId);
  renameSync(input.path,path);
  this.db.prepare("UPDATE media_assets SET state='ready',mime=?,size=?,hash=?,error=NULL WHERE id=? AND revision=?")
   .run(input.mime,input.size,input.hash,row.id,ref.revision);
  return this.view(ref);
 }
 discardWeb(input:{threadId:string;requestId:string;assetId:string;revision:number}){
  const asset=this.asset(input);
  if(asset.requestId!==input.requestId||asset.bindingId!=='web:'+input.threadId)throw Error('media_scope_denied');
  if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='conversation_inputs'").get()&&this.db.prepare('SELECT 1 FROM conversation_inputs WHERE requestId=?').get(input.requestId))throw Error('web_upload_request_closed');
  this.db.prepare("UPDATE media_assets SET state='revoked',lease=NULL WHERE id=? AND revision=? AND state NOT IN ('expired','deleted')").run(input.assetId,input.revision);
  return {state:'removed' as const};
 }
 asset(ref:AttachmentRef):MediaAsset{
  const row=this.db.prepare('SELECT * FROM media_assets WHERE id=? AND revision=?').get(ref.assetId,ref.revision) as MediaAsset|undefined;
  if(!row)throw Error('media_asset_not_found');return row;
 }
 view(ref:AttachmentRef):MediaView{
  const a=this.asset(ref);
  return {...ref,kind:a.kind,state:this.originalAvailable(a)?'ready':a.state,mime:a.mime,size:a.size,filename:a.filename,error:a.error,...(a.hash?{sha256:a.hash}:{}),...(a.sourcePath?{local:true as const}:{})};
 }
 localOriginal(ref:AttachmentRef,path:string,mime:string,size:number,hash:string){
  this.db.prepare("UPDATE media_assets SET sourcePath=?,mime=?,size=?,hash=?,state='ready' WHERE id=? AND revision=?")
    .run(path,mime,size,hash,ref.assetId,ref.revision);
 }
 validate(requestId:string,refs:readonly AttachmentRef[]=[]){
  this.validateRefs(refs,asset=>asset.requestId===requestId&&asset.originOperationKey===null&&!['deleted','expired','revoked'].includes(asset.state));
 }
 // Attachment callers verify the source message grant before accessing these methods.
 validateAttachments(refs:readonly AttachmentRef[]){
  this.validateRefs(refs,asset=>this.originalAvailable(asset));
 }
 originalAvailable(asset:MediaAsset){
  // A derivative repair must not hide the previously verified original.
  return asset.state==='ready'||(asset.error==='media_derivative_missing'&&
   (asset.state==='retryable_failed'||asset.state==='failed')&&!!asset.hash&&!!asset.mime);
 }
 private validateRefs(refs:readonly AttachmentRef[],allowed:(asset:MediaAsset)=>boolean){
  if(new Set(refs.map(r=>r.assetId)).size!==refs.length)throw Error('media_attachment_duplicate');
  let size=0;for(const ref of refs){const a=this.asset(ref);if(!allowed(a))throw Error('media_scope_denied');size+=a.size;}
  if(size>MEDIA_POLICY.messageBytes)throw Error('media_message_size_limit');
 }
 state(requestId:string,refs:AttachmentRef[]=[]):'ready'|'preparing'|'failed'{
  this.validate(requestId,refs);const rows=refs.map(ref=>this.asset(ref)).filter(a=>!this.db.prepare('SELECT 1 FROM media_optional WHERE assetId=?').get(a.id));
  if(rows.some(a=>['failed','expired','deleted','revoked'].includes(a.state)))return 'failed';
  return rows.every(a=>a.state==='ready')?'ready':'preparing';
 }
 private path(id:string){if(!this.directory||!/^asset-[a-f0-9-]{36}$/.test(id))throw Error('media_storage_unavailable');return join(this.directory,id);}
 snapshot(operationKey:string,{filename,kind,mime,bytes}:{filename:string;kind:MediaKind;mime:string;bytes:Buffer}):AttachmentRef{
  if(this.db.isTransaction)throw Error('media_snapshot_transaction_conflict');
  if(!operationKey||!mime||/[\r\n]/.test(mime))throw Error('media_snapshot_invalid');
  if(bytes.length>MEDIA_POLICY.fileBytes)throw Error('media_size_limit');
  const ref={assetId:'asset-'+randomUUID(),revision:1};
  this.db.prepare("INSERT INTO media_assets(id,kind,revision,state,size,filename,attempt,createdAt,expiresAt,originOperationKey) VALUES(?,?,1,'received',0,?,0,?,0,?)")
    .run(ref.assetId,kind,filenameOf(filename),Date.now(),operationKey);
  this.store(ref,bytes,mime);
  return ref;
 }
 store(ref:AttachmentRef,bytes:Buffer,mime:string,freezeLocal=false){
  const row=this.asset(ref);
  const hash=createHash('sha256').update(bytes).digest('hex');
  if(freezeLocal){
   if(row.state!=='ready'||!row.sourcePath||row.hash!==hash||row.size!==bytes.length||row.mime!==mime)throw Error('preview_source_mismatch');
  }else if(row.state!=='received'&&row.state!=='failed')throw Error('media_not_ready');
  try{
   if((!bytes.length&&row.kind!=='file')||bytes.length>(row.originOperationKey||freezeLocal?MEDIA_POLICY.fileBytes:mediaLimit(row.kind)))throw Error('media_size_limit');
   if(this.diskUsage()+bytes.length>MEDIA_POLICY.diskBytes)throw Error('media_disk_quota');
   const messageSize=Number(this.db.prepare(`SELECT COALESCE(SUM(size),0) AS n FROM media_assets WHERE ${row.originOperationKey?'originOperationKey':'requestId'}=? AND state='ready'`).get(row.originOperationKey??row.requestId)!.n);
   if(messageSize+(freezeLocal?0:bytes.length)>MEDIA_POLICY.messageBytes)throw Error('media_message_size_limit');
   const path=this.path(row.id),temp=path+'.'+randomUUID()+'.part';
   try{
    writeFileSync(temp,bytes,{mode:0o600,flag:'wx'});
    renameSync(temp,path);
    this.db.prepare("UPDATE media_assets SET state='ready',mime=?,size=?,hash=?,error=NULL,sourcePath=NULL WHERE id=? AND revision=?")
      .run(mime,bytes.length,hash,row.id,ref.revision);
   }finally{try{unlinkSync(temp);}catch{}}
  }catch(error){
   const message=error instanceof Error&&/^media_\w+$/.test(error.message)?error.message:'media_prepare_failed';
   if(!freezeLocal)this.db.prepare("UPDATE media_assets SET state='failed',error=? WHERE id=? AND revision=?").run(message,row.id,ref.revision);
   throw error;
  }
 }
 read(requestId:string,ref:AttachmentRef){this.validate(requestId,[ref]);return this.readAttachment(ref);}
 readAttachment(ref:AttachmentRef){
  const asset=this.asset(ref);
  if(!this.originalAvailable(asset))throw Error(['deleted','expired','revoked'].includes(asset.state)?'media_scope_denied':'media_not_ready');
  if(asset.sourcePath)throw Error('media_local_original_requires_desktop');
  const path=this.path(asset.id);
  const bytes=this.verifyFile(path,asset.size,asset.hash);
  return {asset,bytes,path};
 }
 private verifyFile(path:string,size:number,hash:string|null){
  let fd:number;
  try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);}
  catch(error){
   const code=(error as NodeJS.ErrnoException).code;
   if(code==='ELOOP')throw Error('media_file_denied');
   if(code==='ENOENT')throw Error('media_file_missing');
   throw error;
  }
  try{
   const stat=fstatSync(fd);
   if(!stat.isFile()||stat.nlink!==1)throw Error('media_file_denied');
   if(stat.size!==size)throw Error('media_integrity_failed');
   const bytes=readFileSync(fd);
   const digest=createHash('sha256').update(bytes);
   const current=lstatSync(path);
   if(!current.isFile()||current.dev!==stat.dev||current.ino!==stat.ino||current.ctimeMs!==stat.ctimeMs||current.nlink!==1||current.size!==size||digest.digest('hex')!==hash)throw Error('media_integrity_failed');
   return bytes;
  }finally{closeSync(fd);}
 }
 referencesAtPath(path:string,includeUnavailable=false):AttachmentRef[]{
  const id=basename(path);
  const rows=this.directory&&/^asset-[a-f0-9-]{36}$/.test(id)&&this.path(id)===path
    ?this.db.prepare('SELECT id,revision FROM media_assets WHERE id=?').all(id)
    :this.db.prepare("SELECT id,revision FROM media_assets WHERE sourcePath=? AND (state='ready' OR ?) ORDER BY rowid DESC").all(path,Number(includeUnavailable));
  return rows.map(row=>({assetId:String(row.id),revision:Number(row.revision)}));
 }
 originalPath(ref:AttachmentRef){
  const asset=this.asset(ref);
  if(!this.originalAvailable(asset))throw Error('media_not_ready');
  return asset.sourcePath??this.path(asset.id);
 }
 revoke(requestId:string){this.db.prepare("UPDATE media_assets SET state='revoked',lease=NULL WHERE requestId=? AND state NOT IN ('deleted','expired')").run(requestId);}
 retainRefs(requestId:string,refs:readonly AttachmentRef[]=[]){
  this.validate(requestId,refs);
  const keep=new Set(refs.map(ref=>ref.assetId+'@'+ref.revision));
  for(const row of this.db.prepare("SELECT id,revision FROM media_assets WHERE requestId=? AND state NOT IN ('deleted','expired','revoked')").all(requestId) as {id:string;revision:number}[]){
   if(!keep.has(row.id+'@'+row.revision))this.db.prepare("UPDATE media_assets SET state='revoked',lease=NULL WHERE id=? AND revision=?").run(row.id,row.revision);
  }
 }
 diskUsage(){
  // Count owned on-disk bytes, including a crashed write not yet in SQLite.
  if(this.directory)return readdirSync(this.directory).reduce((total,name)=>{const stat=lstatSync(join(this.directory!,name));return total+(stat.isFile()&&!stat.isSymbolicLink()?stat.size:0);},0);
  return Number(this.db.prepare("SELECT (SELECT COALESCE(SUM(size),0) FROM media_assets WHERE hash IS NOT NULL AND state!='deleted')+(SELECT COALESCE(SUM(size),0) FROM media_derivatives) n").get()!.n);
 }
}
