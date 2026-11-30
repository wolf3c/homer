import {Directory,File,FileMode,Paths,type FileHandle} from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {PAIRED_CHUNK_BYTES,PAIRED_UPLOAD_BYTES} from '../src/paired-transfer-contract';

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

type Download={id:string;document:string;nonce:string;size:number;offset:number;file:File;directory:Directory;handle?:FileHandle;busy:boolean;cancelled:boolean;shared:boolean};
const cache=()=>new Directory(Paths.cache,'homer-paired-downloads');

export function pairedDownloads(){
 let active:Download|undefined;
 function release(download:Download){
  if(active===download)active=undefined;
  try{download.handle?.close();}finally{
   if(!download.shared&&download.directory.exists)download.directory.delete();
  }
 }
 function cancel(id?:string){
  if(!active||id&&active.id!==id)return;
  active.cancelled=true;
  if(!active.busy)release(active);
 }
 function cleanCache(){
  const directory=cache();if(!directory.exists)return;
  for(const item of directory.list()){
   if(!(item instanceof Directory)||! /^[a-f0-9-]{36}$/.test(item.name))continue;
   const files=item.list();
   if(!files.length||files.every(file=>file instanceof File&&file.modificationTime!=null&&Date.now()-file.modificationTime>24*60*60*1000))item.delete();
  }
 }
 async function handle(item:any,current:()=>boolean,ack:(ok:boolean)=>void){
  if(!current()||typeof item.id!=='string'||! /^[a-f0-9-]{36}$/.test(item.id))return;
  const {action,id,document,nonce}=item;
  if(action==='close'){cancel(id);return;}
  if(action==='open'){
   const {size,filename}=item;
   if(active||!Number.isSafeInteger(size)||size<0||size>PAIRED_UPLOAD_BYTES||typeof filename!=='string'||
     !filename||filename==='.'||filename==='..'||/[\x00-\x1f/\\]/.test(filename)||new Blob([filename]).size>255){ack(false);return;}
   const directory=new Directory(cache(),id),file=new File(directory,filename);
   try{
    directory.create({intermediates:true});
    file.create();
    active={id,document,nonce,size,offset:0,file,directory,handle:file.open(FileMode.WriteOnly),busy:false,cancelled:false,shared:false};
    ack(true);
   }catch{if(directory.exists)directory.delete();ack(false);}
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
   }else if(action==='share'&&download.offset===download.size&&download.handle?.size===download.size){
    download.handle.close();download.handle=undefined;
    if(!await Sharing.isAvailableAsync()||!current()||download.cancelled)throw Error('sharing_unavailable');
    const sharing=Sharing.shareAsync(download.file.uri,{dialogTitle:download.file.name});
    download.shared=true;ack(true);
    try{await sharing;}catch{download.shared=false;throw Error('sharing_unavailable');}
    finally{download.cancelled=true;}
   }else throw Error('invalid_download');
  }catch(error){
   download.cancelled=true;ack(false);
   if(action==='share'&&current())throw error;
  }finally{
   download.busy=false;
   if(download.cancelled)release(download);
  }
 }
 return {handle,cancel,cleanCache};
}
