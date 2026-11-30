import type {mobileTransferConnection} from './mobile-connection.js';

type Connection=ReturnType<typeof mobileTransferConnection>;
type Source={messageId:string;threadId:string;destination:string}|{messageId:string;assetId:string;revision:number};
type Read={id:number;resource?:string};
type Bytes={mime:string;data:string};

export function htmlPreviewKind(mime:string|undefined,mobileApp:boolean,pairedFile:boolean){
 if(mime!=='text/html')return;
 if(mobileApp)return 'app';
 if(!pairedFile)return 'web';
}

export function pairedHtmlSession(connection:Connection,source:Source,readEpoch:string,main:()=>Promise<Bytes>,
 result:(id:number,bytes?:Bytes)=>void,retire:()=>void){
 let open=true,reading=0;
 const queued:Read[]=[];
 function close(){open=false;queued.length=0;}
 function current(){
  if(open&&!connection.current()){close();retire();}
  return open;
 }
 function read(input:Read){
  if(!current())return;
  if(reading<2)void load(input);else queued.push(input);
 }
 async function load({id,resource}:Read){
  reading++;
  try{
   const bytes=resource===undefined?await main():
    await connection.call('media.file',{...source,resource,readEpoch}) as Bytes;
   if(current())result(id,bytes);
  }catch{if(current())result(id);}
  finally{
   reading--;
   const next=queued.shift();
   if(next)read(next);
  }
 }
 return {current,read,close};
}
