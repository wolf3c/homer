import {test,beforeEach,afterEach} from 'node:test';
let previousStorage;
beforeEach(()=>{previousStorage=globalThis.sessionStorage;const entries=new Map();globalThis.sessionStorage={getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};});
afterEach(()=>{if(previousStorage===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=previousStorage;});
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {buildSync} from 'esbuild';
import React,{act} from 'react';
import {withDom} from './helpers/process-dom.mjs';
import {CHATGPT_MODEL_DEFAULTS,chatgptModelConfig} from '../src/model-config.ts';

// Reuse the existing React DOM harness. Base UI's portal/focus engine needs a
// browser: these adapters exercise our controlled props and actions, not that engine.
const require=createRequire(import.meta.url),focusProps=[];
const uiBase='/ui/'+'a'.repeat(64)+'/';
const dialogContext=React.createContext(null);
const pass=tag=>React.forwardRef(({children,...props},ref)=>React.createElement(tag,{...props,ref},children));
const Button=React.forwardRef(({focusableWhenDisabled:_focusable,...props},ref)=>React.createElement('button',{...props,ref}));
const Dialog={
 Root:({open,onOpenChange,children})=>React.createElement(dialogContext.Provider,{value:{open,onOpenChange}},children),
 Trigger:React.forwardRef(({children,...props},ref)=>{const c=React.useContext(dialogContext);return React.createElement('button',{...props,ref,'aria-haspopup':'dialog','aria-expanded':c.open,onClick:()=>c.onOpenChange(true,{cancel(){}})},children);}),
 Portal:({children})=>React.useContext(dialogContext).open?children:null,
 Popup:({initialFocus,finalFocus,children,...props})=>{focusProps.push({initialFocus,finalFocus});return React.createElement('div',{...props,role:'dialog'},children);},
 Close:({children,...props})=>{const c=React.useContext(dialogContext);return React.createElement('button',{...props,onClick:()=>c.onOpenChange(false,{cancel(){}})},children);},
 Backdrop:pass('div'),Title:pass('h2'),Description:pass('p'),
};
const tabsContext=React.createContext(null);
const Tabs={Root:({value,onValueChange,orientation:_orientation,children,...props})=>React.createElement(tabsContext.Provider,{value:{value,onValueChange}},React.createElement('div',props,children)),List:({activateOnFocus:_activateOnFocus,...props})=>React.createElement('nav',props),Tab:({value,...props})=>{const c=React.useContext(tabsContext);return React.createElement('button',{...props,'data-value':value,role:'tab','aria-selected':c.value===value,onClick:()=>c.onValueChange?.(value)});},Panel:({value,...props})=>React.useContext(tabsContext).value===value?React.createElement('div',{...props,'data-value':value,role:'tabpanel'}):null};
const Popover={Root:({children})=>children,Trigger:pass('button'),Portal:()=>null,Positioner:pass('div'),Popup:pass('div'),Title:pass('h2')};
const primitives={
 '@base-ui/react/dialog':{Dialog},'@base-ui/react/tabs':{Tabs},'@base-ui/react/button':{Button},'@base-ui/react/popover':{Popover},
};
function load(entry='ui/desktop-permissions.tsx'){
 const result=buildSync({entryPoints:[entry],bundle:true,write:false,format:'cjs',platform:'node',jsx:'automatic',loader:{'.png':'dataurl','.svg':'dataurl','.css':'empty'},define:{'import.meta.env.BASE_URL':JSON.stringify(uiBase)},external:['react','react/jsx-runtime',...Object.keys(primitives)],logLevel:'silent'});
 const m={exports:{}};Function('require','module','exports',result.outputFiles[0].text)(name=>primitives[name]??require(name),m,m.exports);return m.exports;
}
let components;
const get=()=>components??=load();
const granted={supported:true,subject:'Homer',accessibility:'granted',screen:'granted'};
const button=(d,label)=>d.find(n=>n.tagName==='BUTTON'&&(n.getAttribute('aria-label')===label||n.textContent===label));
const row=(d,label)=>d.find(n=>n.tagName==='SECTION'&&n.getAttribute('aria-label')===label);
const creditText=new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2}).format;
const pending=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
async function withAppliedChannel(run){
 const {mkdtempSync,rmSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const {DesktopChannels}=await import('../src/desktop-channels.ts'),{bindWechat}=await import('../src/wechat-channel.ts');
 const runtime=mkdtempSync(join(tmpdir(),'homer-channel-ui-'));
 if(process.platform==='win32'){const {secureWindowsDirectory}=await import('../scripts/windows-security.mjs');secureWindowsDirectory(runtime);}
 const http=async(url,init)=>String(url).includes('get_bot_qrcode')?Response.json({ret:0,qrcode:'fixture',qrcode_img_content:'https://ilinkai.weixin.qq.com/fixture'}):
  new Promise((_resolve,reject)=>{const signal=init?.signal;if(signal?.aborted)reject(signal.reason);else signal?.addEventListener('abort',()=>reject(signal.reason),{once:true});});
 const channels=new DesktopChannels(runtime,async(_channel,save)=>save(),http);
 try{
  const key=bindWechat(runtime,{botId:'prior-bot',ownerId:'prior-owner',botToken:'synthetic',baseUrl:'https://ilinkai.weixin.qq.com'});
  channels.manage('remove',{channel:'wechat',key,id:'prior-remove'});
  for(let i=0;i<100&&channels.snapshot().busy;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(channels.snapshot().result?.applied,true);await run(channels);
 }finally{await channels.close();rmSync(runtime,{recursive:true,force:true});}
}
function bridge(checkValue={...granted,accessibility:'not-granted',screen:'not-determined'}){
 const calls=[];return {calls,check:async(...args)=>{calls.push(['check',...args]);return checkValue;},promptAccessibility:async(...args)=>{calls.push(['prompt',...args]);return {ok:true};},openSystemSettings:async(...args)=>{calls.push(['open',...args]);return {ok:true};}};
}
async function panel(d,api){if(api)window.homerDesktopPermissions=api;await d.render(React.createElement(get().DesktopPermissions));}

test('home banner follows the current account without starting a wallet read or login polling',async()=>withDom(async d=>{
 const {MemberNotice}=load('ui/member-notice.tsx');
 let change,memberNotice,polls=0,refreshes=0;
 const dismissed=[];
 window.setInterval=()=>{polls++;};
 window.homerDesktopAccount={
  state:async()=>({source:'website',active:'website',stale:true,native:{pending:true},memberRevision:7,memberNotice}),
  onChange:fn=>{change=fn;return()=>{};},refresh:async()=>{refreshes++;},
  dismissNotice:async input=>{dismissed.push(input);memberNotice=undefined;change();},
 };
 await d.render(React.createElement(MemberNotice));assert.equal(d.container.textContent,'');
 memberNotice='unknown';await act(async()=>change());assert.equal(d.container.textContent,'');
 memberNotice='welcome200-v1';await act(async()=>change());
 assert.equal(d.container.textContent,'登录赠送的 200 积分 已到账');
 await d.click(button(d,'关闭到账提醒'));
 assert.deepEqual(dismissed,[{notice:'welcome200-v1',revision:7}]);
 assert.equal(d.container.textContent,'');assert.equal(refreshes,0);assert.equal(polls,0);
}));
test('one settings dialog exposes permissions and mobile devices without starting network requests',async()=>withDom(async d=>{
 const original=globalThis.fetch,calls=[];
 globalThis.fetch=async(...args)=>{calls.push(args);throw Error('unexpected_settings_request');};
 try{
  await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
  assert.deepEqual(d.all().filter(n=>n.getAttribute('role')==='tab').map(n=>n.textContent),['本机权限','移动设备']);
  assert.equal(d.all().filter(n=>n.getAttribute('role')==='dialog').length,1);
  assert.equal(calls.length,0);
 }finally{globalThis.fetch=original;}
}));
test('notification settings explain previews and open the system controls',async()=>withDom(async d=>{
 let opened=0;
 window.homerDesktopNotifications={preferences:async()=>({message:true,attention:true}),openSystemSettings:async()=>{opened++;}};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='通知'));
 assert.match(d.find(n=>n.getAttribute('role')==='tabpanel').textContent,/通知可能显示回复正文。可在系统通知设置中隐藏预览/);
 assert.equal(button(d,'Homer 有新消息').getAttribute('aria-checked'),'true');
 assert.equal(button(d,'需要我关注').getAttribute('aria-checked'),'true');
 assert.equal(d.find(n=>n.getAttribute('role')==='note'),undefined);
 await d.click(button(d,'打开系统通知设置'));
 assert.equal(opened,1);
}));
test('appearance shows both independent work display switches when the Mac bridge is available',async()=>withDom(async d=>{
 let value={menuBar:true,notch:true},fail=false;
 window.homerDesktopSettings={onOpen:()=>()=>{},saveAppearance:async()=>{},workDisplay:{
  get:async()=>value,set:async(key,enabled)=>{
   if(fail)throw Error('save_failed');
   return value={...value,[key]:enabled};
  },
 }};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='外观'));
 const menu=()=>button(d,'显示菜单栏入口'),notch=()=>button(d,'显示刘海工作提示');
 assert.equal(menu().getAttribute('aria-checked'),'true');
 assert.equal(notch().getAttribute('aria-checked'),'true');
 await d.click(menu());assert.equal(menu().getAttribute('aria-checked'),'false');
 assert.equal(notch().getAttribute('aria-checked'),'true');
 fail=true;await d.click(notch());assert.equal(notch().getAttribute('aria-checked'),'true');
 assert.match(d.find(n=>n.getAttribute('role')==='status').textContent,/未能保存/);
 fail=false;await d.click(notch());assert.deepEqual(value,{menuBar:false,notch:false});
 assert.equal(notch().getAttribute('aria-checked'),'false');
 await d.click(button(d,'关闭设置'));await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='外观'));
 assert.equal(menu().getAttribute('aria-checked'),'false');
 assert.equal(notch().getAttribute('aria-checked'),'false');
 delete window.homerDesktopSettings.workDisplay;
 await d.render(React.createElement(get().DesktopSettings));assert.equal(menu(),undefined);assert.equal(notch(),undefined);
}));
test('macOS focus guidance follows the reminder switches and keeps the manual path when opening fails',async()=>withDom(async d=>{
 let opened=0;
 window.homerDesktopNotifications={
  preferences:async()=>({message:true,attention:true}),
  openFocusSettings:async()=>{opened++;throw Error('unavailable');},
 };
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='通知'));
 const note=d.find(n=>n.getAttribute('role')==='note');
 assert.equal(note.parentNode.lastChild,note);
 assert.equal(button(d,'需要我关注').parentNode.parentNode.nextSibling,note);
 assert.match(note.textContent,/系统设置 → 专注模式 → 选择模式 → 允许的 App/);
 await d.click(button(d,'打开专注模式设置'));
 assert.equal(opened,1);
 assert.match(d.find(n=>n.getAttribute('role')==='status').textContent,/按下方路径手动打开/);
}));
test('about displays the version supplied by the desktop app',async()=>withDom(async d=>{
 let reads=0;
 window.homerDesktopSettings={onOpen:()=>()=>{},openAboutLink:async()=>{},getVersion:async()=>{reads++;return '9.8.7';}};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 assert.equal(reads,0);
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='关于'));
 assert.equal(reads,1);assert.match(d.find(n=>n.getAttribute('role')==='tabpanel').textContent,/版本 9\.8\.7/);
 assert.equal(button(d,'检查更新'),undefined);
}));
test('About update action follows the shared native snapshot and keeps dismiss separate from preparation',async()=>withDom(async d=>{
 const actions=[],onDesktopUpdate=action=>actions.push(action);
 window.homerDesktopSettings={onOpen:()=>()=>{},openAboutLink:async()=>{},getVersion:async()=>'0.1.25'};
 const render=(status,rest={})=>d.render(React.createElement(get().DesktopSettings,{desktopUpdate:{status,noticeHidden:false,...rest},onDesktopUpdate}));
 const statusText=()=>d.find(n=>n.getAttribute('role')==='status').textContent;
 await render('idle');await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='关于'));
 assert.equal(statusText(),'');await d.click(button(d,'检查更新'));assert.deepEqual(actions,['check']);
 await render('checking');assert.equal(statusText(),'正在检查更新');assert.ok(button(d,'正在检查更新…').hasAttribute('disabled'));
 await render('idle',{latest:true});assert.equal(statusText(),'已是最新版本');
 await render('downloading');assert.equal(statusText(),'发现新版本，下载完成后可重启更新。');assert.ok(button(d,'正在后台下载…').hasAttribute('disabled'));
 await render('error',{error:'update_download_failed'});assert.equal(statusText(),'下载更新失败，请重试。');
 await render('error',{error:'update_check_failed'});assert.equal(statusText(),'检查更新失败，请重试。');
 await render('error',{error:'update_integrity_failed'});assert.equal(statusText(),'未能验证更新包，请重试。');
 await d.click(button(d,'重试'));assert.deepEqual(actions,['check','check']);
 await render('ready',{version:'0.1.26',noticeHidden:true});assert.equal(statusText(),'新版本 0.1.26 已准备好');
 await d.click(button(d,'重启并更新'));assert.deepEqual(actions,['check','check','restart']);
 await render('ready',{version:'0.1.26',error:'update_busy'});assert.equal(statusText(),'当前工作尚未结束，请稍后重试。');
 await render('ready',{version:'invalid'});assert.ok(button(d,'重启并更新').hasAttribute('disabled'));
}));
test('the screenshot annotation settings introduce capture and let users edit and restore the global shortcut',async()=>withDom(async d=>{
 const changes=[],visibility=[];let reads=0,resetAttempts=0;
 let state={shortcut:'Control+Shift+A',defaultShortcut:'Control+1',active:true};
 window.homerDesktopCapture={getShortcut:async()=>{reads++;return state;},setShortcut:async value=>{
  changes.push(value);
  if(value===null&&++resetAttempts===1)return {...state,error:'unavailable'};
  return state={...state,shortcut:value??state.defaultShortcut};
 }};
 await d.render(React.createElement(get().DesktopSettings,{onVisibilityChange:value=>visibility.push(value)}));
 await d.click(button(d,'设置'));assert.equal(reads,0);
 const tabs=d.all().filter(n=>n.getAttribute('role')==='tab');
 assert.deepEqual(tabs.map(n=>n.textContent),['本机权限','快捷批注','移动设备']);
 await d.click(tabs[1]);
 const panel=d.find(n=>n.getAttribute('role')==='tabpanel');
 assert.match(panel.textContent,/截取当前窗口/);
 assert.match(panel.textContent,/选取窗口或区域/);
 assert.ok(d.find(n=>n.getAttribute('role')==='img'&&n.getAttribute('aria-label')?.includes('操作示意')&&panel.contains(n)));
 const key=()=>d.find(n=>n.tagName==='KBD');
 const edit=d.find(n=>n.tagName==='BUTTON'&&n.contains(key())),restore=button(d,'恢复快捷批注默认快捷键');
 assert.equal(reads,1);assert.equal(key().textContent,'⌃⇧A');
 assert.ok(edit&&restore&&edit.parentNode===restore.parentNode);
 const pressControl=async (key,code)=>act(async()=>{
  const event={type:'keydown',target:edit,key,code,ctrlKey:true,preventDefault(){},stopPropagation(){}};
  for(const listener of d.container.listeners.keydown??[])if(!listener.capture)listener.handler(event);
 });
 await d.click(edit);assert.equal(edit.getAttribute('aria-pressed'),'true');
 await pressControl('a','KeyA');assert.deepEqual(changes,[]);
 await pressControl('2','Digit2');assert.equal(key()?.textContent,'⌃2');assert.deepEqual(changes,['Control+2']);
 await d.click(restore);assert.equal(key().textContent,'⌃2');assert.match(d.container.textContent,/已被占用/);
 await d.click(restore);assert.equal(key().textContent,'⌃1');assert.deepEqual(changes,['Control+2',null,null]);
 assert.ok(!d.find(n=>n.getAttribute('role')==='status'&&row(d,'全局快捷键').contains(n)));
 await d.click(button(d,'关闭设置'));assert.deepEqual(visibility,[true,false]);
}));


test('capture recording reports only its lifetime and clears on exit or unmount',async()=>withDom(async d=>{
 const changes=[],saving=pending(),state={shortcut:'Control+1',defaultShortcut:'Control+1',active:true};
 window.homerDesktopCapture={getShortcut:async()=>state,setShortcut:()=>saving.promise};
 const render=key=>d.render(React.createElement(get().DesktopSettings,{key,onCaptureRecordingChange:value=>changes.push(value)}));
 const tab=name=>d.find(n=>n.getAttribute('role')==='tab'&&n.textContent===name);
 const edit=()=>d.find(n=>n.tagName==='BUTTON'&&n.getAttribute('aria-label')?.startsWith('更改快捷批注快捷键'));
 const press=key=>act(async()=>{
  const event={type:'keydown',target:edit(),key,code:key==='Escape'?'Escape':'Digit2',ctrlKey:key!=='Escape',preventDefault(){},stopPropagation(){}};
  for(const listener of d.container.listeners.keydown??[])if(!listener.capture)listener.handler(event);
 });
 await render('first');await d.click(button(d,'设置'));await d.click(tab('快捷批注'));
 assert.deepEqual(changes,[]);assert.match(d.container.textContent,/录制快捷键时暂停截图/);
 await d.click(edit());await press('Escape');assert.deepEqual(changes,[true,false]);assert.ok(button(d,'关闭设置'));
 await d.click(edit());await d.click(edit());assert.deepEqual(changes.slice(-2),[true,false]);
 await d.click(edit());await act(async()=>{
  const event={type:'focusout',target:edit(),relatedTarget:tab('本机权限'),stopPropagation(){}};
  for(const listener of d.container.listeners.focusout??[])if(!listener.capture)listener.handler(event);
 });assert.deepEqual(changes.slice(-2),[true,false],'blur releases recording');

 await d.click(edit());await d.click(tab('本机权限'));assert.deepEqual(changes.slice(-2),[true,false]);
 await d.click(tab('快捷批注'));await d.click(edit());await d.click(button(d,'关闭设置'));assert.deepEqual(changes.slice(-2),[true,false]);
 await d.click(button(d,'设置'));await d.click(tab('快捷批注'));await d.click(edit());
 await press('2');assert.deepEqual(changes.slice(-2),[true,false]);
 await d.click(tab('本机权限'));saving.resolve({...state,shortcut:'Control+2'});await act(async()=>{});
 assert.equal(changes.at(-1),false,'late save cannot re-enter recording');
 await d.click(tab('快捷批注'));await d.click(edit());await render('second');assert.deepEqual(changes.slice(-2),[true,false]);
 await d.click(button(d,'设置'));await d.click(tab('快捷批注'));await d.click(edit());await d.render(null);assert.deepEqual(changes.slice(-2),[true,false]);
}));

test('Windows screenshot settings show the window or region flow and record function keys',async()=>withDom(async d=>{
 const changes=[];
 let state={shortcut:'Alt+X',defaultShortcut:'Alt+X',active:true};
 window.homerDesktopCapture={platform:'win32',getShortcut:async()=>state,setShortcut:async value=>{
  changes.push(value);return state={...state,shortcut:value??state.defaultShortcut};
 }};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='快捷批注'));
 const panel=d.find(n=>n.getAttribute('role')==='tabpanel'),key=()=>d.find(n=>n.tagName==='KBD');
 assert.equal(key().textContent,'Alt+X');assert.match(panel.textContent,/从列表选择窗口/);
 const edit=d.find(n=>n.tagName==='BUTTON'&&n.contains(key()));
 await d.click(edit);assert.match(panel.textContent,/Alt\+X.*F1–F11/);
 async function press(key,code=key,mods={ctrlKey:true,shiftKey:true}){await act(async()=>{
  const event={type:'keydown',target:edit,key,code,...mods,preventDefault(){},stopPropagation(){}};
  for(const listener of d.container.listeners.keydown??[])if(!listener.capture)listener.handler(event);
 });}
 await press('F12');assert.deepEqual(changes,[]);
 await press('F11');assert.equal(key().textContent,'Ctrl+Shift+F11');
 await d.click(edit);await press('!','Digit1');assert.equal(key().textContent,'Ctrl+Shift+1');
 await d.click(edit);await press('F2');assert.equal(key().textContent,'Ctrl+Shift+F2');
 await d.click(edit);await press('y','KeyY',{altKey:true});await press('X','KeyX',{altKey:true,shiftKey:true});
 await press('x','KeyX',{altKey:true});assert.equal(key().textContent,'Alt+X');
 await d.click(button(d,'恢复快捷批注默认快捷键'));assert.equal(key().textContent,'Alt+X');
 assert.deepEqual(changes,['Control+Shift+F11','Control+Shift+1','Control+Shift+F2','Alt+X',null]);
}));

test('screenshot settings reuse the tour GIF and show the static guide when motion is paused or reduced',async()=>withDom(async d=>{
 let motionChanged;
 window.matchMedia=query=>({
  matches:query==='(prefers-reduced-motion: no-preference)',
  addEventListener:(_name,listener)=>{if(query==='(prefers-reduced-motion: no-preference)')motionChanged=listener;},
  removeEventListener(){},
 });
 const shortcut={shortcut:'Control+1',defaultShortcut:'Control+1',active:true};
 window.homerDesktopCapture={getShortcut:async()=>shortcut,setShortcut:async()=>shortcut};
 const gif=()=>d.find(n=>n.tagName==='IMG'&&n.getAttribute('src')===uiBase+'assets/desktop-feature-tour-v1-annotation.gif');
 const still=()=>d.find(n=>n.getAttribute('role')==='img'&&n.getAttribute('aria-label')?.includes('操作示意'));
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
 assert.ok(!gif());
 await d.click(d.find(n=>n.getAttribute('role')==='tab'&&n.textContent==='快捷批注'));
 assert.ok(gif());assert.match(d.container.textContent,/体验示意/);
 await d.click(button(d,'暂停示意动图'));assert.ok(!gif());assert.ok(still());
 await d.click(button(d,'播放示意动图'));assert.ok(gif());
 await act(async()=>motionChanged({matches:false}));
 assert.ok(!gif());assert.ok(still());assert.ok(!button(d,'播放示意动图'));
}));

test('chat apps show multiple actionable bindings without counts in the channel headings',async()=>withDom(async d=>{
 const bindings=['first_bot','second_bot'].map(label=>({adapterId:'telegram',accountKey:label,label,state:'ready',failed:0,unknown:0}));
 window.homerDesktopChatApps={state:async()=>({bindings,pending:[],busy:false,stopped:false,readError:false})};
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));
 await d.click(button(d,'连接聊天应用'));
 const headings=d.all().filter(n=>n.tagName==='H3');
 assert.deepEqual(headings.map(n=>n.textContent.trim()),['微信','Telegram','钉钉']);
 const rows=d.all().filter(n=>n.tagName==='BUTTON'&&n.getAttribute('class')==='settings-row chat-apps-row');
 assert.deepEqual(rows.map(n=>n.firstChild.firstChild.textContent),['first_bot','second_bot']);
 assert.ok(button(d,'添加Telegram'));
 assert.equal(d.all().filter(n=>n.getAttribute('aria-label')==='如何关闭 Telegram 群隐私模式').length,1);
}));

for(const [adapterId,name,href,step,renew] of [
 ['dingtalk','钉钉','https://open-dev.dingtalk.com/fe/app','企业内机器人发送消息权限','新 AppSecret'],
 ['telegram','Telegram','https://t.me/BotFather','/newbot','新 Token'],
])test(name+' creation help is separate from the official link and omitted on renewal',async()=>withDom(async d=>{
 const binding={adapterId,accountKey:'fixture',label:'Fixture bot',state:'reauthorize',failed:0,unknown:0};
 d.doc.getElementById=id=>d.find(n=>n.getAttribute('id')===id);
 window.homerDesktopChatApps={state:async()=>({bindings:[binding],busy:false,stopped:false,readError:false})};
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));await d.click(button(d,'添加'+name));
 const link=d.find(n=>n.tagName==='A'&&n.getAttribute('href')===href),help=button(d,'更多帮助');
 assert.equal(link.getAttribute('rel'),'noopener noreferrer');
 assert.equal(help.getAttribute('aria-expanded'),'false');
 assert.equal(help.getAttribute('type'),'button');
 assert.equal(link.parentNode,help.parentNode);
 const input=d.find(n=>n.tagName==='INPUT');
 assert.equal(input.type,'password');
 input.value='fixture';
 await d.click(help);
 assert.ok(d.container.textContent.includes(step));
 await d.click(button(d,'收起帮助'));
 assert.equal(d.find(n=>n.tagName==='INPUT').value,'fixture');
 await d.click(button(d,'取消'));
 await d.click(d.find(n=>n.tagName==='BUTTON'&&n.textContent.includes(binding.label)));
 await d.click(button(d,'重新授权'));
 assert.ok(d.container.textContent.includes(renew));
 assert.ok(!button(d,'更多帮助')&&!d.find(n=>n.getAttribute('href')===href));
}));

test('DingTalk settings authorize a group and remove only the selected peer',async()=>withDom(async d=>{
 const binding={adapterId:'dingtalk',accountKey:'fixture-bot',label:'Fixture robot',state:'ready',failed:0,unknown:0};
 d.doc.getElementById=id=>d.find(n=>n.getAttribute('id')===id);
 let flow,result,peers=[{channel:'dingtalk',key:binding.accountKey,id:'guest-grant',kind:'direct',label:'受邀成员',address:'employee'}];
 const calls=[];
 window.homerDesktopChatApps={
  state:async()=>({bindings:[binding],peers,flow,result,busy:false,stopped:false,readError:false}),
  start:async({id,channel,target,peerKind})=>{
   calls.push([channel,target,peerKind]);
   flow={id,channel,target,peerKind,phase:'pair',command:'HOMER-GROUP-fixture'};
  },
  cancel:async()=>{flow=undefined;},
  remove:async({id,channel,key,peerId})=>{
   calls.push([channel,key,peerId]);
   peers=peers.filter(peer=>peer.id!==peerId);
   result={id,channel,saved:true,applied:true,local:true};
  },
 };
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));
 await d.click(d.find(n=>n.tagName==='BUTTON'&&n.textContent.startsWith(binding.label)));
 await d.click(button(d,'授权群聊'));
 assert.match(d.container.textContent,/原绑定员工在钉钉群里 @机器人/);
 assert.match(d.container.textContent,/HOMER-GROUP-fixture/);
 await d.click(button(d,'取消'));
 assert.match(d.container.textContent,/受邀成员 · ID employee/);
 await d.click(button(d,'移除授权'));await d.click(button(d,'确认解绑'));
 assert.doesNotMatch(d.container.textContent,/ID employee/);
 assert.ok(button(d,'授权群聊'));
 assert.deepEqual(calls,[['dingtalk','fixture-bot','group'],['dingtalk','fixture-bot','guest-grant']]);
}));

test('confirming a channel removal moves focus before disabling the button and restores it to Add',async()=>withDom(async d=>{
 const adapterId='telegram',accountKey='fixture';
 let bindings=[{adapterId,accountKey,label:accountKey,state:'ready',failed:0,unknown:0}],result,focusDuringRemove;
 window.homerDesktopChatApps={
  state:async()=>({bindings,result,busy:false,stopped:false,readError:false}),
  remove:async({channel,id})=>{
   focusDuringRemove=d.doc.activeElement?.textContent;
   bindings=[];
   result={channel,id,saved:true,applied:true};
  },
 };
 d.doc.getElementById=id=>d.find(n=>n.getAttribute('id')===id);
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));
 await d.click(d.find(n=>n.tagName==='BUTTON'&&n.textContent.startsWith(accountKey)));
 await d.click(button(d,'解除绑定'));
 const confirm=button(d,'确认解绑');
 confirm.focus();
 await d.click(confirm);
 assert.equal(focusDuringRemove,'绑定详情');
 assert.equal(d.doc.activeElement,button(d,'添加Telegram'));
}));

test('settings entry opens the approved dialog and two columns; close and thread change unmount pending reads',async()=>withDom(async d=>{
 const b=bridge();window.homerDesktopPermissions=b;
 const render=thread=>d.render(React.createElement(get().DesktopSettings,{key:thread}));
 await render('a');assert.equal(b.calls.length,0);const entry=button(d,'设置');assert.ok(entry);await d.click(entry);
 assert.ok(d.find(n=>n.getAttribute('class')==='desktop-settings-layout'));
 assert.ok(d.find(n=>n.getAttribute('class')==='desktop-settings-nav'));
 assert.ok(d.find(n=>n.getAttribute('class')==='desktop-settings-content'));
 assert.equal(b.calls.length,1);assert.equal(focusProps.at(-1).initialFocus().getAttribute('role'),'tab');assert.equal(focusProps.at(-1).finalFocus(),entry);
 const wait=pending();b.check=()=>wait.promise;await d.click(button(d,'重新检查辅助功能'));await d.click(button(d,'关闭设置'));
 await act(async()=>wait.resolve(granted));assert.ok(!row(d,'辅助功能'));
 const threadWait=pending();b.check=()=>threadWait.promise;await d.click(entry);assert.ok(row(d,'辅助功能'));await render('b');await act(async()=>threadWait.resolve(granted));assert.ok(!row(d,'辅助功能'));
}));
test('mount reads once; screen settings sends only its fixed target and never marks permission granted',async()=>withDom(async d=>{
 const b=bridge();await panel(d,b);assert.deepEqual(b.calls,[['check']]);assert.match(row(d,'辅助功能').textContent,/未允许/);assert.match(row(d,'屏幕采集').textContent,/尚未决定/);
 assert.ok(!button(d,'申请引导'));assert.match(row(d,'辅助功能').textContent,/手动添加/);
 await d.click(button(d,'打开屏幕采集系统设置'));assert.deepEqual(b.calls.at(-1),['open','screen']);assert.match(row(d,'屏幕采集').textContent,/尚未决定/);assert.match(row(d,'屏幕采集').textContent,/返回后点击重新检查/);
 assert.match(row(d,'屏幕采集').textContent,/已请求/);assert.match(row(d,'屏幕采集').textContent,/如未直达/);assert.doesNotMatch(row(d,'屏幕采集').textContent,/系统设置已打开/);
 await d.click(button(d,'打开辅助功能系统设置'));assert.deepEqual(b.calls.at(-1),['open']);
 await d.click(button(d,'重新检查屏幕采集'));assert.deepEqual(b.calls.at(-1),['check']);assert.equal(b.calls.length,4);
}));
test('screen dispatch fallback and rejection keep the manual route visible and do not grant permission',async()=>withDom(async d=>{
 const b=bridge({...granted,screen:'denied'});await panel(d,b);
 b.openSystemSettings=async()=>({ok:true,code:'manual_navigation'});await d.click(button(d,'打开屏幕采集系统设置'));
 assert.match(row(d,'屏幕采集').textContent,/未允许/);assert.match(row(d,'屏幕采集').textContent,/未能直接打开/);assert.match(row(d,'屏幕采集').textContent,/手动进入/);assert.match(row(d,'屏幕采集').textContent,/屏幕与系统音频录制/);
 b.openSystemSettings=async()=>{throw Error('private');};await d.click(button(d,'打开屏幕采集系统设置'));
 assert.match(row(d,'屏幕采集').textContent,/未能打开/);assert.match(row(d,'屏幕采集').textContent,/屏幕与系统音频录制/);assert.doesNotMatch(row(d,'屏幕采集').textContent,/private|已允许/);
}));
test('accessibility settings fallback and recheck report observed permission only',async()=>withDom(async d=>{
 const b=bridge();await panel(d,b);
 b.openSystemSettings=async()=>({ok:true,code:'manual_navigation'});await d.click(button(d,'打开辅助功能系统设置'));
 assert.match(row(d,'辅助功能').textContent,/未允许/);assert.match(row(d,'辅助功能').textContent,/未能直接打开/);assert.match(row(d,'辅助功能').textContent,/手动添加/);
 b.check=async()=>({...granted,screen:'not-determined'});await d.click(button(d,'重新检查辅助功能'));
 assert.match(row(d,'辅助功能').textContent,/已允许/);assert.doesNotMatch(row(d,'辅助功能').textContent,/未能直接打开|手动添加/);
}));
test('all five raw screen statuses and AX boolean-derived states are shown honestly',async()=>withDom(async d=>{
 for(const [screen,label] of [['not-determined','尚未决定'],['denied','未允许'],['granted','已允许'],['restricted','系统限制'],['unknown','无法确认'],['new-status','无法确认']]){
  await d.remount();await panel(d,bridge({...granted,screen}));assert.match(row(d,'屏幕采集').textContent,new RegExp(label));assert.ok(!button(d,'申请引导'));
 }
 await d.remount();await panel(d,bridge({...granted,accessibility:'unknown'}));assert.match(row(d,'辅助功能').textContent,/无法确认/);assert.ok(!button(d,'申请引导'));
 assert.match(d.container.textContent,/荷马本机应用/);assert.match(d.container.textContent,/独立工具/);assert.match(d.container.textContent,/具体操作/);assert.match(d.container.textContent,/系统设置 → 隐私与安全性/);assert.match(d.container.textContent,/重开/);
 assert.ok(!d.find(n=>n.getAttribute('role')==='switch'||n.getAttribute('type')==='checkbox'));
}));
test('refresh and action failures clear only relevant old success; rejection never silently preserves green',async()=>withDom(async d=>{
 const b=bridge(granted);await panel(d,b);
 b.check=async()=>({...granted,accessibility:'unknown'});await d.click(button(d,'重新检查辅助功能'));assert.match(row(d,'辅助功能').textContent,/无法确认/);assert.match(row(d,'屏幕采集').textContent,/已允许/);
 b.openSystemSettings=async()=>({ok:false,code:'open_failed'});await d.click(button(d,'打开屏幕采集系统设置'));assert.match(row(d,'屏幕采集').textContent,/无法确认/);assert.match(row(d,'屏幕采集').textContent,/未能打开/);
 b.check=async()=>{throw Error('private');};await d.click(button(d,'重新检查辅助功能'));for(const name of ['辅助功能','屏幕采集'])assert.match(row(d,name).textContent,/无法确认/);assert.doesNotMatch(d.container.textContent,/private/);
 b.check=async()=>({...granted,accessibility:'not-granted'});await d.click(button(d,'重新检查辅助功能'));assert.match(row(d,'辅助功能').textContent,/未允许/);assert.match(row(d,'屏幕采集').textContent,/已允许/);
}));
test('requests disable buttons, reject duplicate clicks and ignore unmounted late check/actions',async()=>withDom(async d=>{
 const b=bridge(),wait=pending();b.check=()=>{b.calls.push(['check']);return wait.promise;};await panel(d,b);
 const buttons=d.all().filter(n=>n.tagName==='BUTTON');assert.ok(buttons.length);for(const n of buttons)assert.equal(n.getAttribute('disabled'),'');await d.click(buttons[0]);assert.equal(b.calls.length,1);
 await d.render(null);await act(async()=>wait.resolve(granted));assert.equal(d.container.textContent,'');
 for(const action of ['open']){
  const next=bridge(),later=pending();next.openSystemSettings=()=>later.promise;await panel(d,next);await d.click(button(d,'打开屏幕采集系统设置'));
  for(const n of d.all().filter(n=>n.tagName==='BUTTON'))assert.equal(n.getAttribute('disabled'),'');
  await d.render(null);await act(async()=>later.resolve({ok:true}));assert.equal(d.container.textContent,'');
 }
}));
test('ordinary web and unsupported desktop have no native actions or UA inference',async()=>withDom(async d=>{
 await panel(d);assert.match(d.container.textContent,/当前环境不支持/);assert.equal(d.all().filter(n=>n.tagName==='BUTTON').length,0);
 await d.remount();const b=bridge({supported:false});await panel(d,b);assert.deepEqual(b.calls,[['check']]);assert.match(d.container.textContent,/当前环境不支持/);assert.equal(d.all().filter(n=>n.tagName==='BUTTON').length,0);
}));

test('native requests share the gear dialog, focus on repeat, and unsubscribe on remount',async()=>withDom(async d=>{
 let callback,subscriptions=0,disposals=0;window.homerDesktopPermissions=bridge();window.homerDesktopSettings={onOpen:fn=>{callback=fn;subscriptions++;return ()=>{disposals++;callback=undefined;};}};
 await d.render(React.createElement(get().DesktopSettings));assert.equal(subscriptions,1);await act(async()=>callback());assert.ok(d.find(n=>n.getAttribute('role')==='dialog'));
 await act(async()=>callback());assert.equal(d.all().filter(n=>n.getAttribute('role')==='dialog').length,1);assert.equal(d.doc.activeElement.getAttribute('role'),'tab');assert.equal(subscriptions,1);
 await d.click(button(d,'关闭设置'));assert.ok(!d.find(n=>n.getAttribute('role')==='dialog'));await d.click(button(d,'设置'));assert.ok(d.find(n=>n.getAttribute('role')==='dialog'));
 await d.remount();assert.equal(disposals,1);await d.render(React.createElement(get().DesktopSettings));assert.equal(subscriptions,2);
}));
test('a capture permission request opens the permission tab with instructions and waits for the user',async()=>withDom(async d=>{
 const b=bridge({...granted,screen:'denied'});let open;
 window.homerDesktopPermissions=b;
 window.homerDesktopAccount={state:async()=>({supported:false}),onChange:()=>()=>{}};
 window.homerDesktopSettings={onOpen:fn=>{open=fn;return ()=>{};}};
 await d.render(React.createElement(get().DesktopSettings));
 await act(async()=>open('permissions'));
 const screenRow=row(d,'屏幕采集');assert.ok(screenRow);
 assert.match(screenRow.textContent,/请在系统设置中允许荷马录屏/);
 assert.deepEqual(b.calls,[['check']]);
 await d.click(button(d,'打开屏幕采集系统设置'));
 assert.deepEqual(b.calls,[['check'],['open','screen']]);
}));
test('native source uses existing account actions and requires an explicit apply',async()=>withDom(async d=>{
 const calls=[],listeners=new Set();let changed=()=>{for(const listener of listeners)listener();},current={supported:true,configured:false,source:'website',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'none',connected:false,phase:'idle',pending:false}};
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeConnect:async()=>{calls.push('nativeConnect');return current={...current,native:{account:'none',connected:false,phase:'waiting',pending:true,canReopen:true}};},nativeCancel:async()=>{calls.push('nativeCancel');return current={...current,native:{account:'none',connected:false,phase:'cancelled',pending:false}};},nativeModels:async()=>nativeSettings(),applyCodex:async()=>{calls.push('applyCodex');return current;}};
 await d.render(React.createElement(get().DesktopAccount));
 await d.click(button(d,'改用 ChatGPT 套餐'));assert.deepEqual(calls,[]);
 await d.click(button(d,'通过 Codex 登录'));assert.deepEqual(calls,['nativeConnect']);assert.ok(button(d,'取消 Codex 登录'));await d.click(button(d,'取消 Codex 登录'));
 current={...current,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};await act(async()=>changed());
 assert.ok(!button(d,'重新检查 Codex 登录'));assert.ok(!button(d,'通过 Codex 登录'));await d.click(button(d,'应用并重启'));assert.deepEqual(calls,['nativeConnect','nativeCancel','applyCodex']);
 current={...current,native:{account:'other',connected:false,phase:'idle',pending:false}};await act(async()=>changed());assert.match(d.container.textContent,/API Key/);assert.ok(!button(d,'通过 Codex 登录'));assert.ok(!button(d,'应用并重启'));
}));
test('unconfirmed Codex status can be retried and disappears after a successful read',async()=>withDom(async d=>{
 let current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,nativeError:'Codex 登录状态未能确认，请重试。'};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{}};
 await d.render(React.createElement(get().DesktopAccount));assert.ok(button(d,'重新检查 Codex 登录'));
 current={...current,nativeError:undefined,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 await d.click(button(d,'重新检查 Codex 登录'));assert.match(d.container.textContent,/已登录/);assert.ok(!button(d,'重新检查 Codex 登录'));
}));
test('saved website account retains balance and an explicit apply while Codex is active',async()=>withDom(async d=>{
 const calls=[];const current={supported:true,configured:true,source:'codex',connection:'website',active:'disconnected',pending:false,needsRestart:false,stale:true,websiteReady:true};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},refresh:async()=>{calls.push('refresh');return {...current,stale:false,wallet:{available:7,used:1,unit:'CNY'}};},applyWebsite:async()=>{calls.push('applyWebsite');return current;}};
 await d.render(React.createElement(get().DesktopAccount));await act(async()=>{});
 await d.click(button(d,'荷马会员'));
 assert.match(d.container.textContent,/登录信息已保存，应用后生效/);assert.ok(row(d,'可用积分').textContent.includes(`${creditText(7)} CNY`));assert.ok(!button(d,'登录'));
 await d.click(button(d,'应用并重启'));assert.deepEqual(calls,['refresh','applyWebsite']);
}));
for(const effective of ['codex','website'])test(`account defaults to ${effective}; status reads keep a manually selected detail and remount restores the default`,async()=>withDom(async d=>{
 let changed;const calls=[],current={supported:true,configured:true,source:effective,connection:'website',active:effective==='website'?'website':'disconnected',pending:false,needsRestart:false,stale:false,websiteReady:true};
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{changed=fn;return()=>{};},applyWebsite:async()=>{calls.push('applyWebsite');return current;}};
 const title=()=>d.find(n=>n.tagName==='H2').textContent;
 await d.render(React.createElement(get().DesktopAccount));
 assert.equal(title(),effective==='codex'?'ChatGPT 套餐':'荷马模型服务');
 await d.click(button(d,effective==='codex'?'荷马会员':'改用 ChatGPT 套餐'));await act(async()=>changed());
 assert.equal(title(),effective==='codex'?'荷马模型服务':'ChatGPT 套餐');assert.deepEqual(calls,[]);
 await d.render(null);await d.render(React.createElement(get().DesktopAccount));
 assert.equal(title(),effective==='codex'?'ChatGPT 套餐':'荷马模型服务');
 if(effective==='codex')await d.click(button(d,'荷马会员'));
 assert.ok(!button(d,'登录'));
 if(effective==='codex'){await d.click(button(d,'应用并重启'));assert.deepEqual(calls,['applyWebsite']);}
}));
test('model source entry changes only the viewed page; login remains independent',async()=>withDom(async d=>{
 const calls=[],current={supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:true};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},connect:async()=>{calls.push('connect');return current;}};
 await d.render(React.createElement(get().DesktopAccount));
 assert.ok(button(d,'登录'));assert.equal(d.find(n=>n.tagName==='H2').textContent,'荷马模型服务');
 await d.click(button(d,'改用 ChatGPT 套餐'));
 assert.equal(d.find(n=>n.tagName==='H2').textContent,'ChatGPT 套餐');assert.match(d.container.textContent,/Codex/);assert.ok(!button(d,'登录'));assert.deepEqual(calls,[]);
 await d.click(button(d,'荷马会员'));await d.click(button(d,'登录'));assert.deepEqual(calls,['connect']);
}));
test('account panel connects without a Token form and exposes saved/restart and explicit unknown wallet states',async()=>withDom(async d=>{
 let current={supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:true};const calls=[];let changed;
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{changed=undefined;};},...Object.fromEntries(['connect','cancel','refresh','openWebsite','disconnect','restart','reopen'].map(name=>[name,async()=>{calls.push(name);if(name==='connect'||name==='cancel')current={...current,pending:name==='connect',canReopen:name==='connect'};return current;}]))};
 await d.render(React.createElement(get().DesktopAccount));assert.match(d.container.textContent,/未登录/);assert.ok(!row(d,'可用积分'));assert.doesNotMatch(d.container.textContent,/账号连接|个人 Token/);assert.ok(!d.find(n=>n.tagName==='INPUT'));
 await d.click(button(d,'登录'));assert.deepEqual(calls,['connect']);assert.ok(button(d,'取消'));assert.ok(button(d,'重新打开登录页面'));await d.click(button(d,'重新打开登录页面'));assert.equal(calls.at(-1),'reopen');
 await d.click(button(d,'取消'));assert.equal(calls.at(-1),'cancel');assert.ok(button(d,'登录'));assert.ok(!row(d,'可用积分'));
 current={...current,pending:false,connection:'website',needsRestart:true};await act(async()=>changed());
 assert.match(d.container.textContent,/重启后生效/);await d.click(button(d,'重启并应用'));assert.equal(calls.at(-1),'restart');
 current={...current,active:'website',needsRestart:false,walletError:'USAGE_UNAVAILABLE'};await act(async()=>changed());assert.match(d.container.textContent,/可用积分未知/);assert.ok(!button(d,'重新登录'));
 current={...current,active:'website',needsRestart:false,wallet:{available:0,used:5,unit:'积分'},updatedAt:'2026-10-28T00:00:00Z',stale:false};await act(async()=>changed());assert.ok(row(d,'可用积分').textContent.includes(`${creditText(0)} 积分`));assert.ok(!button(d,'刷新'));
 current={...current,wallet:{...current.wallet,available:10000.00136}};await act(async()=>changed());assert.ok(row(d,'可用积分').textContent.includes(`${creditText(10000)} 积分`));
 current={...current,stale:true,walletError:'USAGE_UNAVAILABLE'};await act(async()=>changed());assert.match(d.container.textContent,/上次记录/);assert.match(d.container.textContent,/未能确认/);
 await d.remount();assert.equal(changed,undefined);
}));
test('pending authorization observes saved credentials without a change notification or remount',async()=>withDom(async d=>{
 const timers=new Map();let next=0,reads=0,slow;
 window.setInterval=fn=>{timers.set(++next,fn);return next;};window.clearInterval=id=>timers.delete(id);
 let current={supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:true};
 window.homerDesktopAccount={state:async()=>{reads++;return slow?slow.promise:current;},onChange:()=>()=>{},connect:async()=>current={...current,pending:true}};
 await d.render(React.createElement(get().DesktopAccount));assert.equal(timers.size,0);
 await d.click(button(d,'登录'));assert.match(d.container.textContent,/请在浏览器完成登录/);
 const scheduled=[...timers.values()][0],tick=()=>scheduled?.();slow=pending();
 await act(async()=>tick());const before=reads;await act(async()=>tick());assert.equal(reads,before,'slow local reads must not overlap');
 current={...current,pending:false,connection:'website',needsRestart:true};
 await act(async()=>{slow.resolve(current);});
 assert.match(d.container.textContent,/登录信息已保存，重启后生效/);assert.ok(button(d,'重启并应用'));assert.ok(!button(d,'取消'));assert.equal(timers.size,0);
 await act(async()=>tick());assert.equal(reads,before,'a cleared pending observer must not read again');
}));
for(const ending of ['cancel','failure','unmount'])test(`pending authorization stops observing after ${ending}`,async()=>withDom(async d=>{
 const timers=new Map();let next=0,reads=0;
 window.setInterval=fn=>{timers.set(++next,fn);return next;};window.clearInterval=id=>timers.delete(id);
 let current={supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:true,needsRestart:false,stale:true};
 window.homerDesktopAccount={state:async()=>{reads++;return current;},onChange:()=>()=>{},cancel:async()=>current={...current,pending:false,error:'CONNECTION_CANCELLED'}};
 await d.render(React.createElement(get().DesktopAccount));assert.equal(timers.size,1);const tick=[...timers.values()][0];
 if(ending==='unmount')await d.remount();
 else if(ending==='cancel')await d.click(button(d,'取消'));
 else{current={...current,pending:false,error:'ACCOUNT_MISMATCH'};await act(async()=>tick());assert.match(d.container.textContent,/请使用原账号登录/);}
 assert.equal(timers.size,0);const before=reads;await act(async()=>tick());assert.equal(reads,before);
}));
test('slow wallet preserves the connected account and exit without an unnecessary reconnect action',async()=>withDom(async d=>{
 const wait=pending();window.homerDesktopAccount={state:async()=>({supported:true,configured:true,connection:'website',active:'website',pending:false,needsRestart:false,stale:true}),refresh:()=>wait.promise,onChange:()=>()=>{}};
 await d.render(React.createElement(get().DesktopAccount));assert.ok(row(d,'可用积分'));assert.ok(!button(d,'重新连接'));assert.ok(!button(d,'重新登录'));assert.ok(button(d,'退出登录'));
 await d.remount();await act(async()=>wait.resolve({supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:true}));
}));

test('configuration sync errors do not demand login, while an invalid model credential exposes login recovery',async()=>withDom(async d=>{
 let current={supported:true,configured:true,connection:'website',active:'website',pending:false,needsRestart:false,stale:false,error:'CONFIG_UNAVAILABLE',wallet:{available:8,used:2,unit:'积分'},updatedAt:'2026-10-30T00:00:00Z'};let changed;const calls=[];
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};},connect:async()=>{calls.push('connect');return {...current,pending:true};}};
 await d.render(React.createElement(get().DesktopAccount));assert.ok(!button(d,'重新登录'));assert.ok(button(d,'退出登录'));assert.ok(row(d,'可用积分'));
 current={...current,error:'MODEL_CONFIG_UNAVAILABLE'};await act(async()=>changed());
 assert.match(d.container.textContent,/当前会员模型或推理档不可用/);assert.ok(!button(d,'重新登录'));
 current={...current,error:undefined,walletError:'TOKEN_UNAVAILABLE'};await act(async()=>changed());
 assert.match(d.container.textContent,/登录已失效/);assert.match(d.container.textContent,/上次记录/);await d.click(button(d,'重新登录'));assert.deepEqual(calls,['connect']);
}));
test('saved configuration offers restart without login and does not show quota until adopted',async()=>withDom(async d=>{
 let current={supported:true,configured:true,connection:'website',active:'disconnected',pending:false,needsRestart:true,stale:false};let changed;
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};}};
 await d.render(React.createElement(get().DesktopAccount));assert.ok(button(d,'重启并应用'));assert.ok(!button(d,'登录'));assert.ok(!row(d,'可用积分'));
 current={...current,active:'website'};await act(async()=>changed());assert.match(d.container.textContent,/配置已更新/);assert.ok(!button(d,'重新登录'));
}));
test('desktop account shares the local settings shell without starting network requests',async()=>withDom(async d=>{
 const original=globalThis.fetch,calls=[];
 window.homerDesktopAccount={state:async()=>({supported:true,configured:true,connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:true}),onChange:()=>()=>{}};
 globalThis.fetch=async(...args)=>{calls.push(args);throw Error('unexpected_settings_request');};
 try{
  await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));
  assert.deepEqual(d.all().filter(n=>n.getAttribute('role')==='tab').map(n=>n.textContent),['账号','本机权限','移动设备']);
  assert.ok(button(d,'登录'));assert.equal(calls.length,0);
  await d.click(button(d,'本机权限'));assert.match(d.container.textContent,/辅助功能/);
  await d.click(button(d,'关闭设置'));await d.click(button(d,'设置'));assert.ok(button(d,'登录'));
  assert.equal(calls.length,0);
 }finally{await d.render(null);globalThis.fetch=original;}
}));


test('model quota card keeps purchase reachable without dismissal or replay',async()=>withDom(async d=>{
 const calls=[];window.homerDesktopAccount={state:async()=>firstAccount,onChange:()=>()=>{},openWebsite:async()=>{calls.push('openWebsite');return {configured:true};}};
 const failure={messageId:'new-failure',code:'engine_quota_insufficient',source:'website'};
 const render=(id='new-failure')=>d.render(React.createElement(get().ModelFailureNotice,{key:id,failure:{...failure,messageId:id},onAccount:()=>calls.push('account'),onDismiss:()=>calls.push('dismiss')}));
 await render();assert.match(d.container.textContent,/本次请求因额度不足未能完成/);
 assert.match(d.container.textContent,/剩余积分：暂时无法确认/);assert.deepEqual(calls,[]);
 await d.click(button(d,'购买积分'));assert.deepEqual(calls,['openWebsite']);
 await d.click(button(d,'查看账号与额度'));assert.deepEqual(calls,['openWebsite','account']);
 assert.ok(!button(d,'关闭额度不足提醒'));assert.deepEqual(calls,['openWebsite','account']);
 await render();assert.ok(button(d,'购买积分'));await render('next-failure');assert.ok(button(d,'购买积分'));
}));

for(const [code,title] of [['engine_rate_limited','请求受到限流，本次未能继续'],['main_turn_failed','本次请求未能完成']])test('model failure card distinguishes '+code+' without a recharge or retry action',async()=>withDom(async d=>{
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'failure',code,source:'website'},onAccount:()=>assert.fail('account action should not run')}));
 assert.match(d.container.textContent,new RegExp(title));assert.doesNotMatch(d.container.textContent,/充值|额度不足|倒计时|秒后/);
 assert.equal(d.all().filter(n=>n.tagName==='BUTTON').length,1);
}));

test('custom context limit offers account settings without retry or credential advice',async()=>withDom(async d=>{
 let opened=0;
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'limit',code:'custom_model_context_exceeded',source:'website'},onAccount:()=>opened++}));
 assert.match(d.container.textContent,/自定义服务报告上下文超限.*切回原服务/);
 assert.doesNotMatch(d.container.textContent,/密钥|充值|自动重试/);
 await d.click(button(d,'打开账号设置'));assert.equal(opened,1);
}));

for(const [code,title]of [['engine_authentication_failed','账号连接未通过验证'],['engine_account_status_unconfirmed','账号状态未能确认']])test(code+' offers account inspection without guessing a quota failure',async()=>withDom(async d=>{
 const calls=[];window.homerDesktopAccount={state:async()=>firstAccount,onChange:()=>()=>{},openWebsite:async()=>{assert.fail('must not recharge');}};
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'failure',code,source:'website'},onAccount:()=>calls.push('account')}));
 assert.match(d.container.textContent,new RegExp(title));assert.doesNotMatch(d.container.textContent,/原因暂无法确认|充值|额度不足|0 积分/);
 await d.click(button(d,'查看账号与额度'));assert.deepEqual(calls,['account']);
}));

test('Codex quota never offers Homer recharge and a failed website open keeps the original card',async()=>withDom(async d=>{
 window.homerDesktopAccount={state:async()=>firstAccount,onChange:()=>()=>{},openWebsite:async()=>{throw Error('PRIVATE_DIAGNOSTICS');}};
 await d.render(React.createElement(get().ModelFailureNotice,{key:'codex',failure:{messageId:'codex',code:'engine_quota_insufficient',source:'codex'},onAccount:()=>{}}));
 assert.ok(!button(d,'购买积分'));assert.ok(button(d,'查看账号与额度'));
 await d.render(React.createElement(get().ModelFailureNotice,{key:'website',failure:{messageId:'website',code:'engine_quota_insufficient',source:'website'},onAccount:()=>{}}));
 await d.click(button(d,'购买积分'));assert.match(d.container.textContent,/购买积分页面未能打开/);assert.doesNotMatch(d.container.textContent,/PRIVATE_DIAGNOSTICS/);assert.ok(!button(d,'关闭额度不足提醒'));assert.ok(button(d,'购买积分'));
}));

test('quota account action opens the existing settings dialog on its account tab and returns to its opener',async()=>withDom(async d=>{
 const ref=React.createRef(),calls=[];window.homerDesktopAccount={state:async()=>{calls.push('state');return {supported:true,source:'website',configured:true,active:'disconnected',connection:'disconnected',stale:false};},onChange:()=>()=>{}};
 await d.render(React.createElement(React.Fragment,null,React.createElement(get().DesktopSettings,{ref}),React.createElement('button',{onClick:()=>ref.current.openAccount()},'查看账号与额度')));
 const opener=button(d,'查看账号与额度');opener.isConnected=true;opener.focus();await d.click(opener);
 assert.equal(d.all().filter(n=>n.getAttribute('role')==='dialog').length,1);
 assert.equal(button(d,'账号').getAttribute('aria-selected'),'true');assert.deepEqual(calls,['state']);
 assert.equal(focusProps.at(-1).finalFocus(),opener);
}));


test('single source account page keeps purchase and logout scoped to Homer and never applies while browsing',async()=>withDom(async d=>{
 const calls=[];const current={supported:true,configured:true,source:'website',connection:'website',active:'website',pending:false,needsRestart:false,stale:false,wallet:{available:0,used:25,unit:'积分'},native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},openWebsite:async()=>{calls.push('openWebsite');return current;},disconnect:async()=>{calls.push('disconnect');return current;},nativeModels:async()=>nativeSettings(),applyCodex:async()=>{calls.push('applyCodex');return current;}};
 await d.render(React.createElement(get().DesktopAccount));
 assert.ok(button(d,'改用 ChatGPT 套餐'));assert.ok(button(d,'购买积分'));assert.ok(button(d,'退出登录'));
 assert.doesNotMatch(d.container.textContent,/已用|已登录|当前使用|账号与额度/);assert.ok(row(d,'可用积分').textContent.includes(`${creditText(0)} 积分`));
 assert.ok(!button(d,'应用并重启'));
 await d.click(button(d,'购买积分'));assert.deepEqual(calls,['openWebsite']);
 await d.click(button(d,'改用 ChatGPT 套餐'));
 assert.ok(button(d,'荷马会员'));assert.ok(!button(d,'购买积分'));assert.ok(!button(d,'退出登录'));
 assert.match(d.container.textContent,/当前使用荷马模型服务/);assert.deepEqual(calls,['openWebsite']);
 await d.click(button(d,'应用并重启'));assert.deepEqual(calls,['openWebsite','applyCodex']);
 assert.match(d.container.textContent,/当前使用荷马模型服务/,'cancelled native restart must keep the effective source');
 await d.click(button(d,'荷马会员'));await d.click(button(d,'退出登录'));assert.deepEqual(calls,['openWebsite','applyCodex','disconnect']);
}));

test('purchase failure is safe, retains the account and permits a later explicit attempt',async()=>withDom(async d=>{
 let calls=0;const current={supported:true,configured:true,source:'website',connection:'website',active:'website',pending:false,needsRestart:false,stale:false,wallet:{available:3,used:99,unit:'积分'}};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},openWebsite:async()=>{calls++;throw Error('PRIVATE_PURCHASE_DETAILS');}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'购买积分'));
 assert.match(d.container.textContent,/购买积分页面未能打开/);assert.doesNotMatch(d.container.textContent,/PRIVATE_PURCHASE_DETAILS|已用/);assert.ok(button(d,'退出登录'));assert.ok(!button(d,'登录'));assert.equal(calls,1);
 await d.click(button(d,'购买积分'));assert.equal(calls,2);
}));

test('native login remains available while the website account is disconnected and follows phase changes',async()=>withDom(async d=>{
 const listeners=new Set();let current={supported:true,configured:false,source:'website',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'unknown',connected:false,phase:'unconfirmed',pending:false}};
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'改用 ChatGPT 套餐'));
 assert.match(d.container.textContent,/授权结果待确认/);assert.ok(!button(d,'应用并重启'));
 for(const [phase,label] of [['failed','登录失败'],['timed_out','登录已超时'],['cancel_unconfirmed','取消结果待确认']]){
  current={...current,native:{account:'none',connected:false,phase,pending:false}};await act(async()=>{for(const fn of listeners)fn();});
  assert.match(d.container.textContent,new RegExp(label));assert.ok(button(d,'通过 Codex 登录'));assert.ok(!button(d,'应用并重启'));
 }
}));

const firstAccount={supported:true,configured:true,source:'website',connection:'disconnected',active:'disconnected',pending:false,canReopen:false,needsRestart:false,stale:true,native:{account:'none',connected:false,phase:'idle',pending:false,canReopen:false}};
test('first-open account reuses login, reopen, cancel and restart without automatically applying a source',async()=>withDom(async d=>{
 let current={...firstAccount},changed;const actions=[];
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};},connect:async()=>{actions.push('connect');return current={...current,pending:true,canReopen:true};},reopen:async()=>{actions.push('reopen');return current;},cancel:async()=>{actions.push('cancel');return current={...current,pending:false,error:'CONNECTION_CANCELLED'};},restart:async()=>{actions.push('restart');return current;}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding:true}));
 assert.match(d.container.textContent,/欢迎使用荷马/);assert.match(d.container.textContent,/荷马会员服务/);assert.ok(button(d,'登录荷马'));assert.deepEqual(actions,[]);
 await d.click(button(d,'登录荷马'));assert.match(d.container.textContent,/浏览器完成登录/);
 await d.click(button(d,'重新打开登录页面'));await d.click(button(d,'取消'));assert.match(d.container.textContent,/登录已取消/);
 await d.click(button(d,'登录荷马'));current={...current,pending:false,error:undefined,connection:'website',needsRestart:true};await act(async()=>changed());
 assert.ok(button(d,'重启并应用'));assert.ok(!button(d,'购买积分'));await d.click(button(d,'重启并应用'));
 assert.deepEqual(actions,['connect','reopen','cancel','connect','restart']);
}));
test('first-open ChatGPT navigation never changes the source until explicit application',async()=>withDom(async d=>{
 let current={...firstAccount},changed;const actions=[];
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};},nativeConnect:async()=>{actions.push('nativeConnect');return current={...current,native:{...current.native,pending:true,canReopen:true}};},nativeReopen:async()=>{actions.push('nativeReopen');return current;},nativeCancel:async()=>{actions.push('nativeCancel');return current={...current,native:{...current.native,pending:false,phase:'cancelled'}};},applyCodex:async()=>{actions.push('applyCodex');return current;}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding:true}));await d.click(button(d,'改用 ChatGPT 套餐'));
 assert.deepEqual(actions,[]);await d.click(button(d,'通过 Codex 登录'));await d.click(button(d,'重新打开 Codex 登录页面'));await d.click(button(d,'取消 Codex 登录'));
 current={...current,native:{...current.native,account:'chatgpt',connected:true,pending:false,phase:'idle'}};await act(async()=>changed());
 assert.ok(button(d,'应用并重启'));assert.doesNotMatch(d.container.textContent,/调用已验证/);await d.click(button(d,'应用并重启'));
 assert.deepEqual(actions,['nativeConnect','nativeReopen','nativeCancel','applyCodex']);
}));
for(const onboarding of [false,true])for(const [name,changes,want] of [
 ['zero',{wallet:{available:0,used:1,unit:'积分'},stale:false},'zero'],
 ['positive',{wallet:{available:2,used:1,unit:'积分'},stale:false},'positive'],
 ['unknown',{stale:false},'unknown'],
 ['stale zero',{wallet:{available:0,used:1,unit:'积分'},stale:true},'unknown'],
 ['failed zero',{wallet:{available:0,used:1,unit:'积分'},stale:false,walletError:'USAGE_UNAVAILABLE'},'unknown'],
 ['expired zero',{wallet:{available:0,used:1,unit:'积分'},stale:false,walletError:'TOKEN_UNAVAILABLE'},'unknown'],
])test((onboarding?'first-open hides wallet and purchase actions: ':'account wallet guidance preserves ')+name,async()=>withDom(async d=>{
 const current={...firstAccount,connection:'website',active:'website',updatedAt:'2026-11-04T00:00:00Z',...changes};
 window.homerDesktopAccount={state:async()=>current,refresh:async()=>current,onChange:()=>()=>{}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding}));
 if(onboarding){
  assert.ok(!row(d,'可用积分'));assert.doesNotMatch(d.container.textContent,/可用积分|更新时间|上次记录|购买积分后即可开始使用/);
  for(const label of ['购买积分','我已购买，刷新状态','重新检查积分'])assert.ok(!button(d,label));
  assert.ok(button(d,'改用 ChatGPT 套餐'));
 }else{
  assert.ok(row(d,'可用积分'));assert.ok(button(d,'购买积分'));
  if(want==='zero'){assert.match(d.container.textContent,/购买积分后即可开始使用/);assert.ok(button(d,'我已购买，刷新状态'));}
  else{assert.doesNotMatch(d.container.textContent,/购买积分后即可开始使用|积分不足/);assert.ok(!button(d,'我已购买，刷新状态'));if(want==='unknown'){assert.match(d.container.textContent,/暂时无法确认/);assert.ok(button(d,'重新检查积分'));}}
 }
}));
test('account purchase and refresh failures keep a retry and never retain a zero-balance conclusion',async()=>withDom(async d=>{
 let current={...firstAccount,connection:'website',active:'website',stale:false,wallet:{available:0,used:1,unit:'积分'}};let fail=false;
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},openWebsite:async()=>{throw Error('synthetic-open-failure');},refresh:async()=>{if(fail)throw Error('synthetic-read-failure');return current={...current,wallet:{...current.wallet,available:3}};}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'购买积分'));assert.match(d.container.textContent,/购买积分页面未能打开/);
 fail=true;await d.click(button(d,'我已购买，刷新状态'));assert.match(d.container.textContent,/暂时无法确认/);assert.doesNotMatch(d.container.textContent,/购买积分后即可开始使用/);
 fail=false;await d.click(button(d,'重新检查积分'));assert.ok(row(d,'可用积分').textContent.includes(`${creditText(3)} 积分`));assert.doesNotMatch(d.container.textContent,/暂时无法确认|购买积分后即可开始使用/);
}));
test('first-open unreadable account exposes a working retry instead of an absent login',async()=>withDom(async d=>{
 let fail=true;window.homerDesktopAccount={state:async()=>{if(fail)throw Error('synthetic-read-failure');return firstAccount;},onChange:()=>()=>{}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding:true}));assert.match(d.container.textContent,/状态未能确认/);fail=false;await d.click(button(d,'重新检查账号'));assert.ok(button(d,'登录荷马'));
}));

// Execute the actual app condition and account JSX without starting its service.
function firstOpenApp(state,connected=false,mobileView=false){
 const source=readFileSync('ui/homer-app.tsx','utf8'),ast=ts.createSourceFile('homer-app.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const app=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name.text==='HomerApp');
 const condition=app.body.statements.find(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)==='accountRequired'));assert.ok(condition);
 let view;const visit=node=>{if(ts.isJsxExpression(node)&&node.getText(ast).startsWith('{accountRequired&&'))view=node;ts.forEachChild(node,visit);};visit(app);assert.ok(view);
 const code=ts.transpileModule(`module.exports=function FirstOpen(){${condition.getText(ast)}return <>${view.getText(ast)}</>;}`,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const m={exports:{}};Function('require','module','exports','state','connected','mobileView','DesktopAccount',code)(require,m,m.exports,state,connected,mobileView,get().DesktopAccount);return m.exports;
}
for(const [name,phase,code,connected,mobile,bridgePresent,want] of [
 ['required','management','desktop_account_required',false,false,true,true],
 ['starting','starting',undefined,false,false,true,false],
 ['other failure','management','engine_failed',false,false,true,false],
 ['connected','running','desktop_account_required',true,false,true,false],
 ['web','management','desktop_account_required',false,false,false,false],
 ['mobile','management','desktop_account_required',false,true,true,false],
])test('chat first-open entry only enables the trusted account-required branch: '+name,async()=>withDom(async d=>{
 let reads=0;if(bridgePresent)window.homerDesktopAccount={state:async()=>{reads++;return firstAccount;},onChange:()=>()=>{}};
 const App=firstOpenApp({upgrade:{phase,code}},connected,mobile);await d.render(React.createElement(App));
 assert.equal(!!button(d,'登录荷马'),want);assert.equal(reads,want?1:0);
}));

test('existing ChatGPT source shows chat loading after reconnecting without a restart action',async()=>withDom(async d=>{
 let current={...firstAccount,source:'codex'},changed;const actions=[];
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};},nativeConnect:async()=>{actions.push('nativeConnect');return current;},restart:async()=>{actions.push('restart');return current;}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding:true}));await d.click(button(d,'改用 ChatGPT 套餐'));assert.ok(!button(d,'重启并应用'));
 await d.click(button(d,'通过 Codex 登录'));current={...current,native:{account:'chatgpt',connected:true,phase:'idle',pending:false,canReopen:false}};await act(async()=>changed());
 assert.match(d.container.textContent,/正在加载主会话/);
 assert.ok(!button(d,'重启并应用'));assert.ok(!button(d,'应用并重启'));assert.deepEqual(actions,['nativeConnect']);
}));

test('Homer login from an existing ChatGPT source only offers the action that applies website source',async()=>withDom(async d=>{
 let current={...firstAccount,source:'codex',connection:'website',needsRestart:true,websiteReady:true};const actions=[];
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},restart:async()=>{actions.push('restart');return current;},applyWebsite:async()=>{actions.push('applyWebsite');return current;}};
 await d.render(React.createElement(get().DesktopAccount,{onboarding:true}));assert.ok(!button(d,'重启并应用'));assert.ok(button(d,'应用并重启'));
 await d.click(button(d,'应用并重启'));assert.deepEqual(actions,['applyWebsite']);
}));

for(const onboarding of [false,true])test('cached zero wallet expires while open and after reopening: '+onboarding,async t=>withDom(async d=>{
 const now=1800000000000,expiresAt=now/1000+30; t.mock.timers.enable({apis:['Date'],now});
 const timers=new Map();let next=0,reads=0;
 window.setTimeout=(fn,delay)=>{timers.set(++next,{fn,delay});return next;};window.clearTimeout=id=>timers.delete(id);
 const current={...firstAccount,source:'codex',connection:'website',websiteReady:true,stale:false,wallet:{available:0,used:1,unit:'积分',expiresAt}};
 window.homerDesktopAccount={state:async()=>{reads++;return {...current};},onChange:()=>()=>{},refresh:async()=>({...current,stale:true,walletError:'TOKEN_UNAVAILABLE'})};
 await d.render(React.createElement(get().DesktopAccount,{onboarding}));
 if(!onboarding)await d.click(button(d,'荷马会员'));
 if(onboarding)assert.ok(!row(d,'可用积分'));else assert.match(d.container.textContent,/购买积分后即可开始使用/);
 assert.equal(timers.size,1);
 const timer=[...timers.values()][0];assert.equal(timer.delay,30000);const before=reads;
 t.mock.timers.tick(30000);await act(async()=>timer.fn());assert.equal(reads,before+1);
 assert.doesNotMatch(d.container.textContent,/购买积分后即可开始使用/);assert.match(d.container.textContent,/登录已失效/);
 if(onboarding)assert.ok(!row(d,'可用积分'));else assert.match(d.container.textContent,/暂时无法确认/);
 assert.ok(!button(d,'应用并重启'));assert.equal(timers.size,0);
 await d.remount();await d.render(React.createElement(get().DesktopAccount,{onboarding}));
 if(!onboarding)await d.click(button(d,'荷马会员'));
 assert.doesNotMatch(d.container.textContent,/购买积分后即可开始使用/);assert.match(d.container.textContent,/登录已失效/);
 if(onboarding)assert.ok(!row(d,'可用积分'));else assert.match(d.container.textContent,/暂时无法确认/);
 assert.ok(!button(d,'应用并重启'));
}));

for(const [name,changes,visible] of [
 ['zero',{wallet:{available:0,used:1,unit:'积分'}},true],
 ['low',{wallet:{available:3.5,used:1,unit:'积分'}},true],
 ['threshold',{wallet:{available:10,used:1,unit:'积分'}},true],
 ['above threshold',{wallet:{available:10.01,used:1,unit:'积分'}},false],
 ['unknown',{wallet:undefined},false],
 ['stale',{stale:true},false],
 ['failed',{walletError:'USAGE_UNAVAILABLE'},false],
 ['expired',{wallet:{available:0,used:1,unit:'积分',expiresAt:1}},false],
 ['not active',{active:'disconnected'},false],
 ['unsupported',{supported:false},false],
 ['not configured',{configured:false},false],
 ['ChatGPT',{source:'codex',active:'disconnected'},false],
 ['other unit',{wallet:{available:1,used:1,unit:'CNY'}},false],
])test('proactive purchase notice uses current trusted points only: '+name,async()=>withDom(async d=>{
 const calls=[],current={...firstAccount,source:'website',active:'website',connection:'website',stale:false,wallet:{available:0,used:1,unit:'积分'},...changes};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},openWebsite:async()=>{calls.push('openWebsite');return current;}};
 await d.render(React.createElement(get().ModelFailureNotice,{onDismiss:()=>assert.fail('must not dismiss')}));
 assert.equal(!!row(d,'积分余额提醒'),visible);assert.deepEqual(calls,[]);
 if(visible){assert.match(d.container.textContent,new RegExp('剩余积分：'+current.wallet.available+' 积分'));assert.ok(button(d,'购买积分'));assert.ok(button(d,'刷新余额'));assert.ok(!d.find(n=>n.tagName==='BUTTON'&&n.getAttribute('aria-label')?.startsWith('关闭')));
  if(current.wallet.available===0)assert.match(d.container.textContent,/新的会员服务请求将无法继续/);else assert.match(d.container.textContent,/积分用完后/);
 }
}));

test('proactive credit refresh retains an unknown recovery path then clears above ten',async()=>withDom(async d=>{
 let current={...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:0,used:1,unit:'积分'}},changed,fail=false;const calls=[];
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{changed=cb;return()=>{};},openWebsite:async()=>{calls.push('openWebsite');return current;},refresh:async()=>{calls.push('refresh');if(fail)throw Error('PRIVATE_BALANCE_ERROR');return current;}};
 await d.render(React.createElement(get().ModelFailureNotice));await d.click(button(d,'购买积分'));assert.deepEqual(calls,['openWebsite']);
 fail=true;await d.click(button(d,'刷新余额'));assert.ok(row(d,'积分余额提醒'));assert.match(d.container.textContent,/剩余积分：暂时无法确认/);assert.doesNotMatch(d.container.textContent,/剩余积分：0|PRIVATE_BALANCE_ERROR|积分已用完/);assert.ok(button(d,'购买积分'));assert.ok(button(d,'刷新余额'));
 fail=false;current={...current,wallet:{...current.wallet,available:10}};await d.click(button(d,'刷新余额'));assert.ok(row(d,'积分余额提醒'));assert.match(d.container.textContent,/10 积分/);
 current={...current,wallet:{...current.wallet,available:11}};await act(async()=>changed());assert.equal(d.container.textContent,'');
}));

test('ChatGPT with a saved Homer wallet does not fetch Homer credit proactively',async()=>withDom(async d=>{
 window.homerDesktopAccount={state:async()=>({...firstAccount,source:'codex',connection:'website',stale:true}),onChange:()=>()=>{},refresh:async()=>assert.fail('must not query unused Homer wallet')};
 await d.render(React.createElement(get().ModelFailureNotice));assert.equal(d.container.textContent,'');
}));

test('non-quota failure keeps its original close action and reveals a pending low balance afterwards',async()=>withDom(async d=>{
 window.homerDesktopAccount={state:async()=>({...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:5,used:0,unit:'积分'}}),onChange:()=>()=>{}};
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'auth',code:'engine_authentication_failed',source:'website'}}));
 assert.match(d.container.textContent,/账号连接未通过验证/);await d.click(button(d,'关闭请求失败提醒'));assert.match(d.container.textContent,/剩余积分：5 积分/);assert.ok(button(d,'购买积分'));
}));

test('successful manual refresh clears an existing quota failure without sending a request',async()=>withDom(async d=>{
 let current={...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:20,used:0,unit:'积分'}};const calls=[];
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},refresh:async()=>{calls.push('refresh');return current={...current,wallet:{...current.wallet,available:30}};}};
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'request-costs-more',code:'engine_quota_insufficient',source:'website'}}));
 assert.ok(row(d,'积分余额提醒'));assert.match(d.container.textContent,/20 积分/);assert.match(d.container.textContent,/当前额度不足以继续本次请求/);
 await d.click(button(d,'刷新余额'));assert.equal(d.container.textContent,'');assert.deepEqual(calls,['refresh']);
}));

test('settings credit refresh updates the visible reminder and failed notifications never loop',async()=>withDom(async d=>{
 let current={...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:0,used:0,unit:'积分'}},fail=false,refreshes=0;const listeners=new Set();
 window.homerDesktopAccount={state:async()=>current,onChange:cb=>{listeners.add(cb);return()=>listeners.delete(cb);},refresh:async()=>{
  refreshes++;current=fail?{...current,stale:true,walletError:'USAGE_UNAVAILABLE'}:{...current,wallet:{...current.wallet,available:20},stale:false,walletError:undefined};listeners.forEach(cb=>cb());return current;
 }};
 await d.render(React.createElement(React.Fragment,null,React.createElement(get().ModelFailureNotice),React.createElement(get().DesktopAccount)));
 assert.equal(listeners.size,2);fail=true;await d.click(button(d,'我已购买，刷新状态'));assert.equal(refreshes,1);assert.ok(row(d,'积分余额提醒'));assert.match(d.container.textContent,/剩余积分：暂时无法确认/);
 fail=false;await d.click(button(d,'重新检查积分'));assert.equal(refreshes,2);assert.ok(!row(d,'积分余额提醒'));assert.ok(row(d,'可用积分').textContent.includes(`${creditText(20)} 积分`));
 await d.render(null);assert.equal(listeners.size,0);
}));

test('visible low balance becomes unconfirmed at credential expiry without retaining a zero conclusion',async t=>withDom(async d=>{
 const now=1800000000000;t.mock.timers.enable({apis:['Date'],now});const timers=new Map();let next=0;
 window.setTimeout=(fn,delay)=>{timers.set(++next,{fn,delay});return next;};window.clearTimeout=id=>timers.delete(id);
 const current={...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:0,used:0,unit:'积分',expiresAt:now/1000+1}};
 window.homerDesktopAccount={state:async()=>({...current}),onChange:()=>()=>{}};
 await d.render(React.createElement(get().ModelFailureNotice));assert.match(d.container.textContent,/剩余积分：0 积分/);
 const timer=[...timers.values()][0];t.mock.timers.tick(1000);await act(async()=>timer.fn());
 assert.match(d.container.textContent,/剩余积分：暂时无法确认/);assert.match(d.container.textContent,/登录凭据已失效/);assert.doesNotMatch(d.container.textContent,/积分已用完|剩余积分：0/);assert.ok(!button(d,'购买积分'));assert.ok(button(d,'刷新余额'));
 await d.render(null);assert.equal(timers.size,0);
}));

test('purchase reminder never owns a second login waiting poll',async()=>withDom(async d=>{
 window.setInterval=()=>assert.fail('the login view owns authorization polling');
 window.homerDesktopAccount={state:async()=>({...firstAccount,source:'codex',native:{...firstAccount.native,pending:true}}),onChange:()=>()=>{}};
 await d.render(React.createElement(get().ModelFailureNotice));assert.equal(d.container.textContent,'');
}));

test('quota balance preserves the native currency rather than labeling it as points',async()=>withDom(async d=>{
 window.homerDesktopAccount={state:async()=>({...firstAccount,active:'website',connection:'website',stale:false,wallet:{available:1,used:0,unit:'CNY'}}),onChange:()=>()=>{}};
 await d.render(React.createElement(get().ModelFailureNotice,{failure:{messageId:'currency-quota',code:'engine_quota_insufficient',source:'website'}}));
 assert.match(d.container.textContent,/剩余额度：1 CNY/);assert.doesNotMatch(d.container.textContent,/剩余积分：1/);
}));

const nativeSettings=()=>({revision:3,current:{main:{model:'gpt-6.1-terra',effort:'high',serviceTier:'priority'},worker:{model:'gpt-6.1-terra',effort:'xhigh',serviceTier:null}},defaults:{main:{model:'gpt-6.1-terra',effort:'high',serviceTier:'priority'},worker:{model:'gpt-6.1-terra',effort:'xhigh',serviceTier:null}},models:[{model:'gpt-6.1-terra',displayName:'GPT-6.1 Terra',defaultReasoningEffort:'high',supportedReasoningEfforts:['low','medium','high','xhigh'].map(reasoningEffort=>({reasoningEffort})),serviceTiers:[{id:'priority',name:'Fast'}]}]});
test('ChatGPT settings show product defaults without writing configuration',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}},calls=[];
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>({revision:3,current:chatgptModelConfig(),defaults:CHATGPT_MODEL_DEFAULTS,models:[...nativeSettings().models,{model:'gpt-6.1-sol',displayName:'GPT-6.1 Sol',defaultReasoningEffort:'medium',supportedReasoningEfforts:['low','medium','high','xhigh'].map(reasoningEffort=>({reasoningEffort})),serviceTiers:[{id:'priority',name:'Fast'}]}]}),applyCodex:async roles=>{calls.push(roles);return current;}};
 await d.render(React.createElement(get().DesktopAccount));
 assert.equal(button(d,'Homer 模型').textContent,'GPT-6.1 Terra中');assert.equal(button(d,'Worker 模型').textContent,'GPT-6.1 Sol高');
 assert.ok(button(d,'Homer 速度：标准'));assert.ok(button(d,'Worker 速度：标准'));assert.deepEqual(calls,[]);
}));
test('same-source ChatGPT selection saves immediately without a restart action',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}},calls=[];
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>nativeSettings(),applyCodex:async roles=>{calls.push(roles);return current;}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Homer 速度：Fast'));
 assert.deepEqual(calls,[{revision:3,changes:{main:{model:'gpt-6.1-terra',effort:'high',serviceTier:null}}}]);
 assert.ok(!button(d,'应用并重启'));assert.match(d.container.textContent,/下一轮生效/);assert.ok(!button(d,'重试保存'));
}));
test('model save failures show a specific safe error and retry instead of a login recheck',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>nativeSettings(),applyCodex:async()=>{throw Error("Error invoking remote method 'homer:account:applyCodex': Error: chatgpt_model_save_failed");}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Homer 速度：Fast'));
 assert.match(d.container.textContent,/未能保存.*原设置已保留/);assert.ok(button(d,'重试保存'));assert.ok(!button(d,'重新检查 Codex 登录'));assert.doesNotMatch(d.container.textContent,/homer:account:applyCodex/);
}));
for(const refreshFirst of [false,true])test(`background account reads preserve the save error when refresh resolves ${refreshFirst?'before':'after'} rejection`,async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}},listeners=new Set(),saving=pending(),refresh=pending();let reads=0;
 window.homerDesktopAccount={state:()=>++reads===1?Promise.resolve(current):refresh.promise,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeModels:async()=>nativeSettings(),applyCodex:()=>saving.promise};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Homer 速度：Fast'));
 await act(async()=>{for(const fn of listeners)fn();});
 if(refreshFirst)await act(async()=>refresh.resolve(current));
 await act(async()=>saving.reject(Error('chatgpt_model_save_failed')));
 assert.match(d.container.textContent,/未能保存.*原设置已保留/);
 if(!refreshFirst)await act(async()=>refresh.resolve(current));
 assert.match(d.container.textContent,/未能保存.*原设置已保留/);assert.ok(button(d,'重试保存'));assert.ok(!button(d,'重新检查 Codex 登录'));
}));
test('a stale ChatGPT save failure cannot overwrite the newly connected account',async()=>withDom(async d=>{
 const current={...firstAccount,source:'codex',native:{...firstAccount.native,account:'chatgpt',connected:true}},listeners=new Set(),saving=pending();
 let revision=3;
 window.homerDesktopAccount={
  state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},
  nativeModels:async()=>({...nativeSettings(),revision}),applyCodex:()=>saving.promise,
 };
 await d.render(React.createElement(get().DesktopAccount));
 await d.click(button(d,'Homer 速度：Fast'));
 revision=4;
 await act(async()=>{for(const fn of listeners)fn('native-account-changed');});
 await act(async()=>saving.reject(Error('native_account_not_connected')));
 assert.equal(button(d,'Homer 速度：Fast').getAttribute('disabled'),null);
 assert.ok(!button(d,'重新检查 Codex 登录'));
 assert.doesNotMatch(d.container.textContent,/登录状态未确认/);
}));
test('inactive ChatGPT settings keep independent drafts until the explicit source switch',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'website',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 const calls=[];window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>nativeSettings(),applyCodex:async roles=>{calls.push(roles);return current;}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'改用 ChatGPT 套餐'));
 assert.ok(button(d,'Homer 速度：Fast'));assert.ok(button(d,'Worker 速度：标准'));assert.equal(button(d,'应用并重启').getAttribute('disabled'),null);
 await d.click(button(d,'Homer 速度：Fast'));assert.equal(button(d,'应用并重启').getAttribute('disabled'),null);assert.ok(button(d,'Worker 速度：标准'));
 await d.click(button(d,'应用并重启'));
 assert.deepEqual(calls,[{revision:3,changes:{main:{model:'gpt-6.1-terra',effort:'high',serviceTier:null}}}]);
 await d.click(button(d,'恢复 Homer 默认配置'));assert.ok(button(d,'Homer 速度：Fast'));assert.equal(calls.length,1);
}));
test('ChatGPT account changes discard edited rows and late settings responses',async()=>withDom(async d=>{
 const current={...firstAccount,source:'website',native:{...firstAccount.native,account:'chatgpt',connected:true}},listeners=new Set(),calls=[];
 const late=pending();let reads=0;
 const next={...nativeSettings(),revision:4,inherited:{main:true,worker:true}};
 window.homerDesktopAccount={
  state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},
  nativeModels:async()=>++reads===1?nativeSettings():reads===2?late.promise:next,
  applyCodex:async payload=>{calls.push(payload);return current;},
 };
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'改用 ChatGPT 套餐'));
 await d.click(button(d,'Homer 速度：Fast'));
 await act(async()=>{for(const fn of listeners)fn('native-account-changed');});
 await act(async()=>{for(const fn of listeners)fn('native-account-changed');});
 await act(async()=>late.resolve(nativeSettings()));
 assert.ok(button(d,'Homer 速度：Fast'));
 await d.click(button(d,'应用并重启'));
 assert.deepEqual(calls,[{revision:4,changes:{}}]);
}));
test('ChatGPT catalog errors preserve unavailable saved model values through retry',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 let failed=true;const settings=nativeSettings();settings.current.main.model='saved-unavailable';
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>({...settings,...(failed?{models:undefined,error:'native_models_unconfirmed'}:{})}),applyCodex:async()=>current};
 await d.render(React.createElement(get().DesktopAccount));assert.match(d.container.textContent,/saved-unavailable/);assert.ok(button(d,'重试模型列表'));assert.ok(!button(d,'应用并重启'));assert.equal(button(d,'Homer 速度：Fast').getAttribute('title'),'Homer 速度：Fast');
 failed=false;await d.click(button(d,'重试模型列表'));assert.match(d.container.textContent,/saved-unavailable/);assert.match(d.container.textContent,/不可用/);assert.ok(!button(d,'应用并重启'));
}));
test('ChatGPT account refresh and catalog retry preserve edited role drafts',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 const listeners=new Set();let failed=false;
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeModels:async()=>({...nativeSettings(),...(failed?{models:undefined,error:'native_models_unconfirmed'}:{})}),applyCodex:async()=>{throw Error('chatgpt_model_save_failed');}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Homer 速度：Fast'));
 await act(async()=>{for(const fn of listeners)fn();});
 failed=true;
 await d.click(button(d,'重试保存'));
 assert.ok(button(d,'Homer 速度：标准'));assert.equal(button(d,'重试保存').getAttribute('disabled'),'');assert.ok(button(d,'Worker 速度：标准'));
 failed=false;await d.click(button(d,'重试模型列表'));
 assert.ok(button(d,'Homer 速度：标准'));assert.equal(button(d,'重试保存').getAttribute('disabled'),null);
}));
test('ChatGPT marks a saved effort unavailable when the catalog omits it from adjustable choices',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 const settings=nativeSettings();settings.models[0].supportedReasoningEfforts=[{reasoningEffort:'low'}];
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>settings};
 await d.render(React.createElement(get().DesktopAccount));
 assert.match(d.container.textContent,/Homer 的当前配置不可用/);assert.ok(!button(d,'应用并重启'));
}));
test('ChatGPT failed apply reloads changed permissions once and preserves both role drafts',async()=>withDom(async d=>{
 const current={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 let changed=false,reads=0;
 window.homerDesktopAccount={state:async()=>current,onChange:()=>()=>{},nativeModels:async()=>{reads++;const settings=nativeSettings();if(changed)settings.models[0].serviceTiers=[];return settings;},applyCodex:async()=>{changed=true;throw Error('chatgpt_model_selection_unavailable');}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Worker 速度：标准'));
 assert.equal(reads,2);assert.ok(button(d,'Worker 速度：Fast'));assert.ok(button(d,'Homer 速度：Fast'));
 assert.match(d.container.textContent,/Worker 的当前配置不可用/);assert.equal(button(d,'重试保存').getAttribute('disabled'),'');
}));
test('ChatGPT transient account uncertainty disables controls and retains drafts through login recheck',async()=>withDom(async d=>{
 const connected={supported:true,configured:false,source:'codex',connection:'disconnected',active:'disconnected',pending:false,needsRestart:false,stale:false,native:{account:'chatgpt',connected:true,phase:'idle',pending:false}};
 const listeners=new Set();let current=connected;
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeModels:async()=>nativeSettings(),applyCodex:async()=>{throw Error('chatgpt_model_save_failed');}};
 await d.render(React.createElement(get().DesktopAccount));await d.click(button(d,'Homer 速度：Fast'));
 current={...connected,native:undefined,nativeError:'Codex 登录状态未能确认，请重试。'};await act(async()=>{for(const fn of listeners)fn();});
 assert.equal(button(d,'Homer 速度：标准')?.getAttribute('disabled'),'');assert.equal(button(d,'恢复 Homer 默认配置')?.getAttribute('disabled'),'');
 current=connected;await d.click(button(d,'重新检查 Codex 登录'));
 assert.ok(button(d,'Homer 速度：标准'));assert.equal(button(d,'重试保存').getAttribute('disabled'),null);
}));

test('chat apps expose live apply progress and refresh connection health after an apply retry',async t=>withDom(async d=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const binding={adapterId:'wechat',accountKey:'fixture',label:'fixture',state:'checking',failed:0,unknown:0};
 let state={bindings:[],busy:true,stopped:false,readError:false,flow:{id:'apply-1',channel:'wechat',phase:'applying'}};
 let healthReads=0;
 window.homerDesktopChatApps={state:async()=>state,cancel:async()=>{},health:async()=>{healthReads++;return [{...binding,state:'ready'}];},
  apply:async()=>{state={bindings:[binding],busy:false,stopped:false,readError:false,result:{id:'apply-1',channel:'wechat',saved:true,applied:true}};}};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));
 assert.match(d.container.textContent,/正在应用连接变更/);
 assert.ok(!button(d,'应用并重启'));
 await d.click(button(d,'关闭设置'));
 state={bindings:[],busy:false,stopped:false,readError:false,flow:{id:'apply-1',channel:'wechat',phase:'error',error:'channel_apply_failed'},result:{id:'apply-1',channel:'wechat',saved:true,applied:false,error:'channel_apply_failed'}};
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));
 assert.match(d.container.textContent,/已保存，连接尚未应用/);
 await d.click(button(d,'重试应用'));
 assert.ok(!button(d,'重试应用'));
 assert.match(d.container.textContent,/等待连接/);assert.equal(healthReads,0);
 await act(async()=>t.mock.timers.tick(2_000));
 assert.match(d.container.textContent,/已连接/);assert.equal(healthReads,1);
}));

test('chat app connection reads update list and details, serialize with manual checks and pause while hidden',async t=>withDom(async d=>{
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const healthRows=(state,label='fixture')=>['wechat','telegram'].map(adapterId=>({adapterId,accountKey:adapterId,label,state}));
 const full=state=>({bindings:healthRows(state).map(row=>({...row,failed:1,unknown:0})),busy:false,stopped:false,readError:false});
 let snapshot=full('checking'),connections=healthRows('ready'),gate,fail=false,checks=0,healthReads=0;
 window.homerDesktopChatApps={
  state:async()=>{checks++;return snapshot;},
  health:async()=>{healthReads++;if(fail)throw Error('unavailable');return gate?gate.promise:connections;},
  cancel:async()=>{},
 };
 const tick=ms=>act(async()=>t.mock.timers.tick(ms));
 const hide=hidden=>act(async()=>{
  if(hidden)d.doc.setAttribute('hidden','');else d.doc.removeAttribute('hidden');
  for(const {handler} of d.doc.listeners.visibilitychange??[])handler();
 });
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));
 assert.equal(checks,1);assert.equal(d.all().filter(n=>n.getAttribute('data-state')==='checking').length,2);
 await tick(1_999);assert.equal(healthReads,0);
 await tick(1);assert.equal(healthReads,1);assert.equal(d.all().filter(n=>n.getAttribute('data-state')==='ready').length,2);
 const binding=d.find(n=>n.tagName==='BUTTON'&&n.textContent.startsWith('fixture'));
 d.doc.getElementById=id=>d.find(n=>n.getAttribute('id')===id);
 await d.click(binding);
 connections=healthRows('offline');await tick(10_000);
 assert.match(d.container.textContent,/暂时无法连接/);assert.match(d.container.textContent,/1 条发送失败/);
 fail=true;await tick(10_000);assert.match(d.container.textContent,/状态未确认/);
 await hide(true);await tick(30_000);assert.equal(healthReads,3);
 fail=false;connections=healthRows('ready');await hide(false);await tick(0);
 assert.equal(healthReads,4);assert.match(d.container.textContent,/已连接/);
 await d.click(button(d,'返回聊天应用'));
 assert.equal(d.doc.activeElement?.getAttribute('id'),binding.getAttribute('id'));
 gate=pending();await tick(10_000);assert.equal(healthReads,5);
 snapshot=full('reauthorize');
 await d.click(button(d,'重新检查'));await tick(20_000);assert.equal(checks,1);assert.equal(healthReads,5);
 await act(async()=>gate.resolve(healthRows('offline')));
 assert.equal(checks,2);assert.match(d.container.textContent,/需重新授权/);
 gate=pending();await tick(2_000);assert.equal(healthReads,6);
 await d.click(button(d,'关闭设置'));await tick(60_000);assert.equal(healthReads,6);
 await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));assert.equal(checks,2);
 snapshot=full('ready');await act(async()=>gate.resolve(healthRows('offline')));
 assert.equal(checks,3);assert.match(d.container.textContent,/已连接/);
}));


test('chat apps recover an accepted WeChat scan after a lost start acknowledgement without restarting authorization',async()=>withDom(async d=>{
 let state={bindings:[],busy:false,stopped:false,readError:false},starts=0,reads=0;
 window.homerDesktopChatApps={state:async()=>{reads++;return state;},cancel:async()=>{},start:async input=>{
  starts++;state={...state,flow:{id:input.id,channel:'wechat',phase:'scan',qr:'data:image/png;base64,c3ludGhldGlj'}};throw Error('synthetic_ack_lost');
 }};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));await d.click(button(d,'添加微信'));
 assert.ok(d.find(n=>n.tagName==='IMG'&&n.getAttribute('alt')==='微信扫码授权二维码'));
 const before=reads;await act(async()=>{await new Promise(resolve=>setTimeout(resolve,550));});
 assert.ok(reads>before);assert.equal(starts,1);
}));

test('chat apps recover a lost WeChat start ACK after a prior applied result with the real controller',async()=>withAppliedChannel(async channels=>withDom(async d=>{
 let starts=0,reads=0,submitted;
 assert.throws(()=>channels.start('wechat',undefined,undefined,undefined,'invalid id'),/channel_input_invalid/);
 assert.equal(channels.snapshot().result?.id,'prior-remove');
 window.homerDesktopChatApps={state:async()=>{reads++;return channels.state([]);},cancel:async input=>channels.manage('cancel',input),start:async input=>{
  starts++;submitted=input.id;channels.manage('start',input);throw Error('synthetic_ack_lost');
 }};
 await d.render(React.createElement(get().DesktopSettings));await d.click(button(d,'设置'));await d.click(button(d,'连接聊天应用'));await d.click(button(d,'添加微信'));
 const qr=()=>d.find(n=>n.tagName==='IMG'&&n.getAttribute('alt')==='微信扫码授权二维码');
 for(let i=0;i<15&&!qr();i++)await act(async()=>{await new Promise(resolve=>setTimeout(resolve,100));});
 assert.ok(qr());assert.equal(channels.snapshot().flow?.id,submitted);assert.equal(channels.snapshot().result,undefined);
 const before=reads;await act(async()=>{await new Promise(resolve=>setTimeout(resolve,550));});assert.ok(reads>before);assert.equal(starts,1);
})));

test('Codex usage and credits clear together and reject late responses after account changes',async()=>withDom(async d=>{
 const listeners=new Set(),old=pending(),next=pending();
 const weekly={remainingPercent:0,windowDurationMins:10080,resetsAt:null};
 const credits=balance=>({hasCredits:false,unlimited:false,balance});
 let current={supported:true,source:'codex',native:{account:'chatgpt',connected:true}};
 let reads=0;
 const responses=[{windows:[weekly],credits:credits('0')},old.promise,next.promise];
 window.homerDesktopAccount={state:async()=>current,onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeModels:async()=>nativeSettings(),nativeUsage:async()=>responses[reads++]};
 await d.render(React.createElement(get().DesktopAccount));
 const usage=()=>d.find(n=>n.getAttribute('aria-label')==='Codex 套餐用量').textContent;
 assert.equal(usage(),`周额度 · 剩余 0% · 重置时间未知积分 · 剩余 ${creditText(0)}`);
 await act(async()=>{for(const fn of listeners)fn('native-account-changed');});
 assert.equal(usage(),'正在读取额度…');
 await act(async()=>{for(const fn of listeners)fn('native-account-changed');next.resolve({windows:[],credits:credits('-1.25')});});
 assert.equal(usage(),`暂无额度数据积分 · 剩余 ${creditText(-1.25)}`);
 await act(async()=>old.resolve({windows:[{remainingPercent:75,windowDurationMins:300,resetsAt:null}],credits:credits('999')}));
 assert.doesNotMatch(usage(),/5 小时|999/);
 await act(async()=>{for(const fn of listeners)fn('native-account-disconnected');});
 assert.equal(usage(),'暂时无法读取额度');
 assert.equal(reads,3);
 await act(async()=>{current={...current,native:{account:'none',connected:false}};for(const fn of listeners)fn('native-account-changed');});
 assert.equal(d.find(n=>n.getAttribute('aria-label')==='Codex 套餐用量'),undefined);
}));

test('Codex credits distinguish unlimited, no credits, unknown and a failed snapshot',async()=>withDom(async d=>{
 const listeners=new Set();
 let credits={hasCredits:false,unlimited:true,balance:'10'},fail=false;
 window.homerDesktopAccount={state:async()=>({supported:true,source:'codex',native:{account:'chatgpt',connected:true}}),onChange:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},nativeModels:async()=>nativeSettings(),nativeUsage:async()=>{
  if(fail)throw Error('synthetic timeout');
  return {windows:[],credits};
 }};
 await d.render(React.createElement(get().DesktopAccount));
 const usage=()=>d.find(n=>n.getAttribute('aria-label')==='Codex 套餐用量').textContent;
 const refresh=()=>act(async()=>{for(const fn of listeners)fn('native-account-changed');});
 assert.equal(usage(),'暂无额度数据积分 · 不限量');
 credits={hasCredits:true,unlimited:false,balance:'21421.8791072500'};await refresh();
 assert.equal(usage(),`暂无额度数据积分 · 剩余 ${creditText(21421.88)}`);
 credits={...credits,balance:'9007199254740993.015'};await refresh();
 assert.equal(usage(),`暂无额度数据积分 · 剩余 ${creditText('9007199254740993.02')}`);
 credits={hasCredits:false,unlimited:false,balance:null};await refresh();
 assert.equal(usage(),'暂无额度数据积分 · 无可用积分');
 credits={hasCredits:true,unlimited:false,balance:null};await refresh();
 assert.equal(usage(),'暂无额度数据积分 · 余额未知');
 credits=null;await refresh();
 assert.equal(usage(),'暂无额度数据积分 · 余额未知');
 fail=true;await refresh();
 assert.equal(usage(),'暂时无法读取额度');
}));

test('unified inference account shows inline edits, five model selectors and a stale refresh result',async()=>withDom(async d=>{
 const state={supported:true,configured:true,source:'website',active:'website',connection:'website',pending:false,needsRestart:false,stale:false,memberRevision:4,wallet:{available:3,used:12,unit:'积分'}};
 const settings={...nativeSettings(),revision:4,custom:{}};
 const calls=[];
 window.homerDesktopAccount={state:async()=>state,onChange:()=>()=>{},memberModels:async()=>settings,customModel:async input=>{
  calls.push(input);
  if(input.action==='save')return {error:'本次无可用模型。',stale:true};
  return {};
 }};
 await d.render(React.createElement(get().DesktopAccount));
 await d.click(button(d,'设置自定义服务'));
 assert.match(d.container.textContent,/API 地址.*API Key/);
 assert.ok(button(d,'Homer 模型'));assert.ok(button(d,'Worker 模型'));
 assert.ok(button(d,'保存').hasAttribute('disabled'));
 await d.click(button(d,'取消'));
 assert.ok(button(d,'设置自定义服务'));
 const url='http://127.0.0.1:1234/prefix';
 Object.assign(settings.models[0],{model:'deepseek-flash',displayName:'DeepSeek Flash',
  supportedReasoningEfforts:['low','high'].map(reasoningEffort=>({reasoningEffort}))});
 settings.custom={url,version:'a',choices:{}};
 for(const use of ['main','worker','extract','consolidate','review'])settings.custom.choices[use]={model:settings.models[0].model,effort:'low'};
 settings.custom.choices.consolidate.effort='medium';
 settings.custom.batch={available:[settings.models[0].model],compatible:[]};
 await d.remount();await d.render(React.createElement(get().DesktopAccount));
 assert.match(d.container.textContent,/可用积分.*购买积分.*退出登录.*下方模型统一使用.*自动审批.*会员媒体.*homer-tts/);
 assert.doesNotMatch(d.container.textContent,/下一轮生效/);
 for(const name of ['Homer','Worker','记忆提取','记忆整理','自动审批'])assert.ok(button(d,name+' 模型'));
 assert.match(d.container.textContent,/记忆整理 medium 未确认/);
 await d.click(button(d,'编辑'));assert.match(d.container.textContent,/HTTP 会明文/);
 await d.click(button(d,'取消'));await d.click(button(d,'刷新可用模型'));
 assert.equal(calls.at(-1).expected,'a');assert.equal(calls.at(-1).key,undefined);
 assert.match(d.container.textContent,/上次结果.*本次无可用模型.*Homer/);
 assert.ok(button(d,'记忆提取 模型').hasAttribute('disabled'));
}));

test('invalid service never inherits a key, displays no member controls and only resets explicitly',async()=>withDom(async d=>{
 const state={supported:true,configured:true,source:'website',active:'website',connection:'website',pending:false,needsRestart:false,stale:false,memberRevision:4,customInvalid:true};
 const calls=[],settings={...nativeSettings(),revision:4,custom:{invalid:true,version:'old'}};
 window.homerDesktopAccount={state:async()=>state,onChange:()=>()=>{},memberModels:async()=>settings,customModel:async input=>{calls.push(input);return {restarting:true};}};
 const ref=React.createRef();let later=false;
 await d.render(React.createElement(get().DesktopSettings,{ref,onCustomLater:()=>later=true}));
 await d.click(button(d,'设置'));
 assert.match(d.container.textContent,/自定义服务配置已失效.*荷马不会自动切换/);
 assert.ok(!button(d,'Homer 模型'));
 await d.click(button(d,'重新设置'));
 assert.doesNotMatch(d.container.textContent,/保存后将切回会员服务|留空沿用/);
 assert.ok(button(d,'保存').hasAttribute('disabled'));
 assert.ok(d.find(n=>n.getAttribute('placeholder')==='请重新填写密钥'));
 assert.match(d.container.textContent,/记忆和待审批操作/);
 await d.click(button(d,'取消'));
 await d.click(button(d,'切回会员服务'));
 assert.deepEqual(calls,[{action:'reset',revision:4,expected:'old'}]);
 await d.click(button(d,'暂不处理'));assert.ok(later);
 await act(async()=>ref.current.openAccount(true));
 assert.match(d.container.textContent,/重新设置自定义服务.*API 地址/);
}));

test('recovery banner defers without writing, opens the editor and rejects an account change',async()=>withDom(async d=>{
 let edit,later=false;
 const calls=[],settings={revision:5,custom:{invalid:true,version:'other'}};
 window.homerDesktopAccount={memberModels:async()=>settings,customModel:async input=>{calls.push(input);return {};}};
 const render=()=>d.render(React.createElement(get().CustomServiceNotice,{revision:4,later,onAccount:value=>edit=value,onLater:()=>later=true}));
 await render();
 await d.click(button(d,'重新设置'));assert.equal(edit,true);
 await d.click(button(d,'切回会员服务'));assert.match(d.container.textContent,/模型来源已变化/);
 await d.click(button(d,'暂不处理'));assert.ok(later);await render();
 assert.match(d.container.textContent,/仍不可用/);await d.click(button(d,'打开账号设置'));assert.equal(edit,undefined);
 assert.deepEqual(calls,[]);
}));

test('member settings retain an explicit default-equivalent override and repair only the selected unavailable role at zero credits',async()=>withDom(async d=>{
 const state={supported:true,configured:true,source:'website',active:'website',connection:'website',pending:false,needsRestart:false,stale:false,memberRevision:4,wallet:{available:0,used:12,unit:'积分'}};
 const defaults={main:{model:'gpt-6.1-terra',effort:'medium',serviceTier:null},worker:{model:'gpt-6.1-terra',effort:'high',serviceTier:null}},calls=[];
 let fail=true;
 let settings={current:{...defaults,worker:{model:'retired-member-model',effort:'high',serviceTier:null}},defaults,revision:4,inherited:{main:false,worker:false},unavailable:['worker'],models:nativeSettings().models.map(model=>({...model,serviceTiers:[]}))};
 window.homerDesktopAccount={state:async()=>state,onChange:()=>()=>{},memberModels:async()=>settings,applyMemberModel:async input=>{
  calls.push(input);
  if(fail)throw Error('chatgpt_model_save_failed');
  settings={...settings,current:{...settings.current,worker:defaults.worker},inherited:{...settings.inherited,worker:true},unavailable:[]};
  return settings;
 }};
 await d.render(React.createElement(get().DesktopAccount));
 assert.ok(button(d,'恢复 Homer 默认配置'));
 assert.ok(button(d,'恢复 Worker 默认配置'));
 assert.match(d.container.textContent,/retired-member-model/);
 assert.match(d.container.textContent,/当前配置不可用/);
 assert.ok(row(d,'可用积分').textContent.includes(`${creditText(0)} 积分`));
 assert.ok(!button(d,'Homer 速度：标准'));
 await d.click(button(d,'恢复 Worker 默认配置'));
 assert.match(d.container.textContent,/原设置已保留/);
 fail=false;await d.click(button(d,'重试保存'));
 assert.deepEqual(calls,[{revision:4,edit:{role:'worker',selection:null}},{revision:4,edit:{role:'worker',selection:null}}]);
 assert.ok(button(d,'恢复 Homer 默认配置'));
 assert.ok(!button(d,'恢复 Worker 默认配置'));
 assert.ok(!button(d,'重试保存'));
 assert.ok(!button(d,'应用并重启'));
 assert.match(d.container.textContent,/已保存，下一轮生效/);
}));

test('operation permissions show both Chinese labels and no duplicate current mode',async()=>withDom(async d=>{
 const calls=[];
 window.homerDesktopSettings={onOpen:()=>()=>{},getOperationMode:async()=>'approve-for-me',applyOperationMode:async mode=>{calls.push(mode);}};
 await d.render(React.createElement(get().DesktopSettings));
 await d.click(button(d,'设置'));
 await d.click(button(d,'操作权限'));
 assert.doesNotMatch(d.container.textContent,/当前档位选择|Full access|Approve for me|当前生效|待应用/);
 const choices=d.all().filter(n=>n.tagName==='INPUT'&&n.type==='radio');
 assert.equal(choices.length,2);
 assert.equal(button(d,'重启并应用').getAttribute('disabled'),'');
 assert.match(choices[0].parentNode.textContent,/完全访问/);
 assert.match(choices[1].parentNode.textContent,/代为审批/);
 // The DOM harness has no native radio click/change behavior. The shell tests
 // cover the settings commit from the verified desktop renderer through shutdown.
 assert.deepEqual(calls,[]);
}));
