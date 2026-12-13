import {EXECUTION_TOOLS} from './execution-tools.js';
import {LIST_WORK_DIRECTORIES} from './work-directories.js';
import { createServer, createConnection, type Server, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { chmodSync, unlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { MAIN_INTERACTION_TOOLS, WORKER_INTERACTION_TOOLS } from "./worker-interaction-tools.js";
import type { Tool } from "./engine.js";
import {MAIN_TOOLS} from './tools.js';
import {RECURSIVE_TOOLS} from './recursive-tools.js';
import { MEDIA_TOOLS,WORKER_FILE_TOOLS } from './media-tools.js';

import {INTERACTION_LIMITS,WORKER_APPROVAL_INSPECTION_BYTES} from './interaction-limits.js';
import {audioTool,mcpMediaTools} from './membership-media.js';
import {MEMBERSHIP_TOOLS} from './membership-web-tools.js';
import {CUA_TOOLS} from './desktop-cua.js';
import {CREATE_MARKUP_TOOL,ANNOTATE_IMAGE_TOOL} from './create-markup.js';
import {BROWSER_PREVIEW_TOOLS,previewFailureNote}from'./browser-preview-tools.js';
import {SCHEDULE_TOOLS} from './schedules.js';

export const HOST_MCP_TOOLS = [...MAIN_TOOLS,...RECURSIVE_TOOLS,...EXECUTION_TOOLS,LIST_WORK_DIRECTORIES,...MAIN_INTERACTION_TOOLS,...MEDIA_TOOLS,CREATE_MARKUP_TOOL,ANNOTATE_IMAGE_TOOL,...SCHEDULE_TOOLS];
export const WORKER_HOST_MCP_TOOLS = [...WORKER_INTERACTION_TOOLS,...WORKER_FILE_TOOLS,CREATE_MARKUP_TOOL,ANNOTATE_IMAGE_TOOL,...EXECUTION_TOOLS,...SCHEDULE_TOOLS];
const receiptOnly:Tool={...audioTool,description:'Resend an already completed MP3 using its original receipt. No new speech generation is available.',
    inputSchema:{type:'object',required:['receipt'],additionalProperties:false,properties:{receipt:audioTool.inputSchema.properties.receipt}}};
export function hostMcpTools(role:'main'|'worker',membership=false,nativeWebSearch=false,cua=false,browser=false,speech:boolean|'receipt'=false){
  const tools=role==='worker'?(cua?[...WORKER_HOST_MCP_TOOLS,...CUA_TOOLS]:WORKER_HOST_MCP_TOOLS):HOST_MCP_TOOLS;
  const catalog=browser?[...tools,...BROWSER_PREVIEW_TOOLS]:tools;
  if(!membership)return catalog;
  const media=mcpMediaTools(speech===true);
  return [...catalog,...MEMBERSHIP_TOOLS.filter(tool=>!nativeWebSearch||tool.name!=='web_search'),...media,...(speech==='receipt'?[receiptOnly]:[])];
}
const allowed = (name: unknown, catalog:readonly Tool[]): name is string => typeof name === "string" && catalog.some(tool => tool.name === name);
function code(error: unknown) {
  return error instanceof Error && /^[a-z][a-z0-9_]{1,70}$/.test(error.message) ? error.message : "interaction_mcp_failed";
}
export class WorkerInteractionMcp {
  readonly path: string;
  readonly directory = process.cwd();
  private server?: Server;
  private sockets = new Set<Socket>();
  private calls=0;
  get pending(){return this.calls>0||this.sockets.size>0;}
  private notifyIdle(){try{if(!this.pending)this.onIdle?.();}catch{/* Observation cannot fail a tool response. */}}
  constructor(runtime: string, private handle: (tool: string, args: unknown, meta: unknown) => Promise<unknown>,readonly catalog:Tool[]=HOST_MCP_TOOLS,private onIdle?:()=>void) {
    if(process.platform==='win32'){
      // Windows' default pipe ACL allows writing only as the owner, administrators or SYSTEM.
      this.path="\\\\.\\pipe\\homer-hi-"+randomUUID();
      return;
    }
    const absolute = join(runtime, "hi-" + randomUUID().slice(0, 8) + ".sock");
    const local = relative(this.directory, absolute);
    this.path = Buffer.byteLength(local) < Buffer.byteLength(absolute) ? local : absolute;
  }
  async start() {
    if (Buffer.byteLength(this.path) > 100) throw new Error("interaction_socket_path_too_long");
    if (this.server) throw new Error("interaction_mcp_already_started");
    this.server = createServer(socket => {
      this.sockets.add(socket);
      socket.on("close", () => {this.sockets.delete(socket);this.notifyIdle();});
      socket.on("error", () => {});
      socket.setTimeout(INTERACTION_LIMITS.connectMs, () => socket.destroy());
      let received = false, buffer = "";
      socket.setEncoding("utf8");
      socket.on("data", chunk => {
        if (received) return;
        buffer += chunk;
        if (Buffer.byteLength(buffer) > INTERACTION_LIMITS.requestBytes) { socket.destroy(); return; }
        const end = buffer.indexOf("\n");
        if (end < 0) return;
        received = true;
        this.calls++;
        void (async () => {
          try {
            const message = JSON.parse(buffer.slice(0, end));
            if (!allowed(message.tool,this.catalog)) throw new Error("interaction_tool_denied");
            socket.setTimeout(INTERACTION_LIMITS.businessMs);
            const result = JSON.stringify({ result: await this.handle(message.tool, message.arguments, message.meta) });
            if (Buffer.byteLength(result) > INTERACTION_LIMITS.responseBytes) throw new Error("interaction_response_too_large");
            socket.end(result + "\n");
          } catch (error) { socket.end(JSON.stringify({ error: code(error) }) + "\n"); }
          finally{this.calls--;this.notifyIdle();}
        })();
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(this.path, () => {
        try { if(process.platform!=='win32')chmodSync(this.path, 0o600); resolve(); }
        catch { reject(new Error("interaction_socket_permissions_failed")); }
      });
    });
  }
  async close() {
    for (const socket of this.sockets) socket.destroy();
    if (this.server?.listening)
      await new Promise<void>(resolve => this.server!.close(() => resolve()));
    this.server = undefined;
    if(process.platform==='win32')return; // Windows removes the pipe when its last handle closes.
    try { unlinkSync(this.path); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("interaction_socket_cleanup_failed");
    }
  }
}

function hostCall(path: string, tool: string, args: unknown, meta?: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let buffer = "", settled = false, dispatched=false;
    const fail = () => { if (!settled) { settled = true; reject(new Error(dispatched?"interaction_result_unconfirmed":"interaction_host_unavailable")); } socket.destroy(); };
    socket.setTimeout(INTERACTION_LIMITS.connectMs, fail);
    socket.on("error", fail);
    socket.on("end", () => { if (!settled) fail(); });
    socket.on("connect", () => {
      const request=JSON.stringify({ tool, arguments: args, meta }) + "\n";
      // Once writing starts, a lost reply cannot prove that work did not run.
      dispatched=true;socket.setTimeout(INTERACTION_LIMITS.businessMs);socket.write(request);
    });
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      if (settled) return;
      buffer += chunk;
      if (Buffer.byteLength(buffer) > INTERACTION_LIMITS.responseBytes+1) { fail(); return; }
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      try {
        const message = JSON.parse(buffer.slice(0, end));
        settled = true;
        if (typeof message.error === "string" && /^[a-z][a-z0-9_]{1,70}$/.test(message.error)) reject(new Error(message.error));
        else if (message.error) reject(new Error("interaction_mcp_failed"));
        else resolve(message.result);
        socket.end();
      } catch { fail(); }
    });
  });
}

export function runWorkerInteractionMcp(path: string,role:string='main',membership=false,nativeWebSearch=false,plugins:Tool[]=[],cua=false,browser=false,speech:boolean|'receipt'=false) {
  if(role!=='main'&&role!=='worker')throw Error('interaction_role_denied');
  const catalog=[...hostMcpTools(role,membership,nativeWebSearch,cua,browser,speech),...(role==='main'?plugins:[])];
  const send = (message: unknown) => process.stdout.write(JSON.stringify(message) + "\n");
  createInterface({ input: process.stdin }).on("line", line => {
    void (async () => {
      let message: any;
      try {
        if (Buffer.byteLength(line) > INTERACTION_LIMITS.requestBytes) return;
        message = JSON.parse(line);
        if (message.id === undefined) return;
        let result: unknown;
        if (message.method === "initialize") result = {
          protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18"].includes(message.params?.protocolVersion) ? message.params.protocolVersion : "2024-11-05",
          capabilities: { tools: {} }, serverInfo: { name: "homer-interactions", version: "0.1.0" },
        };
        else if (message.method === "ping") result = {};
        else if (message.method === "tools/list") result = { tools: catalog.map(({ type: _type, ...tool }) => tool) };
        else if (message.method === "tools/call") {
          try {
            if (!allowed(message.params?.name,catalog)) throw new Error("interaction_tool_denied");
            const native = message.params._meta;
            const turnId = native?.['x-codex-turn-metadata']?.turn_id;
            const meta = typeof native?.callId==='string' && typeof turnId==='string'
              ? {callId:native.callId,'x-codex-turn-metadata':{turn_id:turnId}} : undefined;
            const value = await hostCall(path, message.params.name, message.params.arguments, meta);
            const media=value as {mediaContent?:unknown[]};
            result = { isError: false, content: media?.mediaContent??[{ type: "text", text: JSON.stringify(value) }] };
          } catch (error) {
            const failure=code(error);
            const note=previewFailureNote(message.params?.name,failure)??(failure==='native_approval_inspection_too_large'
              ? '完整审批内容超过 '+WORKER_APPROVAL_INSPECTION_BYTES+' 字节审核上限，无法核对本次操作。'
              : failure==='membership_web_fetch_unavailable'
              ? '未能取得网页正文。可使用已有搜索摘要，或改用其他来源。'
              : failure==='membership_image_result_unconfirmed'
                ? '图片生成结果未确认，可能已扣费。请报告状态，勿自动重提。'
              : failure==='membership_image_output_unavailable'
                ? '网关已返回图片，但本地原件保存失败。可能已扣费，勿自动重提。'
              : failure==='interaction_result_unconfirmed'
                ? 'The request may still complete. Do not replay it. Inspect current state and any original host receipt. This error does not confirm cancellation.'
                : undefined);
            result={isError:true,content:[{type:'text',text:failure},...(note?[{type:'text',text:note}]:[])]};
          }
        } else { send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "interaction_method_denied" } }); return; }
        send({ jsonrpc: "2.0", id: message.id, result });
      } catch {
        if (message?.id !== undefined) send({ jsonrpc: "2.0", id: message.id, error: { code: -32600, message: "interaction_invalid_request" } });
      }
    })();
  });
}
