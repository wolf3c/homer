import {createHash,randomUUID} from 'node:crypto';
import {constants,fstatSync,linkSync,openSync,closeSync,readSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import type {DatabaseSync} from 'node:sqlite';
import type {createMembershipTools} from './membership-web-tools.js';
import {detectMedia,MEDIA_POLICY} from './media-policy.js';

type Gateway=NonNullable<ReturnType<typeof createMembershipTools>>['video'];
type FileReceipt={path:string;filename:string;bytes:number;sha256:string;mime:'video/mp4'};
type ReceiptRow={id:string;scopeId:string;state:string;taskId:string|null;responseJson:string|null};
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const receiptPattern=/^video-[a-f0-9-]{36}$/;

function* boxes(bytes:Buffer){
  for(let start=0;start<bytes.length;){
    if(start+8>bytes.length)throw Error('membership_video_invalid_file');
    const type=bytes.toString('ascii',start+4,start+8);
    let size=bytes.readUInt32BE(start),header=8;
    if(size===1){
      header=16;
      if(start+header>bytes.length)throw Error('membership_video_invalid_file');
      size=Number(bytes.readBigUInt64BE(start+8));
    }else if(size===0)size=bytes.length-start;
    if(size<header||start+size>bytes.length)throw Error('membership_video_invalid_file');
    yield {type,data:bytes.subarray(start+header,start+size)};
    start+=size;
  }
}

function validateMp4(bytes:Buffer){
  if(detectMedia(bytes)!=='video/mp4')throw Error('membership_video_invalid_file');
  let hasMedia=false;
  const tracks=new Set<string>();
  for(const {type,data} of boxes(bytes)){
    if(type==='mdat'&&data.length)hasMedia=true;
    if(type!=='moov')continue;
    for(const track of boxes(data)){
      if(track.type!=='trak')continue;
      for(const media of boxes(track.data)){
        if(media.type!=='mdia')continue;
        for(const handler of boxes(media.data)){
          if(handler.type==='hdlr'&&handler.data.length>=12)tracks.add(handler.data.toString('ascii',8,12));
        }
      }
    }
  }
  if(!hasMedia||!tracks.has('vide')||!tracks.has('soun'))throw Error('membership_video_invalid_file');
}

function readVerified(file:FileReceipt){
  try{
    if(realpathSync(file.path)!==file.path)return;
    const fd=openSync(file.path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const stat=fstatSync(fd);
      if(!stat.isFile()||stat.nlink!==1||stat.size!==file.bytes||stat.size>MEDIA_POLICY.fileBytes)return;
      const bytes=Buffer.allocUnsafe(stat.size+1);
      let offset=0;
      while(offset<bytes.length){
        const read=readSync(fd,bytes,offset,bytes.length-offset,null);
        if(!read)break;
        offset+=read;
      }
      const data=bytes.subarray(0,offset);
      if(offset===stat.size&&hash(data)===file.sha256)return data;
    }finally{closeSync(fd);}
  }catch{/* Recover through the original gateway task if the local file is unavailable. */}
}

function saveVideo(cwd:string,receipt:string,bytes:Buffer,expectedHash?:string):FileReceipt{
  validateMp4(bytes);
  const sha256=hash(bytes),filename=receipt+'-'+sha256.slice(0,12)+'.mp4',path=join(cwd,filename);
  if(expectedHash&&sha256!==expectedHash)throw Error('membership_video_result_changed');
  const file={path,filename,bytes:bytes.length,sha256,mime:'video/mp4' as const};
  if(readVerified(file))return file;
  const staging=join(cwd,'.'+filename+'-'+randomUUID()+'.part');
  const fd=openSync(staging,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{
    try{writeFileSync(fd,bytes);}finally{closeSync(fd);}
    try{linkSync(staging,path);}catch(error){
      if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
      // Preserve a changed file or a publication interrupted before staging cleanup.
      file.filename=receipt+'-'+randomUUID()+'.mp4';
      file.path=join(cwd,file.filename);
      linkSync(staging,file.path);
    }
  }finally{unlinkSync(staging);}
  return file;
}

function videoOwner(conversation:string,gateway:Gateway){
  return hash(JSON.stringify([conversation,gateway.credential]));
}
function workerVideoScope(owner:string,worker:string){
  return owner+':'+hash(worker);
}

export function unconfirmedMembershipVideo(db:DatabaseSync,workerScopes?:string[]){
  // The credential scopes retrieval, while the suffix identifies the original owner even after a connection change.
  const owners=workerScopes?workerScopes.map(hash):['main'];
  return !!db.prepare(`SELECT 1 FROM operations WHERE actorAgentId='host' AND kind='membership_video'
    AND substr(scopeId,instr(scopeId,':')+1) IN (SELECT value FROM json_each(?))
    AND state IN ('dispatching','uncertain') LIMIT 1`).get(JSON.stringify(owners));
}

export function verifiedWorkerVideo(db:DatabaseSync,gateway:Gateway,conversation:string,worker:string,path:string){
  const row=db.prepare(`SELECT responseJson FROM operations WHERE actorAgentId='host' AND kind='membership_video'
    AND scopeId=? AND state='confirmed' AND json_extract(responseJson,'$.path')=? ORDER BY rowid DESC LIMIT 1`)
    .get(workerVideoScope(videoOwner(conversation,gateway),worker),path);
  return typeof row?.responseJson==='string'&&!!readVerified(JSON.parse(row.responseJson) as FileReceipt);
}

export type VideoInput={prompt?:string;receipt?:string;first_frame?:string;last_frame?:string;
  reference_images?:string[];seconds?:number;resolution?:string;ratio?:string};
type ReadReference=(path:string)=>{bytes:Buffer;mime:string};

export async function runMembershipVideo(db:DatabaseSync,gateway:Gateway,scope:{conversation:string;worker?:string},cwd:string,args:VideoInput,
  guard:()=>void,validateSaved:(path:string)=>void,readReference:ReadReference){
  const {prompt:raw,receipt:requested}=args;
  if((raw===undefined)===(requested===undefined)||requested!==undefined&&Object.keys(args).length!==1)throw Error('invalid_tool_arguments');
  const payload=raw===undefined?undefined:await gateway.prepare(args,readReference);
  if(requested!==undefined&&requested!=='latest'&&!receiptPattern.test(requested)&&!/^task_[a-zA-Z0-9]{32}$/.test(requested))throw Error('membership_video_receipt_denied');
  const owner=videoOwner(scope.conversation,gateway);
  const scopeId=scope.worker?workerVideoScope(owner,scope.worker):owner+':main';
  // Main owns this chat's delegated work. Workers only receive their own grant.
  const visibleScope=scope.worker?scopeId:owner+':*';
  const row=(receipt:string)=>db.prepare(`SELECT id,scopeId,state,json_extract(detailsJson,'$.gatewayTaskId') taskId,responseJson
    FROM operations WHERE actorAgentId='host' AND kind='membership_video' AND scopeId GLOB ?
    AND (?='latest' OR id=? OR json_extract(detailsJson,'$.gatewayTaskId')=?) ORDER BY rowid DESC LIMIT 1`).get(visibleScope,receipt,receipt,receipt) as ReceiptRow|undefined;
  const live=new AbortController();
  const monitor=setInterval(()=>{try{guard();}catch{live.abort();}},200);
  monitor.unref();
  try{
    guard();
    const receipt=requested??'video-'+randomUUID();
    if(payload!==undefined){
      db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson)
        VALUES(?,'host',?,?,'membership_video',?,'dispatching','{}')`).run(receipt,scopeId,receipt,hash(payload));
      let id:string;
      try{
        // After dispatch the short POST can still recover the ID if this turn stops.
        id=await gateway.submit(payload);
      }catch(error){
        const code=error instanceof Error?error.message:'';
        if(['engine_quota_insufficient','engine_rate_limited','membership_video_request_rejected','engine_authentication_failed'].includes(code)){
          db.prepare("UPDATE operations SET state='failed' WHERE id=?").run(receipt);
          throw error;
        }
        try{db.prepare("UPDATE operations SET state='uncertain' WHERE id=?").run(receipt);}catch{/* Still return the original receipt. */}
        return {receipt,model:gateway.model,state:'submission_unconfirmed',note:'提交结果未确认，可能已扣费。请勿重新提交。'};
      }
      const persist=()=>db.prepare(`UPDATE operations SET state='confirmed',detailsJson=json_object('gatewayTaskId',?)
        WHERE id=? AND scopeId=? AND state='dispatching' AND json_extract(detailsJson,'$.gatewayTaskId') IS NULL`).run(id,receipt,scopeId).changes===1;
      let confirmed=false;
      try{confirmed=persist();}catch{/* Check whether the write took effect before retrying it. */}
      if(!confirmed){
        try{
          const existing=row(receipt);
          confirmed=existing?.scopeId===scopeId&&(existing.state==='confirmed'&&existing.taskId===id||
            existing.state==='dispatching'&&!existing.taskId&&persist());
        }catch{/* The task ID is still available for reconciliation. */}
      }
      if(!confirmed)return {receipt,taskId:id,model:gateway.model,state:'receipt_persist_failed',
        note:'网关已接收任务，但本地回执未确认，当前无法取回。请提供核对编号和任务 ID，勿重新提交。'};
    }
    const saved=row(receipt);
    if(!saved)throw Error('membership_video_receipt_denied');
    const result={receipt:saved.id,model:gateway.model,...(saved.taskId?{taskId:saved.taskId}:{})};
    if(saved.state==='failed')return {...result,state:'failed',note:'本次生成未完成。'};
    if(!saved.taskId)return {...result,state:'submission_unconfirmed',note:'提交结果未确认，可能已扣费。请勿重新提交。'};
    const pending={...result,state:'pending',note:'可用原回执继续取回。请勿重新提交。'};
    const cached=saved.responseJson?JSON.parse(saved.responseJson) as FileReceipt:undefined;
    const poll=AbortSignal.any([live.signal,AbortSignal.timeout(330_000)]);
    let retrieving=false;
    try{
      guard();
      if(cached&&readVerified(cached)){
        validateSaved(cached.path);
        return {...result,state:'completed',...cached};
      }
      for(;;){
        guard();
        const status=await gateway.status(saved.taskId,poll);
        if(status==='completed')break;
        if(status==='failed')return {...result,state:'failed',note:'网关报告生成失败或任务已无法查询。'};
        if(!['queued','in_progress','pending'].includes(status))throw Error('membership_video_read_unavailable');
        await delay(15_000,undefined,{signal:poll});
      }
      guard();
      retrieving=true;
      const bytes=await gateway.download(saved.taskId,live.signal);
      guard();
      const current=row(saved.id)?.responseJson;
      const published=current?JSON.parse(current) as FileReceipt:undefined;
      if(published&&readVerified(published)){
        validateSaved(published.path);
        return {...result,state:'completed',...published};
      }
      const file=saveVideo(cwd,saved.id,bytes,published?.sha256);
      db.prepare('UPDATE operations SET responseJson=? WHERE id=?').run(JSON.stringify(file),saved.id);
      return {...result,state:'completed',...file};
    }catch(error){
      if(live.signal.aborted||(!retrieving&&poll.aborted))return pending;
      const code=error instanceof Error?error.message:'';
      return {...result,state:'retrieval_unavailable',note:code==='membership_video_access_unavailable'
        ?'网关暂不允许读取。若积分用尽或登录失效，请在原会员凭据恢复后用同一回执取回。'
        :'暂未取回可用的视频。请用原回执重试，勿重新提交。'};
    }
  }finally{clearInterval(monitor);}
}
