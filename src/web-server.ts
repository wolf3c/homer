import type {MobileTurnStatus} from './mobile-turn.js';
import type {MobileDevices} from './mobile-devices.js';
import QRCode from 'qrcode';
import {StatePublication} from './state-publication.js';
import {HTML_PREVIEW_POLICY,htmlPreviewShell} from './html-preview.js';
import { createServer, type ServerResponse, type IncomingMessage } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import {webChatPost,webMediaRoute,webTaskListRoute,type WebBridge,type WebState} from "./web-contract.js";
import {createWebChat} from "./web-chat.js";
import {WEB_UPLOAD_BYTES,webUpload} from './web-upload.js';
import {timingSafeEqual} from 'node:crypto';

const mime: Record<string, string> = { ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".gif": "image/gif", ".mp4": "video/mp4", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const json = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value === undefined ? {} : value));
};
const code = (error: unknown) => error instanceof Error && /^[a-z][a-z0-9_]{1,70}$/.test(error.message) ? error.message : "web_request_failed";
async function body(request: IncomingMessage, limit=96*1024) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw new Error("json_required");
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("request_too_large");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("invalid_json"); }
}

// Transport only: ownership and authorization stay in the existing Homer service.
export async function createWebServer({ bridge, port = 4780, uiDirectory, logoPath, getAssets, updateReview, deviceManagement, desktopAccessToken, diagnostics }: {
  desktopAccessToken?:string;
  diagnostics?:{traceId(state:WebState):string|undefined; priority?(state:WebState):boolean; record(event:string,fields:object):void};
  deviceManagement?:{devices:MobileDevices;invitationUrl:string;turnStatus?:()=>MobileTurnStatus};
  updateReview?:{read():unknown;approve(hash:unknown):unknown}; bridge: WebBridge; port?: number; uiDirectory?: string; logoPath?: string; getAssets?: (version?: string) => { uiDirectory?: string; logoPath?: string };
}) {
  if(desktopAccessToken!==undefined&&(typeof desktopAccessToken!=='string'||!/^[a-f0-9]{64}$/.test(desktopAccessToken)))throw Error('desktop_access_invalid');
  const desktopAccess=desktopAccessToken===undefined?undefined:Buffer.from(desktopAccessToken,'hex');
  const chat=createWebChat(bridge,!!desktopAccess);
  const historyClients=new Set<ServerResponse>();
  let url = "", sequence = 0, uploading=0;
  const clock=()=>Number(process.hrtime.bigint())/1e6;
  function publishState(state:WebState,clients:Iterable<ServerResponse>){
    const id=++sequence,serializeStartedMs=diagnostics&&clock();
    const priority=desktopAccess&&diagnostics?.priority?.(state);
    const event=Buffer.from(`id: ${id}\nevent: state\n${priority?'trace: 1\n':''}data: ${JSON.stringify(state)}\n\n`);
    const serializedMs=diagnostics&&clock();
    let recipients=0,blocked=0;
    for(const client of clients){
      recipients++;
      if(client.writableLength>2*1024*1024){blocked++;historyClients.delete(client);client.end();}
      else if(!client.write(event))blocked++;
    }
    diagnostics?.record('sse_state',{sequence:id,refreshId:diagnostics.traceId(state),clients:recipients,blocked,
      bytes:event.length,serializeStartedMs,serializedMs,writtenMs:clock()});
  }
  const historyPublication=new StatePublication(async()=>{if(!bridge.history)throw Error('history_protocol_required');return bridge.history.state(!!desktopAccess);},
    state=>publishState(state,historyClients),()=>{
      for(const client of historyClients)client.write('event: unavailable\ndata: {}\n\n');
      diagnostics?.record('sse_unavailable',{clients:historyClients.size,monotonicMs:clock()});
    },()=>historyClients.size>0);
  const unsubscribe=bridge.onStateChange?.(()=>historyPublication.invalidate());
  const server = createServer((request, response) => {
    void handle(request, response).catch(error => {
      if (response.headersSent) { response.end(); return; }
      if(!server.listening)response.setHeader('Connection','close');
      json(response, 409, { error: code(error) });
    });
  });
  async function handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https: http:; media-src 'self' blob:; connect-src 'self'; frame-src 'self' blob: https: http: homer-preview://office homer-preview://pdf; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const requestOrigin=url;
    const expected = new URL(requestOrigin);
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "") || request.headers.host !== expected.host ||
      (request.headers.origin && request.headers.origin !== requestOrigin) || request.headers["sec-fetch-site"] === "cross-site")
      return json(response, 403, { error: "local_origin_required" });
    const target = new URL(request.url ?? "/", url);
    const media=webMediaRoute(request.method,target);
    if (target.search&&!media?.preview) return json(response, 400, { error: "query_not_supported" });
    if(desktopAccess&&target.pathname.startsWith('/api/')){
      const supplied=request.headers['x-homer-desktop-access'];
      if(typeof supplied!=='string'||!/^[a-f0-9]{64}$/.test(supplied)||!timingSafeEqual(desktopAccess,Buffer.from(supplied,'hex')))
        return json(response,401,{error:'web_desktop_auth_required'});
    }
    if(target.pathname.startsWith('/api/mobile/')){
      const path=target.pathname.slice('/api/mobile/'.length);
      if(request.method==='GET'&&path==='state')return json(response,200,deviceManagement?{...deviceManagement.devices.state(),turnStatus:deviceManagement.turnStatus?.()}:{configured:false,devices:[],pending:null});
      if(request.method!=='POST'||request.headers.origin!==requestOrigin)return json(response,403,{error:'local_origin_required'});
      if(!deviceManagement)throw Error('mobile_not_configured');
      const input=await body(request),devices=deviceManagement.devices;
      if(path==='invite'){
        const invitation=devices.invite(deviceManagement.invitationUrl);
        return json(response,200,{...invitation,qr:await QRCode.toDataURL(invitation.url,{width:280,margin:2})});
      }
      if(path==='approve')devices.approve(input?.id,input?.name);
      else if(path==='reject')devices.reject(input?.id);
      else if(path==='update')devices.update(input?.id,input??{});
      else if(path==='delete')devices.remove(input?.id);
      else return json(response,404,{error:'route_not_found'});
      return json(response,200,{...devices.state(),turnStatus:deviceManagement.turnStatus?.()});
    }
    if(request.method==='GET'&&target.pathname==='/preview/interactive'){
      response.setHeader('Content-Security-Policy',HTML_PREVIEW_POLICY);
      response.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});response.end(htmlPreviewShell);return;
    }
    if(request.method==='GET'&&target.pathname==='/connect'){
      response.writeHead(302,{Location:'/#'});response.end();return;
    }
    if(!desktopAccess&&updateReview){
      if(request.method==='GET'&&['/settings/update','/update-review.js','/update-review.css'].includes(target.pathname)){
        const {updateReviewHtml,updateReviewJs,updateReviewCss}=await import('./update-review-page.js');
        response.writeHead(200,{'Content-Type':target.pathname.endsWith('.js')?'text/javascript; charset=utf-8':target.pathname.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8'});response.end(target.pathname.endsWith('.js')?updateReviewJs:target.pathname.endsWith('.css')?updateReviewCss:updateReviewHtml);return;
      }
      if(target.pathname==='/api/update/review'&&request.method==='GET')return json(response,200,updateReview.read()??null);
      if(target.pathname==='/api/update/approve'&&request.method==='POST'){
        if(request.headers.origin!==requestOrigin)return json(response,403,{error:'local_origin_required'});
        const input=await body(request);return json(response,200,updateReview.approve(input?.hash));
      }
    }
    const versioned = target.pathname.match(/^\/ui\/([a-f0-9]{64})(\/assets\/[\w.-]+)$/);
    const path = versioned ? versioned[2]! : target.pathname;
    const assets = getAssets?.(versioned?.[1]) ?? { uiDirectory, logoPath };
    if(request.method==='POST'&&path==='/api/uploads'){
      if(request.headers.origin!==requestOrigin)return json(response,403,{error:'local_origin_required'});
      if(!bridge.media?.upload)throw Error('web_upload_unavailable');
      if(uploading>=2)throw Error('web_upload_busy');
      if(request.headers['content-type']!=='application/octet-stream')throw Error('web_upload_binary_required');
      const declared=Number(request.headers['content-length']);
      if(!Number.isSafeInteger(declared)||declared<0||declared>WEB_UPLOAD_BYTES)throw Error('web_upload_size_limit');
      const header=(name:string)=>{const value=request.headers[name];if(typeof value!=='string')throw Error('web_upload_invalid');return value;};
      let filename:string;try{filename=decodeURIComponent(header('x-homer-filename'));}catch{throw Error('web_upload_invalid');}
      const metadata={threadId:header('x-homer-thread'),requestId:header('x-homer-request'),uploadId:header('x-homer-upload'),filename};
      // Reject malformed scope metadata before retaining a binary body.
      webUpload({...metadata,data:'eA=='});
      uploading++;request.setTimeout(30000,()=>request.destroy());
      try{
        let size=0;const chunks:Buffer[]=[];
        for await(const chunk of request){size+=chunk.length;if(size>WEB_UPLOAD_BYTES)throw Error('web_upload_size_limit');chunks.push(chunk);}
        if(size!==declared)throw Error('web_upload_size_limit');
        request.setTimeout(0);
        return json(response,201,await chat('media.upload',{...metadata,data:Buffer.concat(chunks).toString('base64')}));
      }finally{uploading--;}
    }
    const execution=path.match(/^\/api\/tasks\/([\w:-]{1,100})\/execution\/([\w:-]{1,100})(?:\/(before|calls)\/([A-Za-z0-9_-]{1,256}))?$/);
    if(request.method==='GET'&&execution){
      const owner=bridge.taskOverview;if(!owner?.execution||!owner.call)throw Error('task_execution_unavailable');
      const selector={taskId:execution[1]!,runId:execution[2]!};
      return json(response,200,await chat(execution[3]==='calls'?'tasks.call':'tasks.execution',{...selector,...(execution[3]==='calls'?{callKey:execution[4]}:{before:execution[4]})}));
    }
    const conversation=path.match(/^\/api\/tasks\/([\w:-]{1,100})\/workers\/([\w:-]{1,100})(?:\/after\/(\d+)|\/messages\/([\w:-]{1,100})\/(\d+))?$/);
    if(request.method==='GET'&&conversation)return json(response,200,await chat('tasks.detail',{id:conversation[1],workerId:conversation[2],...(conversation[3]!==undefined?{after:Number(conversation[3])}:{}),...(conversation[4]!==undefined?{messageId:conversation[4],offset:Number(conversation[5])}:{})}));
    const overviewProgress=path.match(/^\/api\/tasks\/([\w:-]{1,100})\/progress$/);
    if(request.method==='GET'&&overviewProgress){if(!bridge.taskOverview?.progress)throw Error('task_overview_unavailable');return json(response,200,await bridge.taskOverview.progress(overviewProgress[1]!));}
    const overviewSummary=path.match(/^\/api\/tasks\/([\w:-]{1,100})\/summary$/),overviewOrigin=path.match(/^\/api\/tasks\/([\w:-]{1,100})\/origin\/([\w:-]{1,100})$/);
    if(request.method==='GET'&&(overviewSummary||overviewOrigin)){
      if(overviewSummary&&bridge.taskOverview?.summary)return json(response,200,await bridge.taskOverview.summary(overviewSummary[1]!));
      if(overviewOrigin&&bridge.taskOverview?.origin)return json(response,200,await bridge.taskOverview.origin(overviewOrigin[1]!,overviewOrigin[2]!));
      throw Error('task_overview_unavailable');
    }
    const overviewPage=webTaskListRoute(path);
    if(request.method==='GET'&&overviewPage)return json(response,200,await chat('tasks.list',overviewPage));
    const overviewDetail=path.match(/^\/api\/tasks\/([\w:-]{1,100})$/);
    if(request.method==='GET'&&(path==='/api/tasks'||overviewDetail)){
      if(!bridge.taskOverview)throw Error('task_overview_unavailable');
      return json(response,200,overviewDetail?await bridge.taskOverview.detail(overviewDetail[1]!):await bridge.taskOverview.list());
    }
    if(request.method==='GET'&&path==='/api/history/state')return json(response,200,await historyPublication.read());
    if(request.method==='POST'&&path==='/api/history/diagnostics'&&desktopAccess&&diagnostics){
      if(request.headers.origin!==requestOrigin)return json(response,403,{error:'local_origin_required'});
      const {frames,taskReads=[],dropped}=await body(request,8192)??{};
      const validTaskReads=Array.isArray(taskReads)&&taskReads.length<=16&&taskReads.every(row=>Array.isArray(row)&&row.length===10&&
        [0,7,8].every(i=>typeof row[i]==='number'&&Number.isFinite(row[i])&&row[i]>=0)&&row[7]<=row[8]&&
        [1,4,5,6].every(i=>Number.isSafeInteger(row[i])&&row[i]>=-1)&&row[1]>=1&&row[5]>=0&&
        ['refresh','before','after','around','latest'].includes(row[2])&&(row[3]===0||row[3]===1)&&
        ['page','adopted','superseded','failed','cancelled','expired'].includes(row[9]));
      if(!validTaskReads||!Number.isSafeInteger(dropped)||dropped<0||!Array.isArray(frames)||frames.length>32||!frames.every(row=>Array.isArray(row)&&(row.length===4||row.length===5)&&
        Number.isSafeInteger(row[0])&&row[0]>0&&row[0]<=sequence&&row.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0)&&row[2]<=row[3]&&(row.length===4||row[2]<=row[4]&&row[4]<=row[3])))
        return json(response,400,{error:'invalid_browser_diagnostics'});
      if(dropped)diagnostics.record('diagnostic_gap',{source:'browser',dropped});
      for(const [id,timeOrigin,receiveMs,frameMs,adoptedMs] of frames)
        diagnostics.record('browser_frame',{sequence:id,timeOrigin,receiveMs,frameMs,adoptedMs});
      for(const [timeOrigin,round,mode,scoped,expected,page,returned,startedMs,finishedMs,result] of taskReads)
        diagnostics.record('browser_task_read',{timeOrigin,round,mode,scoped,expected,page,returned,startedMs,finishedMs,result});
      response.writeHead(204);response.end();return;
    }
    if(request.method==='GET'&&path==='/api/history/events'){
      const initial=await historyPublication.read();if(response.destroyed||response.writableEnded)return;
      if(!server.listening){response.writeHead(503,{Connection:'close'});response.end();return;}
      response.writeHead(200,{'Content-Type':'text/event-stream',Connection:'keep-alive','X-Accel-Buffering':'no',
        ...(desktopAccess&&diagnostics?{'X-Homer-Performance-Trace':'1'}:{})});historyClients.add(response);
      request.on('close',()=>historyClients.delete(response));publishState(initial,[response]);historyPublication.afterInitialDelivery();return;
    }
    if(request.method==='GET'&&media){
      const {attachment,action,preview,resource}=media;
      if(!bridge.media)throw Error('media_unavailable');
      if(action==='origin'&&bridge.media.origin)return json(response,200,await bridge.media.origin({...attachment,...(desktopAccess?{includeOriginal:true}:{})}));
      if(action)return json(response,404,{error:'not_found'});
      const file=await bridge.media.read({...attachment,...(preview?{preview}:{}),...(resource!==undefined?{resource}:{}),
        ...(desktopAccess?{includeOriginal:true}:{})});
      const inline=['image/png','image/jpeg','image/webp','image/gif','audio/wav','audio/mpeg','audio/ogg','video/mp4'].includes(file.mime);
      if(file.sha256)response.setHeader('X-Homer-Artifact-Hash',file.sha256);
      if(desktopAccess&&file.hasOriginal)response.setHeader('X-Homer-Artifact-Original','1');
      response.writeHead(200,{'Content-Type':file.mime,'X-Content-Type-Options':'nosniff','Content-Disposition':`${inline?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename)}`});
      response.end(Buffer.from(file.data,'base64'));return;
    }
    if (request.method === "POST") {
      if (request.headers.origin !== requestOrigin) return json(response, 403, { error: "local_origin_required" });
      if(['/api/preview/message-file/info','/api/preview/message-file/reveal','/api/preview/message-file/open'].includes(path)){
        if(!desktopAccess)return json(response,403,{error:'message_file_scope_denied'});
        if(!bridge.messageFileInfo)return json(response,503,{error:'preview_unavailable'});
        return json(response,200,await bridge.messageFileInfo(await body(request),path.endsWith('/open')?'open':path.endsWith('/reveal')));
      }
      if(path==='/api/preview/message-file'||path==='/api/preview/agent-file'){
        if(!desktopAccess)return json(response,403,{error:'message_file_scope_denied'});
        const read=path.endsWith('/agent-file')?bridge.readPreviewOriginal:bridge.readMessageFile;
        if(!read)return json(response,503,{error:'preview_unavailable'});
        const file=await read(await body(request));
        if(file.heading)response.setHeader('X-Homer-Heading',encodeURIComponent(file.heading));
        if(file.sourceLine)response.setHeader('X-Homer-Source-Line',file.sourceLine);
        if(file.sha256)response.setHeader('X-Homer-Artifact-Hash',file.sha256);
        response.writeHead(200,{'Content-Type':file.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`});
        response.end(file.bytes);return;
      }
      const input = await body(request);
      if(media?.action==='reveal'){
        if(!input||Array.isArray(input)||typeof input!=='object'||Object.keys(input).length)throw Error('artifact_reveal_invalid');
        if(!bridge.media?.reveal)throw Error('artifact_reveal_unsupported');
        return json(response,200,await bridge.media.reveal(media.attachment));
      }
      if(path==='/api/preview/pdf-annotation'){
        if(!desktopAccess||!bridge.savePdfReference)return json(response,403,{error:'media_scope_denied'});
        return json(response,200,await bridge.savePdfReference(input));
      }
      if(path==='/api/uploads/local'){
        if(!desktopAccess||!bridge.media?.selectLocal)return json(response,403,{error:'media_scope_denied'});
        return json(response,201,await bridge.media.selectLocal(input));
      }
      if(path==='/api/uploads/local-image'){
        if(!desktopAccess||!bridge.media?.useLocalAnnotationImage)return json(response,403,{error:'media_scope_denied'});
        return json(response,201,await bridge.media.useLocalAnnotationImage(input));
      }
      if(path==='/api/uploads/check'){
        if(!desktopAccess||!bridge.media?.checkDraft)return json(response,403,{error:'media_scope_denied'});
        return json(response,200,await bridge.media.checkDraft(input));
      }
      if(path==='/api/uploads/preview'){
        const preview=desktopAccess&&bridge.media?.previewDraft?await bridge.media.previewDraft(input,true):await chat('media.preview',input) as {mime:string;data:string};
        if(!['image/png','image/jpeg','image/gif','image/webp'].includes(preview.mime))throw Error('media_preview_unavailable');
        response.writeHead(200,{'Content-Type':preview.mime});response.end(Buffer.from(preview.data,'base64'));return;
      }
      if(path==='/api/preview/open'&&!desktopAccess)
        return json(response,403,{error:'message_file_scope_denied'});
      const operation=webChatPost(path);
      if(operation)return json(response,operation.status,await chat(operation.op,operation.id?{id:operation.id,input}:input));
    }
    if (request.method === "GET" && path === "/branding/homer.png" && assets.logoPath) {
      response.writeHead(200, { "Content-Type": "image/png" }); response.end(await readFile(assets.logoPath)); return;
    }
    if (request.method === "GET" && assets.uiDirectory && (path === "/" || /^\/assets\/[\w.-]+$/.test(path))) {
      const root = await realpath(assets.uiDirectory), full = resolve(root, path === "/" ? "index.html" : path.slice(1));
      if (full.startsWith(root + sep) && await realpath(full).catch(() => "") === full && mime[extname(full)]) {
        if(/^\/assets\/sqlite-worker-[\w-]+\.js$/.test(path))
          response.setHeader("Content-Security-Policy","default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'self'");
        response.writeHead(200, { "Content-Type": mime[extname(full)] }); response.end(await readFile(full)); return;
      }
    }
    json(response, 404, { error: "route_not_found" });
  }
  await new Promise<void>((accept, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => { server.off("error", reject); accept(); }); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("web_listen_failed");
  url = `http://127.0.0.1:${address.port}`;
  function publish(){historyPublication.invalidate();}
  const heartbeat = setInterval(() => { for (const client of historyClients) client.write(": heartbeat\n\n"); }, 15000);
  heartbeat.unref();
  const disconnectClients=()=>{for(const client of historyClients)client.end();historyClients.clear();};
  return { url, publish, reset:()=>{historyPublication.reset();}, disconnectClients, close: async () => {
    unsubscribe?.();historyPublication.close();
    clearInterval(heartbeat);
    disconnectClients();
    await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));
  } };
}
