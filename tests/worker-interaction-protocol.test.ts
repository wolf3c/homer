import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nativeInteraction,
  nativeResponse,
} from "../src/worker-interaction-protocol.js";

// Synthetic wire fixtures checked against `codex-cli 0.154.0 app-server generate-ts --experimental`.
const bound = { threadId: "worker-thread", turnId: "worker-turn", itemId: "item-1" };
const command = () => nativeInteraction("item/commandExecution/requestApproval", {
  ...bound, kind: "command", startedAtMs: 1, environmentId: null,
  command: "node --version", cwd: "/synthetic/project", availableDecisions: ["accept", "decline"],
});

test("HMR-INTERACTION-PROTOCOL: native approval is one request, never a session/policy grant", () => {
  const request = command()!;
  assert.equal(request.kind, "authorization");
  assert.deepEqual(nativeResponse(request, { action: "approve", reason: "task check" }), { decision: "accept" });
  assert.deepEqual(nativeResponse(request, { action: "deny", reason: "outside task" }), { decision: "decline" });
  assert.throws(() => nativeResponse(request, { action: "answer", reason: "wrong kind", answer: "yes" }), /interaction_response_kind/);
  const unsupported = nativeInteraction("item/commandExecution/requestApproval", {
    ...bound, kind: "command", command: "test", availableDecisions: ["acceptForSession", "decline"],
  })!;
  assert.throws(() => nativeResponse(unsupported, { action: "approve", reason: "no one-shot choice" }), /interaction_approval_unavailable/);
});

test("HMR-INTERACTION-PROTOCOL: permissions return only a requested subset with turn scope", () => {
  const request = nativeInteraction("item/permissions/requestApproval", {
    ...bound, cwd: "/synthetic/project", permissions: {
      network: { enabled: true }, fileSystem: { read: ["/synthetic/project"], write: ["/synthetic/project/result"] },
    },
  })!;
  assert.deepEqual(nativeResponse(request, { action: "approve", reason: "bounded", permissions: { fileSystem: { write: ["/synthetic/project/result"] } } }), {
    permissions: { fileSystem: { read: null, write: ["/synthetic/project/result"] } }, scope: "turn",
  });
  assert.throws(() => nativeResponse(request, { action: "approve", reason: "bad", permissions: { fileSystem: { read: ["/"] } } }), /interaction_permission_scope/);
  assert.throws(() => nativeResponse(request, { action: "approve", reason: "needs explicit subset" }), /interaction_permission_scope/);
  assert.throws(() => nativeResponse(request, { action: "approve", reason: "no session grants", permissions: { network: { enabled: true }, scope: "session" } }), /interaction_permission_scope/);
  assert.deepEqual(nativeResponse(request, { action: "deny", reason: "no" }), { permissions: {}, scope: "turn" });
});

test("HMR-INTERACTION-PROTOCOL: questions require every exact ID and never default to empty answers", () => {
  const request = nativeInteraction("item/tool/requestUserInput", {
    ...bound, isBlocking: true, autoResolutionMs: null,
    questions: [{ id: "format", header: "Format", question: "Which format?", isOther: false, isSecret: false, options: [{ label: "Markdown", description: "local output" }] }],
  })!;
  assert.deepEqual(nativeResponse(request, { action: "answer", reason: "goal specifies it", answers: { format: ["Markdown"] } }), { answers: { format: { answers: ["Markdown"] } } });
  const invalid: Record<string, string[]>[] = [{}, { wrong: ["Markdown"] }, { format: [] }, { format: ["PDF"] }, { format: ["Markdown"], extra: ["x"] }];
  for (const answers of invalid)
    assert.throws(() => nativeResponse(request, { action: "answer", reason: "invalid", answers }), /interaction_answer_scope/);
  const opaqueId = nativeInteraction("item/tool/requestUserInput", { ...bound, questions: [{ id: "__proto__", question: "Opaque ID?", isOther: true }] })!;
  assert.equal(JSON.stringify(nativeResponse(opaqueId, { action: "answer", reason: "Literal ID", answers: Object.fromEntries([["__proto__", ["literal answer"]]]) })), '{"answers":{"__proto__":{"answers":["literal answer"]}}}');
  assert.throws(() => nativeInteraction("item/tool/requestUserInput", { ...bound, questions: [{ id: "password", question: "Secret", isSecret: true }] }), /interaction_secret_input_unsupported/);
});

test("HMR-INTERACTION-PROTOCOL: modern permission entries compare exact values independently of JSON key order", () => {
  const request = nativeInteraction("item/permissions/requestApproval", { ...bound, permissions: { fileSystem: { read: null, write: null, entries: [{ access: "read", path: { path: "/synthetic/project", type: "path" } }] } } })!;
  const grant = { fileSystem: { entries: [{ path: { type: "path", path: "/synthetic/project" }, access: "read" }] } };
  assert.deepEqual(nativeResponse(request, { action: "approve", reason: "Exact read subset", permissions: grant }), {
    permissions: { fileSystem: { read: null, write: null, ...grant.fileSystem } }, scope: "turn",
  });
});

test("HMR-INTERACTION-PROTOCOL: malformed, ambiguous and unknown requests fail closed", () => {
  assert.equal(nativeInteraction("unknown/method", {}), undefined);
  assert.throws(() => nativeInteraction("item/fileChange/requestApproval", { threadId: "x" }), /interaction_invalid_request/);
  assert.throws(() => nativeInteraction("item/tool/requestUserInput", { ...bound, questions: [{ id: "q", question: "A" }, { id: "q", question: "B" }] }), /interaction_invalid_request/);
  const file = nativeInteraction("item/fileChange/requestApproval", { ...bound, grantRoot: "/synthetic" })!;
  assert.throws(() => nativeResponse(file, { action: "approve", reason: "root grant is session-wide" }), /interaction_approval_unavailable/);
});

test('ordinary MCP accepts arbitrary servers and keeps each decision scoped to this request',()=>{
 for(const serverName of ['arbitrary-alpha','任意服务乙'])for(const [action,want] of [['approve','accept'],['deny','decline'],['cancel','cancel']] as const){
  const request=nativeInteraction('mcpServer/elicitation/request',{threadId:'thread',turnId:'turn',serverName,mode:'form',message:'Review this operation',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',tool_params:['target'],persist:true}})!;
  assert.equal(request.itemId,'mcp-elicitation');
  assert.deepEqual(nativeResponse(request,{action,reason:'Actual current user decision'}),{action:want,content:null,_meta:null});
 }
});
test('MCP nullable scope and unsupported forms keep accurate local classifications',()=>{
 const p={threadId:'thread',turnId:'turn',serverName:'any',mode:'form',message:'Review',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call'}};
 for(const [patch,code] of [[{turnId:null},'interaction_scope_denied'],[{mode:'url',_meta:null},'interaction_elicitation_unavailable'],[{mode:'openai/form',_meta:null},'interaction_elicitation_unavailable'],[{mode:'openaiForm',_meta:null},'interaction_elicitation_unavailable'],[{mode:'openai/userVerification',_meta:null},'interaction_elicitation_unavailable'],[{requestedSchema:{type:'object',properties:{},required:['hidden']}},'interaction_elicitation_unavailable'],[{_meta:{codex_approval_kind:'mcp_tool_call',tool_title:12}},'interaction_invalid_request']] as const)assert.throws(()=>nativeInteraction('mcpServer/elicitation/request',{...p,...patch}),new RegExp(code));
});

test('Worker native approval reports command and protocol size separately from malformed input',()=>{
 const method='item/commandExecution/requestApproval';
 const fields={threadId:'thread',turnId:'turn',itemId:'item',cwd:'/synthetic'};
 assert.ok(nativeInteraction(method,{...fields,command:'x'.repeat(64000)},true));
 assert.throws(()=>nativeInteraction(method,{...fields,command:'x'.repeat(64001)},true),/native_approval_command_too_large/);
 const prefix=JSON.stringify({...fields,command:'x',reason:''}).length;
 const reason='x'.repeat(128*1024-prefix);
 assert.ok(nativeInteraction(method,{...fields,command:'x',reason},true));
 assert.throws(()=>nativeInteraction(method,{...fields,command:'x',reason:reason+'x'},true),/native_approval_protocol_too_large/);
 assert.throws(()=>nativeInteraction(method,{...fields,command:7},true),/interaction_invalid_request/);
});

test('standard MCP schemas retain original labels, defaults, primitive types and omitted values',()=>{
 const params={threadId:'thread',turnId:'turn',serverName:'fixture',mode:'form',message:'Synthetic input',_meta:null,
  requestedSchema:{type:'object',required:['enabled','count','topics'],properties:{
   enabled:{type:'boolean',default:false},count:{type:'integer',minimum:0,maximum:9,default:0},
   ratio:{type:'number',maximum:1},topics:{type:'array',items:{anyOf:[{const:'a',title:'Alpha'},{const:'b',title:'Beta'}]},maxItems:2},
   legacy:{type:'string',enum:['short','long'],enumNames:['Same','Same']},
   choice:{type:'string',oneOf:[{const:'one',title:'Display one'}]},day:{type:'string',format:'date'},notes:{type:'string',maxLength:2},
  }}};
 const method='mcpServer/elicitation/request';
 const request=nativeInteraction(method,params)!;
 assert.equal(request.elicitation?.mode,'form');
 assert.deepEqual(request.details,{});
 const elicitation=request.elicitation;
 assert.ok(elicitation?.mode==='form');
 assert.deepEqual(elicitation.fields.find(field=>field.name==='legacy')?.options,[{value:'short',label:'Same'},{value:'long',label:'Same'}]);
 const content={enabled:false,count:0,ratio:0.25,topics:[],choice:'one',day:'2024-02-29',notes:'😀😀'};
 assert.deepEqual(nativeResponse(request,{action:'approve',reason:'user',content}),{action:'accept',content,_meta:null});
 for(const patch of [{count:'0'},{count:1.5},{ratio:2},{enabled:0},{topics:['a','a']},{topics:['other']},{topics:null},{day:'2025-02-29'},{notes:'😀😀😀'},{choice:'Display one'},{unknown:true}]){
  assert.throws(()=>nativeResponse(request,{action:'approve',reason:'user',content:{...content,...patch}}),/interaction_answer_scope/);
 }
 assert.throws(()=>nativeResponse(request,{action:'approve',reason:'user',content:{enabled:false,count:0}}),/interaction_answer_scope/);
 const empty=nativeInteraction(method,{...params,requestedSchema:{type:'object',properties:{}}})!;
 assert.deepEqual(nativeResponse(empty,{action:'approve',reason:'user',content:{}}),{action:'accept',content:{},_meta:null});
 for(const [action,result] of [['deny','decline'],['cancel','cancel']] as const)
  assert.deepEqual(nativeResponse(request,{action,reason:'user'}),{action:result,content:null,_meta:null});
});

test('standard MCP URL rejects unsafe schemes and exposes the exact HTTP(S) address and parsed domain',()=>{
 const params={threadId:'thread',turnId:'turn',serverName:'fixture',mode:'url',elicitationId:'url',message:'Synthetic URL'};
 const method='mcpServer/elicitation/request';
 for(const url of ['javascript:alert(1)','file:///etc/file','https://expected.example@other.example/',' https://example.com','https://example.com\\path'])
  assert.throws(()=>nativeInteraction(method,{...params,url}),/interaction_elicitation_unavailable/);
 const url='https://example.test:8443/path?fixture=one#section';
 const request=nativeInteraction(method,{...params,url})!;
 assert.deepEqual(request.elicitation,{mode:'url',server:'fixture',message:'Synthetic URL',url,host:'example.test:8443'});
 assert.deepEqual(nativeResponse(request,{action:'approve',reason:'user'}),{action:'accept',content:null,_meta:null});
});


test('unreviewable stdin and an unoffered command decision are never allowed',()=>{
 const command={threadId:'thread',turnId:'turn',itemId:'item',kind:'writeStdin',command:'running command',cwd:'/synthetic'};
 const method='item/commandExecution/requestApproval';
 const request=nativeInteraction(method,command)!;
 assert.throws(()=>nativeResponse(request,{action:'approve',reason:'fixture'}),/interaction_approval_unavailable/);
 assert.throws(()=>nativeInteraction(method,{...command,kind:'humanCommand'}),/interaction_approval_unavailable/);
 assert.throws(()=>nativeInteraction(method,{...command,kind:'command',availableDecisions:['acceptForSession','cancel']}),/interaction_approval_unavailable/);
});

test("command approval prefers decline and only falls back to cancel with a one-shot choice", () => {
  const method = "item/commandExecution/requestApproval";
  const parse = (availableDecisions: unknown) => nativeInteraction(method, { ...command()!.details, availableDecisions })!;
  const amendment = { acceptWithExecpolicyAmendment: { execpolicy_amendment: ["node"] } };
  const request = parse(["accept", amendment, "cancel"]);
  const deny = { action: "deny", reason: "outside task" } as const;
  assert.deepEqual(nativeResponse(request, { action: "approve", reason: "once" }), { decision: "accept" });
  assert.deepEqual(nativeResponse(request, deny), { decision: "cancel" });
  assert.deepEqual(nativeResponse(parse(["accept", "cancel", "decline"]), deny), { decision: "decline" });
  assert.deepEqual(nativeResponse(parse(undefined), deny), { decision: "decline" });
  for (const choices of [["accept"], [amendment, "cancel"], ["cancel"], []])
    assert.throws(() => parse(choices), /interaction_approval_unavailable/);
});
