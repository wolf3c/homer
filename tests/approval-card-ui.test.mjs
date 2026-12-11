import test from 'node:test';
import assert from 'node:assert/strict';
import {React,withDom} from './helpers/process-dom.mjs';
import {interactionComponent} from './helpers/approval-ui-loader.mjs';
const h=React.createElement;
const item={id:'approval',runId:'main-native:generation',kind:'authorization',workTitle:'主对话',sourceRequestId:'source',question:'确认本次操作：\n/bin/echo "<script>合成命令</script>"\n工作目录：/synthetic/中文路径',reason:'仅授权当前请求；不授予永久权限或自动重试。'};
const props={item,threadId:'thread',messages:[{id:'original',role:'user',requestId:'source',text:'原始请求'}],acceptedRequestIds:[],verified:true,onError:()=>{},onNotLive:()=>{}};
const button=(d,label)=>d.find(n=>n.tagName==='BUTTON'&&n.textContent===label);
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('main-native uses official card and current-request controls with exact source and safe full text',async()=>withDom(async d=>{
 const Card=interactionComponent(async()=>{});await d.render(h(Card,props));
 assert.ok(d.find(n=>n.attrs['data-slot']==='approval-card'));
 assert.equal(d.all().filter(n=>n.tagName==='BUTTON').length,2);
 assert.equal(d.all().some(n=>n.tagName==='SCRIPT'),false);
 assert.match(d.container.textContent,/<script>合成命令<\/script>/);
 assert.ok(d.find(n=>n.tagName==='A'&&n.attrs.href==='#message-original'));
 assert.doesNotMatch(d.container.textContent,/始终允许|Always allow|永久授权/);
}));
test('structured approval shows the decision facts separately from collapsed technical details',async()=>withDom(async d=>{
 const Card=interactionComponent(async()=>{});
 const approval={title:'允许执行这条命令？',explanation:'测试 Chrome 截图。',scope:'仅批准当前命令。',detailLabel:'查看完整命令',details:'<script>完整命令</script>'};
 await d.render(h(Card,{...props,item:{...item,workTitle:'等待审批的长任务标题',approval}}));
 const details=d.find(n=>n.tagName==='DETAILS');
 assert.ok(details);
 assert.equal('open' in details.attrs,false);
 assert.match(details.textContent,/<script>完整命令<\/script>/);
 assert.match(d.container.textContent,/允许执行这条命令？.*测试 Chrome 截图。.*仅批准当前命令。/s);
 assert.ok(d.find(n=>n.attrs.class==='message-task-title'&&n.textContent==='等待审批的长任务标题'));
 assert.ok(!button(d,'等待审批的长任务标题'));
 assert.equal(d.all().some(n=>n.tagName==='SCRIPT'),false);
}));
test('a Worker approval submits the same explicit decision without a free-text reply',async()=>withDom(async d=>{
 const calls=[],Card=interactionComponent(async(...args)=>{calls.push(args);});
 await d.render(h(Card,{...props,item:{...item,runId:'worker-run',workTitle:'合成事项'}}));
 const approve=button(d,'允许本次操作');assert.ok(approve);
 await d.click(approve);
 assert.equal(calls[0][0],'/api/interactions/approval');
 assert.equal(calls[0][1].text,'允许本次操作');
}));
test('an ungrantable scope offers denial without an unusable approval action',async()=>withDom(async d=>{
 const calls=[],Card=interactionComponent(async(...args)=>{calls.push(args);});
 await d.render(h(Card,{...props,item:{...item,approval:{title:'允许本次文件改动？',scope:'当前入口无法批准。',canApprove:false}}}));
 assert.ok(!button(d,'允许本次操作'));
 await d.click(button(d,'拒绝本次操作'));
 assert.equal(calls[0][1].text,'拒绝本次操作');
}));
for(const label of ['允许本次操作','拒绝本次操作'])test(label+' submits once even before React rerenders',async()=>withDom(async d=>{
 const pending=deferred(),calls=[];const Card=interactionComponent((...args)=>{calls.push(args);return pending.promise;});
 await d.render(h(Card,props));const b=button(d,label);
 await React.act(async()=>{for(let i=0;i<2;i++){const event={type:'click',target:b,button:0,bubbles:true,preventDefault(){},stopPropagation(){}};for(const listener of d.container.listeners.click??[])if(!listener.capture)listener.handler(event);}});
 assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/interactions/approval');assert.equal(calls[0][1].text,label);assert.ok(calls[0][1].requestId);
 assert.ok('disabled' in button(d,label).attrs);assert.doesNotMatch(d.container.textContent,/命令成功|执行成功|Finished|Approved, running/);
 pending.resolve();await d.render(h(Card,props));
}));
test('unverified blocks decisions, unknown receipt retries exact payload across remount, accepted stays locked',async()=>withDom(async d=>{
 const calls=[];const Card=interactionComponent(async(...args)=>{calls.push(args);throw Error('synthetic_unknown');});
 await d.render(h(Card,{...props,verified:false}));assert.ok('disabled' in button(d,'允许本次操作').attrs);await d.click(button(d,'允许本次操作'));assert.equal(calls.length,0);
 await d.render(h(Card,props));await d.click(button(d,'允许本次操作'));assert.equal(calls.length,1);
 await d.remount();await d.render(h(Card,props));await d.click(button(d,'允许本次操作'));assert.deepEqual(calls[1],calls[0]);
 await d.render(h(Card,{...props,acceptedRequestIds:[calls[0][1].requestId]}));assert.ok('disabled' in button(d,'允许本次操作').attrs);
 assert.doesNotMatch(d.container.textContent,/Finished|执行成功|命令成功/);
}));
test('expired callback keeps exact target; an unmounted or changed owner ignores late failures',async()=>withDom(async d=>{
 const expired=[],errors=[];let response=deferred();const Card=interactionComponent(()=>response.promise);
 const p={...props,onNotLive:i=>expired.push(i.id),onError:e=>{if(e)errors.push(e);}};
 await d.render(h(Card,p));await d.click(button(d,'拒绝本次操作'));response.reject(Error('interaction_not_live'));await d.render(h(Card,p));assert.deepEqual(expired,['approval']);
 await d.remount();response=deferred();await d.render(h(Card,p));await d.click(button(d,'允许本次操作'));
 await d.render(h(Card,{...p,threadId:'other-thread',item:{...item,id:'other'}}));response.reject(Error('synthetic_late'));await d.render(h(Card,{...p,threadId:'other-thread',item:{...item,id:'other'}}));assert.deepEqual(errors,[]);
 await d.remount();response=deferred();await d.render(h(Card,p));await d.click(button(d,'允许本次操作'));await d.remount();response.reject(Error('interaction_not_live'));await d.render(h('div'));assert.deepEqual(expired,['approval']);
}));
test('late failure after verification is lost cannot overwrite the connection barrier',async()=>withDom(async d=>{
 const response=deferred(),errors=[],expired=[];const Card=interactionComponent(()=>response.promise);
 const p={...props,onError:e=>{if(e)errors.push(e);},onNotLive:i=>expired.push(i.id)};
 await d.render(h(Card,p));await d.click(button(d,'允许本次操作'));await d.render(h(Card,{...p,verified:false}));
 response.reject(Error('interaction_not_live'));await d.render(h(Card,{...p,verified:false}));assert.deepEqual(errors,[]);assert.deepEqual(expired,[]);
 await d.render(h(Card,p));assert.equal('disabled' in button(d,'允许本次操作').attrs,false,'reconnection permits exact explicit retry');
}));
test('an exact accepted receipt wins over a later lost POST response',async()=>withDom(async d=>{
 const response=deferred(),calls=[],errors=[],expired=[];const Card=interactionComponent((...args)=>{calls.push(args);return response.promise;});
 const p={...props,onError:e=>{if(e)errors.push(e);},onNotLive:i=>expired.push(i.id)};
 await d.render(h(Card,p));await d.click(button(d,'允许本次操作'));
 const accepted={...p,acceptedRequestIds:[calls[0][1].requestId]};await d.render(h(Card,accepted));
 response.reject(Error('synthetic_receipt_lost'));await d.render(h(Card,accepted));
 assert.deepEqual(errors,[]);assert.deepEqual(expired,[]);assert.ok('disabled' in button(d,'允许本次操作').attrs);assert.match(d.container.textContent,/决定已送达/);
}));
test('missing request identity cannot associate an unrelated message that also lacks identity',async()=>withDom(async d=>{
 const Card=interactionComponent(async()=>{});const p={...props,item:{...item,sourceRequestId:null,sourceMessageId:'exact-unloaded'},messages:[{id:'unrelated',role:'user',requestId:null,text:'不属于此审批'}]};
 await d.render(h(Card,p));assert.ok(d.find(n=>n.tagName==='A'&&n.attrs.href==='#message-exact-unloaded'));assert.doesNotMatch(d.container.textContent,/不属于此审批/);
}));

test('ordinary MCP offers refusal and approval without the legacy cancel control',async()=>withDom(async d=>{
 const calls=[],pending=deferred(),Card=interactionComponent((...args)=>{calls.push(args);return pending.promise;}),p={...props,item:{...item,canCancel:true}};
 await d.render(h(Card,{...p,verified:false}));
 assert.ok(!button(d,'取消本次请求'));
 assert.ok('disabled' in button(d,'拒绝本次操作').attrs);
 await d.render(h(Card,p));
 await d.click(button(d,'拒绝本次操作'));
 await d.click(button(d,'拒绝本次操作'));
 assert.equal(calls.length,1);
 assert.equal(calls[0][1].text,'拒绝本次操作');
 assert.ok(calls[0][1].requestId);
 assert.ok('disabled' in button(d,'允许本次操作').attrs);
 pending.resolve();
 await d.render(h(Card,p));
 assert.ok('disabled' in button(d,'拒绝本次操作').attrs);
}));
test('a recovered free answer submits inline and carries the native question ID',async()=>withDom(async d=>{
 const calls=[],Card=interactionComponent(async (...args)=>{calls.push(args);});
 const question={...item,kind:'question',question:'选择导出格式',questions:[{id:'format',question:'选择导出格式',options:[],allowOther:true}]};
 const draft={text:'表格',revision:'saved-answer'};
 const store=new Map([['answer:'+question.id,draft]]);
 const desktopDraft={read:key=>store.get(key),async write(key,value){if(value)store.set(key,value);else store.delete(key);return true;}};
 await d.render(h(Card,{...props,item:question,desktopDraft}));
 assert.ok(d.find(n=>n.tagName==='TEXTAREA'));
 assert.ok(!button(d,'回答此问题'));
 await d.click(button(d,'完成'));
 assert.deepEqual(calls[0][1].questionAnswers,{format:['表格']});
 assert.equal(calls[0][1].text,'表格');
 assert.ok(calls[0][1].requestId);
 assert.equal(store.has('answer:'+question.id),false);
}));

test('an inline receipt stays accepted after clearing the matching pending draft',async()=>withDom(async d=>{
 const calls=[],Card=interactionComponent(async (...args)=>{calls.push(args);throw Error('synthetic_receipt_lost');});
 const question={...item,kind:'question'};
 sessionStorage.setItem('homer-interaction:thread:approval:draft',JSON.stringify({text:'已保存',revision:'draft'}));
 const p={...props,item:question};
 await d.render(h(Card,p));
 await d.click(button(d,'完成'));
 const accepted={...p,acceptedRequestIds:[calls[0][1].requestId]};
 await d.render(h(Card,accepted));
 await d.render(h(Card,accepted));
 assert.match(d.container.textContent,/答复已接收/);
 assert.ok(!button(d,'完成'));
 assert.equal(calls.length,1);
}));

test('late failure from an unmounted inline reply cannot update the new card',async()=>withDom(async d=>{
 const response=deferred(),errors=[],Card=interactionComponent(()=>response.promise);
 const question={...item,kind:'question'};
 sessionStorage.setItem('homer-interaction:thread:approval:draft',JSON.stringify({text:'原答复',revision:'draft'}));
 await d.render(h(Card,{...props,item:question,onError:message=>{if(message)errors.push(message);}}));
 await d.click(button(d,'完成'));
 await d.remount();
 await d.render(h(Card,{...props,item:{...question,id:'next'}}));
 response.reject(Error('synthetic_unknown'));
 await d.render(h(Card,{...props,item:{...question,id:'next'}}));
 assert.deepEqual(errors,[]);
 assert.ok(!button(d,'完成'));
 assert.match(sessionStorage.getItem('homer-interaction:thread:approval:draft'),/"pending"/);
}));

test('a proven inline refusal still unlocks the original card after a read epoch changes',async()=>withDom(async d=>{
 const response=deferred(),Card=interactionComponent(()=>response.promise);
 const question={...item,kind:'question'};
 sessionStorage.setItem('homer-interaction:thread:approval:draft',JSON.stringify({text:'原答复',revision:'draft'}));
 const p={...props,item:question};
 await d.render(h(Card,{...p,readEpoch:'before'}));
 await d.click(button(d,'完成'));
 await d.render(h(Card,{...p,readEpoch:'after'}));
 response.reject(Error('service_upgrading'));
 await d.render(h(Card,{...p,readEpoch:'after'}));
 assert.ok(!('disabled' in button(d,'完成').attrs));
 assert.doesNotMatch(sessionStorage.getItem('homer-interaction:thread:approval:draft'),/"pending"/);
}));

test('pending card task navigation uses the projected task ID even for a task titled 主对话',async()=>withDom(async d=>{
 const taskIds=[],Card=interactionComponent(async()=>{});
 await d.render(h(Card,{...props,item:{...item,taskId:'verified-task'},onOpenTask:id=>taskIds.push(id)}));
 await d.click(button(d,'主对话'));
 assert.deepEqual(taskIds,['verified-task']);
}));

test('a read epoch change before the durable write completes releases the card without sending',async()=>withDom(async d=>{
 const save=deferred(),calls=[],Card=interactionComponent(async (...args)=>{calls.push(args);});
 const draftKey='answer:approval',drafts=new Map([[draftKey,{text:'仍可修改',revision:'saved'}]]);
 const desktopDraft={read:key=>drafts.get(key),write(key,value){drafts.set(key,value);return value?.pending?save.promise:Promise.resolve(true);}};
 const p={...props,item:{...item,kind:'question'},desktopDraft};
 await d.render(h(Card,{...p,readEpoch:'before'}));
 await d.click(button(d,'完成'));
 await d.render(h(Card,{...p,readEpoch:'after'}));
 save.resolve(true);
 await d.render(h(Card,{...p,readEpoch:'after'}));
 assert.ok(!('disabled' in button(d,'完成').attrs));
 assert.equal(drafts.get(draftKey).pending,undefined);
 assert.equal(calls.length,0);
}));

test('a successful inline POST still shows the receipt after a read epoch change',async()=>withDom(async d=>{
 const response=deferred(),Card=interactionComponent(()=>response.promise);
 sessionStorage.setItem('homer-interaction:thread:approval:draft',JSON.stringify({text:'原答复',revision:'draft'}));
 const p={...props,item:{...item,kind:'question'}};
 await d.render(h(Card,{...p,readEpoch:'before'}));
 await d.click(button(d,'完成'));
 await d.render(h(Card,{...p,readEpoch:'after'}));
 response.resolve({fresh:true});
 await d.render(h(Card,{...p,readEpoch:'after'}));
 assert.match(d.container.textContent,/答复已接收/);
 assert.ok(!button(d,'完成'));
}));
