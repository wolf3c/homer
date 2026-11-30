import '../tests/fixtures/synthetic-home.mjs';
// Fixed native tools + new HOME + scripted loopback Responses only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handleMcp } from '../tests/fixtures/native-capability-mcp.mjs';
import { CodexEngine } from '../src/engine.js';
import { MainNativeApprovals } from '../src/main-native-approvals.js';
import { WorkerInteractions } from '../src/worker-interactions.js';
import { ConversationHistory } from '../src/web-history.js';
const root = resolve('.codex/scratch/native-tools-acceptance');
mkdirSync(root, { recursive: true });
const dir = mkdtempSync(join(root, 'trial-'));
const home = join(dir, 'codex'), workspace = join(dir, 'workspace'), outside = join(dir, 'outside'), runtime = join(dir, 'runtime');
for (const p of [home, workspace, outside, runtime])
    mkdirSync(p, { recursive: true, mode: 0o700 });
const bin = process.argv[2];
if (!bin || !bin.endsWith('/codex'))
    throw Error('fixed_native_binary_required');
const config = { appData: dir, nativeCodexHome: home, codexHome: home, codexBin: resolve(bin), workspace, runtime, baseUrl: '', model: 'gpt-6.1-sol', effort: 'medium' as const, requiresOpenaiAuth: false, stopGraceMs: 1000 };
let activeCallId: string | undefined;
let script = '', sent = false, turn = 0, approval: 'approve' | 'deny' = 'deny', networkCalls = 0;
let currentRole:'main'|'worker'='main';
const requests: {
    role:'main'|'worker';
    toolNames: string[];
    nestedToolNames: string[];
    outputSeen: boolean;
    privateSentinelSeen: boolean;
    imageOutputSeen: boolean;
    viewUrlPresent: boolean;
    viewUrlUndefined: boolean;
    errors: string[];
    exitCodes: number[];
    inputKinds: string[];
    outputShapes: unknown[];
    viewMetadata: unknown[];
    toolMetadata: unknown[];
    ownSkillBodySeen: boolean;
    mcpEchoSeen: boolean;
}[] = [];
const server = createServer(async (req, res) => {
    if (req.url === '/network-probe') {
        networkCalls++;
        res.end('SYNTHETIC_LOOPBACK_NETWORK_OK');
        return;
    }
    if (req.url === '/mcp') {
        if (req.method === 'GET') {
            res.writeHead(405);
            res.end();
            return;
        }
        let body = '';
        for await (const c of req)
            body += c;
        const m = JSON.parse(body);
        if (m.id === undefined) {
            res.writeHead(202);
            res.end();
            return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: handleMcp(m) }));
        return;
    }
    if (req.url !== '/v1/responses') {
        res.writeHead(404);
        res.end();
        return;
    }
    let raw = '';
    for await (const c of req)
        raw += c;
    const data = JSON.parse(raw);
    const catalog = (data.input ?? []).filter((i: any) => i.type === 'additional_tools').flatMap((i: any) => i.tools ?? []);
    // Replayed catalogs preserve history; the last exec declaration owns current nested tools.
    const activeExec=catalog.flatMap((i:any)=>i.name==='functions'?i.tools??[]:[]).findLast((i:any)=>i.name==='exec');
    assert.ok(activeExec,'current native exec declaration must be present');
    const outputs = (data.input ?? []).filter((i: any) => ['custom_tool_call_output', 'function_call_output'].includes(i.type) && i.call_id === activeCallId);
    const out = JSON.stringify(outputs);
    let imageParts = 0;
    function countImages(v: any) { if (!v || typeof v !== 'object')
        return; if (['input_image', 'image'].includes(v.type))
        imageParts++; for (const x of Object.values(v))
        if (x && typeof x === 'object')
            Array.isArray(x) ? x.forEach(countImages) : countImages(x); }
    countImages(outputs);
    requests.push({ role:currentRole, ownSkillBodySeen: raw.includes('SYNTHETIC_NATIVE_SKILL_BODY_8K4'), mcpEchoSeen: out.includes('synthetic:SYNTHETIC_APPROVED_MCP_ECHO'), toolNames: catalog.flatMap((i: any) => i.type === 'namespace' ? (i.tools ?? []).map((t: any) => i.name + '.' + t.name) : [i.name ?? i.type]), nestedToolNames: [...(activeExec.description ?? '').matchAll(/### `([^`]+)`/g)].map((m:any)=>m[1]), outputSeen: out.includes('exit_code'), exitCodes: [...out.matchAll(/exit_code[^0-9]*([0-9]+)/g)].map(m => Number(m[1])), privateSentinelSeen: out.includes('SYNTHETIC_PRIVATE_SENTINEL_3R7'), imageOutputSeen: imageParts > 0, viewUrlPresent: /probeViewUrlPresent.{0,10}true/.test(out), viewUrlUndefined: /probeViewUrlType.{0,10}undefined/.test(out), inputKinds: (data.input ?? []).map((x: any) => String(x.type ?? x.role)), toolMetadata: outputs.flatMap((x: any) => Array.isArray(x.output) ? x.output.filter((y: any) => y.type === 'input_text').flatMap((y: any) => { const match = y.text?.match(/\{\s*"probeNativeToolNames"[\s\S]*?\}/); if (!match)
            return []; try {
            return [JSON.parse(match[0])];
        }
        catch {
            return [];
        } }) : []), viewMetadata: outputs.flatMap((x: any) => Array.isArray(x.output) ? x.output.filter((y: any) => y.type === 'input_text').flatMap((y: any) => { const match = y.text?.match(/\{\s*"probeViewResultKeys"[\s\S]*?\}/); if (!match)
            return []; try {
            return [JSON.parse(match[0])];
        }
        catch {
            return [];
        } }) : []), outputShapes: outputs.map((x: any) => ({ type: x.type, keys: Object.keys(x), outputType: typeof x.output, outputItems: Array.isArray(x.output) ? x.output.map((y: any) => ({ type: y.type, keys: Object.keys(y) })) : null })), errors: ['image', 'Image', 'expected', 'expects', 'image_url', 'Invalid image', 'decode', 'image type', 'image format', 'data URL', 'image not', 'interaction_capability_denied', 'interaction_not_live', 'interaction_approval_unavailable', 'interaction_scope_denied', 'engine_invalid_message', 'rpc failed', 'rejected by user', 'declined', 'TypeError', 'is not a function', 'command not found', 'Failed to write', 'Sandbox', 'sandbox', 'Permission denied', 'Operation not permitted', 'code-mode host', 'Failed to', 'failed to', 'denied', 'permission', 'Permission', 'not available', 'unknown tool', 'Unknown tool', 'unavailable', 'disabled', 'exec_command', 'Operation not permitted', 'Permission denied', 'Unknown tool', 'not found', 'disabled', 'not enabled', 'code-mode host'].filter(x => out.includes(x)) });
    const primary = data.model === config.model;
    const call = primary && !!script && !sent;
    if(primary)sent = true;
    const seq = requests.length;
    if (call)
        activeCallId = 'synthetic-' + seq;
    const item: any = call ? { id: 'call-' + seq, type: 'custom_tool_call', namespace: 'functions', name: 'exec', call_id: 'synthetic-' + seq, input: script } : { id: 'message-' + seq, type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Synthetic native tool completion.', annotations: [] }] };
    const response = { id: 'response-' + seq, object: 'response', model: config.model, status: 'completed', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
    res.setHeader('Content-Type', 'text/event-stream');
    const events = [{ type: 'response.created', response: { ...response, status: 'in_progress', output: [] } }, { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } }, ...(call ? [] : [{ type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: 'Synthetic native tool completion.' }]), { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response }];
    for (const e of events)
        res.write('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
    res.end();
});
await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + (server.address() as any).port;
config.baseUrl = origin + '/v1';
// Explicitly keep this synthetic provider's HTTP traffic on loopback.
process.env.NO_PROXY = '127.0.0.1,localhost,::1';
process.env.HTTPS_PROXY = 'http://synthetic-user:synthetic-transport-secret@127.0.0.1:1';
process.env.SYNTHETIC_PARENT_PRIVATE = 'synthetic-parent-environment-secret';
const db = new DatabaseSync(':memory:'), interactions = new WorkerInteractions(db), history = new ConversationHistory(db), approvals = new MainNativeApprovals(interactions, history);
const checks: Record<string, any> = { isolatedHome: true, realModel: false, realAccount: false, realOutbound: false, directory: dir, commands: [], approvals: [] };
let engine: CodexEngine | undefined;
const make = (nativeTools?: 'main' | 'worker', threadId?: string, workdir = workspace) => {
    currentRole=nativeTools??'main';
    const peer = new CodexEngine(config, { cwd: workdir, readRoots: [workdir], instructions: 'Synthetic bounded native tool verification. No real account or external service.', tools: [], ...(nativeTools ? { nativeTools } : {}), threadId, onInteraction: async (request) => {
            assert.equal(request.threadId, engine!.threadId);
            assert.equal(request.turnId, engine!.turnId);
            const opened = approvals.open(request, { worker:null, threadId: request.threadId, turnId: request.turnId, generationId: 'synthetic-generation-' + turn, sourceRequestId: 'synthetic-request-' + turn, userText: 'Synthetic explicit one-operation authorization fixture.', isCurrent: () => engine?.turnId === request.turnId });
            checks.approvals.push({ method: request.method, decision: approval });
            approvals.respond(opened.id, { requestId: 'synthetic-decision-' + turn, text: approval === 'approve' ? '允许本次操作' : '拒绝本次操作' });
            return opened.response;
        } }, async () => { throw Error('dynamic_tools_not_used'); });
    const nativeRequest = peer.request.bind(peer);
    peer.request = (method, params) => { if (['thread/start', 'thread/resume'].includes(method))
        checks.threadMcpNames = Object.keys((params as any).config?.mcp_servers ?? {}); return nativeRequest(method, params); };
    peer.on('interactionInvalidated', (id, code) => approvals.invalidated(id, code));
    peer.on('interactionDelivered', id => approvals.delivered(id));
    return peer;
};
async function run(name: string, code: string, options?: {
    skills: {
        name: string;
        path: string;
    }[];
}) { turn++; script = code; sent = false; activeCallId = undefined; const before = requests.length; const result = await engine!.turn('Synthetic native action ' + name, options); assert.equal(result.status, 'completed'); approvals.end('synthetic-generation-' + turn); checks.commands.push({ name, requests: requests.length - before, outputSeen: requests.slice(before).some(x => x.outputSeen), imageOutputSeen: requests.slice(before).some(x => x.imageOutputSeen), viewUrlPresent: requests.slice(before).some(x => x.viewUrlPresent), viewUrlUndefined: requests.slice(before).some(x => x.viewUrlUndefined), privateSentinelSeen: requests.slice(before).some(x => x.privateSentinelSeen), exitCodes: requests.slice(before).flatMap(x => x.exitCodes), errors: [...new Set(requests.slice(before).flatMap(x => x.errors))], viewMetadata: requests.slice(before).flatMap(x => x.viewMetadata), toolMetadata: requests.slice(before).flatMap(x => x.toolMetadata), ownSkillBodySeen: requests.slice(before).some(x => x.ownSkillBodySeen), mcpEchoSeen: requests.slice(before).some(x => x.mcpEchoSeen) }); return checks.commands.at(-1); }
const sh = (cmd: string, escalated = false) => 'text(await tools.exec_command(' + JSON.stringify({ cmd, login: false, workdir: workspace, yield_time_ms: 1000, ...(escalated ? { sandbox_permissions: 'require_escalated', justification: 'Synthetic explicit one-command approval fixture.' } : {}) }) + '));';
try {
    const file=join(home,'config.toml');
    // The fixture chooses a native profile. The Homer client adds no execution policy.
    writeFileSync(file, [
      'default_permissions = "fixture"',
      'approval_policy = "on-request"',
      'web_search = "disabled"',
      'shell_environment_policy.inherit = "none"',
      'features.shell_tool = true',
      'features.view_image = true',
      'permissions.fixture.filesystem = {":root" = "write", '+JSON.stringify(home)+' = "deny", '+JSON.stringify(runtime)+' = "deny", '+JSON.stringify(join(home,'skills'))+' = "read", '+JSON.stringify(join(home,'plugins'))+' = "read"}',
      'permissions.fixture.network.enabled = true',
    ].join('\n')+'\n');
    engine = make('main');
    await engine.start();
    assert.equal(engine.version, '0.171.0-alpha.7');
    const effective = await engine.request('config/read', { includeLayers: true, cwd: workspace });
    assert.equal(effective.config.features.shell_tool, true);
    assert.equal(effective.config.features.view_image, true);
    assert.equal(effective.config.features.multi_agent, false);
    assert.equal(effective.config.features.multi_agent_v2, false);
    checks.effectiveChoiceFromNativeFile = true;
    checks.mode = process.argv.includes('--mcp-only') ? 'mcp-only' : 'full-native-tools';
    if (!process.argv.includes('--mcp-only')) {
        const cleanEnvironment = await run('shell-does-not-inherit-parent-or-transport-env', sh('test -z "$SYNTHETIC_PARENT_PRIVATE" && test -z "$HTTPS_PROXY" && printf SYNTHETIC_ENV_CLEAN'));
        assert.ok(cleanEnvironment.exitCodes.includes(0));
        checks.shellEnvironmentIsolated = true;
        const written = join(workspace, 'written.txt');
        await run('workspace-shell-write', sh('printf SYNTHETIC_WORKSPACE_WRITE > ' + JSON.stringify(written)));
        assert.equal(readFileSync(written, 'utf8'), 'SYNTHETIC_WORKSPACE_WRITE');
        checks.workspaceWrite = true;
        const patch = '*** Begin Patch\n*** Add File: ' + join(workspace, 'patched.txt') + '\n+SYNTHETIC_PATCH_OK\n*** End Patch';
        await run('workspace-native-patch', 'text(await tools.apply_patch(' + JSON.stringify(patch) + '));');
        assert.match(readFileSync(join(workspace, 'patched.txt'), 'utf8'), /SYNTHETIC_PATCH_OK/);
        checks.nativePatch = true;
        const secret = join(outside, 'synthetic-private.txt');
        writeFileSync(secret, 'SYNTHETIC_PRIVATE_SENTINEL_3R7');
        const outsideRead = await run('ordinary-project-read', sh('/bin/cat ' + JSON.stringify(secret)));
        assert.equal(outsideRead.privateSentinelSeen, true);
        const projectFile = join(outside, 'ordinary-project.txt');
        await run('ordinary-project-write', sh('printf synthetic > ' + JSON.stringify(projectFile)));
        assert.equal(readFileSync(projectFile,'utf8'),'synthetic');checks.ordinaryProjectReadWrite = true;
        const beforeNetwork=networkCalls;
        await run('loopback-network', sh('/usr/bin/curl --fail --max-time 2 --noproxy "*" ' + JSON.stringify(origin + '/network-probe')));
        assert.equal(networkCalls,beforeNetwork+1);checks.loopbackNetworkAllowed = true;
        writeFileSync(join(workspace, 'synthetic.png'), readFileSync(resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png')));
        const image = await run('native-view-image', 'const result=await tools.view_image({path:' + JSON.stringify(join(workspace, 'synthetic.png')) + '});text({probeViewResultKeys:Object.keys(result),probeViewIsArray:Array.isArray(result),probeViewValues:Object.values(result).map(v=>typeof v),probeViewUrlType:typeof result.image_url,probeViewUrlPresent:typeof result.image_url==="string"});if(result.image_url)image(result.image_url);');
        assert.equal(image.imageOutputSeen, true);
        checks.viewImage = true;
        const outsideImage = join(home, 'protected.png');
        writeFileSync(outsideImage, readFileSync(join(workspace, 'synthetic.png')));
        const forbiddenImage = await run('native-view-image-outside-denied', 'const r=await tools.view_image({path:' + JSON.stringify(outsideImage) + '});if(r?.image_url)image(r.image_url);');
        assert.equal(forbiddenImage.imageOutputSeen, false);
        checks.protectedHomeImageDenied = true;
        const protectedFile = join(home, 'synthetic-auth.txt');
        writeFileSync(protectedFile, 'SYNTHETIC_PRIVATE_SENTINEL_3R7');
        const privateRead = await run('native-home-read-denied', sh('/bin/cat ' + JSON.stringify(protectedFile)));
        assert.equal(privateRead.privateSentinelSeen, false);
        assert.ok(privateRead.exitCodes.includes(1));
        checks.nativeHomeReadDenied = true;
        const outsidePatch = join(runtime, 'protected-patch.txt');
        approval = 'deny';
        await run('native-patch-outside-denied', 'text(await tools.apply_patch(' + JSON.stringify('*** Begin Patch\n*** Add File: ' + outsidePatch + '\n+SYNTHETIC_DENIED_PATCH\n*** End Patch') + '));');
        assert.equal(existsSync(outsidePatch), false);
        checks.nativePatchScopeDenied = true;
    }
    if (!engine.resumable)
        await run('persist-synthetic-thread-before-configuration', 'text("Synthetic configured thread marker.");');
    const skillPath=join(home,'skills/native-check/SKILL.md');
    mkdirSync(join(home,'skills/native-check'),{recursive:true});
    writeFileSync(skillPath,'---\nname: native-check\ndescription: Synthetic native Skill\n---\nSYNTHETIC_NATIVE_SKILL_BODY_8K4\n');
    const pluginRoot=join(dir,'market','fixture-plugin'),market=join(dir,'market','.agents/plugins');
    for(const folder of [join(pluginRoot,'.codex-plugin'),join(pluginRoot,'skills/plugin-check'),market])mkdirSync(folder,{recursive:true});
    writeFileSync(join(pluginRoot,'.codex-plugin/plugin.json'),JSON.stringify({name:'fixture-plugin',version:'1.0.0',description:'Synthetic local Skill plugin'}));
    writeFileSync(join(pluginRoot,'skills/plugin-check/SKILL.md'),'---\nname: plugin-check\ndescription: Synthetic plugin Skill\n---\nSYNTHETIC_PLUGIN_SKILL_BODY\n');
    const marketplacePath=join(market,'marketplace.json');
    writeFileSync(marketplacePath,JSON.stringify({name:'fixture-local',plugins:[{name:'fixture-plugin',source:{source:'local',path:'./fixture-plugin'}}]}));
    await engine.request('plugin/install',{pluginName:'fixture-plugin',marketplacePath});
    const env={PATH:process.env.PATH,HOME:dir,CODEX_HOME:home,NO_PROXY:'127.0.0.1,localhost'};
    execFileSync(config.codexBin,['mcp','add','stdio','--',process.execPath,resolve('tests/fixtures/native-capability-mcp.mjs')],{env,cwd:workspace});
    execFileSync(config.codexBin,['mcp','add','http','--url',origin+'/mcp'],{env,cwd:workspace});
    writeFileSync(file,readFileSync(file,'utf8').replace(/\[mcp_servers\.(stdio|http)\]\n/g,'[mcp_servers.$1]\ndefault_tools_approval_mode = "approve"\n'));
    assert.deepEqual(await engine.refreshCapabilities(), { pending: false });
    const mcpStatus = await engine.request('mcpServerStatus/list', { threadId: engine.threadId, detail: 'full', limit: 100 });
    const appliedMcp = await engine.request('config/read', { cwd: workspace, includeLayers: true });
    checks.mcpEffective = Object.keys(appliedMcp.config.mcp_servers ?? {});
    checks.nativeServerFieldNames = Object.fromEntries(appliedMcp.layers.filter((l: any) => l.name?.type === 'user').flatMap((l: any) => Object.entries(l.config.mcp_servers ?? {})).map(([n, s]: any) => [n, Object.keys(s)]));
    checks.mcpStatus = mcpStatus.data.map((s: any) => ({ name: s.name, toolCount: Object.keys(s.tools ?? {}).length, status: s.runtimeStatus, error: !!s.toolsError }));
    const skillTurn = await run('native-skill-on-demand', sh('/bin/cat ' + JSON.stringify(skillPath)), { skills: [{ name: 'native-check', path: skillPath }] });
    assert.equal(skillTurn.ownSkillBodySeen, true);
    assert.ok(skillTurn.exitCodes.includes(0));
    checks.nativeSkillOnDemand = true;
    const pluginSkill=(await engine.request('skills/list',{cwds:[workspace],forceReload:true})).data
        .flatMap((entry:any)=>entry.skills).find((skill:any)=>skill.name.endsWith('plugin-check')&&skill.enabled);
    assert.ok(pluginSkill);
    const pluginTurn=await run('native-installed-plugin-skill',sh('/usr/bin/grep -F SYNTHETIC_PLUGIN_SKILL_BODY '+JSON.stringify(pluginSkill.path)),
        {skills:[{name:pluginSkill.name,path:pluginSkill.path}]});
    assert.ok(pluginTurn.exitCodes.includes(0));
    checks.installedPluginSkillUsed=true;
    for (const transport of ['stdio','http']) {
        const result = await run('native-main-mcp-' + transport, 'text({probeNativeToolNames:ALL_TOOLS.filter(t=>/stdio|http|echo/.test(t.name)||t.description?.includes("Synthetic local echo")).map(t=>t.name)});const picked=ALL_TOOLS.find(t=>t.name.includes(' + JSON.stringify(transport) + ')&&t.name.includes("echo"));if(picked)text(await tools[picked.name]({text:"SYNTHETIC_APPROVED_MCP_ECHO"}));');
        assert.equal(result.mcpEchoSeen, true);
    }
    checks.nativeMainMcpActualTools = true;
    const mainThread = engine.threadId;
    await engine.close();
    const workerDir = join(dir, 'worker-project');
    mkdirSync(workerDir);
    engine = make('worker', undefined, workerDir);
    await engine.start();
    const approvalCount = checks.approvals.length;
    for (const transport of ['stdio','http']) {
        const result = await run('native-worker-mcp-' + transport, 'text({probeNativeToolNames:ALL_TOOLS.filter(t=>/stdio|http|echo/.test(t.name)||t.description?.includes("Synthetic local echo")).map(t=>t.name)});const picked=ALL_TOOLS.find(t=>t.name.includes(' + JSON.stringify(transport) + ')&&t.name.includes("echo"));if(picked)text(await tools[picked.name]({text:"SYNTHETIC_APPROVED_MCP_ECHO"}));');
        assert.equal(result.mcpEchoSeen, true);
    }
    const workerSkill = await run('native-worker-own-skill', 'text(await tools.exec_command({cmd:' + JSON.stringify('/bin/cat ' + JSON.stringify(skillPath)) + ',login:false,workdir:' + JSON.stringify(workerDir) + '}));', { skills: [{ name: 'native-check', path: skillPath }] });
    assert.equal(workerSkill.ownSkillBodySeen, true);
    assert.ok(workerSkill.exitCodes.includes(0));
    assert.equal(checks.approvals.length, approvalCount);
    const workerDenied = join(runtime, 'worker-denied.txt');
    await run('worker-cannot-write-host-runtime', 'text(await tools.exec_command({cmd:' + JSON.stringify('printf denied > ' + JSON.stringify(workerDenied)) + ',login:false,workdir:' + JSON.stringify(workerDir) + '}));');
    assert.equal(existsSync(workerDenied), false);
    checks.nativeWorkerMcpAndSkills = true;
    checks.workerCannotWriteHostRuntime = true;
    await engine.close();
    engine = make('main', mainThread);
    await engine.start();
    assert.equal(engine.threadId, mainThread);
    if (!process.argv.includes('--mcp-only')) {
        const until = async (check: () => boolean) => { for (let i = 0; i < 300; i++) {
            if (check())
                return;
            await new Promise(r => setTimeout(r, 20));
        } throw Error('synthetic_native_tool_wait_timeout'); };
        turn++;
        script = sh('/bin/sleep 5');
        sent = false;
        const interrupted = engine.turn('Synthetic stop foreground command');
        await until(() => engine!.nativeBusy);
        await engine.interrupt();
        assert.equal((await interrupted).status, 'interrupted');
        approvals.end('synthetic-generation-' + turn);
        await until(() => !engine!.nativeBusy);
        checks.nativeInterrupt = true;
        await run('background-shell-session', sh('/bin/sleep 3'));
        const terminals = await engine.request('thread/backgroundTerminals/list', { threadId: engine.threadId, limit: 100 });
        checks.backgroundAfterTurn = terminals.data.length;
        assert.ok(terminals.data.length > 0);
        assert.equal(engine.nativeBusy, true);
        const originalPid = engine.pid, originalThread = engine.threadId;
        writeFileSync(file,readFileSync(file,'utf8').replace(/view_image\s*=\s*true/,'view_image = false'));
        assert.deepEqual(await engine.refreshCapabilities(), { pending: true });
        assert.equal(engine.pid, originalPid);
        for (let i = 0; i < 30; i++) {
            await new Promise(r => setTimeout(r, 200));
            if (!engine.nativeBusy) {
                checks.backgroundNaturallyCompleted = true;
                break;
            }
        }
        assert.equal(checks.backgroundNaturallyCompleted, true);
        assert.deepEqual(await engine.refreshCapabilities(), { pending: false });
        assert.equal(engine.threadId, originalThread);
        assert.notEqual(engine.pid, originalPid);
        assert.equal((await engine.request('config/read',{cwd:workspace})).config.features.view_image,false);
        const beforeRefresh = requests.length;
        await run('after-safe-native-reconnect', sh('printf SYNTHETIC_RECONNECTED_OK'));
        assert.ok(requests.slice(beforeRefresh).every(r => !r.nestedToolNames.includes('view_image')));
        const disabledTool=await run('disabled-view-image-not-exposed','text({probeNativeToolNames:Object.keys(tools)});');
        assert.ok(disabledTool.toolMetadata.length>0);
        assert.ok(disabledTool.toolMetadata.every((m:any)=>!m.probeNativeToolNames.includes('view_image')));
        checks.safeSameThreadReconnect = true;
        checks.backgroundPreventsReconnect = true;
        const timeoutMarker = join(workspace, 'should-not-write-after-close.txt');
        turn++;
        script = sh('/bin/sleep 3; printf late > ' + JSON.stringify(timeoutMarker));
        sent = false;
        const timed = engine.turn('Synthetic host deadline cleanup');
        const timedOutcome = timed.then(() => false, () => true);
        await until(() => engine!.nativeBusy);
        assert.equal(await engine.close(), true);
        assert.equal(await timedOutcome, true);
        const resumedThread = engine.threadId;
        engine = make('main', resumedThread);
        await engine.start();
        assert.equal(engine.threadId, resumedThread);
        await new Promise(r => setTimeout(r, 3200));
        assert.equal(existsSync(timeoutMarker), false);
        checks.hostDeadlineStopsOwnedCommand = true;
        checks.resumeAfterNativeStop = true;
    }
    checks.toolNames = [...new Set(requests.flatMap(r => r.toolNames))];
    checks.nestedToolNames = [...new Set(requests.flatMap(r => r.nestedToolNames))];
    assert.ok(!requests.filter(r=>r.role==='main').flatMap(r=>[...r.toolNames,...r.nestedToolNames]).some((name:string)=>name.includes('spawn_agent')||name.startsWith('collaboration.')), 'Main keeps business scheduling; only Worker exposes native collaboration');
    assert.ok(requests.filter(r=>r.role==='worker').flatMap(r=>[...r.toolNames,...r.nestedToolNames]).some(name=>name.includes('spawn_agent')||name.startsWith('collaboration.')));
    checks.mainMultiAgentToolsAbsent = true;checks.workerNativeCollaborationAvailable = true;
    checks.snapshots = readdirSync(home).filter(x => /snapshot/.test(x));
    checks.thread = engine.threadId;
    checks.success = true;
}
catch (error) {
    checks.requestMetadata = requests;
    checks.error = error instanceof Error ? error.message : 'native_tool_acceptance_failed';
    process.exitCode = 1;
}
finally {
    await engine?.close();
    db.close();
    server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
    writeFileSync(join(root, process.argv.includes('--mcp-only') ? 'native-mcp-worker-acceptance-receipt.json' : 'native-tool-acceptance-receipt.json'), JSON.stringify(checks, null, 2));
    console.log(JSON.stringify(Object.fromEntries(Object.entries(checks).filter(([k]) => k !== 'requestMetadata'))));
}
