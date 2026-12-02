import {isUtf8} from 'node:buffer';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {basename,dirname,isAbsolute,normalize,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MEDIA_POLICY,detectMedia} from './media-policy.js';
import {decodeMessageLink,isMessageFileLink} from './message-links.js';

type LocalFileInfo={path:string;dev:number;ino:number};
async function readOriginal(path:string,check:(path:string)=>void,signal?:AbortSignal,onInfo?:(info:LocalFileInfo)=>void){
  try{
    signal?.throwIfAborted();
    const canonical=await realpath(path);
    if(canonical!==path&&!(process.platform==='darwin'&&/^\/(?:tmp|var|etc)\//.test(path)&&canonical==='/private'+path))
      throw Error('artifact_path_denied');
    check(canonical);
    const expected=await lstat(canonical);
    if(!expected.isFile()||expected.nlink!==1)throw Error('file_type_or_size_denied');
    onInfo?.({path:canonical,dev:expected.dev,ino:expected.ino});
    if(expected.size>MEDIA_POLICY.fileBytes)throw Error('file_type_or_size_denied');
    signal?.throwIfAborted();
    const file=await open(canonical,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const before=await file.stat();
      if(!before.isFile()||before.nlink!==1||before.dev!==expected.dev||before.ino!==expected.ino||await realpath(canonical)!==canonical)
        throw Error('artifact_path_denied');
      if(before.size>MEDIA_POLICY.fileBytes)throw Error('file_type_or_size_denied');
      const bytes=Buffer.allocUnsafe(before.size);
      for(let offset=0;offset<bytes.length;){
        signal?.throwIfAborted();
        const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
        if(!bytesRead)throw Error('artifact_changed');
        offset+=bytesRead;
      }
      const after=await file.stat(),current=await lstat(canonical);
      if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||
        current.dev!==before.dev||current.ino!==before.ino||current.nlink!==1)throw Error('artifact_changed');
      signal?.throwIfAborted();
      return {path:canonical,filename:basename(canonical),bytes};
    }finally{await file.close();}
  }catch(error){
    const code=(error as NodeJS.ErrnoException).code;
    if(code==='ENOENT'||code==='ENOTDIR')throw Error('artifact_missing');
    if(code==='EACCES'||code==='EPERM'||code==='ELOOP')throw Error('artifact_path_denied');
    throw error;
  }
}

const htmlMime='text/html; charset=utf-8';
const textBytes=(bytes:Buffer)=>!bytes.includes(0)&&isUtf8(bytes);

export async function readLocalHtml(destination:string,signal?:AbortSignal,onInfo?:(info:LocalFileInfo)=>void){
  const explicit=/^file:/i.test(destination);
  if(!isMessageFileLink(destination)||(explicit&&(!/^file:\/\/\/(?![\\/])/i.test(destination)||/[?#]/.test(destination))))
    throw Error('message_file_path_unsupported');
  let path=decodeMessageLink(explicit?destination.slice(7):destination);
  if(!path||/[\x00-\x1f\x7f]/.test(path))throw Error('message_file_path_unsupported');
  if(process.platform==='win32'){
    path=normalize(path.replace(/^\/(?=[a-z]:[\\/])/i,''));
    if(!/^[a-z]:[\\/]/i.test(path)||path.slice(2).includes(':'))throw Error('message_file_path_unsupported');
  }
  if(!isAbsolute(path)||!(/\.html?$/i.test(path)))throw Error('message_file_path_unsupported');
  const file=await readOriginal(path,()=>{},signal,onInfo);
  if(detectMedia(file.bytes)!=='application/octet-stream'||!textBytes(file.bytes))throw Error('file_preview_unsupported');
  return {...file,mime:htmlMime};
}

export async function readLocalHtmlResource(original:string,resource:string,check:(path:string)=>void,signal?:AbortSignal){
  if(!resource||/^(?:[a-z][a-z\d+.-]*:|[\\/]|[?#])/i.test(resource))throw Error('artifact_path_denied');
  const root=dirname(original);
  const file=await readOriginal(fileURLToPath(new URL(resource,pathToFileURL(original))),path=>{
    const rel=relative(root,path);
    if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('artifact_path_denied');
    check(path);
  },signal);
  const detected=detectMedia(file.bytes);
  if(detected.startsWith('image/'))return {...file,mime:detected};
  if(/\.(woff2?|ttf|otf)$/i.test(file.filename))return {...file,mime:'application/octet-stream'};
  if(detected==='application/octet-stream'&&textBytes(file.bytes)){
    if(/\.css$/i.test(file.filename))return {...file,mime:'text/css'};
    if(/\.[cm]?js$/i.test(file.filename))return {...file,mime:'application/javascript'};
    if(/\.html?$/i.test(file.filename))return {...file,mime:htmlMime};
  }
  throw Error('media_preview_unavailable');
}
