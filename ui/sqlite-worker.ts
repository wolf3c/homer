import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import {sqliteReader} from './sqlite-reader';

type Request={blob?:Blob;table?:string;offset:number;size:number};
let page:ReturnType<typeof sqliteReader>;

async function open(blob:Blob){
  const SQL=await initSqlJs({locateFile:()=>wasm});
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,16))!=='SQLite format 3\0')throw Error();
  // sql.js has no WAL on its virtual filesystem. Open only the checkpointed
  // pages in this private copy, never change the supplied file.
  if(bytes[18]===2&&bytes[19]===2)bytes[18]=bytes[19]=1;
  page=sqliteReader(new SQL.Database(bytes));
}

self.onmessage=async({data}:MessageEvent<Request>)=>{
  try{
    if(data.blob)await open(data.blob);
    postMessage(page(data));
  }catch(error){
    postMessage({error:error instanceof Error&&error.message==='limit'?'表过多，无法预览。':'无法读取 SQLite 主文件。请检查文件是否损坏、加密或依赖扩展。'});
  }
};
