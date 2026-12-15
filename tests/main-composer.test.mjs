import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {sourceQuoteBody} from '../ui/message-source-selection.ts';
import {openDesktopComposerDrafts} from '../ui/desktop-composer-drafts.ts';
import * as client from '../ui/conversation-client.ts';
import {CONVERSATION_VIEW,MAX_TASK_REFERENCES} from '../src/web-contract.ts';
import {previewIntentTooLong} from '../src/user-intent.ts';
import {messageQuoteText,previewQuoteText,hasMessageBody,sourceQuote,sourceMessageText} from '../src/message-quote.ts';
import {createAnnotationDraft} from '../ui/annotation-draft.ts';
import * as references from '../src/preview-reference.ts';
import {annotationValidationReferences,withoutDraftImage} from '../ui/annotation-draft.ts';
import {ContextOrder,contextKey} from '../ui/composer-context-order.ts';
import {createHomerAttachmentAdapter,attachmentAsset} from '../ui/homer-attachment-adapter.ts';
import {historyFixture} from './web-history-loading-fixture.ts';
import {MainInputs} from '../src/recursive-main-inputs.ts';
import {WebHistoryPages} from '../src/web-history-pages.ts';
import {Homer} from '../src/service.ts';
import {homerWebBridge} from '../src/web-homer.ts';
import {isVisibleConversationMessage} from '../ui/chat-date.ts';
import {recoveryFixture} from './main-history-recovery-fixture.ts';

// Execute the production component's handlers with deterministic hook storage.
// This deliberately does not simulate a browser, Lexical DOM, or a second composer.
const require=createRequire(import.meta.url);
function productionFunction(path,name,bindings){
  const source=ts.createSourceFile(String(path),readFileSync(path,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  const declaration=source.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
  assert.ok(declaration,`production ${name} exists`);
  const js=ts.transpileModule(declaration.getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
  return Function('require','exports',...Object.keys(bindings),js+`;return ${name};`)(require,{},...Object.values(bindings));
}
const appPath=process.env.HOMER_READER_SOURCE??new URL('../ui/homer-app.tsx',import.meta.url);
const ReferenceCard=productionFunction(new URL('../ui/reference-card.tsx',import.meta.url),'ReferenceCard',{XIcon:'svg'});
function nodes(tree){if(tree?.type===ReferenceCard)return nodes(ReferenceCard(tree.props));return !tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...nodes(tree.props?.children)];}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({text='draft',draft,queueEditor,request,queueRead,collections=2,capture=false,acceptCapture=async()=>true,staleAttachmentSnapshot=false,holdAttachmentPresentation=false,connected=true,running=true,upgrade={phase:'running'},pending=[],legacyPending,acceptedRequestIds=[],desktopDraft,legacyQuestions=new Map(),canWrite=()=>true,mobileView=false,pairedUploadReceipt=async()=>undefined,composerProps={},onSend,completeQuote=async value=>value.quote}={}){
  const state={threadId:'synthetic-composer',conversationView:CONVERSATION_VIEW,messages:[],acceptedRequestIds,isRunning:running,activeMessageId:running?'active':null,generation:running?{messageId:'active',generationId:'generation'}:null,work:[],interactions:[],features:{draftUpload:true,previewReferenceCollections:collections},upgrade};
  const cache=new Map(),calls=[],sends=[],hooks=[],effects=[],revoked=[];let cursor=0,dirty=false,tree,focuses=0,preview,startFeedback;
  if(draft)cache.set('homer-draft:'+state.threadId,draft);
  if(queueEditor)cache.set('homer-queue-editor:'+state.threadId,queueEditor);
  if(pending.length)cache.set('homer-unconfirmed:'+state.threadId,pending);
  if(legacyPending)cache.set('homer-pending:'+state.threadId,legacyPending);
  let previousAttachments,presentAttachments=!holdAttachmentPresentation;
  const hiddenAttachments=[];
  const listeners=new Set();
  const runtime={get text(){return text;},set text(value){text=value;for(const listener of listeners)listener();},quote:undefined,attachments:[]};const composer={setText(value){runtime.text=value;dirty=true;},setQuote(value){runtime.quote=value;dirty=true;},getState:()=>previousAttachments?{...runtime,attachments:previousAttachments}:runtime};
  const useState=initial=>{const i=cursor++;if(!hooks[i])hooks[i]={value:typeof initial==='function'?initial():initial};return [hooks[i].value,value=>{hooks[i].value=typeof value==='function'?value(hooks[i].value):value;dirty=true;}];};
  const useRef=initial=>{const i=cursor++;return hooks[i]??(hooks[i]={current:initial});};
  const useMemo=(factory,deps)=>{const i=cursor++,previous=hooks[i];if(!previous||deps.some((d,n)=>!Object.is(d,previous.deps[n])))hooks[i]={deps,value:factory()};return hooks[i].value;};
  const useEffect=(effect,deps)=>{const i=cursor++,previous=hooks[i];if(!previous||!deps||deps.some((d,n)=>!Object.is(d,previous.deps[n]))){hooks[i]={deps,cleanup:previous?.cleanup};effects.push(()=>{hooks[i].cleanup?.();hooks[i].cleanup=effect();});}};
  const storage={read:key=>structuredClone(cache.get(key)),write:(key,value)=>{if(!canWrite(key,value))return false;if(value===undefined)cache.delete(key);else cache.set(key,structuredClone(value));return true;}};
  const fetch=async(path,options)=>{calls.push({path,...options});return request?request(path,options):{ok:true,json:async()=>({})};};
  const post=async(path,value)=>{const response=await fetch(path,{method:'POST',body:JSON.stringify(value)});const data=await response.json();if(!response.ok)throw Error(data.error);return data;};
  let attachmentRead=()=>({threadId:state.threadId,requestId:'initial',enabled:true,attachments:runtime.attachments,notice:()=>{}});
  let captureScope,captureResult;
  const homerDesktopCapture=capture?{setReady:async scope=>{captureScope=scope;return true;},acceptDraft:acceptCapture,onResult:callback=>{captureResult=callback;return ()=>{captureResult=undefined;};},...capture}:undefined;
  const attachmentOwner=createHomerAttachmentAdapter(()=>attachmentRead(),fetch);
  composer.addAttachment=async file=>{const before=[...runtime.attachments];if(!(file instanceof File)){runtime.attachments.push(file);dirty=true;return;}for await(const value of attachmentOwner.add({file})){const at=runtime.attachments.findIndex(a=>a.id===value.id);if(at<0)runtime.attachments.push(value);else runtime.attachments[at]=value;dirty=true;}if(staleAttachmentSnapshot)previousAttachments=before;};
  composer.attachment=({id})=>({remove:async()=>{await attachmentOwner.remove(runtime.attachments.find(a=>a.id===id));runtime.attachments=runtime.attachments.filter(a=>a.id!==id);dirty=true;}});
  composer.clearAttachments=async()=>{const previous=runtime.attachments;runtime.attachments=[];dirty=true;await Promise.all(previous.map(a=>attachmentOwner.remove(a)));};
  const annotationDraft=createAnnotationDraft();annotationDraft.subscribe(()=>{dirty=true;});
  const ArtifactsContext={},BrowserPreviewContext={};const ComposerInputFocusContext={},inputRef={current:()=>{focuses++;}},useContext=context=>{if(context===ArtifactsContext)return {open(){}};if(context===BrowserPreviewContext)return {openLink:()=>false,openReference(){}};assert.equal(context,ComposerInputFocusContext);return inputRef;};
  const useComposerInputFocus=productionFunction(new URL('../ui/homer-composer-input.tsx',import.meta.url),'useComposerInputFocus',{useContext,ComposerInputFocusContext,useCallback:(callback,deps)=>useMemo(()=>callback,deps)});
  const MainComposer=productionFunction(appPath,'MainComposer',{ListTodoIcon:'task-icon',LoaderCircle:'spinner',Play:'play',sourceQuoteBody,withoutDraftImage,taskDraftKey:productionFunction(appPath,'taskDraftKey',{}),rejectedFileSource:productionFunction(appPath,'rejectedFileSource',{}),flushSync:callback=>callback(),...client,...references,CONVERSATION_VIEW,MAX_TASK_REFERENCES,ReferenceCard,DraftStorageNotice:'draft-storage-notice',ScheduleChip:'schedule-chip',ScreenshotDialog:'screenshot-dialog',mobileView,pairedBridgeReady:()=>true,pairedUploadReceipt,PAIRED_UPLOAD_BYTES:50*1024*1024,ContextOrder,contextKey,previewIntentTooLong,annotationValidationReferences,Popover:{Root:'popover',Portal:'portal',Positioner:'positioner',Popup:'popup'},AnnotationCommentForm:'quote-form',QuoteBlock:{Root:'quote-block',Text:'quote-text'},completeSourceQuote:completeQuote,locateSourceQuote:async()=>undefined,AnnotationChips:'annotation-chips',MessageCirclePlus:'quote-icon',QueueDraftRecovery:'legacy-panel',MessageQuotes:'message-quotes',ResourceReferenceBlock:'resource-reference',useAnnotationDraft:owner=>owner.read(),ArtifactsContext,BrowserPreviewContext,useState,useRef,useEffect,useLayoutEffect:useEffect,useMemo,useCallback:(callback,deps)=>useMemo(()=>callback,deps),useContext,interactionDraft:productionFunction(appPath,'interactionDraft',{storage,localStorage:{getItem:key=>legacyQuestions.get(key)??null,removeItem:key=>legacyQuestions.delete(key),setItem:(key,value)=>legacyQuestions.set(key,value)}}),ComposerInputFocusContext,useComposerInputFocus,useAui:()=>({composer:()=>composer}),useAuiState:selector=>selector({composer:presentAttachments?runtime:{...runtime,attachments:hiddenAttachments}}),attachmentAsset,HomerAttachmentByIndex:'attachment',ComposerSkillPicker:'skill-picker',SkillDraftSources:{Provider:'skill-draft-sources'},ComposerPrimitive:{Root:'form',TriggerPopoverRoot:'trigger-popover-root'},ComposerQuotePreview:{Root:'quote-root',Icon:'quote-icon',Text:'quote-text',Dismiss:'quote-dismiss'},requestAnimationFrame:fn=>fn(),cancelAnimationFrame:()=>{},Node:class {static [Symbol.hasInstance](node){return !!node&&typeof node==='object';}},document:{querySelector:()=>null},CSS:{escape:value=>value},HomerComposerInput:'editor',Square:'square',ComposerIcon:()=>null,storage,fetch,post,window:{homerDesktopCapture,addEventListener(){},removeEventListener(){}},URL:{createObjectURL:()=> 'blob:synthetic',revokeObjectURL:url=>revoked.push(url)}});
  const composerRuntime={...composer,subscribe:listener=>{listeners.add(listener);return ()=>listeners.delete(listener);},getState:()=>runtime,getAttachmentByIndex:index=>composer.attachment({id:runtime.attachments[index].id})};
  const props={state,connected,desktopDraft,annotationDraft,bindPreview(value){preview=value;},bindFeedback(value){startFeedback=value;},interactionsVerified:true,onAnswerTarget:item=>{props.answerTarget=item;dirty=true;},attachmentOwner,composerRuntime,bindAttachments:read=>{attachmentRead=read;},onSend:async(...args)=>{sends.push(args);return onSend?.(...args);},...composerProps};
  const queueEvents=new EventTarget();
  const queueModule={};
  if(queueRead){
   const js=ts.transpileModule(readFileSync(new URL('../ui/homer-message-queue.tsx',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
   const modules={'react':{useState,useRef,useEffect,useLayoutEffect:useEffect,useId:()=>useRef('queue-id').current},'lucide-react':{ChevronRightIcon:'chevron'},'@dnd-kit/react':{DragDropProvider:'queue-provider'},'@dnd-kit/react/sortable':{isSortable:()=>false},'@dnd-kit/abstract/modifiers':{RestrictToVerticalAxis:{}},'./vendor/assistant-ui/message-queue':{MessageQueue:'queue-rows'},'./queue-operations':{queuePost:queueRead},'./chat-date':{isVisibleConversationMessage},'./homer-message-queue.css':{}};
   Function('require','exports','window',js)(id=>id in modules?modules[id]:require(id),queueModule,queueEvents);
  }
  const Queue=queueModule.HomerMessageQueue;
  function render(){previousAttachments=undefined;let count=0;do{assert.ok(count++<15,'hook effects settle');dirty=false;cursor=0;tree=MainComposer(props);if(Queue)tree=[tree,Queue({state,connected:props.connected,operations:{locked:false,run:()=>assert.fail('display cannot write queue data')}})];while(effects.length)effects.shift()();}while(dirty);return tree;}
  const find=predicate=>{render();const result=nodes(tree).find(predicate);assert.ok(result,'expected production control');return result;};
  const button=label=>find(node=>node.type==='button'&&(node.props['aria-label']===label||node.props.children===label));
  const editor=()=>find(node=>node.type==='editor');
  const form=()=>find(node=>node.type==='form');
  render();return {state,props,runtime,cache,calls,sends,revoked,annotationDraft,capture(result){assert.ok(captureScope);captureResult(captureScope,result);render();},refreshQueue:()=>queueEvents.dispatchEvent(new Event('homer-queue-updated')),preview:()=>preview,startFeedback:close=>startFeedback?.(close),remove:name=>composer.attachment({id:runtime.attachments.find(a=>a.name===name).id}).remove(),render,find,has:predicate=>nodes(tree).some(predicate),button,editor,form,showAttachments(){presentAttachments=true;render();},get captureReady(){return !!captureScope;},get focuses(){return focuses;},close(){for(const hook of hooks)hook?.cleanup?.();}};
}
function submit(f){f.form().props.onSubmit({preventDefault(){}});f.render();}
const asset={assetId:'asset-synthetic',revision:1,filename:'image.png',size:24,state:'ready',kind:'image'};

const screenshotAsset={...asset,assetId:'asset-00000000-0000-4000-8000-000000000004',filename:'窗口截图.png',mime:'image/png'};
const screenshotResult={kind:'image',width:10,height:10,png:new Uint8Array([1,2,3])};
const screenshotNote={id:'area',region:{x:1,y:1,width:5,height:5},comment:'解释错误'};
const ok=value=>({ok:true,json:async()=>value});
const captureHandoff=(action='send')=>({...screenshotResult,draft:{id:'floating-capture',action,annotations:[screenshotNote]}});


function draftDisk(initial, beforeWrite=async()=>true){
 const records=new Map(Object.entries(initial)),writes=[];
 const bridge={read:async()=>structuredClone(Object.fromEntries(records)),write:async(_thread,changes)=>{
   writes.push(structuredClone(changes));
   // Apply immediately as the main process does. The gate controls only the reply.
   const result=beforeWrite(changes);
   if(result===false)return false;
   for(const [key,value] of changes)if(value===null)records.delete(key);else records.set(key,structuredClone(value));
   return result;
 }};
 return {records,writes,open:()=>openDesktopComposerDrafts(bridge,'synthetic-composer')};
}

for(const error of [undefined,'quote_source_mismatch','web_request_failed'])test('desktop send retains an atomic restart copy until the receipt: '+error,async t=>{
 const gate=deferred(),body='  原稿\n第二行  ',requestId='original';
 const disk=draftDisk({main:{text:body,requestId}},changes=>changes.some(([key,value])=>key==='pending'&&value)?gate.promise:true);
 const f=fixture({desktopDraft:await disk.open(),onSend:()=>{if(error)throw Error(error);}});
 t.after(()=>f.close());
 await tick();f.render();assert.equal(f.runtime.text,body);assert.equal(f.sends.length,0);
 submit(f);
 assert.equal(f.runtime.text,body);assert.equal(f.editor().props.disabled,true);assert.equal(f.sends.length,0);
 assert.equal(disk.records.has('main'),false);
 assert.equal(disk.records.get('pending')[0].draft.snapshot.text,body);
 assert.equal(disk.records.get('pending')[0].input.requestId,requestId);
 const reopened=fixture({desktopDraft:await disk.open(),request:async()=>ok({acceptedRequestIds:[]})});t.after(()=>reopened.close());
 reopened.state.history={page:{revision:1}};await tick();reopened.render();
 assert.equal(reopened.sends.length,0);
 assert.deepEqual(JSON.parse(reopened.calls.find(call=>call.path==='/api/history/receipts').body),{threadId:'synthetic-composer',requestIds:[requestId]});
 reopened.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息');
 gate.resolve(true);await tick();f.render();await tick();f.render();
 assert.equal(f.sends.length,1);
 assert.equal(f.runtime.text,error==='quote_source_mismatch'?body:'');
 if(error==='quote_source_mismatch'){assert.equal(disk.records.get('main').text,body);assert.equal(disk.records.has('pending'),false);}
});

test('desktop clear and newer saves survive an older IPC response',async t=>{
 const late=deferred(),disk=draftDisk({},changes=>changes.some(([key,value])=>key==='main'&&value?.text==='old')?late.promise:true);
 const store=await disk.open(),f=fixture({desktopDraft:store,text:''});t.after(()=>f.close());
 assert.deepEqual(disk.writes,[]);
 f.runtime.text='old';f.render();f.runtime.text='newer';f.render();f.runtime.text='';f.render();
 await tick();late.resolve(false);await tick();
 assert.equal(disk.records.has('main'),false);
 assert.equal(store.issue('main'),undefined);
});

for(const newer of [false,true])test('desktop submission write failure preserves original and newer text: '+newer,async t=>{
 const body=' original \n ',disk=draftDisk({main:{text:body,requestId:'original'}},changes=>!changes.some(([key,value])=>key==='pending'&&value));
 const f=fixture({desktopDraft:await disk.open()});t.after(()=>f.close());
 await tick();f.render();submit(f);
 if(newer){f.runtime.text='newer';f.render();}
 await tick();f.render();
 assert.equal(f.sends.length,0);
 assert.equal(f.runtime.text,newer?'newer':body);
 assert.equal(disk.records.has('pending'),false);
 assert.equal(disk.records.get('main').text,newer?'newer':body);
});

for(const resume of [false,true])test('desktop save failure leaves the original editable and needs another user submit: '+resume,async t=>{
 let writable=false;
 const original='original',disk=draftDisk({main:{text:'first draft',requestId:original}},changes=>
   writable||!changes.some(([key,value])=>key==='pending'&&value));
 const f=fixture({desktopDraft:await disk.open(),onSend:()=>{assert.equal(disk.records.get('pending')[0].input.requestId,original);}});t.after(()=>f.close());
 if(resume){f.state.mainPause={phase:'paused',id:'pause'};f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();}
 submit(f);await tick();f.render();
 assert.equal(f.sends.length,0);assert.equal(disk.records.has('pending'),false);
 assert.equal(f.runtime.text,'first draft');
 writable=true;f.render();await tick();assert.equal(f.sends.length,0);
 submit(f);await tick();f.render();
 assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].requestId,original);
 assert.equal(f.sends[0][4]?.pauseId,resume?'pause':undefined);
});

test('desktop task unlocks only after saving, then late receipt leaves the new draft intact',async t=>{
 const id='initial-task-draft',text='  task\n original  ',gate=deferred(),receipt=deferred();
 const quote={messageId:'original-message',text:'quote',annotation:'note',draftId:'quote-id'};
 const snapshot={text,requestId:id,quotes:[quote],contextOrder:[contextKey('quote',quote.draftId)]};
 const target={taskId:'a',version:2,title:'A'};
 const disk=draftDisk({'task:a':snapshot},changes=>changes.some(([key,value])=>key==='pending'&&value)?gate.promise:true);
 const store=await disk.open();let owner;
 const task=fixture({desktopDraft:store,composerProps:{boundTask:target,submitScoped:(...args)=>owner(...args)}});t.after(()=>task.close());
 task.state.features.taskReference=2;
 const main=fixture({desktopDraft:store,onSend:()=>new Promise(()=>{}),request:()=>receipt.promise,composerProps:{
   bindScopedSend:value=>{owner=value;},onScopedReceipt(result){task.props.scopeReceipts=new Map([[result.input.requestId,result]]);},
 }});t.after(()=>main.close());
 main.state.history={readEpoch:'epoch',page:{revision:1}};main.render();
 await tick();task.render();submit(task);
 assert.equal(task.runtime.text,text);assert.equal(task.editor().props.disabled,true);
 assert.equal(main.sends.length,0);
 assert.equal(disk.records.get('pending')[0].draft.snapshot.quotes[0].draftId,quote.draftId);
 gate.resolve(true);await tick();task.render();
 assert.equal(task.runtime.text,'');assert.equal(task.editor().props.disabled,false);
 assert.equal(main.sends.length,1);
 task.runtime.text='new draft';task.render();
 assert.notEqual(disk.records.get('task:a').requestId,id);
 main.state.acceptedRequestIds=[id];main.render();task.render();
 assert.equal(task.runtime.text,'new draft');assert.equal(disk.records.get('task:a').text,'new draft');
 assert.equal(disk.records.has('pending'),false);
});

test('web storage failure keeps text and attachment in the active composer',async t=>{
 const f=fixture({draft:{text:'original',requestId:'original',attachments:[asset]},canWrite:key=>!key.startsWith('homer-unconfirmed:')});t.after(()=>f.close());
 await tick();f.render();submit(f);await tick();f.render();
 assert.equal(f.sends.length,0);assert.equal(f.runtime.text,'original');
 assert.equal(attachmentAsset(f.runtime.attachments[0]).assetId,asset.assetId);
});

test('unrestored attachment blocks a text-only send until explicitly removed',async t=>{
 const f=fixture({draft:{text:'original',requestId:'original',unconfirmedUploads:true}});t.after(()=>f.close());
 await tick();f.render();
 assert.equal(f.button('排队发送').props.disabled,true);
 submit(f);assert.equal(f.sends.length,0);
 await f.button('移除未恢复的附件').props.onClick();f.render();
 assert.equal(f.button('排队发送').props.disabled,false);
 submit(f);await tick();
 assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].requestId,'original');
});

test('paired attachment recovery keeps unknown upload identity and releases sending after ready receipt',async t=>{
 const uploadId=crypto.randomUUID(),requestId='paired-draft',seen=[];
 let ready=false;
 const f=fixture({mobileView:true,draft:{text:'board',requestId,unconfirmedUploads:true,pendingUploadIds:[uploadId]},
   pairedUploadReceipt:async scope=>{seen.push(scope);return ready?asset:undefined;}});
 t.after(()=>f.close());
 f.state.features.pairedTransfer=1;f.render();await tick();f.render();
 assert.equal(f.button('排队发送').props.disabled,true);
 assert.deepEqual(f.cache.get('homer-draft:'+f.state.threadId).pendingUploadIds,[uploadId]);
 assert.ok(f.button('移除未确认的附件'));
 assert.equal(nodes(f.render()).some(node=>node.props?.children==='有附件未能恢复，请移除后按需重新选择。'),false);
 ready=true;f.props.connected=false;f.render();f.props.connected=true;f.render();
 await tick();f.render();
 assert.equal(f.button('排队发送').props.disabled,false);
 assert.equal(f.runtime.attachments.length,1);
 assert.deepEqual(seen,[{threadId:f.state.threadId,requestId,uploadId},{threadId:f.state.threadId,requestId,uploadId}]);
 submit(f);await tick();
 assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].requestId,requestId);
 assert.deepEqual(f.sends[0][0].attachments,[{assetId:asset.assetId,revision:asset.revision}]);
});

test('reopening a legacy answer target restores the ordinary draft and its unresolved attachments',async t=>{
 const uploadId=crypto.randomUUID(),requestId='paired-answer-draft',key='homer-draft:synthetic-composer';
 const question={id:'question',question:'First question?',kind:'question'};
 const second={id:'second',question:'Second question?',kind:'question'};
 const ready={...asset,revision:2},existing={...asset,assetId:'existing-attachment',revision:3};
 const receipt=deferred(),seen=[],original={text:'ordinary draft',requestId,attachments:[existing],unconfirmedUploads:true,pendingUploadIds:[uploadId]};
 const f=fixture({mobileView:true,draft:original,pairedUploadReceipt:scope=>{seen.push(scope);return receipt.promise;}});
 t.after(()=>f.close());
 await tick();f.state.features.pairedTransfer=1;f.state.interactions=[question,second];f.render();
 assert.equal(f.button('排队发送').props.disabled,true);
 f.props.answerTarget=question;f.render();
 f.props.answerTarget=second;f.render();assert.equal(f.props.answerTarget.id,question.id);
 receipt.resolve(ready);await tick();f.render();
 assert.equal(f.runtime.attachments.length,1);
 assert.deepEqual(f.cache.get(key).pendingUploadIds,[uploadId]);
 f.button('退出答复').props.onClick();f.render();
 assert.equal(f.button('排队发送').props.disabled,true);
 submit(f);assert.equal(f.sends.length,0);
 f.props.answerTarget=second;f.render();
 const saved=f.cache.get(key);
 assert.equal(saved.answerItem.id,second.id);
 assert.deepEqual({text:saved.text,requestId:saved.requestId,attachments:saved.attachments,pendingUploadIds:saved.pendingUploadIds},
   {text:original.text,requestId,attachments:[existing],pendingUploadIds:[uploadId]});
 const reopened=fixture({mobileView:true,draft:saved,pairedUploadReceipt:async scope=>{seen.push(scope);return ready;}});
 t.after(()=>reopened.close());await tick();
 reopened.state.features.pairedTransfer=1;reopened.state.interactions=[question,second];reopened.render();
 assert.equal(reopened.props.answerTarget,undefined);
 await tick();reopened.render();
 assert.equal(reopened.runtime.text,original.text);
 assert.equal(reopened.button('排队发送').props.disabled,false);
 assert.ok(seen.length>=2);
 assert.deepEqual(seen,seen.map(()=>({threadId:reopened.state.threadId,requestId,uploadId})));
 submit(reopened);await tick();
 assert.equal(reopened.sends.length,1);
 const [input]=reopened.sends[0];
 assert.equal(input.requestId,requestId);
 assert.deepEqual(input.attachments,[{assetId:existing.assetId,revision:existing.revision},{assetId:ready.assetId,revision:ready.revision}]);
});

test('local preflight refusal restores text without transport after the read epoch changes',async t=>{
 const gate=deferred(),f=fixture({draft:{text:'original',requestId:'preflight'},onSend:()=>gate.promise});t.after(()=>f.close());
 f.state.history={readEpoch:'old',page:{revision:1}};f.render();submit(f);
 f.state.history={readEpoch:'new',page:{revision:1}};f.render();
 gate.reject(new Error('history_epoch_changed',{cause:'before_transport'}));await tick();f.render();
 assert.equal(f.runtime.text,'original');
 assert.equal(f.sends.length,1);
 assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);
});

for(const code of ['service_not_ready','service_generation_changed','web_receipt_unconfirmed',undefined])
test('scoped submit restores only proven pre-journal refusal and retains other requests read-only: '+code,async t=>{
 const text='original task',requestId='task-request',taskRef={taskId:'a',version:1,title:'A'},disk=draftDisk({'task:a':{text,requestId}});
 const store=await disk.open();let send;
 const task=fixture({desktopDraft:store,composerProps:{boundTask:taskRef,submitScoped:(...args)=>send(...args)}});t.after(()=>task.close());
 task.state.features.taskReference=2;
 const main=fixture({desktopDraft:store,request:async()=>ok({acceptedRequestIds:[],statuses:[{requestId,state:'gateway_stored'}]}),
   onSend:()=>{if(code)throw Error(code);},composerProps:{bindScopedSend:value=>{send=value;},
    onScopedReceipt(result){task.props.scopeReceipts=new Map([[result.input.requestId,result]]);}}});t.after(()=>main.close());
 main.state.history={readEpoch:'epoch',page:{revision:1}};main.render();await tick();task.render();
 submit(task);await tick();main.render();task.render();await tick();task.render();
 const rejected=['service_not_ready','service_generation_changed'].includes(code);
 assert.equal(task.runtime.text,rejected?text:'');
 assert.equal(main.sends.length,1);
 if(!rejected){
  assert.ok(task.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'));
  assert.equal(nodes(task.render()).some(node=>node.props?.children==='放回输入框'),false);
 }
});

for(const state of ['gateway_stored','unconfirmed'])test('successful HTTP handoff with '+state+' exposes the original read-only',async t=>{
 const requestId='ordinary-pending',quote={messageId:'original-id',text:'quoted text',annotation:''};
 const f=fixture({draft:{text:'original',requestId,quotes:[quote],attachments:[asset]},
   request:async()=>ok({acceptedRequestIds:[],statuses:[{requestId,state}]})});t.after(()=>f.close());
 f.state.history={readEpoch:'epoch',page:{revision:1}};await tick();f.render();submit(f);await tick();f.render();
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'));
 assert.equal(f.find(node=>node.type==='message-quotes').props.quotes[0].text,quote.text);
 assert.equal(f.find(node=>node.type==='li').props.children,asset.filename);
 assert.equal(nodes(f.render()).some(node=>node.props?.children==='放回输入框'),false);
 assert.equal(f.sends.length,1);
 f.state.acceptedRequestIds=[requestId];f.render();
 assert.equal(nodes(f.render()).some(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'),false);
});

test('a rejected original stays visible and can be restored after a recovery write fails',async t=>{
 let writable=false;
 const text='original',requestId='source-rejected',disk=draftDisk({main:{text,requestId}},changes=>
   writable||!changes.some(([key,value])=>key==='pending'&&value===null)||!changes.some(([key,value])=>key==='main'&&value?.text===text));
 const f=fixture({desktopDraft:await disk.open(),onSend:()=>{throw Error('quote_source_mismatch');}});t.after(()=>f.close());
 await tick();f.render();submit(f);await tick();f.render();
 assert.equal(f.runtime.text,'');assert.equal(f.sends.length,1);
 assert.equal(disk.records.get('pending')[0].rejected,true);
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看未发送的消息'));
 assert.ok(f.find(node=>String(node.props?.children).includes('原稿未能保存到输入框')));
 writable=true;
 f.button('放回输入框').props.onClick();await tick();f.render();
 assert.equal(f.runtime.text,text);assert.equal(disk.records.has('pending'),false);
 assert.equal(f.sends.length,1);
});

test('failed automatic task recovery does not repeatedly write or submit',async t=>{
 const text='original task',requestId='rejected-task',taskRef={taskId:'a',version:1,title:'A'};
 const item={input:{text,requestId,taskReference:taskRef},taskScope:'homer-draft:task:'+JSON.stringify(['synthetic-composer','a']),rejected:true,
  draft:{snapshot:{text,requestId,quotes:[],contextOrder:[]},clearedRequestId:'new-task'}};
 let writable=false;
 const disk=draftDisk({pending:[item]},changes=>writable||!changes.some(([key,value])=>key==='task:a'&&value?.text===text));
 const task=fixture({text:'',desktopDraft:await disk.open(),composerProps:{boundTask:taskRef}});
 t.after(()=>task.close());await tick();task.render();
 for(let i=0;i<4;i++){await tick();task.render();}
 assert.equal(task.sends.length,0);
 assert.equal(task.runtime.text,'');
 const writes=()=>disk.writes.filter(changes=>changes.some(([key,value])=>key==='task:a'&&value?.text===text)).length;
 assert.equal(writes(),1);
 assert.equal(disk.records.get('pending')[0].rejected,true);
 assert.ok(task.find(node=>node.type==='summary'&&node.props.children==='查看未发送的消息'));
 writable=true;task.button('放回输入框').props.onClick();await tick();task.render();
 assert.equal(task.runtime.text,text);
 assert.equal(disk.records.get('task:a').requestId,requestId);
 const restoredWrites=writes();
 await tick();task.render();assert.equal(writes(),restoredWrites);
 assert.equal(task.sends.length,0);
});

for(const [route,code,restored] of [
 ['message','service_not_ready',true],['message','desktop_chat_not_ready',true],
 ['message','service_upgrading',false],['message','service_generation_changed',false],
 ['resume','service_upgrading',true],['resume','desktop_chat_not_ready',true],['resume','history_epoch_changed',true],['resume','web_request_failed',false],
])test('explicit refusal is recognized by submission route: '+route+' '+code,async t=>{
 const gate=deferred(),requestId='route-request',text='original';
 const f=fixture({draft:{text,requestId},onSend:()=>gate.promise});t.after(()=>f.close());
 f.state.history={readEpoch:'epoch',page:{revision:1}};
 if(route==='resume')f.state.mainPause={id:'original-pause',phase:'paused'};
 await tick();f.render();submit(f);await tick();f.render();
 assert.equal(f.sends.length,1);
 assert.equal(f.sends[0][4]?.pauseId,route==='resume'?'original-pause':undefined);
 assert.equal(f.runtime.text,'');
 if(code==='history_epoch_changed'){f.state.history={readEpoch:'newer',page:{revision:1}};f.render();}
 gate.reject(Error(code));await tick();f.render();
 assert.equal(f.runtime.text,restored?text:'');
 assert.equal(f.sends.length,1);
 if(restored){
  assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);
  assert.equal(f.button(route==='resume'?'发送并继续':'排队发送').props.disabled,false);
 }else{
  assert.equal(f.cache.get('homer-unconfirmed:'+f.state.threadId)[0].input.requestId,requestId);
  assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'));
 }
});

for(const code of ['service_upgrading','desktop_chat_not_ready','main_engine_unavailable','web_request_failed'])
test('question transport refusal handles only its original reply: '+code,async t=>{
 const gate=deferred(),f=fixture({text:'ordinary',onSend:()=>gate.promise});t.after(()=>f.close());
 const item={id:'question',question:'Question?',kind:'question'},key='homer-interaction:'+f.state.threadId+':question';
 f.state.history={readEpoch:'original',page:{revision:1}};
 f.state.interactions=[item];f.props.answerTarget=item;f.render();
 f.runtime.text='original answer';f.render();submit(f);await tick();
 const originalId=f.cache.get(key+':pending').requestId;
 f.state.history={readEpoch:'newer',page:{revision:1}};
 f.runtime.text='new answer revision';f.render();
 gate.reject(Error(code));await tick();f.render();
 assert.equal(f.runtime.text,'new answer revision');
 assert.equal(f.cache.get(key+':draft').text,'new answer revision');
 assert.equal(f.button('提交答复').props.disabled,code==='web_request_failed');
 assert.equal(f.cache.get(key+':pending')?.requestId,code==='web_request_failed'?originalId:undefined);
 assert.equal(f.sends.length,1);
 if(code!=='web_request_failed'){
  f.state.acceptedRequestIds=[originalId];f.render();
  assert.equal(f.runtime.text,'new answer revision');
 }
});

for(const [receipt,draft] of [
 ['unconfirmed',undefined],['unconfirmed',{text:'original',requestId:'old-request'}],
 ['unconfirmed',{text:'new draft',requestId:'new-request'}],['accepted',{text:'new draft',requestId:'new-request'}],
 ['rejected',undefined],['rejected',{text:'new draft',requestId:'new-request'}],
])test('legacy session request stays read-only until an exact decision: '+receipt+' '+draft?.requestId,async t=>{
 const requestId='old-request',old={text:'original',requestId};
 const f=fixture({text:'',draft,legacyPending:old,
   request:async()=>ok({acceptedRequestIds:receipt==='accepted'?[requestId]:[],statuses:[{requestId,state:receipt}]})});
 t.after(()=>f.close());await tick();f.render();
 assert.equal(f.runtime.text,draft?.requestId==='new-request'?'new draft':'');
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'));
 f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();await tick();f.render();
 if(receipt==='accepted')assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);
 if(receipt==='unconfirmed')assert.equal(f.cache.get('homer-unconfirmed:'+f.state.threadId)[0].input.requestId,requestId);
 if(receipt==='rejected'&&draft)assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看未发送的消息'));
 assert.equal(f.runtime.text,draft?.requestId==='new-request'?'new draft':receipt==='rejected'?'original':'');
 assert.equal(f.sends.length,0);
});

for(const late of [false,true])for(const oldMarker of [false,true])
test('mixed task reference formats unlock the draft after acceptance: late='+late+' oldMarker='+oldMarker,async t=>{
 const requestId='mixed-request',text='original',taskReference={taskId:'a',version:1,title:'A'};
 const old={requestId,text,taskReference},current={requestId,text,taskReferences:[taskReference]};
 const f=fixture({text:'',draft:oldMarker?current:old,legacyPending:oldMarker?old:current,
   acceptedRequestIds:late?[]:[requestId],
   // Keep the old marker until the late receipt instead of migrating it on load.
   canWrite:(key,value)=>!late||!key.startsWith('homer-unconfirmed:')||!value,
   request:async()=>ok({acceptedRequestIds:[requestId]})});
 t.after(()=>f.close());await tick();f.render();
 const marker='homer-pending:'+f.state.threadId;
 if(late){
  assert.ok(f.cache.has(marker));
  f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();await tick();f.render();
 }
 assert.equal(f.cache.has(marker),false);
 assert.equal(f.runtime.text,'');assert.equal(f.sends.length,0);
 f.runtime.text='new draft';f.render();
 assert.equal(f.cache.get('homer-draft:'+f.state.threadId).text,'new draft');
 assert.equal(f.button('排队发送').props.disabled,false);
});

test('legacy session attachment identities remain visible when the wire payload lacks file metadata',async t=>{
 const requestId='legacy-file',old={text:'original file',requestId,attachments:[{assetId:asset.assetId,revision:asset.revision}]};
 const f=fixture({text:'',legacyPending:old,request:async()=>ok({acceptedRequestIds:[],statuses:[{requestId,state:'rejected'}]})});
 t.after(()=>f.close());await tick();f.render();
 assert.equal(f.runtime.text,'');
 assert.ok(f.find(node=>Array.isArray(node.props?.children)&&node.props.children.join('')==='原消息含 1 个附件。'));
 f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();await tick();f.render();
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看未发送的消息'));
 assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId)[0].input.attachments,old.attachments);
 assert.equal(nodes(f.render()).some(node=>node.props?.children==='放回输入框'),false);
 assert.equal(f.sends.length,0);
});

test('legacy session migration keeps the original marker if the new storage write fails',async t=>{
 const old={text:'original',requestId:'old-request'};
 const f=fixture({text:'',legacyPending:old,canWrite:key=>!key.startsWith('homer-unconfirmed:')});
 t.after(()=>f.close());await tick();f.render();
 assert.deepEqual(f.cache.get('homer-pending:'+f.state.threadId),old);
 assert.equal(f.runtime.text,'');
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看送达情况未确认的消息'));
 assert.equal(f.sends.length,0);
});

for(const resolution of ['accepted','rejected'])
test('legacy storage failure preserves matching file metadata until exact '+resolution,async t=>{
 const requestId='old-with-file',key='homer-draft:synthetic-composer',legacyKey='homer-pending:synthetic-composer';
 const old={text:'legacy file',requestId,attachments:[{assetId:asset.assetId,revision:asset.revision}]};
 const draft={...old,attachments:[asset],contextOrder:['attachment:'+asset.assetId]};
 const f=fixture({text:'',draft,legacyPending:old,canWrite:key=>!key.startsWith('homer-unconfirmed:'),
   request:async()=>ok({acceptedRequestIds:resolution==='accepted'?[requestId]:[],statuses:[{requestId,state:resolution}]})});
 t.after(()=>f.close());await tick();f.render();f.render();
 assert.deepEqual(f.cache.get(key),draft);
 assert.equal(f.runtime.text,'');assert.equal(f.button('排队发送').props.disabled,true);
 assert.deepEqual(f.cache.get(legacyKey),old);
 f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();await tick();f.render();
 assert.equal(f.cache.has(legacyKey),false);
 assert.equal(f.runtime.text,resolution==='accepted'?'':old.text);
 assert.equal(f.runtime.attachments.length,resolution==='accepted'?0:1);
 assert.equal(f.sends.length,0);
});

test('legacy request ID is reserved when an edited draft has the same persisted ID',async t=>{
 const requestId='old-id',old={text:'original',requestId};
 const f=fixture({legacyPending:old,draft:{text:'edited draft',requestId}});t.after(()=>f.close());
 await tick();f.render();assert.equal(f.runtime.text,'edited draft');
 submit(f);await tick();f.render();
 assert.equal(f.sends.length,1);
 assert.notEqual(f.sends[0][0].requestId,requestId);
 const entries=f.cache.get('homer-unconfirmed:'+f.state.threadId);
 assert.deepEqual(entries.find(item=>item.input.requestId===requestId).input,old);
});

test('fresh legacy edit cannot use the original ready asset or paired upload identity',async t=>{
 const requestId='old-file-request',uploadId=crypto.randomUUID(),key='homer-draft:synthetic-composer',reads=[];
 const old={text:'original',requestId,attachments:[{assetId:asset.assetId,revision:asset.revision}]};
 const draft={...old,text:'edited draft',attachments:[asset],pendingUploadIds:[uploadId],unconfirmedUploads:false};
 const f=fixture({mobileView:true,draft,legacyPending:old,holdAttachmentPresentation:true,pairedUploadReceipt:async scope=>{reads.push(scope);}});
 t.after(()=>f.close());await tick();f.state.features.pairedTransfer=1;f.render();await tick();f.render();
 const saved=f.cache.get(key);
 assert.notEqual(saved.requestId,requestId);
 assert.deepEqual(saved.legacyMedia,{requestId,assetIds:[asset.assetId],uploadIds:[uploadId]});
 assert.deepEqual(saved.attachments,[asset]);
 assert.equal(f.runtime.attachments.length,1);
 assert.equal(nodes(f.render()).some(node=>node.type==='attachment'),false);
 assert.equal(f.button('排队发送').props.disabled,true);
 f.showAttachments();
 assert.equal(f.find(node=>node.type==='attachment').props.check,'unavailable');
 assert.equal(f.button('排队发送').props.disabled,true);
 submit(f);assert.equal(f.sends.length,0);assert.deepEqual(reads,[]);
 const reopened=fixture({mobileView:true,draft:saved,pending:f.cache.get('homer-unconfirmed:'+f.state.threadId),
   pairedUploadReceipt:async scope=>{reads.push(scope);}});
 t.after(()=>reopened.close());await tick();reopened.state.features.pairedTransfer=1;reopened.render();await tick();reopened.render();
 assert.deepEqual(reads,[]);
 assert.equal(reopened.button('排队发送').props.disabled,true);
 await reopened.remove(asset.filename);reopened.render();
 assert.equal(reopened.calls.some(call=>call.path==='/api/uploads/discard'),false);
 reopened.button('移除未恢复的附件').props.onClick();await tick();reopened.render();
 assert.equal(reopened.button('排队发送').props.disabled,false);
 submit(reopened);await tick();reopened.render();
 assert.equal(reopened.sends.length,1);
 assert.equal(reopened.sends[0][0].requestId,saved.requestId);
 assert.equal(reopened.sends[0][0].attachments,undefined);
 assert.deepEqual(reopened.cache.get('homer-unconfirmed:'+f.state.threadId).find(item=>item.input.requestId===requestId).input,old);
});

test('late rejection cannot overwrite a newer paired draft with only a pending upload',async t=>{
 const uploadId=crypto.randomUUID(),requestId='new-upload-draft',oldId='rejected-earlier';
 const original={input:{requestId:oldId,text:'old text'},draft:{clearedRequestId:requestId,
   snapshot:{requestId:oldId,text:'old text',quotes:[],contextOrder:[]}}};
 const f=fixture({text:'',mobileView:true,draft:{text:'',requestId,unconfirmedUploads:true,pendingUploadIds:[uploadId]},pending:[original],
   request:async()=>ok({acceptedRequestIds:[],statuses:[{requestId:oldId,state:'rejected'}]})});
 t.after(()=>f.close());await tick();f.state.features.pairedTransfer=1;
 f.state.history={readEpoch:'epoch',page:{revision:1}};f.render();await tick();f.render();
 const saved=f.cache.get('homer-draft:'+f.state.threadId);
 assert.equal(saved.requestId,requestId);assert.deepEqual(saved.pendingUploadIds,[uploadId]);
 assert.equal(f.runtime.text,'');assert.equal(f.button('排队发送').props.disabled,true);
 assert.ok(f.find(node=>node.type==='summary'&&node.props.children==='查看未发送的消息'));
 assert.equal(f.sends.length,0);
});

test('scoped gateway refusal from the old read epoch releases the original task draft',async t=>{
 const gate=deferred(),text='original task',requestId='task-request',taskRef={taskId:'a',version:1,title:'A'},disk=draftDisk({'task:a':{text,requestId}});
 const store=await disk.open();let send;
 const task=fixture({desktopDraft:store,composerProps:{boundTask:taskRef,submitScoped:(...args)=>send(...args)}});t.after(()=>task.close());
 task.state.features.taskReference=2;
 const main=fixture({desktopDraft:store,onSend:()=>gate.promise,composerProps:{bindScopedSend:value=>{send=value;},
   onScopedReceipt(result){task.props.scopeReceipts=new Map([[result.input.requestId,result]]);}}});
 t.after(()=>main.close());
 main.state.history={readEpoch:'original',page:{revision:1}};main.render();await tick();task.render();
 submit(task);await tick();main.render();task.render();assert.equal(task.runtime.text,'');
 main.state.history={readEpoch:'newer',page:{revision:1}};main.render();
 gate.reject(Error('history_epoch_changed'));await tick();main.render();task.render();await tick();task.render();
 assert.equal(task.runtime.text,text);assert.equal(main.sends.length,1);
});

test('old read epoch receipt cannot remove a pending request; new epoch does not replay it',async t=>{
 const first=deferred(),next=deferred(),item={input:{requestId:'original',text:'original'}};
 const f=fixture({pending:[item],request:(_path,options)=>JSON.parse(options.body).readEpoch==='old'?first.promise:next.promise});t.after(()=>f.close());
 f.state.history={readEpoch:'old',page:{revision:1}};f.render();await tick();
 f.state.history={readEpoch:'new',page:{revision:1}};f.render();await tick();
 first.resolve(ok({acceptedRequestIds:['original']}));await tick();f.render();
 assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId),[item]);
 next.resolve(ok({acceptedRequestIds:['original'],statuses:[{requestId:'original',state:'cancelled'}]}));await tick();f.render();
 assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);
 assert.equal(f.sends.length,0);
});

for(const newer of [false,true])test('session answer receipt clears its own pending marker and only its original revision: '+newer,async t=>{
 const gate=deferred(),f=fixture({text:'ordinary',onSend:()=>gate.promise});t.after(()=>f.close());
 const item={id:'question',question:'Question?',kind:'question'};
 f.state.interactions=[item];f.props.answerTarget=item;f.render();
 const key='homer-interaction:'+f.state.threadId+':question';
 f.runtime.text='original reply';f.render();submit(f);await tick();f.render();
 const id=f.cache.get(key+':pending').requestId;
 if(newer){f.runtime.text='new reply';f.render();f.button('退出答复').props.onClick();f.render();}
 f.state.acceptedRequestIds=[id];f.render();
 assert.equal(f.cache.has(key+':pending'),false);
 assert.equal(f.cache.get(key+':draft')?.text,newer?'new reply':undefined);
 assert.equal(f.runtime.text,'ordinary');
 gate.resolve();await tick();f.render();
 assert.equal(f.sends.length,1);
});

test('composer stops below the toolbar and retains only the usage stop reason',t=>{
 const f=fixture();t.after(()=>f.close());
 f.state.usage={execution:{inputTokens:444,stopReason:'engine_cost_limit_reached'}};
 const tree=f.render(),children=tree.props.children.flat(Infinity).filter(Boolean);
 assert.equal(children.at(-1).type,'trigger-popover-root');
 assert.ok(nodes(tree).some(node=>node.props?.children==='已请求停止：达到本轮费用阈值'));
 assert.ok(!nodes(tree).some(node=>node.type==='usage'||node.props?.children==='本轮用量'));
});

for(const changed of [false,true])test('desktop migration consumes only the original session answer after persistence: '+changed,async t=>{
 const gate=deferred(),disk=draftDisk({main:{text:'regular'}},changes=>
   changes.some(([key])=>key==='answer:question')?gate.promise:true);
 const f=fixture({desktopDraft:await disk.open()});t.after(()=>f.close());
 const key='homer-interaction:'+f.state.threadId+':question:draft',item={id:'question',question:'Question?',kind:'question'};
 f.cache.set(key,'legacy answer');f.state.interactions=[item];f.props.answerTarget=item;f.render();
 assert.equal(f.runtime.text,'legacy answer');assert.equal(f.cache.get(key),'legacy answer');
 if(changed)f.cache.set(key,'new session value');
 gate.resolve(true);await tick();f.render();
 assert.equal(f.cache.get(key),changed?'new session value':undefined);
 submit(f);await tick();f.render();
 assert.equal(disk.records.get('answer:question'),undefined);
 f.props.answerTarget=item;f.render();
 assert.equal(f.runtime.text,changed?'new session value':'');
});

test('desktop migration keeps unselected answers when session text takes precedence',async t=>{
 const disk=draftDisk({main:{text:'ordinary'}}),legacyQuestions=new Map();
 const f=fixture({desktopDraft:await disk.open(),legacyQuestions});t.after(()=>f.close());
 const key='homer-interaction:'+f.state.threadId+':question',item={id:'question',kind:'question'};
 const local=JSON.stringify({legacy:'local-only answer'});
 legacyQuestions.set(key+':questions',local);
 const metadata={version:2};
 f.cache.set(key+':draft',{text:'session text',answers:{saved:'session-only answer',metadata}});
 f.state.interactions=[item];f.props.answerTarget=item;f.render();await tick();
 assert.equal(f.runtime.text,'session text');
 assert.equal(disk.records.get('answer:question').text,'session text');
 assert.deepEqual(f.cache.get(key+':draft'),{answers:{saved:'session-only answer',metadata}});
 assert.equal(legacyQuestions.get(key+':questions'),local);
 submit(f);await tick();f.render();assert.equal(disk.records.has('answer:question'),false);
 f.props.answerTarget=item;f.render();await tick();
 assert.equal(f.runtime.text,'旧版答复：session-only answer');
 assert.deepEqual(f.cache.get(key+':draft'),{answers:{metadata}});
 assert.equal(legacyQuestions.get(key+':questions'),local);
 submit(f);await tick();f.render();assert.equal(disk.records.has('answer:question'),false);
 f.props.answerTarget=item;f.render();await tick();
 assert.equal(f.runtime.text,'旧版答复：local-only answer');
 assert.equal(legacyQuestions.has(key+':questions'),false);
 assert.deepEqual(f.cache.get(key+':draft'),{answers:{metadata}});
});

test('desktop attachment transient check can be retried without reconnecting or uploading',async t=>{
 const disk=draftDisk({main:{text:'body',requestId:'draft-request',attachments:[screenshotAsset]}});
 let calls=0;
 const f=fixture({desktopDraft:await disk.open(),request:async()=>++calls===1?{ok:false}:ok({available:true})});t.after(()=>f.close());
 await tick();f.render();await tick();f.render();
 const card=()=>f.find(node=>node.type==='attachment');
 assert.equal(card().props.check,'unconfirmed');
 assert.equal(f.button('排队发送').props.disabled,true);
 card().props.recheck();await tick();f.render();
 assert.equal(card().props.check,'available');assert.equal(f.button('排队发送').props.disabled,false);
 assert.equal(f.calls.length,2);
 assert.deepEqual(f.calls.map(call=>[call.path,JSON.parse(call.body)]),Array.from({length:2},()=>
  ['/api/uploads/check',{threadId:f.state.threadId,requestId:'draft-request',assetId:screenshotAsset.assetId,revision:screenshotAsset.revision}]));
});

for(const newer of [false,true])test('desktop cold receipt clears only its matching task draft: '+newer,async t=>{
 const original='original-task-request',scope='homer-draft:task:'+JSON.stringify(['synthetic-composer','a']);
 const item={input:{text:'earlier',requestId:original,taskReference:{taskId:'a',version:1,title:'A'}},taskScope:scope};
 const disk=draftDisk({
  main:{text:'Main'},
  'task:a':{text:newer?'new A':'earlier',requestId:newer?'new-request':original},
  'task:b':{text:'',requestId:'b',attachments:[asset]},
  pending:[item],
 });
 const store=await disk.open();
 const main=fixture({desktopDraft:store,request:async()=>ok({acceptedRequestIds:[original]})});t.after(()=>main.close());
 main.state.history={page:{revision:1}};main.render();await tick();main.render();
 assert.equal(main.sends.length,0);assert.equal(disk.records.has('pending'),false);
 assert.equal(disk.records.get('task:a')?.text,newer?'new A':undefined);
 assert.equal(disk.records.get('main').text,'Main');assert.equal(disk.records.get('task:b').attachments[0].assetId,asset.assetId);
});

test('legacy desktop task snapshot is detached without sending and old receipt leaves newer text',async t=>{
 const original='original-task-request',receipt=deferred();
 const boundTask={taskId:'a',version:2,title:'Current title'};
 const item={input:{text:'task draft',requestId:original,taskReference:{...boundTask,version:1}},
  taskScope:JSON.stringify(['synthetic-composer','a'])};
 const disk=draftDisk({'task:a':{text:'task draft',requestId:original},pending:[{
  ...item,taskScope:'homer-draft:task:'+item.taskScope,
 }]});
 const store=await disk.open();
 const task=fixture({desktopDraft:store,composerProps:{boundTask}});t.after(()=>task.close());
 const main=fixture({desktopDraft:store,request:()=>receipt.promise,composerProps:{
  onScopedReceipt(result){task.props.scopeReceipts=new Map([[result.input.requestId,result]]);},
 }});t.after(()=>main.close());
 main.state.history={page:{revision:1}};main.render();
 await tick();task.render();await tick();task.render();
 assert.equal(task.runtime.text,'');assert.equal(task.editor().props.disabled,false);
 assert.equal(task.sends.length+main.sends.length,0);
 assert.equal(disk.records.get('pending')[0].draft.snapshot.text,'task draft');
 task.runtime.text='newer';task.render();
 receipt.resolve(ok({acceptedRequestIds:[original]}));await tick();main.render();task.render();
 assert.equal(task.runtime.text,'newer');assert.equal(task.editor().props.disabled,false);
 assert.equal(disk.records.get('task:a').text,'newer');assert.equal(disk.records.has('pending'),false);
});

for(const replaced of [false,true])test('late desktop task upload only updates the originating request: '+replaced,async t=>{
 const asset={assetId:'late-upload',revision:1,filename:'late.txt',kind:'file',mime:'text/plain',size:4,state:'ready'};
 const disk=draftDisk({'task:a':{text:'original',requestId:'original'}});
 const store=await disk.open(),upload=deferred(),transfers={active:new Map(),revision:0,notify(){}};
 const f=fixture({desktopDraft:store,composerProps:{boundTask:{taskId:'a',version:1,title:'A'},taskUploads:transfers},
   request:()=>upload.promise});
 t.after(()=>f.close());
 f.editor().props.onFiles([new File(['late'],'late.txt',{type:'text/plain'})]);f.render();await tick();f.render();
 f.close();
 if(replaced)await store.write('task:a',{text:'new',requestId:'replacement'});
 upload.resolve(ok(asset));await tick();
 assert.equal(disk.records.get('task:a').requestId,replaced?'replacement':'original');
 assert.deepEqual(disk.records.get('task:a').attachments,replaced?undefined:[asset]);
});

test('desktop task with unavailable attachment still restores its text, quote, card order and removability',async t=>{
 const quote={messageId:'original-message',text:'original quotation',annotation:'keep this',draftId:'stable-quote'};
 const order=[contextKey('attachment',screenshotAsset.assetId),contextKey('quote',quote.draftId)];
 const disk=draftDisk({'task:a':{text:'  A\n ',requestId:'original',quotes:[quote],attachments:[screenshotAsset],contextOrder:order}});
 const f=fixture({desktopDraft:await disk.open(),composerProps:{boundTask:{taskId:'a',version:2,title:'Renamed'}},
  request:async path=>{assert.equal(path,'/api/uploads/check');return ok({available:false});}});t.after(()=>f.close());
 await tick();f.render();await tick();f.render();
 assert.equal(f.runtime.text,'  A\n ');
 assert.equal(f.find(node=>node.type==='attachment').props.check,'unavailable');
 assert.equal(f.button('排队发送').props.disabled,true);
 assert.equal(f.sends.length,0);
 assert.deepEqual(disk.records.get('task:a').contextOrder.filter(key=>order.includes(key)),order);
 await f.remove(screenshotAsset.filename);f.render();
 assert.equal(disk.records.get('task:a').text,'  A\n ');
 assert.equal(disk.records.get('task:a').quotes[0].draftId,quote.draftId);
 assert.deepEqual(disk.records.get('task:a').attachments,[]);
});

for(const newer of [false,true])test('desktop answer receipt clears only the submitted revision: '+newer,async t=>{
 const receipt=deferred(),disk=draftDisk({main:{text:'ordinary'},'answer:question':{text:' saved reply ',revision:'earlier'}});
 const store=await disk.open(),f=fixture({desktopDraft:store,onSend:()=>receipt.promise});t.after(()=>f.close());
 const item={id:'question',question:'What next?',kind:'question'};
 f.state.interactions=[item];f.props.answerTarget=item;f.render();
 assert.equal(f.runtime.text,' saved reply ');
 submit(f);await tick();f.render();
 assert.equal(disk.records.get('pending')[0].answerRevision,'earlier');
 if(newer){f.runtime.text='new reply';f.render();f.button('退出答复').props.onClick();f.render();}
 receipt.resolve();await tick();f.render();
 assert.equal(f.runtime.text,'ordinary');
 assert.equal(disk.records.get('answer:question')?.text,newer?'new reply':undefined);
 assert.equal(disk.records.has('pending'),false);
 assert.deepEqual((await disk.open()).answers().map(value=>value.text),newer?['new reply']:[]);
});

test('feedback prefills the ordinary draft without sending and requires feedback content',()=>{
 const ui=fixture({text:''});
 try{
  const prefix='请把下面的问题反馈给 Homer 团队。';
  let closed=0;
  ui.startFeedback(()=>{closed++;});ui.render();
  assert.equal(closed,1);
  assert.equal(ui.runtime.text,prefix+'\n');
  assert.equal(ui.focuses,1);
  assert.equal(ui.sends.length,0);
  assert.equal(ui.button('排队发送').props.disabled,true);
  submit(ui);assert.equal(ui.sends.length,0);
  ui.startFeedback(()=>{closed++;});ui.render();
  assert.equal(closed,2);assert.equal(ui.runtime.text,prefix+'\n');
  ui.runtime.text+='示例反馈';submit(ui);
  assert.equal(ui.sends[0][0].text,prefix+'\n示例反馈');
 }finally{ui.close();}
});
test('feedback prepends one prompt while retaining body, attachment, quote and request identity',()=>{
 const quote={messageId:'synthetic-source',text:'引文',annotation:'备注'};
 const body='  原草稿\n第二行 ';
 const prefix='请把下面的问题反馈给 Homer 团队。\n';
 const ui=fixture({draft:{text:body,quotes:[quote],requestId:'existing-draft'}});
 try{
  ui.runtime.attachments.push({id:'staged',status:{type:'running'}});
  ui.render();
  const key='homer-draft:'+ui.state.threadId;
  const before=structuredClone(ui.runtime);
  const beforeDraft=ui.cache.get(key);
  let clicked=0;
  for(let i=0;i<2;i++){
   ui.startFeedback(()=>{clicked++;});ui.render();
   assert.deepEqual(ui.runtime,{...before,text:prefix+body});
   assert.deepEqual(ui.cache.get(key).quotes,beforeDraft.quotes);
   assert.equal(ui.cache.get(key).requestId,'existing-draft');
   assert.equal(ui.sends.length,0);
  }
  assert.equal(clicked,2);
  assert.equal(ui.focuses,2);
 }finally{ui.close();}
});

test('feedback leaves an active answer in place and is unavailable while disconnected',()=>{
 const ui=fixture({text:''});
 try{
  const item={id:'feedback-question',kind:'question',question:'继续吗？'};
  ui.state.interactions=[item];ui.props.answerTarget=item;ui.render();
  ui.runtime.text='原答复';ui.render();
  const close=()=>assert.fail('settings should stay open');
  assert.match(ui.startFeedback(close),/先处理当前草稿/);
  assert.equal(ui.runtime.text,'原答复');
  ui.props.connected=false;ui.render();
  assert.match(ui.startFeedback(close),/暂时无法输入/);
  assert.equal(ui.runtime.text,'原答复');assert.equal(ui.sends.length,0);
 }finally{ui.close();}
});

test('Windows shortcut notice clears on closing settings after a direct restore without restarting capture',async()=>{
 let active=false,subscriptions=0;
 const capture={platform:'win32',setReady:async()=>{subscriptions++;return active;},
  getShortcut:async()=>({active}),setShortcut:async()=>{active=true;return {active};}};
 const ui=fixture({capture});
 const notice=node=>node.props?.className==='draft-notice'&&node.props.children[0].includes('截图快捷键不可用');
 try{
  await tick();ui.find(notice);
  for(const restored of [false,true]){
   ui.props.settingsOpen=true;ui.render();
   if(restored)await capture.setShortcut(null);
   ui.props.settingsOpen=false;ui.render();await tick();ui.render();
   assert.equal(ui.has(notice),!restored);
  }
  assert.equal(subscriptions,1);
 }finally{ui.close();}
});
test('capture recording alone pauses readiness and respects existing blockers on resume',()=>{
 const ui=fixture({capture:true});
 try{
  ui.props.settingsOpen=true;ui.render();assert.equal(ui.captureReady,true,'settings browsing stays ready');
  ui.props.captureShortcutRecording=true;ui.render();assert.equal(ui.captureReady,false);
  ui.props.captureShortcutRecording=false;ui.render();assert.equal(ui.captureReady,true);
  ui.props.connected=false;ui.props.captureShortcutRecording=true;ui.render();
  ui.props.captureShortcutRecording=false;ui.render();assert.equal(ui.captureReady,false,'recording exit cannot override disconnected draft');
  ui.props.connected=true;ui.render();assert.equal(ui.captureReady,true);
 }finally{ui.close();}
});
test('settings browsing keeps direct screenshot send and recording blocks a pending send',async()=>{
 for(const recording of [false,true]){
  const upload=deferred(),ui=fixture({capture:true,text:'原草稿',request:()=>upload.promise});
  try{
   ui.props.settingsOpen=true;ui.render();ui.capture(captureHandoff());await tick();
   ui.props.captureShortcutRecording=recording;ui.render();
   upload.resolve(ok(screenshotAsset));await tick();ui.render();
   assert.equal(ui.sends.length,recording?0:1);
   if(recording){assert.equal(ui.runtime.text,'原草稿');assert.equal(ui.runtime.attachments.length,1);}
   else{assert.equal(ui.sends[0][0].text,'原草稿');assert.deepEqual(ui.sends[0][0].resourceReferences[0].annotations,[screenshotNote]);}
  }finally{ui.close();}
 }
});

for(const action of ['add','send'])test('screenshot handoff '+action+' prepares exactly one attachment in the current draft',async()=>{
 const ui=fixture({capture:true,text:'原草稿',staleAttachmentSnapshot:true,request:async path=>{assert.equal(path,'/api/uploads');return ok(screenshotAsset);}});
 try{
  ui.capture(captureHandoff(action));await tick();ui.render();
  const image={assetId:screenshotAsset.assetId,revision:1};
  assert.equal(ui.calls.length,1);
  assert.equal(ui.sends.length,action==='send'?1:0);
  if(action==='add'){
   assert.equal(ui.runtime.text,'原草稿');
   assert.equal(ui.runtime.attachments.length,1);
   assert.deepEqual(references.referencesOf(ui.annotationDraft.read())[0].annotations,[screenshotNote]);
  }else{
   const [[input]]=ui.sends;
   assert.equal(input.text,'原草稿');
   assert.deepEqual(input.attachments,[image]);
   assert.deepEqual(input.resourceReferences[0].annotations,[screenshotNote]);
   assert.deepEqual(ui.cache.get('homer-unconfirmed:'+ui.state.threadId)[0].input,input);
   assert.equal(ui.runtime.attachments.length,0);
  }
 }finally{ui.close();}
});

test('screenshot handoff keeps newer draft text for review when direct send is waiting on an upload',async()=>{
 const upload=deferred(),ui=fixture({capture:true,request:()=>upload.promise});
 try{
  ui.capture(captureHandoff());await tick();
  ui.runtime.text='新编辑';ui.render();
  upload.resolve(ok(screenshotAsset));await tick();ui.render();
  assert.equal(ui.sends.length,0);
  assert.equal(ui.runtime.text,'新编辑');
  assert.equal(ui.runtime.attachments.length,1);
  assert.deepEqual(references.referencesOf(ui.annotationDraft.read())[0].annotations,[screenshotNote]);
 }finally{ui.close();}
});

test('screenshot handoff cannot upload after the host rejects its ownership',async()=>{
 const ui=fixture({capture:true,acceptCapture:async()=>false});
 try{
  ui.capture(captureHandoff());await tick();ui.render();
  assert.equal(ui.calls.length,0);
  assert.equal(ui.sends.length,0);
  assert.equal(ui.runtime.attachments.length,0);
 }finally{ui.close();}
});

test('screenshot handoff preserves the notes and upload identity after an unconfirmed upload',async()=>{
 let attempts=0;
 const ui=fixture({capture:true,request:async()=>{if(++attempts===1)throw Error('synthetic_upload_lost');return ok(screenshotAsset);}});
 try{
  ui.capture(captureHandoff());await tick();ui.render();
  const dialog=ui.find(n=>n.type==='screenshot-dialog').props;
  assert.deepEqual(dialog.annotations,[screenshotNote]);
  assert.equal(ui.sends.length,0);
  await dialog.onDone(dialog.annotations);ui.render();
  assert.equal(ui.calls[0].headers['X-Homer-Upload'],ui.calls[1].headers['X-Homer-Upload']);
  assert.equal(ui.runtime.attachments.length,1);
  assert.equal(ui.sends.length,0);
 }finally{ui.close();}
});

test('captured image is added once with a lagging composer client and reopens from its attachment',async()=>{
 const ui=fixture({capture:true,staleAttachmentSnapshot:true,request:async path=>{assert.equal(path,'/api/uploads');return ok(screenshotAsset);}});
 try{
  ui.capture(screenshotResult);assert.equal(ui.runtime.attachments.length,0);assert.equal(ui.calls.length,0);
  const dialog=ui.find(n=>n.type==='screenshot-dialog').props;
  assert.equal('ocrText' in dialog,false);
  await dialog.onDone([screenshotNote]);ui.render();
  const [attachment]=ui.runtime.attachments;
  assert.equal(ui.runtime.attachments.length,1);assert.equal(ui.calls.length,1);
  const [ref]=references.referencesOf(ui.annotationDraft.read());
  assert.deepEqual(ref.image,{assetId:screenshotAsset.assetId,revision:1});
  assert.deepEqual(ref.annotations,[screenshotNote]);
  ui.find(n=>n.type==='attachment').props.edit();
  await ui.find(n=>n.type==='screenshot-dialog').props.onDone([]);ui.render();
  assert.deepEqual(ui.runtime.attachments,[attachment]);
  assert.deepEqual(references.referencesOf(ui.annotationDraft.read()),[]);
  assert.equal(ui.calls.length,1);
 }finally{ui.close();}
});

test('screenshot AX survives note removal and attachment edits without another upload',async()=>{
 const ax=[{role:'AXStaticText',value:'Synthetic E101'}];
 const ui=fixture({capture:true,request:async path=>{assert.equal(path,'/api/uploads');return ok(screenshotAsset);}});
 try{
  ui.capture({...screenshotResult,ax});
  const dialog=()=>ui.find(n=>n.type==='screenshot-dialog').props;
  assert.deepEqual(dialog().ax,ax);
  await dialog().onDone([screenshotNote],ax);ui.render();
  const [ref]=references.referencesOf(ui.annotationDraft.read());
  assert.deepEqual(ref.ax,ax);
  ui.annotationDraft.remove(references.referenceKey(ref),screenshotNote.id);ui.render();
  assert.deepEqual(references.referencesOf(ui.annotationDraft.read()),[{...ref,annotations:[]}]);
  ui.find(n=>n.type==='attachment').props.edit();
  assert.deepEqual(dialog().ax,ax);
  await dialog().onDone([],dialog().ax);ui.render();
  assert.deepEqual(references.referencesOf(ui.annotationDraft.read()),[{...ref,annotations:[]}]);
  assert.equal(ui.runtime.attachments.length,1);assert.equal(ui.calls.length,1);
 }finally{ui.close();}
});

test('cancelling a delayed screenshot only discards a confirmed upload and reuses the original identity after uncertainty',async()=>{
 const delayed=deferred();let uploads=0;
 const ui=fixture({capture:true,request:async path=>path==='/api/uploads'?++uploads===1?delayed.promise:ok(screenshotAsset):ok({state:'removed'})});
 try{
  ui.capture(screenshotResult);
  const dialog=ui.find(n=>n.type==='screenshot-dialog').props;
  const finishing=dialog.onDone([screenshotNote]);await tick();
  await dialog.onCancel();assert.equal(ui.runtime.attachments.length,0);
  assert.deepEqual(ui.calls.map(call=>call.path),['/api/uploads']);
  delayed.reject(Error('connection lost'));
  await assert.rejects(finishing,/暂存结果待确认/);
  assert.deepEqual(ui.calls.map(call=>call.path),['/api/uploads']);
  await dialog.onDone([]);ui.render();
  assert.equal(ui.calls[0].headers['X-Homer-Upload'],ui.calls[1].headers['X-Homer-Upload']);
  assert.equal(JSON.parse(ui.calls[2].body).assetId,screenshotAsset.assetId);
  assert.equal(ui.runtime.attachments.length,0);assert.deepEqual(references.referencesOf(ui.annotationDraft.read()),[]);
 }finally{ui.close();}
});

for(const edited of [false,true])test('late screenshot rejection with unchanged history '+(edited?'keeps newer draft':'restores original draft'),async()=>{
 let receipt='gateway_stored';
 const ui=fixture({capture:true,request:async(path,options)=>{
  if(path==='/api/uploads')return ok(screenshotAsset);
  const {requestIds}=JSON.parse(options.body);
  return ok({acceptedRequestIds:receipt==='accepted'?requestIds:[],statuses:requestIds.map(requestId=>({requestId,state:receipt,error:'preview_source_mismatch'}))});
 }});
 try{
  ui.state.history={page:{revision:1}};ui.render();
  ui.capture(screenshotResult);await ui.find(n=>n.type==='screenshot-dialog').props.onDone([screenshotNote]);ui.render();
  submit(ui);await tick();ui.render();
  assert.equal(ui.sends.length,1);assert.equal(ui.runtime.attachments.length,0);
  assert.deepEqual(ui.sends[0][0].attachments,[{assetId:screenshotAsset.assetId,revision:1}]);
  assert.deepEqual(ui.sends[0][0].resourceReferences[0].annotations,[screenshotNote]);
  if(edited){ui.runtime.text='new work';ui.render();}
  receipt='rejected';ui.props.state={...ui.state};ui.render();await tick();ui.render();await tick();
  assert.equal(ui.runtime.text,edited?'new work':'draft');
  assert.equal(ui.runtime.attachments.length,edited?0:1);
  assert.deepEqual(references.referencesOf(ui.annotationDraft.read())[0]?.annotations,edited?undefined:[screenshotNote]);
  assert.equal(ui.sends.length,1);
  const receiptReads=()=>ui.calls.filter(call=>call.path==='/api/history/receipts').length;
  const settledReads=receiptReads();
  for(let i=0;i<20;i++){ui.props.state={...ui.props.state};ui.render();await tick();}
  assert.equal(receiptReads(),settledReads,'state updates must not poll an already handled rejection');
  if(!edited){
   receipt='accepted';ui.runtime.text='reviewed screenshot';submit(ui);await tick();ui.render();
   assert.equal(ui.sends.length,2);
   assert.equal(ui.sends[1][0].requestId,ui.sends[0][0].requestId);
   assert.equal(ui.cache.has('homer-unconfirmed:'+ui.state.threadId),false);
  }
 }finally{ui.close();}
});

test('a lost screenshot send response checks the receipt without a new state event or another send',async()=>{
 const response=deferred(),sends=[];
 const ui=fixture({capture:true,request:async(path,options)=>path==='/api/uploads'?ok(screenshotAsset):
  ok({acceptedRequestIds:JSON.parse(options.body).requestIds,statuses:[]})});
 try{
  ui.state.history={page:{revision:1}};ui.render();
  ui.capture(screenshotResult);await ui.find(n=>n.type==='screenshot-dialog').props.onDone([screenshotNote]);ui.render();
  ui.props.onSend=input=>{sends.push(input);return response.promise;};
  submit(ui);await tick();
  assert.equal(ui.calls.filter(call=>call.path==='/api/history/receipts').length,0);
  response.reject(Error('connection lost'));await tick();ui.render();
  const receipt=ui.calls.filter(call=>call.path==='/api/history/receipts');
  assert.deepEqual(receipt.map(call=>JSON.parse(call.body).requestIds),[[sends[0].requestId]]);
  assert.equal(sends.length,1);
  assert.equal(ui.cache.has('homer-unconfirmed:'+ui.state.threadId),false);
 }finally{ui.close();}
});

for(const count of [0,1,81])for(const behavior of ['inspect','ignore'])test('composer sends one current request without replaying historical receipts: '+count+' '+behavior,async()=>{
 const f=await recoveryFixture(count);let ui;
 try{
  f.behavior=behavior;const bridge=homerWebBridge(f.app),ids=f.originals.map(item=>item.id);let reads=0;
  const receipts=()=>f.app.store.db.prepare('SELECT * FROM agent_receipts WHERE messageId IN (SELECT value FROM json_each(?)) ORDER BY messageId').all(JSON.stringify(ids));
  const original=receipts(),runs=f.app.store.db.prepare('SELECT * FROM runs ORDER BY id').all();
  const text=count&&behavior==='inspect'?'inspect '+ids[0]:'Handle my current request';
  ui=fixture({text,running:false,queueRead:async(path,input)=>{reads++;assert.equal(path,'/api/history/queue');return bridge.history.dispatchQueue(input);}});
  Object.assign(ui.state,await bridge.history.state());ui.render();await tick();ui.render();
  assert.equal(ui.editor().props.disabled,false,'old receipts cannot disable the new user input');
  assert.equal(ui.editor().props.placeholder,count?'发送消息，说明如何继续…':'说说你想办的事…');
  if(count){assert.equal(ui.find(n=>n.props?.className==='queue-toggle').props['aria-expanded'],false);assert.deepEqual(ui.find(n=>n.type==='queue-rows').props.messages.map(item=>item.id),ids.slice(0,80));}
  else assert.equal(nodes(ui.render()).some(n=>n.props?.className==='queue-toggle'),false);
  let sent;ui.props.onSend=async input=>{sent=input;f.app.submitMessage(input);};submit(ui);await tick();await f.app.idle();
  assert.ok(sent,'the production composer sends a real user input');assert.equal(f.turns.length,1);assert.equal(f.turns[0].requestId,sent.requestId);
  assert.deepEqual(f.calls.map(call=>call.tool),count&&behavior==='inspect'?['work_inspect','worker_read']:[]);
  assert.deepEqual(receipts(),original,'original unknown receipts are preserved, without a manual ACK');assert.deepEqual(f.app.store.db.prepare('SELECT * FROM runs ORDER BY id').all(),runs,'reading history launches no new execution');
  Object.assign(ui.state,await bridge.history.state());ui.refreshQueue();await tick();ui.render();await tick();
  assert.equal(ui.editor().props.disabled,false);assert.ok(ui.state.messages.some(message=>message.text.includes('Synthetic user requirement handled')));
  if(count)assert.equal(ui.find(n=>n.props?.className==='queue-toggle').props['aria-expanded'],false);
  assert.ok(reads<=6,'history size cannot create a read or model turn per receipt');
  await f.reopen();assert.equal(f.turns.length,1,'restart cannot replay the old receipts');
 }finally{ui?.close();await f.close();}
});

for(const scenario of ['paused','ready','unowned','active','recoverable'])test('real Worker receipt drives collapsed queue and continuation placeholder: '+scenario,async()=>{
 const f=historyFixture(0);let ui;
 try{
  f.inputs.accept({requestId:'source',text:'Synthetic authority'});
  const source=f.inputs.claim();f.inputs.started(source.messageId,source.revision,'synthetic-generation','synthetic-native');f.inputs.finish(source.messageId,source.revision,'completed');
  const agentId=f.store.meta('mainAgentId');
  const actor={agentId,threadId:'synthetic-history',sourceRequestId:'source'};
  const task=f.tasks.createTask(actor,{operationId:'task',goal:'Synthetic work',authority:{sourceRequestId:'source',description:'Synthetic work only',materials:[],resultIds:[]}});
  const worker=f.tasks.workerOpen(actor,{operationId:'worker',taskId:task.taskId,text:'Synthetic work'});
  const run=f.tasks.claim(worker.runId);f.tasks.bind(run.id,run.epoch,'worker-thread','worker-turn');
  const notice=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Synthetic report'},true);
  if(scenario==='unowned'||scenario==='active'||scenario==='recoverable'){
   const claimed=f.inputs.claim([],'all');assert.equal(claimed.messageId,notice.messageId);
   f.inputs.uncertain(claimed.messageId,claimed.revision);
   if(scenario!=='unowned'){
    f.processes.start({id:'old-process',threadId:'synthetic-history',sourceKind:'worker',sourceMessageIds:[notice.messageId],messageId:'old-process'},'old-turn');
    f.processes.finish('old-process','unknown',scenario==='recoverable'?'host:restart:engine_closed':undefined);
   }
  }
  const cutoff=Number(f.store.db.prepare('SELECT max(seq) n FROM agent_messages').get().n);
  const inputs=new MainInputs(f.tasks,f.history,undefined,undefined,{pausedThroughSeq:cutoff});
  if(scenario==='ready')inputs.resumeWorkerMessages(cutoff+1);
  const reader=new WebHistoryPages(f.history,f.processes,inputs),host=Object.create(Homer.prototype);
  Object.assign(host,{...f,inputs,webReadEpoch:'synthetic-epoch',registerWebSurface(){},webHistoryPages:()=>reader,onStateChange(){return()=>{};},media:{view(){throw Error('unexpected_media');}},conversationControlState:()=>({isRunning:false,activeMessageId:null})});
  const bridge=homerWebBridge(host),awaiting=scenario==='paused'||scenario==='recoverable';
  const receipts=()=>f.store.db.prepare('SELECT * FROM agent_receipts ORDER BY messageId').all();
  const originalReceipts=receipts(),originalCount=f.store.db.prepare('SELECT count(*) n FROM agent_messages').get().n;
  const open=async()=>{
   const next=fixture({text:'',running:false,queueRead:async(path,input)=>{assert.equal(path,'/api/history/queue');return bridge.history.dispatchQueue(input);}});
   Object.assign(next.state,await bridge.history.state());next.render();await tick();next.render();return next;
  };
  ui=await open();
  const toggle=()=>ui.find(n=>n.props?.className==='queue-toggle');
  assert.equal(ui.editor().props.disabled,false,'old Worker receipts cannot disable input');
  assert.equal(!!ui.state.queueDispatch.awaitingUser,awaiting);
  assert.equal(ui.editor().props.placeholder,awaiting?'发送消息，说明如何继续…':'说说你想办的事…');
  assert.equal(toggle().props['aria-expanded'],false);
  assert.equal(ui.find(n=>n.type==='div'&&n.props.id==='queue-id').props.hidden,true);
  const items=ui.find(n=>n.type==='queue-rows').props.messages;
  assert.deepEqual(items.map(item=>item.id),[notice.messageId]);
  toggle().props.onClick();assert.equal(toggle().props['aria-expanded'],true);
  Object.assign(ui.state,await bridge.history.state());ui.refreshQueue();await tick();ui.render();await tick();
  assert.equal(toggle().props['aria-expanded'],true,'background refresh preserves manual expansion');
  toggle().props.onClick();ui.refreshQueue();ui.render();await tick();
  assert.equal(toggle().props['aria-expanded'],false,'background refresh preserves manual collapse');
  toggle().props.onClick();
  ui.close();ui=await open();assert.equal(toggle().props['aria-expanded'],false,'reopening resets expansion');
  assert.deepEqual(receipts(),originalReceipts,'loading and rendering never changes a receipt');
  if(scenario==='recoverable'){
   ui.props.connected=false;assert.equal(ui.editor().props.placeholder,'连接恢复后继续发送，草稿会保留');
   ui.props.connected=true;ui.preview().appendQuote({messageId:'source',text:'Synthetic quotation'});
   assert.equal(ui.editor().props.placeholder,'说说你对这段原文的要求…');
   const question={id:'recovery-question',question:'Synthetic question?',kind:'question'};
   ui.state.interactions=[question];ui.props.answerTarget=question;
   assert.equal(ui.editor().props.placeholder,'回答上面的问题…');
   ui.props.connected=false;assert.equal(ui.editor().props.placeholder,'回答上面的问题…');
   ui.props.connected=true;ui.button('退出答复').props.onClick();ui.state.interactions=[];
   ui.button('删除引用 1').props.onClick();
   inputs.resumeWorkerMessages(cutoff+1);Object.assign(ui.state,await bridge.history.state());
   assert.equal(ui.editor().props.placeholder,'发送消息，说明如何继续…','resuming pending work does not hide unresolved history');
   assert.equal(inputs.runnableHead('all'),undefined,'uncertain history is never offered again');
   assert.deepEqual(receipts(),originalReceipts,'ordinary rendering cannot consume uncertain history');
  }
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM agent_messages').get().n,originalCount,'no messages are resent');
  assert.equal(ui.sends.length,0);assert.deepEqual(ui.calls,[]);
 }finally{ui?.close();f.close();}
});

test('ordinary whole-message quotes append to the main draft with stable IDs and delete only the chosen entry',()=>{
 const original={messageId:'source',text:'full source',annotation:''};
 const f=fixture({draft:{text:'keep text',quotes:[original],requestId:'quote-owner'}});
 f.preview().appendQuote({messageId:'replacement',text:'replacement source'});f.render();
 assert.deepEqual(draftQuotesOf(f).map(({draftId,...q})=>q),[original,{messageId:'replacement',text:'replacement source',annotation:''}]);
 f.button('删除引用 1').props.onClick();f.render();assert.equal(draftQuotesOf(f).length,1);
 f.button('删除引用 1').props.onClick();f.render();assert.deepEqual(draftQuotesOf(f),[]);
 assert.equal(f.runtime.text,'keep text');f.close();
});

test('retired queue editor restores ordinary original without exposing or rewriting the archive',()=>{
 const original={text:'ordinary original',quotes:[{messageId:'s',text:'original quote',annotation:''}]};
 const queueEditor={item:{input:{requestId:'queued',text:'old edit'}},text:'old edit',quotes:[],attachments:[],original};
 const f=fixture({queueEditor});
 assert.equal(f.runtime.text,original.text);assert.deepEqual(draftQuotesOf(f).map(({draftId,...q})=>q),original.quotes);
 assert.deepEqual(f.cache.get('homer-queue-editor:'+f.state.threadId),queueEditor);
 assert.equal(nodes(f.render()).some(n=>n.type==='legacy-panel'),false);assert.equal(f.sends.length,0);f.close();
});
test('ordinary draft takes priority and legacy multi quote original restores structurally without altering archive',()=>{
 const original={text:'old ordinary draft',quotes:[{messageId:'a',text:'old first',annotation:'old note'},{messageId:'b',text:'old second',annotation:''}]};
 const queueEditor={item:{input:{requestId:'queued-restored',text:'queued text'}},text:'queued text',quotes:[],attachments:[],original};
 const f=fixture({queueEditor});
 assert.equal(f.runtime.text,'old ordinary draft');assert.deepEqual(draftQuotesOf(f).map(({draftId,...q})=>q),original.quotes);
 assert.equal(f.runtime.quote,undefined);assert.deepEqual(f.cache.get('homer-queue-editor:'+f.state.threadId),queueEditor);f.close();
 const g=fixture({draft:{text:'new ordinary draft',quotes:[]},queueEditor});assert.equal(g.runtime.text,'new ordinary draft');assert.deepEqual(g.cache.get('homer-queue-editor:'+g.state.threadId),queueEditor);g.close();
});

test('production send retains exact pending snapshot with no manual entry and acceptance cannot erase newer draft',async()=>{
  const f=fixture({draft:{text:'full draft',quotes:[{messageId:'source',text:'original\nquote',annotation:''}],requestId:'original-request',attachments:[asset]}});
  await tick();f.render();submit(f);await tick();
  assert.equal(f.sends.length,1);assert.equal(f.sends[0][1],undefined);
  assert.deepEqual(f.sends[0][0],{requestId:'original-request',text:'full draft',quotes:[{messageId:'source',text:'original\nquote',annotation:''}],attachments:[{assetId:asset.assetId,revision:1}]});
  f.runtime.text='next draft';f.render();await tick();
  assert.equal(f.sends.length,1);assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId)[0].input,f.sends[0][0]);
  assert.equal(nodes(f.render()).some(n=>n.props?.children==='核对并重试'||n.props?.className==='unconfirmed-inputs'||n.props?.className==='composer-run-line'),false);
  f.state.acceptedRequestIds=['another-id'];f.render();assert.equal(f.cache.get('homer-unconfirmed:'+f.state.threadId).length,1);
  f.state.acceptedRequestIds=['original-request'];f.render();assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);assert.equal(f.runtime.text,'next draft');f.close();
});

test('consecutive queued sends clear long text, quote and attachments while retaining separate immutable requests',async()=>{
  const text='long draft\n'.repeat(30),quote={messageId:'source',text:'full original quote',annotation:''};
  const f=fixture({running:true,draft:{text,quotes:[quote],requestId:'first-queued',attachments:[asset]}});
  await tick();f.render();submit(f);await tick();
  f.runtime.text='second queued draft';submit(f);await tick();f.render();
  assert.equal(f.sends.length,2);
  assert.equal(f.sends[0][0].text,text);
  assert.deepEqual(f.sends[0][0].quotes,[{messageId:'source',text:'full original quote',annotation:''}]);
  assert.deepEqual(f.sends[0][0].attachments,[{assetId:asset.assetId,revision:1}]);
  assert.equal(f.sends[1][0].text,'second queued draft');
  assert.notEqual(f.sends[1][0].requestId,f.sends[0][0].requestId);
  assert.equal(f.sends[1][0].quote,undefined);assert.equal(f.sends[1][0].attachments,undefined);
  assert.equal(f.runtime.text,'');assert.deepEqual(f.runtime.attachments,[]);
  assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId).map(item=>item.input),f.sends.map(([input])=>input));
  assert.equal(f.focuses,2);f.close();
});

test('production composer queues a draft and ignores a repeated click on the pause action',t=>{
  const quote={messageId:'source',text:'原文',annotation:''};
  const f=fixture({draft:{text:'请核对',quotes:[quote]}});
  t.after(()=>f.close());
  Object.assign(f.state,{mainPause:null,mainActivity:{stage:'native',processId:'process',turnId:'turn'},history:{readEpoch:'epoch',page:{revision:1}}});
  const action=(label,type)=>{
    const buttons=nodes(f.find(node=>node.props.className==='composer-actions')).filter(node=>node.type==='button');
    assert.deepEqual(buttons.map(node=>[node.props['aria-label'],node.props.type,node.props.disabled]),[[label,type,false]]);
    return buttons[0].props;
  };
  assert.equal(action('排队发送','submit').onClick,undefined);
  submit(f);
  assert.equal(f.sends.length,1);
  assert.equal(f.sends[0][0].text,'请核对');
  assert.deepEqual(f.sends[0][0].quotes,[quote]);
  assert.equal(f.calls.some(call=>call.path==='/api/main/control'),false);
  const pause=action('暂停主对话','button');
  pause.onClick({detail:2});
  pause.onClick({detail:3});
  assert.equal(f.calls.some(call=>call.path==='/api/main/control'),false);
  pause.onClick({detail:1});
  assert.deepEqual(JSON.parse(f.calls.find(call=>call.path==='/api/main/control').body),
    {threadId:f.state.threadId,readEpoch:'epoch',action:'pause',processId:'process',turnId:'turn'});
});

test('production submit guards empty/quote only, upload busy, uncertain upload and acceptance fence',async()=>{
  const f=fixture({text:'   ',draft:{text:' ',quotes:[{messageId:'s',text:'source',annotation:''}]}});
  submit(f);assert.equal(f.sends.length,0);f.runtime.text='new';f.props.connected=false;submit(f);assert.equal(f.sends.length,0);f.close();
  const gate=deferred();const g=fixture({request:()=>gate.promise});
  const upload=g.editor().props.onFiles([new File(['x'],'note.txt')]);g.render();submit(g);assert.equal(g.sends.length,0);
  gate.reject(Error('uncertain'));await upload;await tick();g.render();submit(g);assert.equal(g.sends.length,0);g.close();
});

test('production sequential partial upload retries original upload ID, removes only after discard receipt and retains ownership until receipt',async()=>{
  const discard=deferred();let uploadCount=0;
  const f=fixture({text:'',request:(path,options)=>{
    if(path.endsWith('/discard'))return discard.promise;
    uploadCount++;if(uploadCount===2)throw Error('unknown receipt');
    return {ok:true,json:async()=>({...asset,assetId:uploadCount===1?'image':'note',filename:decodeURIComponent(options.headers['X-Homer-Filename'])})};
  }});
  f.editor().props.onFiles([new File(['image'],'image.png',{type:'image/png'}),new File(['note'],'note.txt')]);await tick();f.render();
  assert.equal(uploadCount,2);assert.equal(f.runtime.attachments.filter(attachmentAsset).length,1);const original=f.calls[1].headers['X-Homer-Upload'];
  f.find(n=>n.type==='attachment'&&n.props.index===1).props.retry();await tick();f.render();assert.equal(f.calls[2].headers['X-Homer-Upload'],original);
  assert.equal(f.calls[0].headers['X-Homer-Request'],f.calls[2].headers['X-Homer-Request']);
  const removing=f.remove('image.png');f.render();assert.equal(f.runtime.attachments.some(a=>a.name==='image.png'),true);
  discard.resolve({ok:true,json:async()=>({})});await removing;await tick();f.render();assert.equal(f.runtime.attachments.some(a=>a.name==='image.png'),false); // Object URL lifetime is covered by the real browser row test.
  submit(f);assert.deepEqual(f.sends[0][0].attachments,[{assetId:'note',revision:1}]);f.close();
});

test('production uncertain-upload discard keeps failed files until acknowledged and validates file limits',async()=>{
  let removing=false;const gate=deferred();const f=fixture({request:path=>{if(path.endsWith('/discard')){removing=true;return gate.promise;}throw Error('lost');}});
  f.editor().props.onFiles([new File(['x'],'note.txt')]);await tick();f.render();const remove=f.remove('note.txt');f.render();assert.equal(removing,true);assert.equal(f.runtime.attachments.length,1);
  gate.resolve({ok:true,json:async()=>({})});await remove;await tick();f.render();assert.equal(f.runtime.attachments.length,0);
  const count=f.calls.length;
  for(const files of [[new File([],'empty.png',{type:'image/png'})],[new File(['x'],'../bad')],[new File([new Uint8Array(8*1024*1024+1)],'large')]]){f.editor().props.onFiles(files);await tick();f.render();}
  assert.equal(f.calls.length,count);f.close();
});

test('production container drop consumes files once, respects editor consumption and exposes running send semantics',async()=>{
  const gate=deferred();const f=fixture({request:()=>gate.promise});
  assert.ok(f.form().props.onDrop,'container blank space accepts drop');
  const file=new File(['x'],'note.txt'),event={defaultPrevented:false,dataTransfer:{types:['Files'],files:[file]},preventDefault(){this.defaultPrevented=true;}};
  f.form().props.onDrop(event);assert.equal(event.defaultPrevented,true);await tick();assert.equal(f.calls.length,1);
  f.form().props.onDrop(event);assert.equal(f.calls.length,1);
  const consumed={...event,defaultPrevented:true};f.form().props.onDrop(consumed);assert.equal(f.calls.length,1);
  assert.equal(f.button('排队发送').props.disabled,true);
  gate.resolve({ok:true,json:async()=>asset});await tick();f.render();assert.equal(f.button('排队发送').props.disabled,false);f.close();
});

test('production acceptance during upgrade keeps text enabled but fences attachment entry',()=>{
  const f=fixture({upgrade:{phase:'preparing',accepting:true}});assert.equal(f.editor().props.disabled,false);
  assert.equal(f.button('添加附件').props.disabled,true);submit(f);assert.equal(f.sends.length,1);f.close();
});

test('production quote removal restores editor focus without changing text; successful send restores focus too',()=>{
  const f=fixture({draft:{text:'keep text',quotes:[{messageId:'s',text:'full source',annotation:''}]}});
  f.button('删除引用 1').props.onClick();
  f.render();assert.equal(f.focuses,1);assert.equal(f.runtime.text,'keep text');
  submit(f);assert.equal(f.focuses,2);assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].quote,undefined);f.close();
});

test('Lexical focus registers only for the mounted editor, skips scrolling, respects disabled input and cleans up',()=>{
 const focus={current:null},calls=[];let cleanup,editable=true;
 const editor={isEditable:()=>editable,getRootElement:()=>null,update(fn,options){calls.push(options);fn();},focus(){calls.push('focus');}};
 const plugin=productionFunction(new URL('../ui/homer-composer-input.tsx',import.meta.url),'HomerFocusPlugin',{
  useLexicalComposerContext:()=>[editor],useContext:()=>focus,ComposerInputFocusContext:{},useLayoutEffect:fn=>{cleanup=fn();},
  $addUpdateTag:tag=>calls.push(tag),SKIP_SCROLL_INTO_VIEW_TAG:'skip-scroll-into-view',
 });
 plugin();assert.deepEqual(calls,[],'mounting or restoring quote state never requests focus');
 focus.current();assert.deepEqual(calls,[{discrete:true},'skip-scroll-into-view','focus']);
 editable=false;focus.current();assert.equal(calls.length,3);
 cleanup();assert.equal(focus.current,null);
});

test('production Lexical commands preserve IME, modified Enter, mixed clipboard text and consumed drop',()=>{
  const commands=new Map();let submissions=0,files=0,inserted='',paragraphs=0,composing=false;
  const editor={setEditable(){},isComposing:()=>composing,getRootElement:()=>({closest:()=>({requestSubmit(){submissions++;}})}),registerCommand:(name,callback)=>{commands.set(name,callback);return ()=>{};}};
  const bindings={useLexicalComposerContext:()=>[editor],useAuiState:()=>false,useEffect:fn=>fn(),mergeRegister:()=>()=>{},KEY_DOWN_COMMAND:'key',PASTE_COMMAND:'paste',DROP_COMMAND:'drop',COMMAND_PRIORITY_CRITICAL:4,$getSelection:()=>({insertRawText:text=>{inserted=text;},insertParagraph:()=>paragraphs++}),$isRangeSelection:()=>true,ClipboardEvent:class ClipboardEvent{}};
  const inputPath=new URL('../ui/homer-composer-input.tsx',import.meta.url);
  const plugin=productionFunction(inputPath,'HomerInputPlugin',{...bindings,mobileView:false});
  plugin({onFiles(){files++;}});
  const key=extra=>({key:'Enter',shiftKey:false,ctrlKey:false,altKey:false,metaKey:false,keyCode:13,isComposing:false,preventDefault(){this.defaultPrevented=true;},...extra});
  for(const flags of [{isComposing:true},{keyCode:229},{shiftKey:true},{ctrlKey:true},{metaKey:true},{altKey:true}])commands.get('key')(key(flags));
  composing=true;commands.get('key')(key());composing=false;assert.equal(submissions,0);
  commands.get('key')(key());assert.equal(submissions,1);
  const event=new bindings.ClipboardEvent();Object.assign(event,{clipboardData:{files:[new File(['x'],'note')],getData:()=> 'clipboard text'},preventDefault(){this.defaultPrevented=true;}});
  commands.get('paste')(event);assert.equal(inserted,'clipboard text');assert.equal(files,1);
  commands.get('drop')({defaultPrevented:true});assert.equal(files,1);
  plugin({disabled:true,onFiles(){files++;}});commands.get('paste')(event);commands.get('key')(key());assert.equal(files,1);assert.equal(submissions,1);
  const mobilePlugin=productionFunction(inputPath,'HomerInputPlugin',{...bindings,mobileView:true});
  mobilePlugin({});
  const mobileEnter=key();
  assert.equal(commands.get('key')(mobileEnter),false,'Lexical handles Enter in the mobile App');
  assert.equal(mobileEnter.defaultPrevented,undefined);
  assert.equal(submissions,1,'mobile Enter does not submit the form');
  mobilePlugin({skillPopover:{current:{hidden:false,querySelector:()=>null}}});
  assert.equal(commands.get('key')(key()),true);
  assert.equal(paragraphs,1,'mobile Enter inserts a newline when the picker has no candidate');
  assert.equal(submissions,1);
});

test('answer pending and invalid question remain blocked; exit restores ordinary draft with no upper status',async()=>{
 const f=fixture({draft:{text:'ordinary',quotes:[]}});await tick();f.render();
 const item={id:'question',question:'What next?',kind:'question'};f.state.interactions=[item];f.props.answerTarget=item;f.render();f.runtime.text='answer';f.render();
 f.cache.set('homer-interaction:'+f.state.threadId+':question:pending',{requestId:'answer-old',text:'answer'});
 assert.equal(f.button('提交答复').props.disabled,true);submit(f);assert.equal(f.sends.length,0);
 const tree=f.render(),form=nodes(tree).findIndex(n=>n.type==='form');
 assert.equal(nodes(tree).slice(0,form).some(n=>n.props?.role==='status'),false);
 f.cache.delete('homer-interaction:'+f.state.threadId+':question:pending');f.state.interactions=[];f.render();assert.equal(f.button('提交答复').props.disabled,true);submit(f);assert.equal(f.sends.length,0);
 f.button('退出答复').props.onClick();f.render();assert.equal(f.runtime.text,'ordinary');assert.equal(f.props.answerTarget,undefined);f.close();
});
test('automatic receipt lookup removes only exact accepted request and preserves later draft',async()=>{
 const old={input:{requestId:'old-request',text:'old immutable'}};let lookups=0;
 const f=fixture({pending:[old],draft:{text:'new draft',quotes:[]},request:async()=>({ok:true,json:async()=>({statuses:[{requestId:'old-request',state:'unconfirmed'}],acceptedRequestIds:++lookups===1?['unrelated']:['old-request']})})});
 f.state.history={page:{revision:1}};f.render();await tick();f.render();assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId),[old]);
 f.props.connected=false;f.render();f.props.connected=true;f.state.history.page.revision=2;f.render();await tick();f.render();assert.equal(f.sends.length,0);assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);
 assert.equal(f.runtime.text,'new draft');assert.ok(f.calls.some(c=>c.path==='/api/history/receipts'));f.close();
});

const textReference={kind:'text',source:{kind:'attachment',messageId:'message-notes',assetId:'asset-00000000-0000-4000-8000-000000000001',revision:1,sha256:'a'.repeat(64),title:'notes.txt'},annotations:[{id:'n',text:'Source excerpt',comment:'My remark',anchor:{format:'preview-text-v1',representation:'plain',start:0,end:14,exact:'Source excerpt',prefix:'',suffix:''}}]};
const ordinaryQuote={messageId:'source-message',text:'Visible quote'};
test('production ordinary composer accepts both orders and selection entry; removing one owner keeps the other and body',async()=>{
 for(const first of ['resource','quote']){
  const f=fixture({text:'Body'});await tick();f.render();
  if(first==='quote')f.preview().appendQuote(ordinaryQuote);f.render();
  await f.preview().add(textReference);f.render();
  if(first==='resource'){
   const Toolbar=productionFunction(appPath,'HomerSelectionToolbar',{useComposerInputFocus:()=>()=>{},useContext:()=>f.preview(),PreviewActionsContext:{},captureSourceQuoteSelection:()=>({quote:ordinaryQuote}),document:{getElementById:()=>null},window:{getSelection:()=>({removeAllRanges(){}})},SelectionToolbar:{Root:'selection-root',Quote:'selection-quote'},MessageCirclePlus:'icon'});
   let blocked=false;Toolbar().props.onClickCapture({target:{closest:()=>true},preventDefault(){blocked=true;},stopPropagation(){blocked=true;}});
   assert.equal(blocked,true);await tick();f.render();f.find(n=>n.type==='quote-form').props.onCancel();f.render();f.preview().appendQuote(ordinaryQuote);f.render();
  }
  assert.deepEqual(f.annotationDraft.read().resourceReferences,[textReference]);assert.ok(draftQuotesOf(f).some(q=>q.messageId===ordinaryQuote.messageId));
  f.find(n=>n.type==='annotation-chips').props.onRemove(references.referenceKey(textReference),'n');f.render();
  assert.ok(draftQuotesOf(f).some(q=>q.messageId===ordinaryQuote.messageId));assert.equal(f.runtime.text,'Body');assert.equal(references.referencesOf(f.annotationDraft.read()).length,0);
  await f.preview().add(textReference);f.button('删除引用 1').props.onClick();f.render();
  assert.deepEqual(f.annotationDraft.read().resourceReferences,[textReference]);assert.equal(f.runtime.text,'Body');
  f.close();
 }
});
test('capability 1 keeps both old guards and refuses sending a restored mixed draft; capability 2 sends the same fields',async()=>{
 const f=fixture({collections:1});await tick();f.render();
 await f.preview().add(textReference);f.render();assert.equal(f.preview().canQuote(),false);
 f.annotationDraft.clear();f.preview().appendQuote(ordinaryQuote);f.render();f.render();
 await assert.rejects(f.preview().add(textReference));assert.ok(draftQuotesOf(f).some(q=>q.messageId===ordinaryQuote.messageId));f.close();
 for(const collections of [undefined,1,2]){
  const g=fixture({collections:collections??null,draft:{text:'Body',quotes:[{...ordinaryQuote,annotation:''}],resourceReferences:[textReference],requestId:'mixed'}});await tick();g.render();submit(g);
  assert.equal(g.sends.length,collections===2?1:0);
  if(collections===2){assert.deepEqual(g.sends[0][0].quotes,[{...ordinaryQuote,annotation:''}]);assert.deepEqual(g.sends[0][0].resourceReferences,[textReference]);}
  g.close();
 }
});
test('mixed pending keeps both contexts and metadata through refresh, failure, answer freeze and exact ACK',async()=>{
 const metadata={'note':{n:{selectedText:'Source excerpt'}}};
 const draft={text:'Body',quotes:[{...ordinaryQuote,annotation:''}],resourceReferences:[textReference],htmlMetadata:metadata,requestId:'mixed-owner',attachments:[asset]};
 const f=fixture({draft});await tick();f.render();
 assert.deepEqual(f.cache.get('homer-draft:'+f.state.threadId).htmlMetadata,metadata);
 const item={id:'answer-question',question:'Question?',kind:'question'};f.state.interactions=[item];f.props.answerTarget=item;f.render();
 assert.equal(f.preview().canQuote(),false);await assert.rejects(f.preview().add(textReference));
 assert.equal(f.annotationDraft.remove(references.referenceKey(textReference),'n'),false);
 f.runtime.text='Answer';f.button('退出答复').props.onClick();f.render();
 assert.equal(f.runtime.text,'Body');assert.ok(draftQuotesOf(f).some(q=>q.messageId===ordinaryQuote.messageId));assert.deepEqual(f.annotationDraft.read().resourceReferences,[textReference]);
 f.props.onSend=async(...args)=>{f.sends.push(args);throw Error('unknown ACK');};
 submit(f);await tick();f.render();const pending=f.cache.get('homer-unconfirmed:'+f.state.threadId);
 assert.equal(pending[0].input.requestId,'mixed-owner');assert.deepEqual(pending[0].input.quotes,[{...ordinaryQuote,annotation:''}]);assert.deepEqual(pending[0].input.resourceReferences,[textReference]);assert.equal(f.runtime.quote,undefined);assert.equal(references.referencesOf(f.annotationDraft.read()).length,0);
 f.runtime.text='newer';f.render();f.state.acceptedRequestIds=['unrelated'];f.render();assert.deepEqual(f.cache.get('homer-unconfirmed:'+f.state.threadId),pending);
 const refreshed=fixture({pending,draft:f.cache.get('homer-draft:'+f.state.threadId)});await tick();refreshed.render();assert.equal(refreshed.sends.length,0);assert.equal(refreshed.runtime.text,'newer');assert.deepEqual(refreshed.cache.get('homer-unconfirmed:'+refreshed.state.threadId),pending);
 const input=pending[0].input;assert.equal(client.prepareMessage(input.text,input.quotes,input,()=>assert.fail('same ID'),input.attachments,undefined,input.resourceReferences),input);
 f.state.acceptedRequestIds=['mixed-owner'];f.render();assert.equal(f.runtime.text,'newer');assert.equal(f.cache.has('homer-unconfirmed:'+f.state.threadId),false);f.close();refreshed.close();
});
test('reference preparation counts the complete quote in the existing JSON budget',async()=>{
 const f=fixture({text:'body'});await tick();f.render();
 // Under 48000 resource characters and 24000 authority; UTF-8 snapshot exceeds 96KiB only with quote.
 const large={...textReference,annotations:[{id:'big',text:'中'.repeat(16000),comment:'中'.repeat(10000)}]};
 await f.preview().add(large);f.render();f.annotationDraft.clear();f.preview().appendQuote({messageId:'q',text:'中'.repeat(8000)});f.render();
 await assert.rejects(f.preview().add(large),/96KiB/);f.render();assert.equal(references.referencesOf(f.annotationDraft.read()).length,0);
 assert.equal(draftQuotesOf(f)[0].text,'中'.repeat(8000));assert.equal(f.runtime.text,'body');f.close();
});

test('image preparation reserves its original attachment in the full snapshot budget before upload',async()=>{
 const f=fixture({text:'x'.repeat(10000)});await tick();f.render();
 const large={...textReference,annotations:[{id:'big',text:'中'.repeat(16000),comment:'中'.repeat(10000)}]};
 await f.preview().add(large);f.render();
 const picture={kind:'image',source:{...textReference.source,messageId:'message-image',title:'Image.png'},width:20,height:10,annotations:[{id:'i',region:{x:1,y:1,width:2,height:2},comment:'image note'}]};
 const sentinel={...picture,image:{assetId:'asset-00000000-0000-4000-8000-000000000000',revision:1}};
 const requestId=f.cache.get('homer-draft:'+f.state.threadId).requestId;
 const empty=client.prepareMessage(f.runtime.text,{messageId:'q',text:''},undefined,()=>requestId,[],undefined,[large,sentinel]);
 const space=96*1024-Buffer.byteLength(JSON.stringify(empty))-1;
 assert.ok(space>0&&space<16000);f.runtime.text='中'.repeat(Math.ceil((10000+space+64)/3));f.render();
 await assert.rejects(f.preview().add(picture,new File(['image'],'Image.png',{type:'image/png'})),/96KiB/);
 assert.equal(f.calls.length,0,'oversized image candidate rejected before upload');f.close();
});

test('restored message quote appends while keeping the draft and annotation owner intact',async()=>{
 const f=fixture({text:'Body'});await tick();f.render();await f.preview().add(textReference);f.render();
 const PreviewActionsContext={},TaskMessageOriginContext={};
 const Actions=productionFunction(new URL('../ui/message-details.tsx',import.meta.url),'RuntimeMessageActions',{
  useContext:context=>{
   if(context===PreviewActionsContext)return f.preview();
   assert.equal(context,TaskMessageOriginContext);
   return undefined;
  },PreviewActionsContext,TaskMessageOriginContext,useAuiState:fn=>fn({thread:{isDisabled:false}}),useComposerInputFocus:()=>()=>{},previewQuoteText,hasMessageBody,sourceQuote,sourceMessageText,window:{getSelection:()=>null},useActionBarCopy:()=>({copy(){},isCopied:false}),MessageActions:'actions',MessageTimestamp:'timestamp',
 });
 const tree=Actions({message:{id:'action-source',text:'**Visible** source'},write:async()=>{},busy:false,notice:'',onNotice(){}});
 const actions=nodes(tree).find(n=>n.type==='actions');
 assert.equal(typeof actions.props.onCopy,'function');assert.equal(typeof actions.props.onQuote,'function');actions.props.onQuote();f.render();
 assert.deepEqual(draftQuotesOf(f).map(({draftId,...q})=>q),[{messageId:'action-source',text:'Visible source',whole:true,annotation:''}]);assert.equal(f.runtime.text,'Body');assert.deepEqual(f.annotationDraft.read().resourceReferences,[textReference]);f.close();
});
test('late original upload cannot recreate mixed annotations after the draft epoch ends',async()=>{
 const gate=deferred(),f=fixture({request:()=>gate.promise});await tick();f.render();f.preview().appendQuote(ordinaryQuote);f.render();f.render();
 const picture={kind:'image',source:{...textReference.source,messageId:'message-late',title:'Image.png'},width:20,height:10,annotations:[{id:'i',region:{x:1,y:1,width:2,height:2},comment:'image note'}]};
 const saving=f.preview().add(picture,new File(['image'],'Image.png',{type:'image/png'}));
 f.render();assert.equal(f.annotationDraft.read().preparingImages,undefined);f.annotationDraft.clear();f.preview().appendQuote({messageId:'new',text:'new quote'});f.runtime.text='new body';f.render();
 gate.resolve({ok:true,json:async()=>({...asset,assetId:'asset-00000000-0000-4000-8000-000000000001'})});
 await assert.rejects(saving,/草稿或批注已变化/);f.render();assert.equal(references.referencesOf(f.annotationDraft.read()).length,0);assert.ok(draftQuotesOf(f).some(q=>q.messageId==='new'));assert.equal(f.runtime.text,'new body');f.close();
});

test('finishing an image rechecks the live mixed budget before writing its notes',async()=>{
 const gate=deferred(),f=fixture({text:'x'.repeat(10000),request:()=>gate.promise});await tick();f.render();
 const large={...textReference,annotations:[{id:'big',text:'中'.repeat(16000),comment:'中'.repeat(10000)}]};await f.preview().add(large);f.render();
 const picture={kind:'image',source:{...textReference.source,messageId:'message-race',title:'Image.png'},width:20,height:10,annotations:[{id:'i',region:{x:1,y:1,width:2,height:2},comment:'image note'}]};
 const file=new File(['image'],'Image.png',{type:'image/png'}),key=references.referenceKey(picture);f.annotationDraft.imageFile(key,file);
 const saving=f.preview().add(picture,file);f.render();
 f.runtime.text='中'.repeat(10000);f.render();
 gate.resolve({ok:true,json:async()=>({...asset,assetId:'asset-00000000-0000-4000-8000-000000000001'})});
 await assert.rejects(saving,/96KiB/);f.render();
 assert.deepEqual(f.annotationDraft.read().resourceReferences,[large]);assert.equal(f.annotationDraft.read().preparingImages,undefined);assert.equal(f.runtime.text,'中'.repeat(10000));
 f.runtime.text='short';f.render();await f.preview().add(picture,file);f.render();
 assert.equal(f.annotationDraft.read().resourceReferences.length,2);assert.equal(f.calls.length,1,'confirmed original reused after budget correction');f.close();
});

const draftQuotesOf=f=>f.cache.get('homer-draft:'+f.state.threadId)?.quotes??[];
test('selection comments save without sending, duplicate positions stay independent and edits/cancel/delete preserve all other owners',async()=>{
 const f=fixture({draft:{text:'body',quotes:[],attachments:[asset],resourceReferences:[textReference]}});await tick();f.render();
 const snapshot={quote:ordinaryQuote};
 for(const comment of ['first','second']){
  f.preview().openQuote(snapshot);await tick();f.render();
  f.find(n=>n.type==='quote-form').props.onChange(comment);f.render();
  submit(f);assert.equal(f.sends.length,0,'unfinished editor blocks main submit');
  f.find(n=>n.type==='quote-form').props.onSave();f.render();
 }
 assert.equal(f.sends.length,0);assert.equal(f.runtime.text,'body');assert.equal(f.runtime.attachments.length,1);
 assert.deepEqual(f.annotationDraft.read().resourceReferences,[textReference]);
 let quotes=draftQuotesOf(f);assert.deepEqual(quotes.map(q=>q.annotation),['first','second']);assert.notEqual(quotes[0].draftId,quotes[1].draftId);
 f.button('编辑引用 1').props.onClick({currentTarget:{isConnected:false}});await tick();f.render();
 f.find(n=>n.type==='quote-form').props.onChange('cancelled');f.render();f.find(n=>n.type==='quote-form').props.onCancel();f.render();assert.equal(draftQuotesOf(f)[0].annotation,'first');
 f.button('编辑引用 1').props.onClick({currentTarget:{isConnected:false}});await tick();f.render();f.find(n=>n.type==='quote-form').props.onChange('edited');f.render();f.find(n=>n.type==='quote-form').props.onSave();f.render();
 assert.deepEqual(draftQuotesOf(f).map(q=>q.annotation),['edited','second']);
 f.button('删除引用 2').props.onClick();f.render();assert.deepEqual(draftQuotesOf(f).map(q=>q.annotation),['edited']);
 submit(f);await tick();assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].quotes[0].annotation,'edited');assert.equal('draftId' in f.sends[0][0].quotes[0],false);f.close();
});
test('structured duplicate drafts reload and ordinary answer keeps them frozen until exit',async()=>{
 const draft={text:'body',quotes:[{...ordinaryQuote,annotation:'one',draftId:'a'},{...ordinaryQuote,annotation:'two',draftId:'b'}]};
 const f=fixture({draft});await tick();f.render();assert.equal(f.runtime.text,'body');assert.deepEqual(draftQuotesOf(f),draft.quotes);
 const question={id:'question',question:'Question?',kind:'question'};f.state.interactions=[question];f.props.answerTarget=question;f.render();
 assert.equal(f.preview().canQuote(),false);f.preview().openQuote({quote:ordinaryQuote});f.render();assert.equal(nodes(f.render()).some(n=>n.type==='quote-form'),false);
 f.runtime.text='answer';f.button('退出答复').props.onClick();f.render();assert.equal(f.runtime.text,'body');assert.deepEqual(draftQuotesOf(f),draft.quotes);f.close();
});

test('late quote hashing after cancel or unmount cannot append or replace a newer editor',async()=>{
 const gate=deferred();let calls=0;const f=fixture({completeQuote:value=>++calls===1?gate.promise:Promise.resolve(value.quote)});await tick();f.render();
 f.preview().openQuote({quote:ordinaryQuote});f.render();f.find(n=>n.type==='quote-form').props.onChange('old');f.render();f.find(n=>n.type==='quote-form').props.onCancel();f.render();
 f.preview().openQuote({quote:{messageId:'new',text:'new'}});f.render();
 gate.resolve({...ordinaryQuote,position:{sourceHash:'late'}});await tick();f.render();assert.equal(f.find(n=>n.type==='quote-form').props.excerpt,'new');assert.equal(draftQuotesOf(f).length,0);f.close();
 const late=deferred(),g=fixture({completeQuote:()=>late.promise});await tick();g.render();g.preview().openQuote({quote:ordinaryQuote});g.render();g.close();late.resolve(ordinaryQuote);await tick();assert.equal(draftQuotesOf(g).length,0);
});
test('quote source rejection restores all saved entries only into its own empty cleared draft',async()=>{
 const quotes=[{...ordinaryQuote,annotation:'first',draftId:'a'},{...ordinaryQuote,annotation:'second',draftId:'b'}];
 for(const newer of [false,true]){
  const gate=deferred(),f=fixture({draft:{text:'original',quotes}});await tick();f.render();f.props.onSend=()=>gate.promise;submit(f);
  if(newer){f.preview().appendQuote({messageId:'new',text:'new quote'});f.runtime.text='new body';f.render();}
  gate.reject(Error('quote_source_mismatch'));await tick();f.render();
  assert.equal(f.runtime.text,newer?'new body':'original');assert.deepEqual(draftQuotesOf(f).map(q=>q.annotation),newer?['']:['first','second']);f.close();
 }
});
test('quote count rejects the extra editor but byte overflow is retained until submit',async()=>{
 const quotes=Array.from({length:20},(_,i)=>({...ordinaryQuote,annotation:'comment '+i,draftId:'id-'+i}));
 const f=fixture({draft:{text:'body',quotes}});await tick();f.render();f.preview().openQuote({quote:ordinaryQuote});await tick();f.render();f.find(n=>n.type==='quote-form').props.onChange('twenty-first');f.render();f.find(n=>n.type==='quote-form').props.onSave();f.render();
 assert.match(f.find(n=>n.type==='quote-form').props.error,/20条/);assert.equal(draftQuotesOf(f).length,20);assert.equal(f.sends.length,0);f.close();
 const g=fixture({draft:{text:'中'.repeat(16000),quotes:[{...ordinaryQuote,text:'摘录',annotation:'中'.repeat(16000),draftId:'one'}]}});await tick();g.render();g.preview().openQuote({quote:ordinaryQuote});await tick();g.render();g.find(n=>n.type==='quote-form').props.onChange('中'.repeat(1000));g.render();g.find(n=>n.type==='quote-form').props.onSave();g.render();assert.equal(draftQuotesOf(g).length,2);submit(g);g.render();assert.equal(g.sends.length,0);assert.equal(g.runtime.text.length,16000);assert.ok(nodes(g.render()).some(n=>String(n.props?.children).includes('96KiB')));g.close();
});

test('quote comments share the existing combined intent budget with file annotations',async()=>{
 const f=fixture({draft:{text:'x'.repeat(10000),quotes:[{...ordinaryQuote,annotation:'q'.repeat(13000)}]}});await tick();f.render();
 const reference={...textReference,annotations:[{id:'n',text:'excerpt',comment:'r'.repeat(2000)}]};
 await assert.rejects(f.preview().add(reference),/整体要求/);assert.equal(references.referencesOf(f.annotationDraft.read()).length,0);assert.equal(draftQuotesOf(f)[0].annotation.length,13000);f.close();
});

test('Popover outside dismissal cannot discard an unsaved comment immediately before the main send click',async()=>{
 const f=fixture();await tick();f.render();f.preview().openQuote({quote:ordinaryQuote});await tick();f.render();f.find(n=>n.type==='quote-form').props.onChange('unsaved');f.render();
 f.find(n=>n.props?.className==='composer-area').props.ref.current={contains:node=>!!node?.composer,focus(){}};
 let cancelled=false;f.find(n=>n.type==='popover').props.onOpenChange(false,{reason:'outside-press',event:{target:{composer:true}},cancel(){cancelled=true;}});f.render();submit(f);
 assert.equal(f.sends.length,0);assert.equal(cancelled,true);assert.equal(f.find(n=>n.type==='quote-form').props.value,'unsaved');
 f.find(n=>n.type==='popover').props.onOpenChange(false,{reason:'focus-out',event:{target:{},relatedTarget:{composer:true}},cancel(){}});f.render();submit(f);assert.equal(f.sends.length,0);
 f.find(n=>n.type==='popover').props.onOpenChange(false,{reason:'escape-key',event:{},cancel(){}});f.render();assert.equal(nodes(f.render()).some(n=>n.type==='quote-form'),false);f.close();
});

test('late source rejection cannot replace a newer unsaved quote editor generation, during hashing or after readiness',async()=>{
 for(const hashing of [false,true]){
  const send=deferred(),hash=deferred(),f=fixture({draft:{text:'original',quotes:[{...ordinaryQuote,annotation:'original comment'}]},completeQuote:value=>hashing?hash.promise:Promise.resolve(value.quote)});await tick();f.render();f.props.onSend=()=>send.promise;submit(f);
  f.preview().openQuote({quote:{messageId:'new-source',text:'new excerpt'}});await tick();f.render();f.find(n=>n.type==='quote-form').props.onChange('new unsaved note');f.render();
  send.reject(Error('quote_source_mismatch'));await tick();f.render();assert.equal(f.runtime.text,'');assert.equal(draftQuotesOf(f).length,0);
  hash.resolve({messageId:'new-source',text:'new excerpt'});await tick();f.render();f.find(n=>n.type==='quote-form').props.onSave();f.render();assert.equal(draftQuotesOf(f)[0].annotation,'new unsaved note');assert.equal(draftQuotesOf(f)[0].messageId,'new-source');f.close();
 }
});

test('message quoting is refused while an unsaved quote comment owns the current selection',async()=>{
 const f=fixture({text:'keep text'});await tick();f.render();
 f.preview().openQuote({quote:ordinaryQuote,range:{startContainer:{parentElement:{isConnected:false,closest:()=>null}}}});await tick();f.render();
 assert.equal(f.preview().canQuote(),false);f.preview().appendQuote({messageId:'new-source',text:'new source'});f.render();
 assert.deepEqual(draftQuotesOf(f),[]);assert.equal(f.runtime.text,'keep text');assert.ok(f.find(n=>n.type==='quote-form'));f.close();
});

test('composer records cross-type insertion order and restores it after refresh',async()=>{
 const upload={...asset,assetId:'asset-mixed',filename:'note.txt',kind:'file'};
 const f=fixture({text:'Draft',request:async()=>({ok:true,json:async()=>upload})});await tick();f.render();
 await f.preview().add(textReference);f.render();
 f.editor().props.onFiles([new File(['example'],'note.txt',{type:'text/plain'})]);await tick();f.render();
 f.preview().appendQuote(ordinaryQuote);f.render();
 const draft=f.cache.get('homer-draft:'+f.state.threadId);
 const quote=draft.quotes[0];
 assert.deepEqual(draft.contextOrder,[contextKey('ref',references.referenceKey(textReference),'n'),contextKey('attachment','asset-mixed'),contextKey('quote',quote.draftId)]);
 const projected=nodes(f.render()).filter(node=>node.type==='annotation-chips'||node.type==='attachment'||node.props?.['aria-label']==='编辑引用 1');
 assert.deepEqual(projected.map(node=>node.type),['annotation-chips','attachment','button']);
 f.close();
 const recovered=fixture({draft});await tick();recovered.render();
 const after=nodes(recovered.render()).filter(node=>node.type==='annotation-chips'||node.type==='attachment'||node.props?.['aria-label']==='编辑引用 1');
 assert.deepEqual(after.map(node=>node.type),['annotation-chips','attachment','button']);
 assert.deepEqual(recovered.cache.get('homer-draft:'+recovered.state.threadId).contextOrder,draft.contextOrder);
 recovered.close();
});
test('long excerpts send intact within96KiB; oversized excerpts stay in the draft without sending',async()=>{
 const long='合成原文'.repeat(5000)+'完整尾部';
 const f=fixture({text:'解释'});await tick();f.render();f.preview().appendQuote({messageId:'long-source',text:long});f.render();
 assert.equal(draftQuotesOf(f)[0].text,long);submit(f);await tick();assert.equal(f.sends.length,1);assert.equal(f.sends[0][0].quotes[0].text,long);f.close();
 const huge='中'.repeat(40000),g=fixture({draft:{text:'保留正文',quotes:[{messageId:'huge-source',text:huge,annotation:'',draftId:'huge'}]}});await tick();g.render();submit(g);g.render();
 assert.equal(g.sends.length,0);assert.equal(g.runtime.text,'保留正文');assert.equal(draftQuotesOf(g)[0].text,huge);assert.ok(nodes(g.render()).some(n=>String(n.props?.children).includes('96KiB')));g.close();
});

test('server size rejection restores only its own empty draft and preserves attachment ownership',async()=>{
 for(const newer of [false,true]){
  const gate=deferred(),f=fixture({draft:{text:'original',quotes:[{...ordinaryQuote,annotation:'comment'}]},request:async()=>ok({...asset,filename:'note.txt',kind:'file'})});await tick();f.render();
  f.editor().props.onFiles([new File(['note'],'note.txt')]);await tick();f.render();const attached=f.runtime.attachments.map(attachmentAsset);assert.equal(attached.length,1);
  f.props.onSend=()=>gate.promise;submit(f);
  if(newer){f.runtime.text='new body';f.preview().appendQuote({messageId:'new',text:'new quote'});f.render();}
  gate.reject(Error('request_too_large'));await tick();f.render();
  assert.equal(f.runtime.text,newer?'new body':'original');assert.equal(draftQuotesOf(f)[0].text,newer?'new quote':ordinaryQuote.text);assert.deepEqual(f.runtime.attachments.map(attachmentAsset),newer?[]:attached);assert.equal(f.sends.length,0);f.close();
 }
});

test('local size overflow preserves uploaded attachments and the entire quote before submission',async()=>{
 const f=fixture({text:'keep body',request:async()=>ok({...asset,filename:'note.txt',kind:'file'})});
 f.editor().props.onFiles([new File(['note'],'note.txt')]);await tick();f.render();
 const attachments=[...f.runtime.attachments],text='中'.repeat(40000);f.preview().appendQuote({messageId:'oversize',text});f.render();submit(f);
 assert.equal(f.sends.length,0);assert.equal(f.runtime.text,'keep body');assert.deepEqual(f.runtime.attachments,attachments);assert.equal(draftQuotesOf(f)[0].text,text);f.close();
});

test('schedule chip preserves the ordinary draft and restores after reload; exact ID sends once as ordinary text',async()=>{
 const value={scheduleId:'schedule-12345678-1234-4234-8234-123456789012',label:'同名任务'};
 const f=fixture({text:'请改到明天'});assert.equal(f.preview().selectSchedule(value),true);f.render();
 assert.equal(f.runtime.text,'请改到明天');assert.equal(f.sends.length,0);
 const draft=f.cache.get('homer-draft:'+f.state.threadId);assert.deepEqual(draft.scheduleContext,value);f.close();
 const recovered=fixture({draft});recovered.state.features.scheduleReference=1;await tick();recovered.render();submit(recovered);await tick();recovered.render();
 assert.equal(recovered.sends.length,1);assert.equal(recovered.sends[0][0].text,client.scheduleMessageText('请改到明天',value));
 assert.deepEqual(recovered.sends[0][0].scheduleReference,value);
 assert.equal(recovered.cache.get('homer-draft:'+recovered.state.threadId)?.scheduleContext,undefined);
 const input=recovered.sends[0][0];assert.equal(client.restoreComposerDraft({...draft,requestId:input.requestId},input,true),undefined);
 assert.equal(client.restoreComposerDraft(undefined,input,false).text,'请改到明天');
 assert.deepEqual(client.restoreComposerDraft(undefined,input,false).scheduleContext,value);
 assert.equal(client.restoreComposerDraft(undefined,{...input,scheduleReference:undefined},false).text,input.text);
 assert.equal(client.restoreRejectedSourceDraft({text:'',quotes:[],requestId:'new',scheduleContext:value},input,'new'),undefined);
 recovered.close();
});
test('chip alone cannot send and a composed overflow preserves text and chip; answer editing refuses selection',()=>{
 const value={scheduleId:'schedule-12345678-1234-4234-8234-123456789012',label:'任务'};
 const f=fixture({text:''});f.preview().selectSchedule(value);f.render();submit(f);assert.equal(f.sends.length,0);
 f.runtime.text='a'.repeat(15980);f.render();submit(f);assert.equal(f.sends.length,0);assert.equal(f.runtime.text.length,15980);assert.deepEqual(f.cache.get('homer-draft:'+f.state.threadId).scheduleContext,value);
 const item={id:'answer-schedule',kind:'question',state:'pending',question:'确认吗？'};f.state.interactions=[item];f.props.answerTarget=item;f.render();
 assert.equal(f.preview().selectSchedule({...value,label:'不应写入'}),false);
 f.button('退出答复').props.onClick();f.render();assert.deepEqual(f.cache.get('homer-draft:'+f.state.threadId).scheduleContext,value);f.close();
});

test('a lost duplicate draft reply clears when an older receipt confirms the same snapshot',async()=>{
 const first=deferred(),second=deferred(),receipts=[first,second];
 const draft=await openDesktopComposerDrafts({
  read:async()=>({}),write:()=>receipts.shift().promise,
 },'synthetic-composer');
 const write=draft.write('main',{text:'same'});
 const retry=draft.confirm('main');
 second.resolve(false);
 assert.equal(await retry,false);
 assert.equal(draft.issue('main'),'save');
 first.resolve(true);
 assert.equal(await write,true);
 assert.equal(draft.issue('main'),undefined);
 assert.equal(await draft.write('main',{text:'same'}),true);
});

test('retrying a failed card keeps a same-name neighbour and original upload identity',async t=>{
 const upload=deferred(),file=(n)=>new File([String(n)],'same.txt',{type:'text/plain'});
 let attempts=0;
 const f=fixture({request:async(path,{headers})=>{
  assert.equal(path,'/api/uploads');
  if(++attempts===1)return {ok:false,json:async()=>({error:'engine_protocol_error'})};
  if(attempts===2)return upload.promise;
  assert.fail('only the selected card should retry');
 }});
 t.after(()=>f.close());
 f.editor().props.onFiles([file(1),file(2)],'paste');await tick();f.render();
 const [failed,deferredCard]=f.runtime.attachments;
 assert.notEqual(failed.id,deferredCard.id);
 assert.equal(failed.status.message,'engine_protocol_error');
 assert.equal(nodes(f.render()).some(n=>n.type==='button'&&n.props.children==='重试上传'),false);
 const card=f.find(n=>n.type==='attachment'&&n.props.index===0);
 assert.equal(typeof card.props.retry,'function');
 card.props.retry();card.props.retry();await tick();f.render();
 assert.equal(attempts,2);
 upload.resolve(ok({...asset,filename:'same.txt'}));await tick();f.render();
 assert.deepEqual(f.runtime.attachments.map(a=>a.id),[failed.id,deferredCard.id]);
 assert.equal(f.runtime.attachments[1].status.reason,'upload-paused');
 assert.equal(f.calls[1].headers['X-Homer-Upload'],f.calls[0].headers['X-Homer-Upload']);
 assert.equal(f.sends.length,0);
});

test('attachment failures only retain public short codes on the card',async t=>{
 for(const [source,expected] of [['engine_protocol_error','engine_protocol_error'],['media_storage_full','media_storage_full'],['private_workstation_identity',undefined],['Error: /private/raw/path',undefined]]){
  const f=fixture({request:async()=>({ok:false,json:async()=>({error:source})})});t.after(()=>f.close());
  f.editor().props.onFiles([new File(['bytes'],'a.txt',{type:'text/plain'})],'paste');await tick();f.render();
  assert.equal(f.runtime.attachments[0].status.message,expected);
  assert.equal(nodes(f.render()).some(n=>n.type==='p'&&String(n.props.children).includes(source)),false);
 }
});

test('desktop draft retry isolates independent failed input keys',async()=>{
 const disk=draftDisk({},()=>false),store=await disk.open();
 await store.write('task:a',{text:'A'});
 await store.write('task:b',{text:'B'});
 assert.deepEqual(disk.writes,[ [['task:a',{text:'A'}]], [['task:b',{text:'B'}]] ]);
 assert.equal(await store.write('main',undefined),true);
 await store.confirm('task:a');
 assert.deepEqual(disk.writes.at(-1),[['task:a',{text:'A'}]]);
});

for(const rollbackFails of [false,true])test('desktop task reopening during prewrite preserves a canceled submission: '+rollbackFails,async t=>{
 const id='reopen-original',text='keep this task draft',target={taskId:'a',version:1,title:'A'};
 const gate=deferred();let held=false,owner,active,writable=!rollbackFails;
 const disk=draftDisk({'task:a':{text,requestId:id}},changes=>{
  if(!held&&changes.some(([key,value])=>key==='pending'&&value)){held=true;return gate.promise;}
  return writable||!changes.some(([key,value])=>key==='pending'&&value===null);
 });
 const store=await disk.open(),receipts=new Map();
 const main=fixture({desktopDraft:store,request:async()=>ok({acceptedRequestIds:[]}),composerProps:{
  bindScopedSend(value){owner=value;},
  onScopedReceipt(result){receipts.set(result.input.requestId,result);if(active)active.props.scopeReceipts=new Map(receipts);},
 }});
 t.after(()=>main.close());
 main.state.history={readEpoch:'epoch',page:{revision:1}};main.render();
 const open=()=>{
  const task=fixture({desktopDraft:store,composerProps:{boundTask:target,scopeReceipts:new Map(receipts),submitScoped:(...args)=>owner(...args)}});
  task.state.features.taskReference=2;
  return task;
 };
 const first=active=open();await tick();first.render();submit(first);
 assert.equal(disk.records.get('pending')[0].draft.snapshot.text,text);
 first.close();
 const second=active=open();t.after(()=>second.close());
 await tick();second.render();await tick();second.render();
 assert.equal(second.runtime.text,text);
 gate.resolve(true);await tick();main.render();second.render();await tick();second.render();
 assert.equal(main.sends.length,0);
 assert.equal(second.runtime.text,text);
 assert.equal(second.editor().props.disabled,false);
 assert.equal(disk.records.get('task:a').text,text);
 if(rollbackFails){
  assert.equal(disk.records.get('pending')[0].input.requestId,id);
  assert.equal(store.issue('task:a'),'save');
  assert.equal(store.issue('main'),undefined);
  writable=true;assert.equal(await store.retry('task:a'),true);
  assert.equal(main.sends.length,0);
  assert.equal(store.issue('task:a'),undefined);
 }
 assert.equal(disk.records.has('pending'),false);
 assert.equal((await disk.open()).read('task:a').text,text);
});

test('pending-only cleanup belongs to the accepted task, and retry leaves independent drafts alone',async t=>{
 const taskScope='homer-draft:task:'+JSON.stringify(['synthetic-composer','a']);
 const accepted={input:{requestId:'accepted-in-a',text:'earlier',taskReference:{taskId:'a',version:1,title:'A'}},taskScope};
 const other={input:{requestId:'still-pending',text:'other'}};
 let writable=false;
 const disk=draftDisk({'task:a':{text:'newer',requestId:'new-a'},pending:[accepted,other]},()=>writable);
 const store=await disk.open(),f=fixture({desktopDraft:store,acceptedRequestIds:[accepted.input.requestId]});
 t.after(()=>f.close());
 await tick();f.render();
 assert.deepEqual(disk.writes.at(-1),[['pending',[other]]]);
 assert.equal(store.issue('task:a'),'cleanup');
 assert.equal(store.issue('main'),undefined);
 assert.equal(store.issue('task:b'),undefined);
 await store.write('task:b',{text:'B'});
 assert.equal(store.issue('task:b'),'save');
 writable=true;
 assert.equal(await store.retry('task:a'),true);
 assert.deepEqual(disk.writes.at(-1),[['pending',[other]]]);
 assert.equal(disk.records.get('task:a').text,'newer');
 assert.equal(disk.records.has('task:b'),false);
 assert.equal(store.issue('task:a'),undefined);
 assert.equal(store.issue('task:b'),'save');
 assert.equal(f.sends.length,0);
});

test('desktop composer submits only after the current answer and pending request are confirmed together',async t=>{
 const gate=deferred();
 let attempts=0;
 const disk=draftDisk({main:{text:'ordinary'},'answer:question':{text:'old answer',revision:'old'}},changes=>{
  if(changes.some(([key,value])=>key==='pending'&&value)){
   attempts++;
   return gate.promise;
  }
  return !changes.some(([key,value])=>key==='answer:question'&&value?.text==='latest answer');
 });
 const store=await disk.open(),f=fixture({desktopDraft:store,onSend:()=>new Promise(()=>{})});
 t.after(()=>f.close());
 const item={id:'question',question:'What next?',kind:'question'};
 f.state.interactions=[item];f.props.answerTarget=item;f.render();
 f.runtime.text='latest answer';f.render();
 await tick();assert.equal(store.issue('answer:question'),'save');
 submit(f);f.render();
 const batch=new Map(disk.writes.at(-1));
 assert.equal(attempts,1);
 assert.equal(batch.get('answer:question').text,'latest answer');
 assert.equal(batch.get('pending')[0].answerRevision,batch.get('answer:question').revision);
 assert.equal(f.sends.length,0);
 gate.resolve(true);await tick();f.render();
 assert.equal(f.sends.length,1);
 assert.equal(store.issue('answer:question'),undefined);
});

test('desktop cold task recovery with another task cleanup failure uses its persisted snapshot',async t=>{
 const target={taskId:'a',version:1,title:'A'};
 const scope=id=>'homer-draft:task:'+JSON.stringify(['synthetic-composer',id]);
 const snapshot={text:'original A',requestId:'unknown-a',quotes:[],contextOrder:[],htmlMetadata:{}};
 const unknown={input:{requestId:'unknown-a',text:snapshot.text,taskReference:target},taskScope:scope('a'),
  draft:{snapshot,clearedRequestId:'unknown-a'}};
 const accepted={input:{requestId:'accepted-b',text:'accepted B',taskReference:{...target,taskId:'b'}},taskScope:scope('b')};
 const disk=draftDisk({'task:a':snapshot,pending:[unknown,accepted]},changes=>!changes.some(([key])=>key==='pending'));
 const store=await disk.open();
 const main=fixture({desktopDraft:store,acceptedRequestIds:['accepted-b'],request:async()=>ok({acceptedRequestIds:[]})});
 t.after(()=>main.close());
 await tick();main.render();
 assert.equal(store.issue('task:b'),'cleanup');
 assert.equal(store.issue('task:a'),undefined);
 const task=fixture({desktopDraft:store,composerProps:{boundTask:target}});
 t.after(()=>task.close());
 await tick();task.render();await tick();task.render();
 task.find(n=>n.type==='summary'&&n.props.children==='查看送达情况未确认的消息');
 assert.equal(task.editor().props.disabled,false);
 assert.equal(task.runtime.text,'');
 assert.deepEqual(disk.records.get('pending'),[unknown,accepted]);
 assert.equal(main.sends.length+task.sends.length,0);
 assert.equal(disk.writes.filter(batch=>batch.some(([key])=>key==='pending')).length,1);
});

for(const order of [['save','cleanup'],['cleanup','save']])test('desktop pending issues preserve withdrawal priority: '+order.join(' then '),async()=>{
 let writable=false;
 const disk=draftDisk({pending:[{id:'new'},{id:'old'}]},()=>writable),store=await disk.open();
 await store.update([['pending',[{id:order[0]==='save'?'old':'new'}]]],[['task:a',order[0]]]);
 assert.equal(store.issue('task:a'),order[0]);
 await store.update([['pending',null]],[['task:a',order[1]]]);
 assert.equal(store.issue('task:a'),'save');
 assert.equal(store.issue('main'),undefined);
 writable=true;assert.equal(await store.retry('task:a'),true);
 assert.equal(store.issue('task:a'),undefined);
 assert.equal(disk.records.has('pending'),false);
});

for(const newerConfirmed of [true,false])test('desktop confirmed pending follows write order despite late receipts: '+newerConfirmed,async()=>{
 const receipts=[deferred(),deferred()];let at=0;
 const store=await openDesktopComposerDrafts({read:async()=>({pending:[{id:'initial'}]}),
  write:()=>receipts[at++].promise},'synthetic-composer');
 const first=store.update([['pending',[{id:'older'}]]]);
 const second=store.update([['pending',[{id:'newer'}]]]);
 receipts[1].resolve(newerConfirmed);await second;
 assert.deepEqual(store.readConfirmedPending(),[{id:newerConfirmed?'newer':'initial'}]);
 receipts[0].resolve(true);await first;
 assert.deepEqual(store.readConfirmedPending(),[{id:newerConfirmed?'newer':'older'}]);
 assert.deepEqual(store.read('pending'),[{id:'newer'}]);
});

test('main task cards keep insertion order, refresh in place, and submit only arrays',async t=>{
 const a={taskId:'a',title:'同名',version:1},b={...a,taskId:'b'},updated={...a,title:'修订',version:2};
 const f=fixture({draft:{text:'原文',quotes:[],taskReference:a,contextOrder:[contextKey('task','selected')]}});t.after(()=>f.close());
 await tick();f.state.features.taskReference=2;f.render();
 const draft=()=>f.cache.get('homer-draft:'+f.state.threadId);
 f.preview().appendQuote({messageId:'message',text:'引文'});f.render();
 f.preview().selectTask(b);f.preview().selectTask(updated);f.render();
 assert.deepEqual(draft().taskReferences,[updated,b]);assert.equal('taskReference' in draft(),false);
 assert.deepEqual(draft().contextOrder,[contextKey('task','a'),contextKey('quote',draft().quotes[0].draftId),contextKey('task','b')]);
 f.button('移除事项引用：修订').props.onClick();f.render();assert.deepEqual(draft().taskReferences,[b]);
 f.preview().selectTask(updated);f.render();submit(f);await tick();
 assert.deepEqual(f.sends[0][0].taskReferences,[b,updated]);assert.equal('taskReference' in f.sends[0][0],false);
});

test('legacy hosts keep cited drafts, and new hosts allow 20 distinct tasks plus refresh',async t=>{
 const a={taskId:'a',title:'A',version:1};
 const f=fixture({draft:{text:'原文',quotes:[],taskReferences:[a]}});t.after(()=>f.close());
 await tick();f.state.features.taskReference=1;f.render();
 assert.equal(f.preview().selectTask(a),false);submit(f);assert.equal(f.sends.length,0);assert.equal(f.runtime.text,'原文');
 f.state.features.taskReference=2;f.render();
 for(let i=1;i<20;i++)assert.ok(f.preview().selectTask({...a,taskId:String(i)}));
 assert.equal(f.preview().selectTask({...a,taskId:'extra'}),false);
 assert.ok(f.preview().selectTask({...a,version:2}));f.render();submit(f);await tick();
 assert.equal(f.sends[0][0].taskReferences.length,20);assert.equal(f.sends[0][0].taskReferences[0].version,2);
});

test('removing all but one uses the same array protocol and removing all permits an older host',async t=>{
 const a={taskId:'a',title:'A',version:1},b={...a,taskId:'b',title:'B'};
 for(const legacy of [true,false]){
  const f=fixture({draft:{text:'保留',quotes:[],taskReferences:[a,b]}});t.after(()=>f.close());
  await tick();f.state.features.taskReference=legacy?1:2;f.render();
  f.button('移除事项引用：B').props.onClick();
  if(legacy)f.button('移除事项引用：A').props.onClick();
  submit(f);await tick();
  assert.equal('taskReference' in f.sends[0][0],false);
  if(legacy)assert.equal('taskReferences' in f.sends[0][0],false);
  else assert.deepEqual(f.sends[0][0].taskReferences,[a]);
 }
});

test('desktop legacy pending records normalize once and share the saved snapshot',async()=>{
 const taskReference={taskId:'a',title:'A',version:1},input={requestId:'legacy',text:'hello',taskReference};
 const store=await draftDisk({main:input,pending:[{input,draft:{snapshot:{...input,quotes:[]}}}]}).open();
 const pending=store.read('pending')[0];
 assert.equal(pending.draft.snapshot,store.readConfirmedPending()[0].draft.snapshot);
 for(const item of [store.read('main'),pending.input,pending.draft.snapshot]){
  assert.deepEqual(item.taskReferences,[taskReference]);assert.equal('taskReference' in item,false);
 }
});

for(const code of ['invalid_task_reference','task_reference_stale'])for(const receipt of [false,true])
test('restore the whole task draft after '+code+(receipt?' receipt':' direct rejection'),async t=>{
 const taskReferences=['a','b'].map(taskId=>({title:taskId,taskId,version:1}));
 const f=fixture({draft:{text:'保留原文',quotes:[],taskReferences},onSend:async()=>{throw Error(receipt?'timeout':code);},
   request:async(_,options)=>ok({acceptedRequestIds:[],statuses:JSON.parse(options.body).requestIds.map(requestId=>({requestId,state:'rejected',error:code}))})});
 t.after(()=>f.close());await tick();f.state.features.taskReference=2;
 if(receipt)f.state.history={readEpoch:'epoch',page:{revision:1}};
 f.render();submit(f);await tick();f.render();await tick();f.render();
 assert.equal(f.sends.length,1);assert.equal(f.runtime.text,'保留原文');
 assert.deepEqual(f.cache.get('homer-draft:'+f.state.threadId).taskReferences,taskReferences);
 assert.equal(f.cache.get('homer-unconfirmed:'+f.state.threadId),undefined);
});
