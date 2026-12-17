import {isUtf8} from 'node:buffer';
import {createHash} from 'node:crypto';
import {officeMime} from './preview-office.js';
import {isPatchFile} from './preview-text.js';
import {constants,lstatSync} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {basename,dirname,isAbsolute,normalize,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {MEDIA_POLICY,detectMedia} from './media-policy.js';
import {decodeMessageLink,isMessageFileLink,markdownFragment,messageFileLineSuffix,sameFileLink} from './message-links.js';

function sqliteFile(bytes:Buffer,name:string){
  return /\.(db|sqlite3?)$/i.test(name)&&bytes.subarray(0,16).toString()==='SQLite format 3\0';
}

// Only inspect directory entries, never open a sibling or follow its links.
// A clean result cannot prove the database was quiescent.
export function sqliteJournal(path:string){
  try{
    return ['-wal','-journal'].some(suffix=>{
      const entry=lstatSync(path+suffix,{throwIfNoEntry:false});
      return entry&&(!entry.isFile()||entry.size>0);
    });
  }catch{return true;}
}

export function sqliteMime(bytes:Buffer,name:string,path?:string,journal=false){
  if(!sqliteFile(bytes,name))return;
  return journal||path&&sqliteJournal(path)?'application/x-sqlite-journal':'application/vnd.sqlite3';
}

type LocalFileInfo={path:string;original:string;dev:number;ino:number;size:number;directory?:true};
async function readOriginal(path:string,check:(path:string)=>void,signal?:AbortSignal,onInfo?:(info:LocalFileInfo)=>void,infoOnly=false,allowAliases=false,allowDirectory=false){
  try{
    signal?.throwIfAborted();
    const canonical=await realpath(path);
    if(!allowAliases&&canonical!==path&&!(process.platform==='darwin'&&/^\/(?:tmp|var|etc)\//.test(path)&&canonical==='/private'+path))
      throw Error('artifact_path_denied');
    check(canonical);
    const expected=await lstat(canonical);
    const directory=allowDirectory&&expected.isDirectory();
    if(!directory&&(!expected.isFile()||!allowAliases&&expected.nlink!==1))throw Error('file_type_or_size_denied');
    signal?.throwIfAborted();
    onInfo?.({path:canonical,original:path,dev:expected.dev,ino:expected.ino,size:expected.size,...(directory?{directory:true}:{})});
    if(infoOnly)return {path:canonical,filename:basename(canonical),bytes:Buffer.alloc(0)};
    if(directory)throw Error('file_preview_directory');
    if(expected.size>MEDIA_POLICY.fileBytes)throw Error('file_type_or_size_denied');
    signal?.throwIfAborted();
    const file=await open(canonical,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    try{
      const before=await file.stat();
      if(!allowAliases&&before.nlink!==1)throw Error('artifact_path_denied');
      if(!before.isFile()||before.dev!==expected.dev||before.ino!==expected.ino||await realpath(path)!==canonical)
        throw Error('artifact_changed');
      if(before.size>MEDIA_POLICY.fileBytes)throw Error('file_type_or_size_denied');
      const bytes=Buffer.allocUnsafe(before.size);
      let offset=0,journal=false;
      if(before.size){
        const {bytesRead}=await file.read(bytes,0,Math.min(512,bytes.length),0);
        if(!bytesRead)throw Error('artifact_changed');
        offset=bytesRead;
        const sample=bytes.subarray(0,offset),mime=detectMedia(sample);
        if(sqliteFile(sample,canonical))journal=sqliteJournal(canonical);
        else if(mime==='application/zip'&&!officeMime(canonical)||mime==='application/octet-stream'&&sample.includes(0)&&!/\.(woff2?|ttf|otf)$/i.test(canonical))throw Error('file_preview_unsupported');
      }
      while(offset<bytes.length){
        signal?.throwIfAborted();
        const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);
        if(!bytesRead)throw Error('artifact_changed');
        offset+=bytesRead;
      }
      const after=await file.stat(),current=await lstat(canonical);
      if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ctimeMs!==before.ctimeMs||
        current.dev!==before.dev||current.ino!==before.ino||!allowAliases&&current.nlink!==1||await realpath(path)!==canonical)throw Error('artifact_changed');
      signal?.throwIfAborted();
      return {path:canonical,filename:basename(canonical),bytes,journal};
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

export function previewSourceLine(suffix:RegExpMatchArray|undefined|null){
  if(!suffix)return;
  const [,line,column,end]=suffix;
  const valid=(value:string|undefined)=>value===undefined||Number.isSafeInteger(Number(value))&&Number(value)>0;
  if(!valid(line)||!valid(column)||!valid(end)||end!==undefined&&Number(end)<Number(line))return;
  return end!==undefined?`${Number(line)}-${Number(end)}`:column!==undefined?`${Number(line)}:${Number(column)}`:String(Number(line));
}

export function previewLocalTarget(raw:string){
  const fragment=markdownFragment(raw);
  const base=fragment?.base??raw;
  const explicit=/^file:/i.test(base);
  if(explicit&&(!/^file:\/\/\/(?![\\/])/i.test(raw)||/[?#]/.test(base)))return;
  let path=decodeMessageLink(explicit?base.slice(7):base);
  if(!path||/[\x00-\x1f\x7f]/.test(path))return;
  const matched=fragment?null:path.match(messageFileLineSuffix);
  const suffix=matched?.[3]!==undefined&&!previewSourceLine(matched)?null:matched;
  if(process.platform==='win32'){
    path=(suffix?path.slice(0,suffix.index):path).replace(/^\/(?=[a-z]:[\\/])/i,'');
    if(!/^[a-z]:[\\/]/i.test(path)||path.slice(2).includes(':'))return;
    path=normalize(path);
  }else if(!/^\/(?![\\/])/.test(path))return;
  const heading=fragment?.heading;
  if(heading&&/[\x00-\x1f\x7f]/.test(heading))return;
  // Probe a possible literal name before selecting a heading or line.
  const literal=suffix&&process.platform!=='win32'?path:
    fragment&&!explicit&&!(process.platform==='win32'&&fragment.heading.includes(':'))?path+'#'+fragment.heading:undefined;
  if(suffix&&process.platform!=='win32')path=path.slice(0,suffix.index);
  return {path,literal,heading,hasLineSuffix:!!suffix,sourceLine:previewSourceLine(suffix)};
}

export function previewFileMime(bytes:Buffer,filename:string,messageLink=true){
  const detected=detectMedia(bytes);
  if(detected==='application/zip')return officeMime(filename)??detected;
  if(detected!=='application/octet-stream')return detected;
  if(!isUtf8(bytes)||messageLink&&!textBytes(bytes))return detected;
  if(/\.html?$/i.test(filename))return htmlMime;
  if(/\.css$/i.test(filename))return 'text/css';
  if(/\.[cm]?js$/i.test(filename))return 'application/javascript';
  if(/\.md$/i.test(filename)||messageLink&&/\.markdown$/i.test(filename))return 'text/markdown';
  return /\.(txt|csv|json)$/i.test(filename)||messageLink?'text/plain':detected;
}

export async function readLocalFile(destination:string,check:(path:string)=>void=()=>{},signal?:AbortSignal,onInfo?:(info:LocalFileInfo)=>void,infoOnly=false,allowDirectory=false){
  const target=isMessageFileLink(destination)&&previewLocalTarget(destination);
  if(!target)throw Error('message_file_path_unsupported');
  let {path,heading,sourceLine}=target;
  if(target.literal){
    try{
      await lstat(target.literal);
      path=target.literal;
      heading=sourceLine=undefined;
    }catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT')throw Error('artifact_path_denied');
    }
  }
  const {journal,...file}=await readOriginal(path,check,signal,onInfo,infoOnly,true,allowDirectory);
  let mime=sqliteMime(file.bytes,file.filename,file.path,journal)??previewFileMime(file.bytes,file.filename);
  if(mime.startsWith('text/html')||mime==='text/plain'&&!file.filename.includes('.')){
    const head=file.bytes.toString().trimStart().replace(/^(?:<!--[^]*?-->\s*)+/,'');
    const markup=/^(?:<!doctype\s+html\b|<[a-z][a-z\d:-]*(?:[\s/>]))/i.test(head);
    if(markup&&(mime.startsWith('text/html')||!file.filename.includes('.')))mime=htmlMime;
    else if(!markup&&mime.startsWith('text/html'))mime='text/plain';
  }
  if(!infoOnly&&(mime==='application/octet-stream'||mime==='application/zip'))throw Error('file_preview_unsupported');
  return {...file,mime,sourceLine,heading,sha256:!infoOnly&&(mime==='application/pdf'||mime===officeMime(file.filename)||isPatchFile(file.filename,mime))?createHash('sha256').update(file.bytes).digest('hex'):undefined};
}

export async function readLocalFileResource(original:string,resource:string,check:(path:string)=>void=()=>{},signal?:AbortSignal,onInfo?:(info:LocalFileInfo)=>void,infoOnly=false){
  if(!resource||/^(?:[a-z][a-z\d+.-]*:|[\\/]|[?#])/i.test(resource))throw Error('artifact_path_denied');
  const root=dirname(original);
  const file=await readOriginal(fileURLToPath(new URL(resource,pathToFileURL(original))),path=>{
    const rel=relative(root,path);
    if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw Error('artifact_path_denied');
    check(path);
  },signal,onInfo,infoOnly,true);
  if(infoOnly)return {...file,mime:'application/octet-stream'};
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

export function resolvePreviewFileLink(base:string,href:string,destinations:readonly string[]){
  const absolute=isMessageFileLink(href)?previewLocalTarget(href):undefined;
  const exact=absolute&&destinations.find(destination=>sameFileLink(destination,href));
  if(exact)return {destination:exact,title:basename(absolute.path)};
  let target=absolute?.path;
  if(!target){
    if(!href||/^(?:[a-z][a-z\d+.-]*:|[\\/]|[?#])/i.test(href))throw Error('artifact_path_denied');
    const url=new URL(href,pathToFileURL(base));
    if(url.search)throw Error('artifact_path_denied');
    target=fileURLToPath(url);
    if(markdownFragment(href))return {destination:url.href,title:basename(target)};
  }
  if(absolute?.heading!==undefined||absolute?.hasLineSuffix&&!absolute.sourceLine)return {destination:href,title:basename(target)};
  const named=destinations.find(destination=>{
    const linked=previewLocalTarget(destination);
    if(!linked||linked.heading!==undefined)return false;
    return linked.path===target&&(!absolute?.sourceLine||linked.sourceLine===absolute.sourceLine);
  });
  if(named)return {destination:named,title:basename(target)};
  return {destination:absolute?href:pathToFileURL(target).href,title:basename(target)};
}
