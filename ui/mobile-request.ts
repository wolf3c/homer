import {webChatPost,webMediaRoute,webTaskListRoute} from '../src/web-contract.js';
import {mobileCall} from './mobile-connection.js';
export async function mobileFetch(request:Request,call=mobileCall):Promise<Response>{
 const target=new URL(request.url),{pathname:path,search,searchParams}=target,post=request.method==='POST'?webChatPost(path):undefined,media=webMediaRoute(request.method,target);
 try{
  request.signal.throwIfAborted();
  let op:string,input:unknown={},status=200,binary=false;
  if(post){op=post.op;status=post.status;binary=op==='media.preview';const value=await request.json();input=post.id?{id:post.id,input:value}:value;}
  else if(request.method==='POST'&&path==='/api/preview/message-file'){op='media.file';input=await request.json();binary=true;}
  else if(request.method==='POST'&&path==='/api/uploads'){
   const blob=await request.blob();if(blob.size>8*1024*1024)throw Error('web_upload_size_limit');
   const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]!);reader.onerror=()=>reject(Error('web_upload_invalid'));reader.readAsDataURL(blob);});
   op='media.upload';status=201;input={threadId:request.headers.get('x-homer-thread'),requestId:request.headers.get('x-homer-request'),uploadId:request.headers.get('x-homer-upload'),filename:decodeURIComponent(request.headers.get('x-homer-filename')??''),data};
  }else if(request.method==='GET'){
   let match:RegExpMatchArray|null;
   const list=webTaskListRoute(path);
   if(path==='/api/history/state')op='history.state';
   else if(path==='/api/tasks')op='tasks.list';
   else if(list){op='tasks.list';input=list;}
   else if((match=path.match(/^\/api\/tasks\/([\w:-]+)\/execution\/([\w:-]+)(?:\/(before|calls)\/([A-Za-z0-9_-]+))?$/))){op=match[3]==='calls'?'tasks.call':'tasks.execution';input={taskId:match[1],runId:match[2],...(match[3]==='calls'?{callKey:match[4]}:{before:match[4]})};}
   else if((match=path.match(/^\/api\/tasks\/([\w:-]+)\/workers\/([\w:-]+)(?:\/(?:after\/(\d+)|messages\/([\w:-]+)\/(\d+)))?$/))){op='tasks.detail';input={id:match[1],workerId:match[2],...(match[3]!==undefined?{after:Number(match[3])}:{}),...(match[4]!==undefined?{messageId:match[4],offset:Number(match[5])}:{})};}
   else if((match=path.match(/^\/api\/tasks\/([\w:-]+)(?:\/(summary|progress|origin)(?:\/([\w:-]+))?)?$/))){op='tasks.'+(match[2]??'detail');input={id:match[1],messageId:match[3]};}
   else if((match=path.match(/^\/api\/media\/([\w:-]+)\/(asset-[a-f0-9-]{36})\/([1-9]\d{0,7})(\/origin)?$/))){op=match[4]?'media.origin':'media.read';input={messageId:match[1],assetId:match[2],revision:Number(match[3])};binary=!match[4];}
   else if(media?.resource!==undefined){op='media.read';input={...media.attachment,resource:media.resource};binary=true;}
   else throw Error('route_not_found');
  }else throw Error('route_not_found');
  if(search){
   if(op!=='media.read'||searchParams.size!==1||searchParams.get('preview')!=='voice')throw Error('query_not_supported');
   input={...input as object,preview:'voice'};
  }
  request.signal.throwIfAborted();
  let cancelled:()=>void=()=>{};
  const value=await new Promise<any>((resolve,reject)=>{
   cancelled=()=>reject(request.signal.reason);request.signal.addEventListener('abort',cancelled,{once:true});
   void call(op,input).then(resolve,reject);
  }).finally(()=>request.signal.removeEventListener('abort',cancelled));
  if(binary){const bytes=value.data?Uint8Array.from(atob(value.data),(c:string)=>c.charCodeAt(0)):new TextEncoder().encode(value.content??'');return new Response(bytes,{headers:{'Content-Type':value.mime??'text/markdown; charset=utf-8','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(value.filename??'preview'),'X-Homer-Artifact-Hash':value.sha256??'','X-Homer-Source-Line':value.sourceLine??'','X-Homer-Heading':encodeURIComponent(value.heading??''),'X-Homer-File-Identity':value.identity??''}});}
  return Response.json(value??{},{status});
 }catch(error){if(request.signal.aborted)throw request.signal.reason;return Response.json({error:error instanceof Error?error.message:'mobile_request_failed'},{status:409});}
}
