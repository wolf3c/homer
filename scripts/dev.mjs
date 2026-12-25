#!/usr/bin/env node
// Stable terminal owner: this process is deliberately never watched/restarted.
import { fork } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve, join } from "node:path";
import { existsSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { randomUUID, randomBytes } from "node:crypto";

import {verifyBuild} from "./trusted-build.mjs";
import {StateRefreshTimings} from "./state-refresh-timings.mjs";
import { IngressJournal } from "./dev-ingress.mjs";

const hasDocumentNotes=input=>(input?.resourceReferences??(input?.resourceReference?[input.resourceReference]:[]))
  .some(reference=>reference.kind==='text'&&reference.annotations?.some(note=>note.pdf||!reference.source.draftAttachment&&note.anchor?.representation==='office'));

export async function runDev({ root, configPath, json = false, webPort, mobileSignalOrigin = process.env.HOMER_MOBILE_SIGNAL_ORIGIN, mobileTurnAccount, pollMs = 300, debounceMs = 600, input = process.stdin, output = process.stdout, fixedBuild, desktop }) {
  if(desktop&&!fixedBuild)throw Error("desktop_fixed_build_required");
  const development=desktop?undefined:await import('./dev-build.mjs');
  const desktopAccessToken=desktop?randomBytes(32).toString('hex'):undefined;
  const managementAllowed=desktop?(await import(pathToFileURL(join(fixedBuild.directory,'dist/desktop-management.js')).href)).desktopManagementAllowed:()=>false;
  let current, candidate, child, phase = "building", stopped = false, eof = false;
  let building = false, lastHash, changedAt = 0, rejectedHash, checking = false;
  let expectedThread, handoffThread, timer, readyTimer, initial = true, upgradeProbe = false;
  let buildController;
  let performanceLog, performanceLoad, desktopFaultLog;
  const refreshTimings=webPort===undefined?undefined:new StateRefreshTimings(row=>performanceLog?.write(row));
  const stateTraceIds=new WeakMap();
  const cachedHistoryStates=new Map();
  let web, webHistoryProtocol=0, finishing = false, desktopStoppedConfirmed=false,desktopChatError,desktopHostStarted=false,desktopStartupError;
  let review, approvedSourceHash, acceptedSnapshot, pendingUi, drainingReads=false, updateStopId, updateStopWork=false, updateStopWithoutThread=false, updateStopped=false;
  let recoveryCode;
  let journal, unlockGateway, uiCurrent, observedHash, rejectedUiHash;
  const uiBuilds = new Map(), ingressSending = new Set(), ingressWaiters = new Map(), ownedBuilds = new Set();
  const webRequests = new Map(), transferHosts = new WeakMap();
  desktop?.bindBrowserReply?.(value=>{if(child?.connected&&!stopped)send(value);});
  const queue = [], inFlight = new Set();
  let doneResolve;
  const done = new Promise(r => { doneResolve = r; });
  const outputTimings=[];
  const markOutput=(phase,outputId)=>{try{if(typeof outputId!=='string'||!/^[-\w:.]{1,150}$/.test(outputId))return;outputTimings.push({phase,outputId,at:Date.now(),monotonicMs:performance.now()});if(outputTimings.length>128)outputTimings.splice(0,outputTimings.length-128);}catch{}};
  const write = (message,outputId) => new Promise((accept, reject) => {
    if (["main_start", "main_terminal", "tool_progress"].includes(message.type)) return accept();
    if (message.type === "delta" && !json) return accept();
    const measured=outputId&&['reply','delivery'].includes(message.type);
    if(measured)markOutput('output_write_start',outputId);
    output.write((json ? JSON.stringify(message) : `${message.type === "reply" ? "荷马" : message.type === "delivery" ? "交付" : "状态"}：${message.text}`) + "\n", e => {
      if(measured)markOutput(e?'output_write_failed':'output_write_end',outputId);
      e ? reject(e) : accept();
    });
  });
  const notice = text => write({ type: "progress", text });
  const send = message => {
    if (!child?.connected) return false;
    child.send(message, error => { if (error) void notice("dev_ipc_send_failed；已提交请求执行结果不确定，不自动重放。"); });
    return true;
  };
  let hostGeneration=0, pendingSample;
  const finishSample=(request,sample)=>{
    if(pendingSample!==request)return;
    pendingSample=undefined;
    refreshTimings?.event('node_window',{id:request.id,target:request.target,generation:request.generation,
      requestedMs:request.requestedMs,result:sample?'measured':'missing',...sample});
    desktop.onEvent?.({kind:'performance_sample_result',id:request.id,sample});
  };
  desktop?.bindPerformanceSample?.(({id,target,requestedMs})=>{
    if(stopped||!current||pendingSample||target==='host'&&!child?.connected){
      desktop.onEvent?.({kind:'performance_sample_result',id});
      return;
    }
    const request=pendingSample={id,target,requestedMs,owner:target==='host'?child:undefined,generation:target==='host'?hostGeneration:0};
    if(request.owner){
      try{request.owner.send({kind:'performance_sample',id,requestedMs},error=>{if(error)finishSample(request);});}
      catch{finishSample(request);}
    }else{
      void import(pathToFileURL(join(current.directory,'dist/node-diagnostic-window.js')).href)
        .then(({sampleNodeWindow})=>sampleNodeWindow(requestedMs)).then(sample=>finishSample(request,sample),()=>finishSample(request));
    }
  });
  const isWebMutation=item=>item.commit||!item.method.startsWith("history.")&&!["composer.skills","favorites.status","favorites.page","schedules.read","channel-state","taskOverview.progress", "taskOverview.list","taskOverview.detail", "taskOverview.summary", "taskOverview.origin","media.origin","media.read","media.file","media.transfer","media.transferClose","media.preview","preview.messageFile","preview.messageFileInfo","preview.readPreviewOriginal"].includes(item.method);
  const hasWebMutation=()=>[...webRequests.values()].some(isWebMutation);
  const expireWebRequest=(id,error)=>{
    const request=webRequests.get(id);
    if(!request)return;
    request.reject(Error(error));
    // The caller deadline does not settle a write in the host.
    if(!isWebMutation(request))webRequests.delete(id);
    prepareWhenDrained();
  };
  const readPreviewFile=async(method,input)=>{
    const {filename,mime,data,sourceLine,heading,sha256,attachment,hasOriginal}=await invokeWeb(method,input);
    return {filename,mime,bytes:Buffer.from(data,'base64'),sourceLine,heading,sha256,attachment,hasOriginal};
  };
  const prepareWhenDrained=()=>{
    if(drainingReads&&phase==='preparing'&&!webRequests.size){
      drainingReads=false;
      send({kind:'prepare',...(updateStopWork?{stopWork:true}:{}),...(updateStopWithoutThread?{withoutThread:true}:{})});
    }
  };
  const invokeWeb = async (method, request = {}, pinnedChild, refresh, paired, desktopHistory=false) => {
    const signal=paired?.signal;
    signal?.throwIfAborted();
    if(method.startsWith('history.')&&webHistoryProtocol!==3)throw Error('history_protocol_required');
    // Only unsent reads may wait across a handoff. Mutations retain their exact
    // live context and fail visibly instead of running later in a new version.
    if (method.startsWith("history.") || ["composer.skills","favorites.status","favorites.page","taskOverview.progress", "taskOverview.list", "taskOverview.detail", "taskOverview.summary", "taskOverview.origin", "media.origin", "media.preview"].includes(method)) {
      const deadline = Date.now() + 5000;
      while (phase !== "running" && !(desktop&&phase==='management'&&managementAllowed(method,request)) && !stopped && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    }
    return new Promise((accept, reject) => {
    const management=desktop&&phase==='management'&&managementAllowed(method,request);
    const cleanup=pinnedChild===child&&(method==='media.transferClose'||method==='media.transfer'&&request.input?.action==='close');
    if(pinnedChild&&pinnedChild!==child)return reject(Error('service_generation_changed'));
    if ((!management&&!cleanup&&phase !== "running") || !child?.connected || stopped) return reject(new Error("service_upgrading"));
    const id = refresh?.id??randomUUID();
    // QR poll allows 35s protocol wait plus dedicated Keychain write/read and
    // old-reference cleanup. This is a bounded management call, not main work.
    if(method==='media.upload'&&(!request||typeof request.data!=='string'||request.data.length>Math.ceil(8*1024*1024/3)*4))return reject(new Error('web_upload_size_limit'));
    const owner=child;
    const abort=()=>{if(owner.connected)owner.send({kind:'web_cancel',id},()=>{});};
    const detachAbort=()=>signal?.removeEventListener('abort',abort);
    const verifiesDocument=method==='submit.office'||method==='preview.pdf-annotation'||method==='media.selectLocal'&&!!request.pdf||(method==='main.control'||method==='queue.interrupt')&&hasDocumentNotes(request.input);
    const timeout = setTimeout(() => expireWebRequest(id,method==='history.state'
      ? child?.connected?'state_refresh_delayed':'service_disconnected'
      : 'web_receipt_unconfirmed'), method==='media.upload'?180000:verifiesDocument||signal?35000:5000);
    if(refresh)refreshTimings.sent(refresh);
    webRequests.set(id, { accept, reject, timeout, cleanup:detachAbort, method,refresh,commit:method==='media.transfer'&&request.input?.action==='finish' });
    signal?.addEventListener('abort',abort,{once:true});
    if (!send({ kind: "web", id, method, input: request,...(paired?{pairedDeviceId:paired.deviceId}:{}),...(desktopHistory?{desktopHistory:true}:{}) })) {
      detachAbort();clearTimeout(timeout); webRequests.delete(id); reject(new Error("web_receipt_unconfirmed"));prepareWhenDrained();
    }
    });
  };
  async function pairedTransfer(owner,input){
    if(input?.action==='receipt')return invokeWeb('media.transfer',{owner,input});
    const begins=input?.action==='download'||input?.action==='upload';
    if(begins&&phase==='running'&&child?.connected)transferHosts.set(owner,child);
    const source=transferHosts.get(owner);
    if(!source)throw Error('mobile_file_transfer_lost');
    return invokeWeb('media.transfer',{owner,input},source);
  }
  function closePairedTransfers(owner){
    const source=transferHosts.get(owner);
    if(!source)return;
    transferHosts.delete(owner);
    return invokeWeb('media.transferClose',owner,source);
  }
  desktop?.bindAccount?.((action,input)=>new Promise((accept,reject)=>{
    if(!['state','connect','cancel','models','usage','apply-models','member-models','apply-member-model','compact-main','channel-state','channel-manage'].includes(action)||!['running','management'].includes(phase)||!child?.connected||stopped)return reject(Error('desktop_account_unavailable'));
    const id=randomUUID(),timeout=setTimeout(()=>expireWebRequest(id,'desktop_account_unconfirmed'),action==='compact-main'||input?.custom?.probe?115000:15000);
    webRequests.set(id,{accept,reject,timeout,method:action==='channel-state'?'channel-state':'desktop_account'});
    if(!send({kind:'desktop_account',id,method:action,...(input===undefined?{}:{input})})){clearTimeout(timeout);webRequests.delete(id);reject(Error('desktop_account_unconfirmed'));}
  }));
  let lastWork;
  function publishWork(state){
    if(!desktop||state===lastWork)return;
    lastWork=state;
    desktop.onEvent?.({kind:'desktop_work',state});
  }
  desktop?.bindPower?.((action,input)=>{
    if(!['running','management'].includes(phase)||!child?.connected||stopped)return Promise.reject(Error('desktop_power_unavailable'));
    if(action==='ack'&&Number.isSafeInteger(input?.id)&&input.id>0){send({kind:'desktop_power_ack',id:input.id});return Promise.resolve();}
    if(action!=='resume'||input!==undefined&&(!input||typeof input!=='object'||Object.keys(input).length!==1||typeof input.afterSleep!=='boolean'))return Promise.reject(Error('desktop_power_forbidden'));
    if(input?.afterSleep!==false)lastWork=undefined;
    return new Promise((accept,reject)=>{
      const id=randomUUID(),timeout=setTimeout(()=>expireWebRequest(id,'power_recheck_unconfirmed'),15000);
      webRequests.set(id,{accept,reject,timeout,method:'desktop_power'});
      if(!send({kind:'desktop_power',id,method:'resume',...(input===undefined?{}:{input})})){clearTimeout(timeout);webRequests.delete(id);reject(Error('power_recheck_unconfirmed'));}
    });
  });
  // UI adoption keeps the same executor and transport. Read-only refreshes
  // cannot starve it; mutations must settle before adopting trusted assets.
  const canStopForUpdate=(withoutThread=false)=>!stopped&&(phase==='running'||withoutThread)&&!!journal&&!inFlight.size&&!hasWebMutation()&&!queue.length&&!journal.pending().length;
  const updateBusy=()=>{updateStopId=undefined;updateStopWork=false;updateStopWithoutThread=false;upgradeProbe=false;desktop?.onEvent?.({kind:'update-busy'});};
  desktop?.bindUpdateStop?.((stopWork=false)=>{
    if(updateStopId)return;
    const withoutThread=stopWork===true&&phase==='management'&&desktopChatError==='desktop_account_required'&&expectedThread===undefined;
    if(!canStopForUpdate(withoutThread)||upgradeProbe||!child?.connected){updateBusy();return;}
    updateStopId=randomUUID();updateStopWork=stopWork===true;updateStopWithoutThread=withoutThread;
    if(updateStopWork){phase='preparing';publish();drainingReads=true;prepareWhenDrained();return;}
    upgradeProbe=true;
    if(!send({kind:'probe',id:updateStopId}))updateBusy();
  });
  const acceptInput = input => {
    if (stopped || !journal) throw Error("service_not_ready");
    if(desktop&&phase!=="running")throw Error("desktop_chat_not_ready");
    const stored = journal.store(input);publish();
    if (phase !== "running") return stored;
    const receipt = new Promise((accept, reject) => {
      const waiter = {accept, reject};
      const entries = ingressWaiters.get(input.requestId) ?? new Set();
      entries.add(waiter); ingressWaiters.set(input.requestId, entries);
      waiter.timeout = setTimeout(() => { entries.delete(waiter); if (!entries.size) ingressWaiters.delete(input.requestId); accept(stored); }, 2000);
    });
    flush();
    return receipt;
  };
  const pruneBuilds = () => {
    const retained = new Set([current?.directory, candidate?.directory,pendingUi?.directory, ...[...uiBuilds.values()].map(build => build.directory)]);
    for (const directory of ownedBuilds) if (!retained.has(directory)) { rmSync(directory, {recursive:true, force:true}); ownedBuilds.delete(directory); }
  };
  const recoveryRequired = async code => {
    recoveryCode=['dev_trusted_build_changed','dev_lock_release_unconfirmed','dev_inflight_unsettled','dev_child_exit_unconfirmed'].includes(code)?code:undefined;
    phase = "recovery_required";
    await notice(`${code}；入口继续暂存普通消息，业务状态须核对后重启，不自动重放执行或未知外发。`);
    publish();
  };
  const publish = () => { void web?.publish(); };
  async function startWeb(build) {
    if (webPort === undefined || web) return;
    const { createWebServer } = await import(pathToFileURL(join(build.directory, "dist/web-server.js")).href);
    const createServer = mobileSignalOrigin ? (await import(pathToFileURL(join(build.directory, 'dist/mobile-gateway.js')).href)).createMobileGateway : createWebServer;
    await performanceLoad;
    const historyState=async(desktopHistory=false)=>{
      const trace=refreshTimings.start();
      try{
        if(desktop&&phase==='recovery_required'&&recoveryCode==='dev_child_exit_unconfirmed')throw Error('service_disconnected');
        if(phase==='running'||desktop&&phase==='management'){
          if(!child?.connected)throw Error('service_disconnected');
          const owner=child,value=await invokeWeb('history.state',{},undefined,trace,undefined,desktopHistory);
          if(owner!==child)throw Error('service_generation_changed');
          cachedHistoryStates.set(desktopHistory,value);
        }
        const cachedHistoryState=cachedHistoryStates.get(desktopHistory);
        if(!cachedHistoryState)throw Error('service_not_ready');
        const state={...cachedHistoryState,features:{...cachedHistoryState.features,pairedHtml:phase==='running'?cachedHistoryState.features?.pairedHtml:undefined,pairedFile:phase==='running'?cachedHistoryState.features?.pairedFile:undefined,pairedTransfer:phase==='running'?cachedHistoryState.features?.pairedTransfer:undefined},upgrade:{reviewRequired:!!review,phase,...(phase==='recovery_required'&&recoveryCode?{code:recoveryCode}:desktop&&desktopChatError?{code:desktopChatError}:{}),version:current?.version,uiVersion:uiCurrent?.uiHash,accepting:!!journal&&!stopped&&(!desktop||phase==='running')}};
        stateTraceIds.set(state,trace);
        refreshTimings.complete(trace);
        return state;
      }catch(error){refreshTimings.failure(trace,error.message);throw error;}
    };
    web = await createServer({ port: webPort,
      ...(desktop?{desktopAccessToken}:{}),
      ...(performanceLog?{diagnostics:{traceId:state=>stateTraceIds.get(state)?.id,priority:state=>stateTraceIds.get(state)?.historyBoundary===true,record:(event,fields)=>refreshTimings.event(event,fields)}}:{}),
      ...(mobileSignalOrigin?{signalOrigin:mobileSignalOrigin,turnAccount:mobileTurnAccount,databasePath:join(build.config.runtime,'homer.sqlite'),
        ...(desktop?{onPairing:id=>desktop.onEvent?.({kind:'desktop_notification',notice:{kind:'pairing',id,threadId:''}})}:{})} : {}),
      ...(development?{updateReview:{read:()=>review?{hash:review.hash,files:review.files}:null,approve:hash=>{
        if(!review||hash!==review.hash||development.sourceSnapshot(root,configPath).hash!==hash)throw Error('dev_update_review_stale');
        approvedSourceHash=hash;review=undefined;publish();return {approved:true};
      }}}:{}),
      getAssets: version => ({ uiDirectory: version ? uiBuilds.has(version) ? join(uiBuilds.get(version).directory, "dist/web") : undefined : join(uiCurrent.directory, "dist/web"), logoPath: join(current.directory, "assets/branding/odysseus-20261030/homer-odysseus-256.png") }),
      bridge: {mainControl:(input,paired)=>invokeWeb('main.control',input,undefined,undefined,paired),pairedTransfer,closePairedTransfers,readPairedFile:input=>invokeWeb('media.file',input),schedules:input=>invokeWeb('schedules.read',input),composerSkills:input=>invokeWeb('composer.skills',input),
        favorites:{status:input=>invokeWeb('favorites.status',input),page:(input,desktopHistory)=>invokeWeb('favorites.page',input,undefined,undefined,undefined,desktopHistory),set:input=>invokeWeb('favorites.set',input)},...(desktop?{
        savePdfReference:input=>invokeWeb('preview.pdf-annotation',input),
        openPreview:input=>invokeWeb('preview.open',input),
        messageFileInfo:(source,operation)=>invokeWeb(operation==='open'?'preview.openMessageFile':operation?'preview.revealMessageFile':'preview.messageFileInfo',source),
        readMessageFile:input=>readPreviewFile('preview.messageFile',input),
        readPreviewOriginal:input=>readPreviewFile('preview.readPreviewOriginal',input),
      }:{}),history:{state:historyState,page:(input,desktopHistory)=>invokeWeb('history.page',input,undefined,undefined,undefined,desktopHistory),process:input=>invokeWeb('history.process',input),resolve:input=>invokeWeb('history.resolve',input),queue:(after,readEpoch)=>invokeWeb('history.queue',{after,readEpoch}),dispatchQueue:input=>invokeWeb('history.dispatchQueue',input),interactions:(after,readEpoch,id)=>invokeWeb('history.interactions',{after,readEpoch,id}),receipts:async input=>{
        const value=await invokeWeb('history.receipts',input),transport=journal?.receipts(input.requestIds)??[];
        return {...value,statuses:value.statuses.map(item=>value.acceptedRequestIds.includes(item.requestId)?item:transport.find(row=>row.requestId===item.requestId)??item)};
      }},taskOverview:{archiveRequest:input=>invokeWeb("taskOverview.archiveRequest",input),archive:input=>invokeWeb("taskOverview.archive",input),progress:id=>invokeWeb("taskOverview.progress",{id}),summary:id=>invokeWeb("taskOverview.summary",{id}),origin:(id,messageId)=>invokeWeb("taskOverview.origin",{id,messageId}),list:page=>invokeWeb("taskOverview.list",page),detail:(id,query)=>invokeWeb("taskOverview.detail",{id,...query})},media:{read:input=>invokeWeb('media.read',input),origin:input=>invokeWeb('media.origin',input),reveal:input=>invokeWeb('media.reveal',input),upload:input=>invokeWeb('media.upload',input),previewDraft:input=>invokeWeb('media.preview',input),discard:input=>invokeWeb('media.discard',input),...(desktop?{selectLocal:input=>invokeWeb('media.selectLocal',input),checkDraft:input=>invokeWeb('media.checkDraft',input),useLocalAnnotationImage:input=>invokeWeb('media.useLocalAnnotationImage',input)}:{})}, submit: async (input,scope,paired) => {
        // Office validation must finish before reporting an accepted receipt.
        if(hasDocumentNotes(input))
          return invokeWeb('submit.office',{input,scope},undefined,undefined,paired);
        paired?.signal.throwIfAborted();
        if(scope){
          if(phase!=='running')throw Error('service_not_ready');
          const owner=child;
          await invokeWeb('history.receipts',{requestIds:[],...scope});
          if(owner!==child||phase!=='running')throw Error('service_generation_changed');
        }
        paired?.signal.throwIfAborted();
        return acceptInput(input);
      },
        queue:{edit:input=>invokeWeb('queue.edit',input),cancel:input=>invokeWeb('queue.cancel',input),move:input=>invokeWeb('queue.move',input),interrupt:(input,target,paired)=>invokeWeb('queue.interrupt',{input,target},undefined,undefined,paired)},
        respond: (id, input) => invokeWeb("respond", { ...input, id }),
      },
    });
    if(desktop)desktop.onEvent?.({kind:"url",url:web.url,desktopAccessToken});
    await notice(`本地界面已启动：${web.url}；直接打开此地址即可继续；Web 与本终端共用原主对话，关闭页面不会停止后台工作。`);
  }
  const flush = () => {
    if (phase !== "running" || stopped) return;
    while (queue.length) {
      const item = queue.shift();
      if (item.text === "/status") { inFlight.add(item.id); send({ kind: "line", ...item }); }
      else journal.store({ requestId: item.id, text: item.text });
    }
    for (const item of journal?.pending() ?? []) {
      if (ingressSending.has(item.id)) continue;
      ingressSending.add(item.id);
      if (!send({ kind: "ingress", id: item.id, input: item.input })) ingressSending.delete(item.id);
    }
    if (eof && webPort === undefined && !inFlight.size && !journal?.pending().length) { phase = "stopping"; send({ kind: "eof" }); }
  };
  const finish = () => {
    if (finishing) return;
    finishing = true;
    performanceLog?.close();
    clearInterval(timer); clearTimeout(readyTimer);

    for (const request of webRequests.values()) { clearTimeout(request.timeout); request.cleanup?.(); request.reject(new Error("web_receipt_unconfirmed")); }
    webRequests.clear();
    for (const entries of ingressWaiters.values()) for (const waiter of entries) { clearTimeout(waiter.timeout); waiter.reject(Error("web_receipt_unconfirmed")); }
    ingressWaiters.clear();
    journal?.close(); journal = undefined; unlockGateway?.(); unlockGateway = undefined;
    rl.close(); input.pause();
    process.off("SIGINT", signal); process.off("SIGTERM", signal);
    if (web) void web.close().finally(doneResolve); else doneResolve();
  };
  const signal = () => {
    if (stopped) return;
    stopped = true;
    if (journal) for (const item of queue.splice(0)) if (item.text !== "/status") journal.store({requestId: item.id, text: item.text});
    buildController?.abort();
    clearInterval(timer);
    if (child) { phase = "stopping";publish(); send({ kind: "stop" }); }
    else if (!building) finish();
  };
  const rl = createInterface({ input, terminal: false });
  rl.on("line", line => {
    const text = line.trim();
    if (!text || stopped) return;
    if(text==="/timings"){send({kind:"timings"});return;}
    if (text === "/quit") { signal(); return; }
    if (text.length > 16000) { void notice("invalid_message"); return; }
    const item = { id: randomUUID(), text };
    try {
      if (journal && text !== "/status") {journal.store({requestId: item.id, text});publish();} else queue.push(item);
      flush();
    } catch (error) { void notice(error.message); }
  });
  rl.on("close", () => { eof = true; flush(); });
  process.on("SIGINT", signal); process.on("SIGTERM", signal);
  function launch(build, rollback = false) {
    if (stopped) return finish();
    try{verifyBuild(build);}catch{
      if(desktop){desktopStartupError='dev_trusted_build_changed';process.exitCode=1;finish();}
      else void recoveryRequired("dev_trusted_build_changed");
      return;
    }
    if(refreshTimings&&!performanceLoad)performanceLoad=import(pathToFileURL(join(build.directory,'dist/diagnostic-log.js')).href)
      .then(({createPerformanceLog})=>{if(!finishing)performanceLog=createPerformanceLog(build.config.runtime,refreshTimings.session);}).catch(()=>{});
    phase = rollback ? "rollback" : "starting";web?.reset();
    handoffThread = undefined;
    const startedAt = Date.now();
    let hostCleanupConfirmed = null, hostStopSignal = null, fatalCode;
    const own = fork(join(build.directory, "dist/dev-host.js"), [], {
      cwd: desktop?build.config.appData:root, execPath: process.execPath, execArgv: ["--disable-warning=ExperimentalWarning"], stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    desktopHostStarted=true;desktop?.onHostSpawn?.();
    child = own;
    hostGeneration++;
    // Do not kill a timed-out startup: it may still own an engine lease/lock.
    readyTimer = setTimeout(() => void notice("dev_start_waiting；启动尚未确认，输入继续保留，未宣称升级生效。"), 20000);
    own.on("message", raw => {
      void receive(raw).catch(() => { if (desktop) process.exitCode = 1; void notice("cli_output_unconfirmed"); signal(); });
    });
    own.on("error", () => { void notice("dev_child_spawn_failed"); });
    own.on("disconnect", () => {
      if(pendingSample?.owner===own)finishSample(pendingSample);
      if(own!==child)return;
      publishWork('unknown');
      if(phase!=='running'&&phase!=='management')return;
      for(const [id,request] of webRequests)if(request.method==='history.state'){
        clearTimeout(request.timeout);expireWebRequest(id,'service_disconnected');
      }
      publish();
    });
    own.on("exit", (code, exitSignal) => {
      if(pendingSample?.owner===own)finishSample(pendingSample);
      if(own!==child)return;
      publishWork('unknown');
      desktopFaultLog?.writeDesktopFault(build.config.runtime, 'host-exit', {
        at: Date.now(), version: build.version, pid: own.pid ?? null, startedAt, phase,
        session: refreshTimings?.session, exitCode: code, signal: exitSignal,
        gatewayStopRequested: stopped || (phase === 'preparing' && !!updateStopId),
        hostCleanupConfirmed, hostStopSignal, fatalCode,
      });
      clearTimeout(readyTimer); child = undefined;
      // A confirmed idle handoff, like ordinary quit, keeps the account until the shell commits.
      if(!((stopped||updateStopId&&phase==='preparing')&&desktopStoppedConfirmed&&code===0&&!exitSignal))
        desktop?.onEvent?.({kind:'native-account-disconnected'});
      void exited(code, exitSignal);
    });
    own.send({ kind: "init", desktop:!!desktop, config: build.config, buildHash:build.hash,terminalDeltas:json,webUploadProtocol:webPort===undefined?0:1, diagnosticSession:refreshTimings?.session,thread: expectedThread });
    async function receive(m) {
      if(own!==child)return;
      if(m.kind==='performance_sample_result'){
        if(pendingSample?.owner===own&&pendingSample.id===m.id)finishSample(pendingSample,m.sample);
        return;
      }
      if(desktop&&m.kind==='desktop_notification'){desktop.onEvent?.(m);return;}
      if(desktop&&(m.kind==='power_state'||m.kind==='power_acquire')){desktop.onEvent?.({kind:m.kind,...(m.kind==='power_acquire'?{id:m.id}:{}),facts:m.facts});return;}
      if(desktop&&m.kind==='desktop_stopped'){
        desktopStoppedConfirmed=hostCleanupConfirmed=m.confirmed===true;
        hostStopSignal=m.signal==='SIGINT'||m.signal==='SIGTERM'?m.signal:null;
        return;
      }
      if(desktop&&m.kind==='management_ready'){
        if(m.stateInvalidationProtocol!==1)throw Error('state_invalidation_protocol_required');
        webHistoryProtocol=m.webHistoryProtocol??0;
        clearTimeout(readyTimer);current=build;phase='management';cachedHistoryStates.clear();
        await startWeb(build);publish();return;
      }
      if(desktop&&['account_usage_dirty','native-account-changed','native-account-disconnected','member-models-changed'].includes(m.kind)){desktop.onEvent?.({kind:m.kind});return;}
      if(desktop&&m.kind==='chat_unavailable'){desktopChatError=m.code;desktop.onEvent?.({kind:'chat_unavailable',code:m.code});publish();return;}
      if(m.kind==="state_invalidated"&&m.protocol===1){
        if(desktop&&own.connected)publishWork(m.work==='working'||m.work==='idle'?m.work:'unknown');
        publish();return;
      }
      if (m.kind === "ingress_result") {
        ingressSending.delete(m.id);
        if (!m.error) journal.acknowledge(m.id);
        else if (m.error !== "service_upgrading") { journal.reject(m.id, m.error); void notice(`输入未获业务接收：${m.id} ${m.error}；未自动改写或重放。`); }
        if (m.error !== "service_upgrading") {
          for (const waiter of ingressWaiters.get(m.id) ?? []) { clearTimeout(waiter.timeout); m.error ? waiter.reject(Error(m.error)) : waiter.accept(m.value); }
          ingressWaiters.delete(m.id);
        }
        flush(); publish();
      }
      else if (m.kind === "output") { await write(m.message,m.id); own.send({ kind: "written", id: m.id }); publish(); }
      else if(m.kind==="timings"){await notice(JSON.stringify(m.diagnostics?{...m.diagnostics,gatewayOutput:outputTimings.map(record=>({...record}))}:null));}
      else if(m.kind==="history_state_received"){refreshTimings?.hostReceived(m.id,m.hostReceivedMs);}
      else if(m.kind==="history_state_sent"){refreshTimings?.hostSend(m.id,m);}
      else if(m.kind==='diagnostic_batch'){performanceLog?.forward(m.data);}
      else if (m.kind === "web_result") {
        refreshTimings?.received(m.id,m);
        const request = webRequests.get(m.id);
        if(request?.refresh&&m.historyBoundary===true&&!m.error)request.refresh.historyBoundary=true;
        if (request) { clearTimeout(request.timeout); request.cleanup?.(); webRequests.delete(m.id); m.error ? request.reject(new Error(m.error)) : request.accept(m.value);prepareWhenDrained(); }
      }
      else if (m.kind === 'browser_request') { desktop?.onEvent?.(m); }
      else if (m.kind === "settled") { inFlight.delete(m.id); flush(); }
      else if (m.kind === "fatal") {
        fatalCode=desktopFaultLog?.safeDesktopFatalCode(m.code);
        if(desktop&&initial)desktopStartupError=m.code;
        await notice(`开发服务启动／运行失败：${m.code}；未自动重放请求。`);
      }
      else if (m.kind === "ready") {
        desktopChatError=undefined;
        webHistoryProtocol=m.webHistoryProtocol??0;
        clearTimeout(readyTimer);
        if(webPort!==undefined&&m.stateInvalidationProtocol!==1){await recoveryRequired("state_invalidation_protocol_required");return;}
        cachedHistoryStates.clear();web?.reset();
        if (expectedThread && m.thread !== expectedThread) { signal(); return; }
        journal.bindThread(m.thread);
        expectedThread = m.thread;
        current = build;
        if(build.snapshot)acceptedSnapshot=build.snapshot;
        if (!uiCurrent) { uiCurrent = build; uiBuilds.set(build.uiHash, build); }
        if (candidate?.hash === build.hash) candidate = undefined;
        initial = false;
        phase = "running";
        recoveryCode=undefined;
        pruneBuilds();
        await startWeb(build);
        publish();
        await notice(`Homer 开发版${rollback ? "已恢复旧版" : "已生效"} ${build.version}（${m.engine}，${m.model}，${m.effort ?? build.config.effort}）；${m.restoring ? "原主对话标识已核验" : "首次主对话"}。`);
        flush();
      } else if (m.kind === "upgrade_probe") {
        upgradeProbe = false;
        if(updateStopId&&m.id===updateStopId){
          if(m.safe&&canStopForUpdate()){phase='preparing';publish();drainingReads=true;prepareWhenDrained();}
          else updateBusy();
          return;
        }
        if(m.safe&&phase==='running'&&pendingUi?.hash===m.id&&!stopped&&!inFlight.size&&!hasWebMutation()&&!queue.length&&!journal.pending().length){
          verifyBuild(pendingUi);uiCurrent=pendingUi;uiBuilds.set(pendingUi.uiHash,pendingUi);acceptedSnapshot=pendingUi.snapshot;pendingUi=undefined;pruneBuilds();publish();await notice('界面构建检查通过，已审阅并在安全空闲生效；原执行版本与任务继续运行。');
        }else if (m.safe && phase === "running" && candidate?.hash === m.id && !stopped && !inFlight.size && !hasWebMutation() && !queue.length && !journal.pending().length) {
          phase = "preparing";publish();drainingReads=true;prepareWhenDrained();
        }
      } else if (m.kind === "busy") {
        phase=updateStopWithoutThread?'management':'running';
        if(updateStopId)updateBusy();
        publish();
        flush();
      } else if (m.kind === "handoff") handoffThread = m.thread;
    }
    async function exited(code, exitSignal) {
      for (const request of webRequests.values()) { clearTimeout(request.timeout); request.cleanup?.(); request.reject(Error(request.method==='history.state'?'service_disconnected':'web_receipt_unconfirmed')); }
      webRequests.clear();
      ingressSending.clear(); upgradeProbe = false;
      if (stopped || phase === "stopping") return finish();
      if(updateStopId){
        const threadConfirmed=updateStopWithoutThread
          ? expectedThread===undefined&&handoffThread===null
          : typeof handoffThread==='string'&&!!handoffThread&&handoffThread===expectedThread;
        if(phase==='preparing'&&threadConfirmed&&desktopStoppedConfirmed&&code===0&&!exitSignal&&!inFlight.size&&!existsSync(join(current.config.runtime,'cli.lock'))){
          updateStopped=true;stopped=true;return finish();
        }
        return recoveryRequired('dev_child_exit_unconfirmed');
      }
      if (phase === "preparing" && handoffThread && code === 0 && !exitSignal) {
        if (existsSync(join(current.config.runtime, "cli.lock"))) {
          await notice("dev_lock_release_unconfirmed；停止切换。");
          return recoveryRequired("dev_lock_release_unconfirmed");
        }
        expectedThread = handoffThread;
        if (inFlight.size) {
          return recoveryRequired("dev_inflight_unsettled");
        }
        return launch(candidate??current,!candidate);
      }
      if (phase === "starting" && current && !initial && !exitSignal && !existsSync(join(current.config.runtime, "cli.lock"))) {
        rejectedHash = build.hash; candidate = undefined;
        await notice("候选启动失败，正在恢复旧版；交接输入继续保留。");
        return launch(current, true);
      }
      await notice(`开发服务退出（${code ?? exitSignal}）；${inFlight.size ? "已提交请求结果不确定，不自动重放；" : ""}${queue.length ? `仍有 ${queue.length} 条未提交输入，请在重新启动后重新输入；` : ""}未创建替代主对话。`);
      if (web && journal) return recoveryRequired("dev_child_exit_unconfirmed");
      process.exitCode = 1;
      finish();
    }
  }
  async function tick() {
    if (stopped || checking) return;
    checking = true;
    try {
      const {sourceSnapshot,buildCandidate,buildUiCandidate,backendHash,uiHash,trustedHash,candidateGuard}=development;
      const snapshot = sourceSnapshot(root, configPath);
      if (snapshot.hash !== lastHash) { lastHash = snapshot.hash; changedAt = Date.now(); }
      if(current&&snapshot.hash!==current.hash&&snapshot.hash!==rejectedHash){
        candidateGuard(snapshot,current);
        if(trustedHash(snapshot)!==trustedHash(acceptedSnapshot)&&approvedSourceHash!==snapshot.hash){
          if(review?.hash!==snapshot.hash){
            const files=[];for(const path of new Set([...acceptedSnapshot.files.keys(),...snapshot.files.keys()])){
              const before=acceptedSnapshot.files.get(path),after=snapshot.files.get(path);if(before?.equals(after??Buffer.alloc(0)))continue;
              files.push({path,before:before?.toString('utf8')??null,after:after?.toString('utf8')??null});
            }
            review={hash:snapshot.hash,files};await notice('可信代码变化等待真实用户审阅：/settings/update；旧版继续可用。');publish();
          }
          flush();return;
        }
        if(review){review=undefined;publish();}
      }
      const reviewedBaseline=current?{...current,trustedHash:trustedHash(acceptedSnapshot),reviewedSourceHash:approvedSourceHash}:undefined;
      if (!building && current && backendHash(snapshot)===current.backendHash && uiHash(snapshot) !== uiCurrent?.uiHash && uiHash(snapshot) !== rejectedUiHash && snapshot.hash!==pendingUi?.hash && Date.now() - changedAt >= debounceMs) {
        building = true; buildController = new AbortController();
        try {
          if (uiBuilds.size >= 8 && !uiBuilds.has(uiHash(snapshot))) throw Error("dev_ui_retention_limit_restart_required");
          const nextUi = await buildUiCandidate(root, configPath, snapshot, reviewedBaseline, buildController.signal);
          if (stopped) { rmSync(nextUi.directory, {recursive:true, force:true}); return; }
          ownedBuilds.add(nextUi.directory);nextUi.snapshot=snapshot;pendingUi=nextUi;
          publish(); await notice(`界面 ${nextUi.uiHash.slice(0,12)} 构建检查通过，等待安全边界。`);
        } catch (error) {
          if (!stopped && error.message !== "dev_candidate_superseded") { rejectedUiHash = uiHash(snapshot); await notice(`界面候选未生效：${/^[a-z_]+$/.test(error.message) ? error.message : "dev_build_failed"}；当前界面继续可用。`); }
        } finally { building = false; buildController = undefined; }
      }
      if (!building && (phase === "running" || (!child && phase === "building")) && snapshot.hash !== observedHash && backendHash(snapshot) !== current?.backendHash && snapshot.hash !== candidate?.hash && snapshot.hash !== rejectedHash && Date.now() - changedAt >= debounceMs) {
        building = true;
        buildController = new AbortController();
        try {
          const next = await buildCandidate(root, configPath, snapshot, reviewedBaseline, buildController.signal);
          if (stopped) { rmSync(next.directory, {recursive:true, force:true}); return finish(); }
          ownedBuilds.add(next.directory);next.snapshot=snapshot;observedHash = snapshot.hash;
          if (!journal) {
            const { acquireLock } = await import(pathToFileURL(join(next.directory, "dist/processes.js")).href);
            const gatewayDir = join(next.config.runtime, "gateway"); mkdirSync(gatewayDir, {recursive:true, mode:0o700});
            unlockGateway = acquireLock(gatewayDir);
            try { journal = new IngressJournal(next.config.runtime, next.boundary); journal.bindContract(next.schema + ":" + next.toolsHash); expectedThread = journal.thread; } catch (error) { journal?.close(); journal = undefined; unlockGateway(); unlockGateway = undefined; throw error; }
          }
          if (current) { candidate = next; await notice(`候选 ${next.version} 构建检查通过，等待安全边界；忙碌任务继续运行。`); }
          else launch(next);
        } catch (error) {
          pruneBuilds();
          if (!stopped && error.message !== "dev_candidate_superseded") {
            rejectedHash = snapshot.hash;
            await notice(`候选未生效：${/^[a-z_]+$/.test(error.message) ? error.message : "dev_build_failed"}；${current ? "旧版继续运行。" : "修正后自动重试。"}`);
          }
        } finally { building = false; buildController = undefined; if (stopped && !child) finish(); }
      }
      flush();
      // Never activate a candidate superseded by another edit or partial write.
      if(pendingUi&&pendingUi.hash!==snapshot.hash){pendingUi=undefined;pruneBuilds();}
      if(pendingUi&&phase==="running"&&!upgradeProbe&&!inFlight.size&&!hasWebMutation()&&!queue.length&&!journal?.pending().length){upgradeProbe=true;send({kind:"probe",id:pendingUi.hash});}
      if (candidate && candidate.hash !== snapshot.hash) { candidate = undefined; pruneBuilds(); }
      if (candidate && phase === "running" && (!eof || webPort !== undefined) && !inFlight.size && !hasWebMutation() && !queue.length && !journal?.pending().length && Date.now() - changedAt >= debounceMs) {
        if (!upgradeProbe) { upgradeProbe = true; send({kind: "probe", id: candidate.hash}); }
      }
    } catch(error) {rejectedHash=lastHash;await notice(`${/^[a-z_]+$/.test(error.message)?error.message:"dev_source_read_failed"}；旧版保留，等待源码／配置恢复。`);}
    finally { checking = false; }
  }
  if (desktop) {
    // The desktop entry verifies its bundled build before starting the host.
    try {
      const { acquireLock } = await import(pathToFileURL(join(fixedBuild.directory, "dist/processes.js")).href);
      const gatewayDir = join(fixedBuild.config.runtime, "gateway"); mkdirSync(gatewayDir, {recursive:true, mode:0o700});
      unlockGateway = acquireLock(gatewayDir);
      journal = new IngressJournal(fixedBuild.config.runtime, fixedBuild.boundary, fixedBuild.previousBinding
        ? {previousBinding:fixedBuild.previousBinding,thread:fixedBuild.thread}
        : undefined);
      if (fixedBuild.config.pauseOldDesktopWork) journal.assertNoPending();
      journal.bindContract(fixedBuild.schema + ":" + fixedBuild.toolsHash);
      expectedThread = journal.thread;
      if (expectedThread && expectedThread !== fixedBuild.thread) throw Error("pinned_thread_mismatch");
      expectedThread = fixedBuild.thread;
      uiCurrent = fixedBuild;
      uiBuilds.set(fixedBuild.uiHash, fixedBuild);
      await notice("Homer 桌面运行时：保留原业务版本与消息队列；/quit 正常退出，不自动换版。");
      if(desktop)desktopFaultLog=await import(pathToFileURL(join(fixedBuild.directory,"dist/desktop-fault-log.js")).href).catch(()=>undefined);
      launch(fixedBuild);
    } catch (error) { desktopStartupError=error.message;process.exitCode = 1; await notice(error.message); finish(); }
  } else {
    await notice("Homer 开发启动器：可信代码须真实用户审阅，构建通过后在空闲边界换版；/quit 退出，EOF 等待交付。");
    timer = setInterval(() => void tick(), pollMs);
    await tick();
  }
  await done;
  if(desktop)return {stoppedConfirmed:desktopStoppedConfirmed,updateStopped,noHostStarted:!desktopHostStarted,...(desktopStartupError?{startupError:desktopStartupError}:{})};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const args = process.argv.slice(2), at = args.indexOf("--config"), portAt = args.indexOf("--port");
  const webPort = args.includes("--web") ? portAt >= 0 ? Number(args[portAt + 1]) : 4780 : undefined;
  const invalidArgs = args.some((arg, i) => (at >= 0 && i === at + 1) || (portAt >= 0 && i === portAt + 1) ? false : !["--config", "--json", "--help", "--web", "--port"].includes(arg)) || args.filter(a => a === "--config").length > 1 || args.filter(a => a === "--port").length > 1 || (portAt >= 0 && (!args.includes("--web") || !Number.isInteger(webPort) || webPort < 1 || webPort > 65535));
  if (args.includes("--help")) console.log("npm run dev -- --config <原配置> [--json] [--web --port 4780]\nnpm run web -- --config <原配置> [--port 4780]\n稳定终端、候选构建、安全空闲换版；依赖／数据库／主工具契约变化阻止自动切换。");
  else if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith("--"))) { console.error("missing_config"); process.exitCode = 1; }
  else if (invalidArgs) { console.error("dev_unsupported_argument"); process.exitCode = 1; }
  else if (!process.version.startsWith("v22.")) { console.error("Node 22 required"); process.exitCode = 1; }
  else {
    const configPath = at >= 0 ? resolve(args[at + 1]) : undefined;
    // Validate readability before attaching terminal listeners.
    if (configPath) readFileSync(configPath);
    await runDev({ root, configPath, json: args.includes("--json"), webPort });
  }
}
