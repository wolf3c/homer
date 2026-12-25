import { isDeepStrictEqual } from 'node:util';
import { WorkerInteractions, type InteractionInput, type InteractionResolution } from './worker-interactions.js';
import { ConversationHistory, conversationInput, type ConversationInput, type ConversationAcceptance } from './web-history.js';
import { nativeResponse, rejectionDecision, type InteractionDecision } from './worker-interaction-protocol.js';
import type { NativeRequest } from './worker-native-requests.js';
import type { WebApproval } from './web-contract.js';
export type MainApprovalScope = {
    threadId: string;
    turnId: string;
    generationId: string;
    sourceRequestId?: string;
    userText: string;
    isCurrent: () => boolean;
    historyThreadId?: string;
    worker: Required<Pick<InteractionInput, 'runId' | 'runEpoch' | 'taskVersion'>> | null;
};
const ownerPrefix = 'main-native:';
export const AUDIO_APPROVAL_METHOD='homer_audio_generation';
export const VIDEO_APPROVAL_METHOD='homer_video_generation';
export const LOCATION_APPROVAL_METHOD='homer_preview_location';
export const WINDOW_APPROVAL_METHOD='homer_desktop_window';
export function approvalDecision(item: Pick<InteractionInput, 'details'>, input: ConversationInput): InteractionDecision {
    if (input.questionAnswers) throw Error('interaction_response_kind');
    if (input.attachments?.length || input.quote || input.quotes || input.resourceReference || input.resourceReferences)
        throw Error('native_approval_explicit_decision_required');
    const canCancel = item.details.method === 'mcpServer/elicitation/request' && (item.details.params as any)?._meta?.codex_approval_kind === 'mcp_tool_call';
    if(item.details.method===LOCATION_APPROVAL_METHOD&&input.text==='记住此站点')
        return {action:'approve',reason:'用户明确授权该站点持续使用此定位权限。',rememberLocation:true};
    if (!['允许本次操作', '拒绝本次操作', ...(canCancel ? ['取消本次请求'] : [])].includes(input.text))
        throw Error('native_approval_explicit_decision_required');
    return { action: input.text === '允许本次操作' ? 'approve' : input.text === '取消本次请求' ? 'cancel' : 'deny', reason: '用户通过待答卡明确决定当前请求。', ...(input.text === '允许本次操作' && item.details.method === 'item/permissions/requestApproval' ? { permissions: (item.details.params as any).permissions } : {}) };
}
const hidden = '[已隐藏凭据]';
const opaqueCredentialFields = /^(?:(?:(?:request|response)[ _-]?)?headers?|env|environment[_-]?variables)(?:$|[.\[:])/i;
const sensitive = (key: string) => /password|passwd|secret|token|apikey|privatekey|authorization|cookie|credential|signature/.test(key.replace(/[^a-z0-9]/gi, '').toLowerCase());
const destination = /^(to|recipient|recipients|destination|target|channel|url)$/i;
function redactText(value: string) {
    // Header values may contain several credentials separated by spaces, commas or semicolons.
    return value.replace(/(\b(?:(?:proxy-)?authorization|(?:set-)?cookie)[ \t]*:[ \t]*)[^\r\n]+/gi, '$1' + hidden)
        .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]+/gi, hidden)
        .replace(/\b([\w-]*(?:password|passwd|secret|token|(?:api|private)[_-]?key|authorization|cookie|credential|signature)[\w-]*(?:\\?["'])?\s*[=:]\s*)(\\"(?:\\(?!")|[^\\])*?\\"|"(?:\\.|[^"\\])*"|'[^']*'|[^\s'";&,}\]]+)/gi,
            (_match, key, secret) => key + (secret.startsWith('\\"') ? '\\"'+hidden+'\\"' :
                secret.startsWith('"') || secret.startsWith("'") ? secret[0]+hidden+secret[0] : hidden))
        .replace(/https?:\/\/[^\s<>"']+/gi, raw => {
            try {
                const url = new URL(raw);
                const keys = [...url.searchParams.keys()].filter(sensitive);
                if (!url.username && !url.password && !keys.length) return raw;
                url.username = ''; url.password = '';
                for (const key of keys) url.searchParams.set(key, hidden);
                return url.toString();
            } catch { throw Error('native_approval_review_unavailable'); }
        });
}
function redactReview<T>(value: T, onHidden?: () => void, allowCredentialFields = false): T {
    return JSON.parse(JSON.stringify(value, (key, entry) => {
        if (sensitive(key) || opaqueCredentialFields.test(key)) {
            if (!allowCredentialFields || opaqueCredentialFields.test(key)) onHidden?.();
            return hidden;
        }
        if (typeof entry !== 'string') return entry;
        const redacted = redactText(entry);
        if (redacted !== entry) onHidden?.();
        return redacted;
    }));
}
// Display copy only. Raw native arguments remain in the process-owned callback.
function mcpDisplay(value: unknown, field = ''): string {
    const sensitive = (key: string) => /password|passwd|secret|token|apikey|authorization|cookie|credential|header|env|signature/.test(key.replace(/[^a-z0-9]/gi, '').toLowerCase());
    const clean = (key: string, item: unknown): unknown => {
        if (sensitive(key)) return '[已隐藏凭据]';
        if (typeof item !== 'string') return item;
        return item.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_=.~-]+/gi, '[已隐藏凭据]')
            .replace(/https?:\/\/[^\s<>"']+/gi, raw => {
                try {
                    const url = new URL(raw);
                    url.username = ''; url.password = '';
                    for (const key of [...url.searchParams.keys()]) if (sensitive(key)) url.searchParams.set(key, '[已隐藏凭据]');
                    return url.toString();
                } catch { throw Error('native_approval_review_unavailable'); }
            });
    };
    const cleaned = clean(field, value);
    return typeof cleaned === 'string' ? cleaned : JSON.stringify(cleaned, clean);
}
function filePermissions(permission: any): string[] {
    const fs = permission?.fileSystem;
    const paths: string[] = [];
    for (const [key, label] of [['read', '读取'], ['write', '写入']] as const) {
        if (Array.isArray(fs?.[key]))
            for (const path of fs[key]) if (typeof path === 'string') paths.push(label + '：' + path);
    }
    if (Array.isArray(fs?.entries)) for (const entry of fs.entries) {
        const path = entry?.path;
        if (!path) continue;
        const label = entry.access === 'read' ? '读取' : entry.access === 'write' ? '写入' : entry.access === 'deny' ? '禁止访问' : '未知访问规则';
        paths.push(label + '：' + (path.path ?? path.pattern ?? JSON.stringify(path.value) ?? '未提供路径'));
    }
    return paths;
}
function fileAccess(paths: string[]) {
    return ['读取', '写入'].filter(label => paths.some(path => path.startsWith(label + '：'))).join('、');
}
function validateNativeDecision(request: NativeRequest, decision: InteractionDecision) {
    nativeResponse(request, decision);
    if (decision.action === 'approve' && request.method === 'item/fileChange/requestApproval') {
        const changes = (request.details.operation as { changes?: unknown } | undefined)?.changes;
        if (!Array.isArray(changes) || !changes.length) throw Error('interaction_approval_unavailable');
    }
}
// The original request stays with the native callback. Only these fields belong
// in the Worker interaction record or a user-facing approval.
function workerReview(request: NativeRequest) {
    const p = request.details as any;
    let unavailable = false;
    const missing = () => { unavailable = true; };
    const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
    const reviewText = (value: string) => {
        const safe = redactText(value);
        if (safe !== value) missing();
        return safe;
    };
    const reason = text(p.reason) ? reviewText(p.reason) : undefined;
    const isMcp = request.method === 'mcpServer/elicitation/request';
    let params: Record<string, unknown>;
    switch (request.method) {
        case 'item/commandExecution/requestApproval': {
            const item = p.approvalId ? undefined : p.operation;
            const command = p.command ?? item?.command;
            const cwd = p.cwd ?? item?.cwd;
            const network = p.networkApprovalContext;
            // Pinned app-server sends no input bytes or target process for writeStdin.
            if (p.kind === 'writeStdin' ||
                (network ? !text(network.protocol) || !text(network.host) : !text(command) || !text(cwd)) ||
                (item &&
                    ((item.id != null && item.id !== request.itemId) || (item.type != null && item.type !== 'commandExecution') ||
                     (p.command != null && item.command != null && p.command !== item.command) ||
                     (p.cwd != null && item.cwd != null && p.cwd !== item.cwd)))) missing();
            params = {kind:p.kind ?? 'command', command, cwd, environmentId:p.environmentId, networkApprovalContext:network,
                additionalPermissions:p.additionalPermissions, availableDecisions:Array.isArray(p.availableDecisions) ? p.availableDecisions.filter((value: unknown) => value === 'accept' || value === 'decline' || value === 'cancel') : undefined};
            break;
        }
        case 'item/fileChange/requestApproval': {
            const item = p.operation;
            const changes = item?.changes;
            if ((item?.id != null && item.id !== request.itemId) || (item?.type != null && item.type !== 'fileChange') ||
                !Array.isArray(changes) || !changes.length || changes.some(change => {
                    const kind = change?.kind;
                    return !text(change?.path) || typeof change.diff !== 'string' ||
                        !['add','delete','update'].includes(kind?.type) ||
                        (kind.move_path != null && (kind.type !== 'update' || !text(kind.move_path))) ||
                        (kind.type === 'update' && !change.diff && !kind.move_path);
                })) missing();
            params = {cwd:p.cwd, grantRoot:p.grantRoot, availableDecisions:p.availableDecisions,
                operation:item && {id:item.id,type:item.type,status:item.status,changes}};
            break;
        }
        case 'item/permissions/requestApproval':
            params = {cwd:p.cwd, permissions:p.permissions};
            break;
        default: {
            const meta = p._meta;
            const ordinary = meta.codex_approval_kind === 'mcp_tool_call';
            const raw = meta.tool_params;
            const display = meta.tool_params_display;
            if (!text(p.serverName) || !text(ordinary ? meta.tool_name : meta.tool_title) ||
                (raw == null && !display?.length) ||
                (raw != null && display?.some((entry: any) => !sensitive(entry.name) &&
                    Object.hasOwn(raw, entry.name) && !isDeepStrictEqual(raw[entry.name], entry.value)))) missing();
            params = {serverName:p.serverName,_meta:{
                codex_approval_kind:meta.codex_approval_kind,tool_name:meta.tool_name,tool_title:meta.tool_title,
                connector_name:meta.connector_name,tool_params:raw,
                tool_params_display:raw == null ? display?.map((entry: any) => {
                    const opaque = opaqueCredentialFields.test(entry.name) || opaqueCredentialFields.test(entry.display_name);
                    if (opaque) missing();
                    return {name:entry.name, display_name:entry.display_name,
                        value:opaque || sensitive(entry.name+' '+entry.display_name) ? hidden : entry.value};
                }) : undefined,
            }};
            if (!ordinary && raw == null) missing();
            break;
        }
    }
    const safe = redactReview(params, missing, isMcp);
    const review = authorizationReview({...request,details:{...safe,reason,...(isMcp ? {message:reviewText(p.message)} : {})}}, true);
    if (unavailable) {
        review.approval.canApprove = false;
        review.approval.scope = p.kind === 'writeStdin'
            ? '当前原生请求未提供可核对的输入和目标进程，无法批准。'
            : '现有请求缺少完整、可核对的操作依据，当前入口无法批准。';
    }
    // Commands already have a complete, readable rendering. Keep the remaining
    // small decision metadata here and avoid persisting a second command.
    const {command: _command, ...metadata} = safe;
    return { ...review, params: request.method === 'item/commandExecution/requestApproval' ?
        {kind:metadata.kind,availableDecisions:metadata.availableDecisions,additionalPermissions:metadata.additionalPermissions} : safe };
}

export function projectAuthorization(details: Record<string, unknown>): WebApproval | undefined {
    const approval = details.approval as WebApproval | undefined;
    const params = details.params as any;
    if (!approval || !params) return approval;
    if (details.method === 'item/commandExecution/requestApproval' && params.additionalPermissions) {
        const lines = [approval.details, ...filePermissions(params.additionalPermissions)].filter(Boolean);
        return lines.length ? {...approval, details:lines.join('\n')} : approval;
    }
    if (approval.details) return approval;
    let lines: string[] = [];
    if (details.method === 'item/fileChange/requestApproval') lines = fileChanges(params.operation?.changes, true, true);
    else if (details.method === 'item/permissions/requestApproval') lines = filePermissions(params.permissions);
    else if (details.method === 'mcpServer/elicitation/request') {
        const meta = params._meta;
        if (meta?.tool_params != null) lines = ['操作参数：' + JSON.stringify(meta.tool_params, null, 2)];
        else if (meta?.tool_params_display?.length) lines = meta.tool_params_display.map((entry: any) =>
            entry.display_name + '：' + (typeof entry.value === 'string' ? entry.value : JSON.stringify(entry.value)));
    }
    return lines.length ? {...approval, details:lines.join('\n')} : approval;
}
function fileChanges(changes: unknown, includeDiff = true, describeKind = false): string[] {
    return Array.isArray(changes) ? changes.map(change =>
        (describeKind ? ({add:'新增',delete:'删除',update:'更新'} as Record<string,string>)[change?.kind?.type] ?? '文件' : '文件') + '：' + (change?.path ?? '未提供路径') + (change?.kind?.move_path ? ' → ' + change.kind.move_path : '') +
        (includeDiff && change?.diff ? '\n' + change.diff : '')) : [];
}
function authorizationReview(request: NativeRequest, worker = false) {
    const p = request.details as any;
    const approval: WebApproval = { title: '允许本次操作？', scope: '仅批准本次操作。' };
    const details: string[] = [], context: string[] = [];
    let legacy: string[];
    let unavailableScope: string | undefined;
    let explanation = typeof p.reason === 'string' && p.reason.trim() ? p.reason : undefined;
    approval.explanation = explanation;
    switch (request.method) {
        case 'mcpServer/elicitation/request': {
            const meta = p._meta;
            const tool = meta.tool_title || meta.tool_name;
            approval.title = meta.codex_approval_kind === 'tool_suggestion' ? '允许安装这个插件？' : '允许调用这个工具？';
            const message = worker ? p.message : mcpDisplay(p.message);
            if (!worker && explanation) explanation = mcpDisplay(explanation);
            approval.explanation = [message, explanation].filter(Boolean).join('\n');
            const service = '服务：' + mcpDisplay(p.serverName);
            const operation = tool && '工具：' + mcpDisplay(tool);
            const source = meta.connector_name && '来源：' + mcpDisplay(meta.connector_name);
            context.push(...[service, operation, source].filter(Boolean));
            legacy = [service, message, meta.tool_title && operation, source].filter(Boolean);
            if (worker) {
                legacy = [];
                approval.detailLabel = '查看操作参数';
                break;
            }
            const display = meta.tool_params_display;
            if (display?.length) for (const entry of display) {
                const field = mcpDisplay(entry.display_name) + '：' + mcpDisplay(entry.value, entry.name + ' ' + entry.display_name);
                details.push(field);
                if (destination.test(entry.name)) context.push(field);
            }
            else if (Object.hasOwn(meta, 'tool_params')) {
                details.push('操作参数：' + mcpDisplay(meta.tool_params));
                if (meta.tool_params && typeof meta.tool_params === 'object' && !Array.isArray(meta.tool_params))
                    for (const [key, value] of Object.entries(meta.tool_params))
                        if (destination.test(key)) context.push('目标（' + key + '）：' + mcpDisplay(value, key));
            }
            else context.push('原请求未提供参数。');
            legacy.push(...(details.length ? details : ['原请求未提供参数。']));
            approval.detailLabel = '查看操作参数';
            break;
        }
        case 'item/permissions/requestApproval': {
            const network = p.permissions?.network?.enabled === true;
            approval.title = '允许本轮使用额外权限？';
            details.push(...filePermissions(p.permissions));
            const files = details.length ? '允许文件' + fileAccess(details) + '。' : '';
            approval.scope = (network ? '允许网络访问，不限单一站点。' : '') + files + '权限在本轮结束时失效。';
            legacy = network ? ['请求当前回复轮次的网络访问。', ...details] : details;
            approval.detailLabel = '查看文件权限';
            break;
        }
        case 'item/commandExecution/requestApproval': {
            const network = p.networkApprovalContext;
            approval.title = network ? '允许这次网络访问？' : p.kind === 'writeStdin' ? '允许向正在运行的命令发送输入？' : '允许执行这条命令？';
            if (p.kind === 'writeStdin') unavailableScope = '当前原生请求未提供可核对的输入和目标进程，无法批准。';
            approval.scope = network ? '仅批准本次网络访问。' : p.kind === 'writeStdin' ? '仅批准本次输入。' : '仅批准当前命令。';
            if (network) context.push('网络目标：' + network.protocol + ' / ' + network.host);
            if (worker && p.environmentId) context.push('执行环境：' + p.environmentId);
            if (p.command) details.push(p.command);
            if (p.cwd) details.push('工作目录：' + p.cwd);
            legacy = [...details, ...context];
            approval.detailLabel = p.cwd ? '查看完整命令与工作目录' : '查看完整命令';
            const paths = filePermissions(p.additionalPermissions);
            if (paths.length) {
                const grants = paths.filter(path => path.startsWith('读取：') || path.startsWith('写入：'));
                if (grants.length)
                    approval.scope += '请求为当前命令增加文件' + fileAccess(grants) + '权限（' + grants.length + ' 项）。';
                if (!worker) details.push(...paths);
                approval.detailLabel = '查看命令与附加权限';
            }
            if (p.additionalPermissions?.network?.enabled === true) approval.scope += '请求为当前命令启用网络访问。';
            break;
        }
        case 'item/fileChange/requestApproval': {
            const changes = Array.isArray(p.operation?.changes) ? p.operation.changes : [];
            approval.title = '允许本次文件改动？';
            if (!worker) {
                context.push(...fileChanges(changes.slice(0,3), false));
                details.push(...fileChanges(changes));
            }
            if (worker ? changes.length > 0 : changes.length > 3) context.push('共 ' + changes.length + ' 项文件改动');
            if (p.grantRoot) {
                unavailableScope = '请求跨轮次的目录权限，当前入口无法批准。';
                if (worker) context.push('请求的目录：' + p.grantRoot);
                legacy = [...details, unavailableScope];
            } else {
                if (!changes.length) unavailableScope = '原请求未提供可核对的文件改动，当前入口无法批准。';
                legacy = details;
            }
            approval.detailLabel = '查看完整文件改动';
            break;
        }
        default: legacy = details;
    }
    try {
        validateNativeDecision(request, { action: 'approve', reason: '核对可批准的范围', permissions: p.permissions });
    } catch {
        approval.canApprove = false;
        approval.scope = unavailableScope ?? '当前入口无法批准此请求。';
    }
    if (context.length) approval.context = context.join('\n');
    if (details.length && !(worker && request.method === 'item/permissions/requestApproval')) approval.details = details.join('\n');
    else if (!worker) delete approval.detailLabel;
    const question = worker ? approval.title : ['确认本次操作：', ...legacy, explanation && '请求说明：' + explanation].filter(Boolean).join('\n');
    return { approval, question };
}
// Reuses the existing interaction/history owner. The legacy runId column holds
// a distinct main-generation owner key; no Task/Run or callback is reconstructed.
export class MainNativeApprovals {
    private callbacks = new Map<string | number, string>();
    private userDecisions = new Set<string>();
    constructor(private interactions: WorkerInteractions, private history: ConversationHistory) { }
    owns(id: string) { return this.interactions.inspect(id).runId.startsWith(ownerPrefix); }
    pending(generationId: string) { return this.interactions.hasPending(ownerPrefix + generationId); }
    hasDeliveredCancellation(generationId: string, turnId: string | undefined) {
        return this.interactions.list(ownerPrefix + generationId).some(item =>
            item.turnId === turnId && item.state === 'denied' && item.responseUserMessageId && item.deliveredAt !== null &&
            this.interactions.inspect(item.id).details.rejectCancelsTurn === true);
    }
    private openReview(requestId: string | number, kind: InteractionInput['kind'], details: InteractionInput['details'], question: string, reason: string, scope: MainApprovalScope, validate?: (decision: InteractionDecision) => void) {
        let ownerId: string | undefined;
        const opened = this.interactions.open({
            ...(scope.worker === null ? {runId:ownerPrefix + scope.generationId} : scope.worker), threadId:scope.threadId, turnId:scope.turnId, requestId, source:'native', kind,
            details:{...details,historyThreadId:scope.historyThreadId??scope.threadId,...(scope.worker?{review:question,reviewReason:reason}:{})},
            authority:{description:scope.userText.slice(0,24000)||'主对话本轮操作',sourceRequestId:scope.sourceRequestId,nativeApprovals:true}
        }, scope.isCurrent, decision => {
            if (!scope.worker && (!ownerId || !this.userDecisions.has(ownerId))) throw Error('main_native_user_decision_required');
            validate?.(decision);
        });
        ownerId = opened.id;
        if (!scope.worker || kind === 'authorization' && details.method === LOCATION_APPROVAL_METHOD) this.callbacks.set(requestId, opened.id);
        if (!scope.worker) {
            this.interactions.escalate(opened.id, question, reason);
        }
        return opened;
    }
    // A Homer capability operation is a host review, not a fabricated Codex RPC.
    // Codex still owns the actual installer/configuration after the user receipt.
    openOperation(review:{requestId:string;question:string;details:Record<string,unknown>;method?:string;reason?:string;preview?:string},scope:MainApprovalScope){
        if(!scope.isCurrent())throw Error('interaction_not_live');
        if(!review.question.trim()||review.question.length>4000||(review.preview?.length??0)>4000||JSON.stringify(review.details).length>64000)throw Error('capability_review_too_large');
        const reason = review.reason ?? '仅批准所示安装或配置；不批准额外登录、费用、外发、系统权限或自动重试。取消或本轮结束后失效。';
        const approval: WebApproval = { title: review.question, scope: reason, ...(review.preview!==undefined?{details:review.preview}:{}), ...(review.method===LOCATION_APPROVAL_METHOD?{rememberLocation:true,previewPageId:String(review.details.pageId??'') }:{}) };
        return this.openReview(review.requestId,'authorization',{method:review.method??'homer_capability_operation',operation:review.details,approval,...(scope.worker?{requiresUserDecision:true}:{})},review.question,reason,scope);
    }
    openElicitation(request: NativeRequest, scope: MainApprovalScope) {
        if (!request.elicitation || request.threadId !== scope.threadId || request.turnId !== scope.turnId || !scope.isCurrent())
            throw Error('interaction_not_live');
        const form = request.elicitation;
        const question = 'MCP 服务请求用户决定';
        const details = scope.worker ? {
            review:question, requiresUserDecision:true, mode:form.mode,
            purpose:form.mode==='url'?'MCP 服务请求用户确认打开外链。':'MCP 服务请求用户填写表单。',
            ...(form.mode==='url'?{host:form.host}:{}),
        } : {};
        const opened = this.interactions.open({
            ...(scope.worker === null ? {runId:ownerPrefix + scope.generationId} : scope.worker),
            threadId:scope.threadId, turnId:scope.turnId, requestId:request.requestId, source:'native', kind:'authorization',
            details:{method:request.method, standardElicitation:true, historyThreadId:scope.historyThreadId??scope.threadId,...details},
            authority:{description:scope.worker ? scope.userText.slice(0,24000)||question : question,sourceRequestId:scope.sourceRequestId,nativeApprovals:true}
        },scope.isCurrent,decision=>{nativeResponse(request,decision);},request.elicitation);
        if (!scope.worker) this.callbacks.set(request.requestId, opened.id);
        return opened;
    }
    open(request: NativeRequest, scope: MainApprovalScope): {
        id: string;
        response: Promise<InteractionResolution>;
    } {
        if (request.threadId !== scope.threadId || request.turnId !== scope.turnId || !scope.isCurrent())
            throw Error('interaction_not_live');
        const command = request.method === 'item/commandExecution/requestApproval';
        const plugin = request.method === 'mcpServer/elicitation/request' && (request.details._meta as any)?.codex_approval_kind === 'tool_suggestion';
        const ordinary = request.method === 'mcpServer/elicitation/request' && (request.details._meta as any)?.codex_approval_kind === 'mcp_tool_call';
        const worker = !!scope.worker && request.kind === 'authorization';
        if (!worker && !command && JSON.stringify(request.details).length > (ordinary ? 128 * 1024 : 3000))
            throw Error('native_approval_review_too_large');
        const questions = request.details.questions as {
            id: string;
            question: string;
            options?: {
                label: string;
            }[];
        }[] | undefined;
        const projected = worker ? workerReview(request) : undefined;
        const review = projected ?? (request.kind === 'authorization' ? authorizationReview(request) : undefined);
        const question = review?.question ?? (questions?.length === 1 ? questions[0]!.question + (questions[0]!.options?.length ? '\n可选：' + questions[0]!.options!.map(o => o.label).join('、') : '') : '请补充本轮所需的信息。');
        const rejectCancelsTurn = rejectionDecision(request.method, request.details.availableDecisions) === 'cancel';
        if (review && rejectCancelsTurn) review.approval.scope += '拒绝可能中断当前轮次。';
        if (!question.trim() || question.length > 4000) throw Error('native_approval_review_too_large');
        // The full command is already in the review, and the live callback holds its native request.
        const params = projected?.params ?? (command ? undefined : ordinary ? {
            mode: request.details.mode, serverName: mcpDisplay(request.details.serverName),
            message: mcpDisplay(request.details.message), requestedSchema: {type: 'object', properties: {}},
            _meta: {codex_approval_kind: 'mcp_tool_call'},
        } : request.details);
        const reason = request.kind==='question'?'答复交给荷马继续处理，不授予操作权限。':request.method === 'item/permissions/requestApproval' ? ((request.details.permissions as any)?.network?.enabled === true ? '网络许可覆盖当前回复轮次的网络访问，不限单一站点；本轮结束即失效。' : '文件许可仅当前回复轮次有效，本轮结束即失效。') : '仅授权当前请求；不授予永久权限或自动重试。';
        return this.openReview(request.requestId,request.kind,{method:request.method,params,...(rejectCancelsTurn?{rejectCancelsTurn}:{}),...(worker&&plugin?{requiresUserDecision:true}:{}),...(review ? {approval:review.approval} : {})},question,reason,scope,
            decision=>{
                if (decision.action === 'approve' && projected?.approval.canApprove === false) throw Error('interaction_approval_unavailable');
                validateNativeDecision(request,decision);
            });
    }
    respond(id: string, value: ConversationInput, acceptance?: ConversationAcceptance) {
        if (!this.owns(id))
            throw Error('interaction_scope_denied');
        const input = conversationInput({ ...value, interactionId: id });
        if (input.attachments?.length || input.quote || input.quotes)
            throw Error('native_approval_explicit_decision_required');
        const item = this.interactions.inspect(id);
        if (item.details.standardElicitation) throw Error('interaction_response_kind');
        let decision: InteractionDecision;
        if (item.kind === 'authorization') decision=approvalDecision(item,input);
        else {
            let answers;
            const questions = (item.details.params as any).questions;
            if(input.questionAnswers)answers=input.questionAnswers;
            else try {
                answers = JSON.parse(input.text);
            }
            catch {
                if (questions?.length !== 1)
                    throw Error('interaction_answer_scope');
                answers = { [questions[0].id]: [input.text] };
            }
            decision = { action: 'answer', reason: '用户通过待答卡补充本轮问题。', answers };
        }
        const context = { userMessageId: input.requestId, userText: input.text };
        this.userDecisions.add(id);
        try {
            const historyThreadId=typeof item.details.historyThreadId==='string'?item.details.historyThreadId:item.threadId;
            const receipt = this.history.accept(historyThreadId, input, {
                source: acceptance?.source ?? 'native_approval',
                persist: receipt => {
                    if (receipt.fresh) {
                        this.interactions.recordUserDecision(id, decision, input.requestId, input.text);
                        const videoReceipt=item.details.method===VIDEO_APPROVAL_METHOD&&decision.action==='approve'?(item.details.operation as {receipt:string}).receipt:undefined;
                        const audioReceipt=item.details.method===AUDIO_APPROVAL_METHOD&&decision.action==='approve'?(item.details.operation as {receipt:string}).receipt:undefined;
                        this.history.finish(receipt.replyId, audioReceipt?`已批准本次音频生成。核对编号 ${audioReceipt}`:videoReceipt?`已批准本次视频生成。取回编号 ${videoReceipt}`:item.kind === 'authorization' ? (decision.action === 'approve' ? '已批准本次操作，等待执行结果。' : decision.action === 'cancel' ? '已记录取消，等待原生处理。' : '已拒绝本次操作。') : '已提交本轮补充。', 'completed');
                    }
                    acceptance?.persist?.(receipt);
                },
            });
            // A retry may return the durable receipt, but never releases a callback.
            if (receipt.fresh) this.interactions.respond(id, decision, context);
            return receipt;
        }
        finally {
            this.userDecisions.delete(id);
        }
    }
    delivered(requestId: string | number, receivedByNativeOwner = false) { const id = this.callbacks.get(requestId); if (id)
        this.interactions.markDelivered(id, receivedByNativeOwner); }
    invalidated(requestId: string | number, code: string) { const id = this.callbacks.get(requestId); if (id) {
        this.interactions.expire(id, code);
        this.callbacks.delete(requestId);
    } }
    end(generationId: string, awaitingReceipt?: (requestId: string | number) => boolean) {
        const runId = ownerPrefix + generationId, retained = new Set<string>();
        for (const [key, id] of this.callbacks) {
            if (this.interactions.inspect(id).runId !== runId) continue;
            if (awaitingReceipt?.(key)) retained.add(id);
            else this.callbacks.delete(key);
        }
        this.interactions.cancelRun(runId, 'main_turn_ended', retained);
    }
}
