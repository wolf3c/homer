import {Directory,File,FileMode,Paths,type FileHandle} from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {MOBILE_SMALL_FILE_BYTES,PAIRED_CHUNK_BYTES,PAIRED_UPLOAD_BYTES,type MobileFileOperation} from '../src/paired-transfer-contract';

const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function segmentBytes(data:unknown,length:number){
 if(typeof data!=='string'||data.length!==Math.ceil(length/3)*4||! /^[A-Za-z0-9+/]*={0,2}$/.test(data)||
   (data.length/4)*3-(data.endsWith('==')?2:data.endsWith('=')?1:0)!==length)throw Error('invalid_download');
 const bytes=new Uint8Array(length);
 for(let i=0,j=0;i<data.length;i+=4,j+=3){
  const a=alphabet.indexOf(data[i]!),b=alphabet.indexOf(data[i+1]!);
  const c=alphabet.indexOf(data[i+2]!),d=alphabet.indexOf(data[i+3]!);
  bytes[j]=(a<<2)|(b>>4);
  if(j+1<length)bytes[j+1]=(b<<4)|(c>>2);
  if(j+2<length)bytes[j+2]=(c<<6)|d;
 }
 return bytes;
}

export type SaveResult='saved'|'downloads'|'cancelled';
type Download={
 id:string;document:string;nonce:string;size:number;offset:number;mime:string|undefined;
 file:File;directory:Directory;handle?:FileHandle;busy:boolean;cancelled:boolean;handedOff:boolean;
};
const cache=()=>new Directory(Paths.cache,'homer-paired-downloads');
const validId=(id:unknown)=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);

function smallFileLength(data:unknown){
 if(typeof data!=='string'||data.length%4||data.length>Math.ceil(MOBILE_SMALL_FILE_BYTES/3)*4||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data))throw Error('invalid_download');
 const padding=data.endsWith('==')?2:data.endsWith('=')?1:0;
 const size=data.length/4*3-padding;
 if(size<0||size>MOBILE_SMALL_FILE_BYTES||
    (padding&&(alphabet.indexOf(data[data.length-padding-1]!)&(padding===2?15:3))))throw Error('invalid_download');
 return size;
}

export function pairedDownloads(save?:(uri:string,mime:string)=>Promise<SaveResult>,onBusy?:(busy:boolean)=>void){
 let active:Download|undefined;
 function release(download:Download,keep=false){
  if(active===download)active=undefined;
  try{download.handle?.close();}catch{/* A failed write also may leave a closed handle. */}
  finally{
   try{if(!keep&&download.directory.exists)download.directory.delete();}
   catch{/* Startup cache cleanup can retry removal. */}
  }
 }
 function cancel(id?:string){
  if(!active||active.handedOff||id&&active.id!==id)return;
  active.cancelled=true;
  if(!active.busy)release(active);
 }
 function cleanCache(){
  const directory=cache();if(!directory.exists)return;
  for(const item of directory.list()){
   if(!(item instanceof Directory)||!validId(item.name))continue;
   const files=item.list();
   if(!files.length||files.every(file=>file instanceof File&&file.modificationTime!=null&&Date.now()-file.modificationTime>24*60*60*1000))item.delete();
  }
 }
 async function handOff(download:Download,operation:MobileFileOperation,current:()=>boolean,ack:(ok:boolean)=>void){
  let keep=false;
  onBusy?.(true);
  try{
   if(operation==='save'&&!save)throw Error('saving_unavailable');
   if(operation==='share'&&!await Sharing.isAvailableAsync())throw Error('sharing_unavailable');
   if(!current()||download.cancelled)throw Error('invalid_download');
   download.handle?.close();
   download.handle=undefined;
   download.handedOff=true;
   ack(true);
   if(operation==='save')return await save!(download.file.uri,download.mime??'application/octet-stream');
   await Sharing.shareAsync(download.file.uri,{dialogTitle:download.file.name});
   keep=true;
  }finally{
   try{if(download.handedOff)release(download,keep);}
   finally{onBusy?.(false);}
  }
 }

 async function handle(item:any,current:()=>boolean,ack:(ok:boolean)=>void){
  if(!current()||!validId(item.id))return;
  const {action,id,document,nonce}=item;
  if(action==='close'){cancel(id);return;}
  if(action==='open'||action==='small'){
   const {filename}=item;
   const small=action==='small';
   const operation=item.operation;
   let size=item.size;
   try{if(small)size=smallFileLength(item.data);}
   catch{ack(false);return;}
   if(active||!Number.isSafeInteger(size)||size<0||size>PAIRED_UPLOAD_BYTES||typeof filename!=='string'||
      !filename||filename==='.'||filename==='..'||/[\x00-\x1f/\\]/.test(filename)||new Blob([filename]).size>255||
      small&&operation!=='save'&&operation!=='share'){ack(false);return;}
   const mime=typeof item.mime==='string'?item.mime.split(';')[0]?.trim().toLowerCase()||undefined:undefined;
   const directory=new Directory(cache(),id),file=new File(directory,filename);
   if(directory.exists){ack(false);return;}
   const download:Download={id,document,nonce,size,offset:0,mime,file,directory,busy:small,cancelled:false,handedOff:false};
   active=download;
   try{
    directory.create({intermediates:true});
    file.create();
    if(small){
     await file.write(item.data,{encoding:'base64'});
     if(file.size!==size)throw Error('invalid_download');
     return await handOff(download,operation,current,ack);
    }
    download.handle=file.open(FileMode.WriteOnly);
    ack(true);
   }catch(error){
    if(download.handedOff)throw error;
    release(download);
    ack(false);
   }
   return;
  }
  const download=active;
  if(!download||download.id!==id||download.document!==document||download.nonce!==nonce||download.busy||download.cancelled){ack(false);return;}
  download.busy=true;
  try{
   if(action==='write'&&item.offset===download.offset&&download.offset<download.size&&download.handle){
    const bytes=segmentBytes(item.data,Math.min(PAIRED_CHUNK_BYTES,download.size-download.offset));
    await download.handle.writeBytes(bytes);
    if(current()&&!download.cancelled){download.offset+=bytes.length;ack(true);}
    else download.cancelled=true;
   }else if((action==='save'||action==='share')&&download.offset===download.size&&download.handle?.size===download.size){
    return await handOff(download,action,current,ack);
   }else throw Error('invalid_download');
  }catch(error){
   if(download.handedOff)throw error;
   download.cancelled=true;ack(false);
  }finally{
   download.busy=false;
   if(download.cancelled)release(download);
  }
 }
 return {handle,cancel,cleanCache};
}
