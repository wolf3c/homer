import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,realpathSync,writeSync} from 'node:fs';
import type {Stats} from 'node:fs';

import {PAIRED_CHUNK_BYTES} from './paired-transfer-contract.js';
export {PAIRED_CHUNK_BYTES};
export type PairedTransferOwner={deviceId:string;connectionId:string};

export function openPairedFile(path:string,expected:Stats,limit:number,sizeError='mobile_packet_size_limit',allowAliases=false){
  if(expected.size>limit)throw Error(sizeError);
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const before=fstatSync(fd);
    if(!before.isFile()||!allowAliases&&before.nlink!==1)throw Error('file_type_or_size_denied');
    if(before.dev!==expected.dev||before.ino!==expected.ino||realpathSync.native(path)!==path)throw Error('artifact_path_denied');
    if(before.size>limit)throw Error(sizeError);
    return {fd,path,before,allowAliases};
  }catch(error){closeSync(fd);throw error;}
}
export function checkPairedFile({fd,path,before,allowAliases}:ReturnType<typeof openPairedFile>,current=lstatSync(path,{throwIfNoEntry:false})){
  const after=fstatSync(fd);
  if(!current||current.dev!==before.dev||current.ino!==before.ino||!allowAliases&&current.nlink!==1||
      after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs)throw Error('artifact_changed');
}
export function readPairedChunk(fd:number,offset:number,length:number){
  const bytes=Buffer.allocUnsafe(length);
  for(let read=0;read<length;){
    const n=readSync(fd,bytes,read,length-read,offset+read);
    if(n===0)throw Error('artifact_changed');
    read+=n;
  }
  return bytes;
}
export function writePairedChunk(fd:number,bytes:Buffer,offset:number){
  for(let written=0;written<bytes.length;){
    const n=writeSync(fd,bytes,written,bytes.length-written,offset+written);
    if(n===0)throw Error('media_prepare_failed');
    written+=n;
  }
}

type TransferDetails={size:number;close:()=>void}&(
  {kind:'download';source:unknown;mime:string;file:ReturnType<typeof openPairedFile>;fixedHash?:string;expectedHash?:string}|
  {kind:'upload';threadId:string;requestId:string;uploadId:string;filename:string;fd:number;path:string}
);
type TransferState=PairedTransferOwner&{id:string;offset:number;hash:ReturnType<typeof createHash>;timer:ReturnType<typeof setTimeout>};
type Transfer=TransferState&TransferDetails;

export class PairedTransfers{
  private active=new Map<string,Transfer>();
  start<T extends TransferDetails>(owner:PairedTransferOwner,id:string,begin:()=>T){
    if(this.active.has(owner.deviceId))throw Error('mobile_file_busy');
    const transfer={...begin(),...owner,id,offset:0,hash:createHash('sha256'),timer:this.deadline(owner,id)};
    this.active.set(owner.deviceId,transfer);
    return transfer;
  }
  get(owner:PairedTransferOwner,id:string){
    const transfer=this.active.get(owner.deviceId);
    if(transfer?.connectionId!==owner.connectionId||transfer.id!==id)throw Error('mobile_file_transfer_lost');
    clearTimeout(transfer.timer);transfer.timer=this.deadline(owner,id);
    return transfer;
  }
  close(owner:PairedTransferOwner,id?:string){
    const transfer=this.active.get(owner.deviceId);
    if(!transfer||transfer.connectionId!==owner.connectionId||id!==undefined&&transfer.id!==id)return;
    this.active.delete(owner.deviceId);clearTimeout(transfer.timer);
    try{transfer.close();}catch{/* A remaining staged path is recovered on host restart. */}
  }
  closeAll(){for(const transfer of this.active.values())this.close(transfer);}
  private deadline(owner:PairedTransferOwner,id:string){
    const timer=setTimeout(()=>this.close(owner,id),30000);timer.unref();return timer;
  }
}
