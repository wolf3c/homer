import parseDiff from 'parse-diff';
import {MAX_PATCH_LINES} from './preview-text.js';

const hunkHeader=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/;
const noNewline='\\ No newline at end of file';

const timestamp=/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?(?: [+-]\d{4})?$/;
const gitEscapes:Record<string,string>={a:'\x07',b:'\b',t:'\t',n:'\n',v:'\v',f:'\f',r:'\r','"':'"','\\':'\\'};

function headerPath(header:string,git:boolean):string|undefined{
 const tab=header.indexOf('\t');
 const name=tab<0?header:header.slice(0,tab);
 const suffix=tab<0?'':header.slice(tab+1);
 if(suffix&&(git||!timestamp.test(suffix)))return;
 if(!name.startsWith('"'))return name||undefined;
 const quoted=/^"((?:[^"\\]|\\(?:[abtnvfr"\\]|[0-3][0-7]{2}))*)"$/.exec(name);
 if(!quoted)return;
 try{
  return quoted[1]!.replace(/(?:\\[0-3][0-7]{2})+|\\./g,escape=>{
   if(escape.length===2)return gitEscapes[escape[1]!]!;
   const bytes=Uint8Array.from(escape.slice(1).split('\\'),octal=>parseInt(octal,8));
   return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  });
 }catch{return;}
}

function filePaths(oldHeader:string,newHeader:string,git:boolean){
 const from=headerPath(oldHeader,git),to=headerPath(newHeader,git);
 if(!from||!to||from.includes('\0')||to.includes('\0'))return;
 // Git with and without path prefixes can produce identical file headers.
 // Keep the path written in the patch without inferring a repository path.
 if(from.trim()&&to.trim())return {from,to};
}

export type PreviewDiffFile=parseDiff.File&{headers?:readonly [string,string]};

export function parsePreviewDiff(text:string):PreviewDiffFile[]|undefined{
 const patch=text.replace(/\r\n/g,'\n'),lines=patch.split('\n');
 if(lines.length>MAX_PATCH_LINES)return;
 if(lines.at(-1)==='')lines.pop();
 const expected:{git:boolean;paths?:{from:string;to:string;headers:readonly [string,string]};hunks:{header:string;body:string[]}[]}[]=[];
 let file:typeof expected[number]|undefined;

 for(let i=0;i<lines.length;i++){
  const line=lines[i]!;
  if(/^diff --git /.test(line)){
   if(file?.paths&&!file.hunks.length)return;
   file={git:true,hunks:[]};expected.push(file);
  }else if(line.startsWith('--- ')&&lines[i+1]?.startsWith('+++ ')){
   if(file?.paths&&!file.hunks.length)return;
   if(!file||file.paths){file={git:false,hunks:[]};expected.push(file);}
   const newHeader=lines[++i]!;
   const paths=filePaths(line.slice(4),newHeader.slice(4),file.git);
   if(!paths)return;
   file.paths={...paths,headers:[line,newHeader]};
  }else{
   const header=hunkHeader.exec(line);
   if(!header){
    if(line===''||/^(index |(?:new file|deleted file|old|new) mode |(?:dis)?similarity index |(?:rename|copy) (?:from|to) )/.test(line)&&file&&!file.paths)continue;
    return;
   }
   if(!file?.paths)return;
   let old=Number(header[2]??1),next=Number(header[4]??1);
   const oldStart=Number(header[1]),newStart=Number(header[3]);
   if(![oldStart+old,newStart+next].every(Number.isSafeInteger)||old>0&&oldStart===0||next>0&&newStart===0||!old&&!next)return;
   const body:string[]=[];
   while(old||next){
    const row=lines[++i],prefix=row?.[0];
    if(row===undefined||!prefix||!' +-'.includes(prefix))return;
    // A file header pair inside a claimed body has ambiguous ownership.
    if(row.startsWith('--- ')&&lines[i+1]?.startsWith('+++ '))return;
    if(prefix!=='+')old--;
    if(prefix!=='-')next--;
    if(old<0||next<0)return;
    body.push(row);
    if(lines[i+1]===noNewline)body.push(lines[++i]!);
   }
   file.hunks.push({header:line,body});
  }
 }
 if(file?.paths&&!file.hunks.length||!expected.some(file=>file.hunks.length))return;

 const files=parseDiff(patch);
 if(files.length!==expected.length||files.some((file,index)=>
  file.chunks.length!==expected[index]!.hunks.length||file.chunks.some((chunk,i)=>{
   const hunk=expected[index]!.hunks[i]!;
   return chunk.content!==hunk.header||chunk.changes.length!==hunk.body.length||
    chunk.changes.some((change,j)=>change.content!==hunk.body[j]);
  })))return;
 return files.map((file,index)=>({...file,...expected[index]!.paths}));
}

export type DiffPosition={
 file:number;hunk:number;firstLine:number;lastLine:number;start:number;end:number;
};

export function previewDiffExcerpt(files:parseDiff.File[],position:DiffPosition){
 const {file,hunk,firstLine,lastLine,start,end}=position;
 const entry=files[file],chunk=entry?.chunks[hunk];
 if(!chunk||!entry||firstLine>lastLine)return;
 const rows=chunk.changes.filter(change=>change.content!==noNewline);
 const first=rows[firstLine],last=rows[lastLine];
 if(!first||!last||start>first.content.length-1||end>last.content.length-1||firstLine===lastLine&&start>=end)return;
 // Canonical end is exclusive. The following row at column zero contributes
 // neither text nor line numbers.
 if(firstLine!==lastLine&&end===0&&last.content.length>1)return;
 let oldLine:number|undefined,newLine:number|undefined;
 const excerpt=rows.slice(firstLine,lastLine+1).map((row,i)=>{
  if(row.type==='normal'){oldLine??=row.ln1;newLine??=row.ln2;}
  else if(row.type==='del')oldLine??=row.ln;
  else newLine??=row.ln;
  return row.content[0]+row.content.slice(i===0?start+1:1,firstLine+i===lastLine?end+1:undefined);
 }).join('\n');
 return {excerpt,...(oldLine!==undefined?{oldLine,oldPath:entry.from}:{}),...(newLine!==undefined?{newLine,newPath:entry.to}:{})};
}
