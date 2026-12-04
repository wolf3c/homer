import {createHash,randomUUID} from 'node:crypto';
import {closeSync,openSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import type {createMembershipTools} from './membership-web-tools.js';

type Gateway=NonNullable<ReturnType<typeof createMembershipTools>>['audio'];
type Speech=Extract<ReturnType<Gateway['prepare']>,{input:string}>;
type AudioFile={receipt:string;model:string;state:'completed';path:string;filename:string;bytes:number;mime:string;sha256:string};
type AudioBytes={mime:string;bytes:Buffer};
const confirmedRejection=new Set(['engine_quota_insufficient','engine_rate_limited','membership_audio_request_rejected','engine_authentication_failed']);

function confirmedAudio(db:DatabaseSync,conversation:string,receipt:string,worker?:string,sourceRequestId?:string){
  const row=db.prepare(`SELECT responseJson FROM operations
    WHERE id=? AND actorAgentId='host' AND scopeId=? AND kind='membership_audio'
      AND state='confirmed' AND (? IS NULL OR json_extract(detailsJson,'$.worker')=?
        OR (json_type(detailsJson,'$.worker') IS NULL AND operationId=?))`)
    .get(receipt,'membership_audio:'+conversation,worker??null,worker??null,sourceRequestId??null);
  return row?.responseJson?JSON.parse(String(row.responseJson)) as AudioFile:undefined;
}

function verifyOriginal(file:AudioFile,original:AudioBytes){
  if(original.mime!=='audio/mpeg'||original.bytes.length!==file.bytes||createHash('sha256').update(original.bytes).digest('hex')!==file.sha256)
    throw Error('membership_audio_receipt_unavailable');
}

export function verifyMembershipAudioAttachment(db:DatabaseSync,conversation:string,path:string,original:AudioBytes){
  const filename=basename(path);
  if(!/^audio-[a-f0-9-]{36}\.mp3$/.test(filename))return;
  const file=confirmedAudio(db,conversation,filename.slice(0,-4));
  if(file?.path===path)verifyOriginal(file,original);
}

export function readMembershipAudio(db:DatabaseSync,conversation:string,receipt:string,
  readFile:(path:string)=>AudioBytes,worker?:string,sourceRequestId?:string){
  try{
    const file=confirmedAudio(db,conversation,receipt,worker,sourceRequestId);
    if(!file)throw Error('membership_audio_receipt_unavailable');
    verifyOriginal(file,readFile(file.path));
    return file;
  }catch{throw Error('membership_audio_receipt_unavailable');}
}

export async function runMembershipAudio(db:DatabaseSync,gateway:Gateway,conversation:string,worker:string|undefined,cwd:string,args:Speech,
  guard:()=>void){
  guard();
  const receipt='audio-'+randomUUID();
  const payloadHash=createHash('sha256').update(JSON.stringify(args)).digest('hex');
  db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson)
    VALUES(?,'host',?,?,'membership_audio',?,'dispatching',json_object('worker',?))`)
    .run(receipt,'membership_audio:'+conversation,receipt,payloadHash,worker??null);
  const setState=(state:string)=>db.prepare('UPDATE operations SET state=? WHERE id=?').run(state,receipt);
  const live=new AbortController();
  const monitor=setInterval(()=>{try{guard();}catch{live.abort();}},200);
  monitor.unref();
  try{
    let bytes:Buffer;
    try{
      bytes=await gateway.speak(args,live.signal);
    }catch(error){
      if(error instanceof Error&&confirmedRejection.has(error.message)){setState('failed');throw error;}
      try{setState('uncertain');}catch{/* Still return the original receipt. */}
      return {receipt,model:gateway.model,state:'submission_unconfirmed',note:'生成结果未确认，可能已扣费。请提供核对编号，勿重新提交。'};
    }

    const filename=receipt+'.mp3',path=join(cwd,filename);
    const file:AudioFile={receipt,model:gateway.model,state:'completed',path,filename,bytes:bytes.length,mime:'audio/mpeg',sha256:createHash('sha256').update(bytes).digest('hex')};
    let created=false,confirming=false;
    try{
      guard();
      const fd=openSync(path,'wx',0o600);
      created=true;
      try{writeFileSync(fd,bytes);}finally{closeSync(fd);}
      confirming=true;
      const update=db.prepare("UPDATE operations SET state='confirmed',responseJson=? WHERE id=? AND state='dispatching'")
        .run(JSON.stringify(file),receipt);
      if(update.changes!==1)throw Error('membership_audio_receipt_unavailable');
      return file;
    }catch{
      let confirmed:AudioFile|undefined;
      if(confirming){
        try{confirmed=confirmedAudio(db,conversation,receipt);}catch{created=false;}
      }
      if(confirmed?.path===path&&confirmed.sha256===file.sha256)return confirmed;
      if(created&&confirmed?.path!==path){try{unlinkSync(path);}catch{/* Return the reconciliation receipt. */}}
      try{db.prepare("UPDATE operations SET state='uncertain' WHERE id=? AND state='dispatching'").run(receipt);}catch{/* Preserve the receipt ID. */}
      return {receipt,model:gateway.model,state:'output_unavailable',note:'网关已返回音频，但本地文件或回执未确认。可能已扣费，请提供核对编号，勿重新提交。'};
    }
  }finally{clearInterval(monitor);}
}
