// Real browser bundled UI + Homer owners + actual Yezi2 signaling. Synthetic data only.
import {test} from 'node:test';import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {build} from 'vite';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {buildMobileUi} from '../scripts/build-mobile-ui.mjs';
import {homerWebBridge} from '../src/web-homer.ts';
import {mobileBrowserFixture} from './fixtures/mobile-browser.ts';
const root=process.env.HOMER_YEZI2_ROOT;if(!root)throw Error('HOMER_YEZI2_ROOT_required');
const {startHomerRtcLab}=await import(pathToFileURL(resolve(root,'scripts/homer-rtc-lab.mjs')));
test('bundled chat pairs, approves, sends, reconnects with one credential and revokes over RTC',{timeout:60000},async t=>{
 const base=process.env.HOMER_MOBILE_CHAT_FIXTURE??'.codex/scratch/mobile-webrtc/app-chat';mkdirSync(base,{recursive:true});
 const {html}=await buildMobileUi(base+'/ui');
 const lab=await startHomerRtcLab(),signalOrigin=new URL(lab.url).origin.replace(/^ws/,'http');
 let host,browser,page,pageServer;const errors=[];
 let holdUpload=false,releaseUpload,recordCommit;
 const committed=new Promise(resolve=>{recordCommit=resolve;});
 try{
  host=await mobileBrowserFixture({signalOrigin,uiDirectory:base+'/ui',base,afterTransfer:result=>{
   if(holdUpload&&typeof result?.assetId==='string'){
    holdUpload=false;
    return new Promise(resolve=>{releaseUpload=resolve;recordCommit(result);});
   }
  }});await host.ready;
  const local=async(path,input)=>{const response=await fetch(host.url+'/api/mobile/'+path,input===undefined?undefined:{method:'POST',headers:{Origin:host.url,'Content-Type':'application/json'},body:JSON.stringify(input)});assert.equal(response.status,200);return response.json();};
  const invitation=await local('invite',{}),url=new URL(invitation.url);
  assert.match(url.pathname,/^\/homer\/mobile\/[a-f0-9]{64}$/);
  const binding={signalOrigin,routeId:url.pathname.split('/').at(-1),invitation:url.hash.slice(1)};
  browser=await chromium.launch({channel:'chrome',headless:true,args:['--use-mock-keychain']});page=await browser.newPage({viewport:{width:393,height:852}});
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  pageServer=createServer((request,response)=>{response.writeHead(request.url==='/'?200:404,{'Content-Type':'text/html'});response.end(request.url==='/'?html:'');});pageServer.listen(0,'127.0.0.1');await once(pageServer,'listening');
  await page.addInitScript(()=>{window.__homerMobileNonce='synthetic';window.__qaMessages=[];window.ReactNativeWebView={postMessage:value=>{
    if(value.startsWith('homer-paired-file:')){
     const {action,id,nonce,filename,offset,size,data,mime,operation}=JSON.parse(value.slice('homer-paired-file:'.length));
     // The first open exercises the older share-only app before the native bridge announces itself.
     if(action==='hello'&&!sessionStorage.bridge)return;
     window.__qaSegments??=[];
     window.__qaSegments.push({action,filename,offset,size,data,mime,operation});
     setTimeout(()=>window.dispatchEvent(new CustomEvent('homer-paired-file',{detail:{action,id,nonce,document:'synthetic-document',ok:true,save:window.__qaSave===true}})),action==='write'?12:0);
     return;
    }
    const message=JSON.parse(value);window.__qaMessages.push(message);
    if(message.type==='appearance-ready')window.dispatchEvent(new CustomEvent('homer-mobile-appearance',{detail:{document:'synthetic-document',appearance:{preference:'system',theme:'light'}}}));
   }};});
  await page.goto('http://127.0.0.1:'+pageServer.address().port+'/');await page.getByRole('textbox').first().waitFor();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),binding);
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='credential'));
  const credential=await page.evaluate(()=>window.__qaMessages.find(value=>value.type==='credential').credential);
  const state=await local('state');assert.ok(state.pending);await local('approve',{id:state.pending.id,name:'合成测试手机'});
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='connection-status'&&value.code==='active'));
  const composer=page.getByRole('textbox').first();await composer.fill('合成移动端消息');
  const send=page.getByRole('button',{name:'发送消息',exact:true});await send.click();
  await page.waitForFunction(()=>document.body.textContent.includes('合成移动端消息'));
  const acceptedUntil=Date.now()+3000;while(!host.history.list('synthetic-mobile-main').some(value=>value.text==='合成移动端消息')&&Date.now()<acceptedUntil)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(host.history.list('synthetic-mobile-main').filter(value=>value.text==='合成移动端消息').length,1);
  await page.getByText('合成主端回复',{exact:true}).first().waitFor();assert.equal(host.turns.length,1);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:base+'/approved-chat.png'});
  const file=page.getByLabel('选择附件',{exact:true});
  await file.setInputFiles({name:'synthetic.txt',mimeType:'text/plain',buffer:Buffer.from('合成附件正文')});
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  const uploadUntil=Date.now()+5000;while(host.turns.length<2&&Date.now()<uploadUntil)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(host.turns.length,2);
  const user=host.history.list('synthetic-mobile-main').filter(value=>value.role==='user').at(-1),ref=user.attachments?.[0];
  assert.ok(ref);assert.ok(host.turns[1].includes(ref.assetId));assert.doesNotMatch(host.turns[1],/合成附件正文/);
  assert.equal(Buffer.from(host.app.readAttachment({messageId:user.id,assetId:ref.assetId,revision:ref.revision}).data,'base64').toString(),'合成附件正文');
  const snapshot=await homerWebBridge(host.app,{}).history.state();
  assert.equal(snapshot.messages.find(message=>message.source?.attachments?.length)?.source?.media?.length,1,'original request must expose its prepared attachment metadata');
  await page.getByText('合成主端回复',{exact:true}).nth(1).waitFor();
  await page.locator('details').filter({hasText:'synthetic.txt'}).locator('summary').first().click();
  const fileCard=name=>page.locator('.message-attachment').getByRole('button',{name:'预览 '+name,exact:true}).first();
  await fileCard('synthetic.txt').click();
  const smallPreview=page.getByRole('dialog',{name:'预览：synthetic.txt'});
  await smallPreview.getByRole('button',{name:'保存或分享',exact:true}).click();
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='share-file'));
  assert.equal(await page.evaluate(()=>atob(window.__qaMessages.find(value=>value.type==='share-file').base64)),Buffer.from('合成附件正文').toString('latin1'));
  const enableSave=()=>page.evaluate(()=>{
   sessionStorage.bridge='ready';
   window.__qaSave=true;
   window.__qaSegments=[];
   window.dispatchEvent(new CustomEvent('homer-paired-file',{detail:{
    action:'hello',nonce:window.__homerMobileNonce,document:'synthetic-document',ok:true,save:true,
   }}));
  });
  await enableSave();
  for(const [label,operation] of [['保存','save'],['分享','share']]){
   await page.evaluate(()=>window.__qaSegments=[]);
   await smallPreview.getByRole('button',{name:label,exact:true}).click();
   await page.waitForFunction(op=>window.__qaSegments.some(part=>part.action===op),operation);
   const [open,write]=await page.evaluate(()=>window.__qaSegments.filter(part=>['open','write'].includes(part.action)));
   assert.equal(open.filename,'synthetic.txt');
   assert.equal(Buffer.from(write.data,'base64').toString(),'合成附件正文');
  }
  await smallPreview.getByRole('button',{name:'收起预览',exact:true}).click();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('homer-mobile-connect')));
  await fileCard('synthetic.txt').waitFor({state:'hidden'});
  assert.equal(await page.locator('.message-attachment button,.message-attachment a').count(),0);
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await fileCard('synthetic.txt').waitFor();

  await page.reload();await page.getByRole('textbox').first().waitFor();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='connection-status'&&value.code==='active'));
  assert.equal((await local('state')).devices.length,1);
  // Main now restores image thumbnails through the same scoped draft owner.
  const imageUpload={name:'synthetic-image.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64')};
  await page.getByLabel('选择附件',{exact:true}).setInputFiles(imageUpload);
  await page.waitForFunction(()=>document.querySelector('.aui-attachment-tile-image')?.naturalWidth>0&&document.querySelector('.context-attachment-copy')?.textContent.includes('已准备'));
  await page.reload();await page.getByRole('textbox').first().waitFor();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='connection-status'&&value.code==='active'));
  await page.waitForFunction(()=>document.querySelector('.aui-attachment-tile-image')?.naturalWidth>0);
  assert.equal(await page.locator('.aui-attachment-root').count(),1);
  await page.locator('.aui-attachment-tile-remove').click();await page.locator('.aui-attachment-root').waitFor({state:'detached'});
  await page.getByLabel('选择附件',{exact:true}).setInputFiles(imageUpload);
  await page.waitForFunction(()=>document.querySelector('.context-attachment-copy')?.textContent.includes('已准备'));
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  const imageUntil=Date.now()+5000;
  while(host.turns.length<3&&Date.now()<imageUntil)await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(host.turns.length,3);
  const imageOwner=host.history.list('synthetic-mobile-main').filter(value=>value.role==='user').at(-1),imageRef=imageOwner.attachments[0];
  const imageUrl='/api/media/'+imageOwner.id+'/'+imageRef.assetId+'/'+imageRef.revision;
  mkdirSync(host.app.config.workspace,{recursive:true});
  const imagePath=join(host.app.config.workspace,'desktop-only.png');
  writeFileSync(imagePath,imageUpload.buffer);
  const desktopPath=pathToFileURL(imagePath).href;
  host.history.record('inline-images-mobile','synthetic-mobile-main',`![历史固定图](${imageUrl})\n\n![桌面原图](${desktopPath})`);
  await page.reload();await page.getByRole('textbox').first().waitFor();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await page.locator('img[alt="历史固定图"]').scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('img[alt="历史固定图"]')?.naturalWidth===4);
  await page.locator('img[alt="桌面原图"]').scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('img[alt="桌面原图"]')?.naturalWidth===4);

  const large=Buffer.alloc(13*1024*1024+17,0x63),largeName='合成大文件.bin',largePath=join(host.app.config.workspace,largeName);
  const sha256=createHash('sha256').update(large).digest('hex');
  writeFileSync(largePath,large);
  host.history.record('large-file-mobile','synthetic-mobile-main',`[打开合成大文件](${pathToFileURL(largePath).href})`);
  host.publish();
  await page.getByRole('link',{name:'打开合成大文件',exact:true}).click();
  const preview=page.getByRole('dialog',{name:'预览：'+largeName});
  await preview.getByRole('button',{name:'保存或分享',exact:true}).waitFor();
  await enableSave();
  const begin=performance.now();
  await preview.getByRole('button',{name:'分享',exact:true}).waitFor();
  await preview.getByRole('button',{name:'保存',exact:true}).click();
  await page.waitForFunction(()=>window.__qaSegments?.some(part=>part.action==='write'));
  const pushed=performance.now(),during='分段传输期间收到主端消息';
  host.history.record('while-downloading','synthetic-mobile-main',during);host.publish();
  await page.waitForFunction(text=>document.body.textContent.includes(text),during);
  const stateDelay=performance.now()-pushed;
  assert.equal(await page.evaluate(()=>window.__qaSegments.some(part=>part.action==='save')),false);
  async function verifySavedFile(){
   await page.waitForFunction(()=>window.__qaSegments?.some(part=>part.action==='save'));
   const segments=await page.evaluate(()=>window.__qaSegments.filter(part=>part.action==='open'||part.action==='write'));
   assert.equal(segments[0].filename,largeName);
   assert.equal(segments[0].size,large.length);
   assert.equal(segments[0].mime,'application/octet-stream');
   const hash=createHash('sha256');let received=0;
   for(const part of segments.slice(1)){
    assert.equal(part.offset,received);
    const bytes=Buffer.from(part.data,'base64');assert.ok(bytes.length<=65536);
    hash.update(bytes);received+=bytes.length;
   }
   assert.equal(received,large.length);
   assert.equal(hash.digest('hex'),sha256);
   await preview.getByRole('button',{name:'收起预览',exact:true}).click();
  }
  await verifySavedFile();
  t.diagnostic(`Loopback transfer with 12 ms synthetic native write delay: ${Math.round(performance.now()-begin)} ms; concurrent state visible in ${Math.round(stateDelay)} ms`);
  holdUpload=true;
  await file.setInputFiles({name:largeName,mimeType:'application/octet-stream',buffer:large});
  let commitTimer;
  const committedAsset=await Promise.race([committed,new Promise((_,reject)=>{commitTimer=setTimeout(()=>reject(Error('paired upload did not commit')),15000);})])
    .finally(()=>clearTimeout(commitTimer));
  assert.equal(committedAsset.sha256,sha256);
  await page.reload();
  releaseUpload();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await page.waitForFunction(()=>document.querySelector('.context-attachment-copy')?.textContent.includes('已准备'));
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  await page.getByText('合成主端回复',{exact:true}).nth(3).waitFor();
  const uploaded=host.history.list('synthetic-mobile-main').filter(value=>value.role==='user').at(-1);
  const finalRef=uploaded.attachments[0];
  const finalBytes=Buffer.from(host.app.readAttachment({messageId:uploaded.id,...finalRef}).data,'base64');
  assert.equal(createHash('sha256').update(finalBytes).digest('hex'),sha256);

  const zip=join(host.app.config.workspace,'original.zip');
  writeFileSync(zip,Buffer.from([80,75,3,4,0]));
  const requestId='desktop-archive',attachments=host.app.selectLocalAttachments({threadId:'synthetic-mobile-main',requestId,paths:[zip]});
  host.app.submitMessage({requestId,text:'电脑文件',attachments});
  await host.app.idle();
  host.publish();
  await page.locator('details').filter({hasText:'original.zip'}).locator('summary').first().click();
  await fileCard('original.zip').click();
  const original=page.getByRole('dialog',{name:'预览：original.zip'});
  await original.getByText(/电脑原件/).waitFor();
  await original.getByText('此文件暂不支持预览。').waitFor();
  await original.getByRole('button',{name:'收起预览',exact:true}).click();

  // Reconnect with paired preview but no native bridge for chunked transfers.
  await page.evaluate(()=>sessionStorage.removeItem('bridge'));
  await page.reload();
  await page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:binding.routeId,credential});
  await page.locator('details').filter({hasText:largeName}).locator('summary').first().click();
  const largeCard=fileCard(largeName);
  await largeCard.click();
  await preview.getByText('此交付版本超过手机传输上限，请在电脑端下载。').waitFor();
  assert.equal(await preview.getByRole('button',{name:/保存|分享|下载/}).count(),0);
  await preview.getByRole('button',{name:'收起预览',exact:true}).click();
  await enableSave();
  await largeCard.click();
  await preview.getByText('文件超过手机即时预览上限。').waitFor();
  await preview.getByRole('button',{name:'保存',exact:true}).click();
  await verifySavedFile();
  await page.evaluate(()=>window.__qaSegments=[]);
  await largeCard.click();
  await preview.getByRole('button',{name:'保存',exact:true}).click();
  await page.waitForFunction(()=>window.__qaSegments.some(part=>part.action==='write'));
  host.history.revokeMessage('synthetic-mobile-main',uploaded.id);
  await page.waitForFunction(()=>window.__qaSegments.some(part=>part.action==='close'));
  assert.equal(await page.evaluate(()=>window.__qaSegments.some(part=>part.action==='save')),false);

  await local('update',{id:state.pending.id,enabled:false});
  await page.waitForFunction(()=>window.__qaMessages.some(value=>value.type==='connection-status'&&value.code==='unavailable'));
  assert.deepEqual(errors,[]);
 }catch(error){if(page)console.log(JSON.stringify({phase:'failure',messages:await page.evaluate(()=>window.__qaMessages.map(value=>value.type==='credential'?{type:value.type}:{type:value.type,code:value.code})),errors}));throw error;}finally{releaseUpload?.();await browser?.close();pageServer?.closeAllConnections();if(pageServer)await new Promise(resolve=>pageServer.close(resolve));await host?.close();await lab.close();}
});

// Exercise real desktop controls as well as the original mobile chat transport.
test('desktop device controls isolate two RTC bindings through rename, disable, enable and delete',{timeout:60000},async()=>{
 const base='.codex/scratch/mobile-webrtc/desktop-device-qa';mkdirSync(base,{recursive:true});
 const {html}=await buildMobileUi(base+'/mobile-ui');
 await build({root:resolve('ui'),configFile:resolve('ui/vite.config.ts'),configLoader:'runner',logLevel:'silent',build:{outDir:resolve(base+'/desktop-ui'),emptyOutDir:true}});
 const lab=await startHomerRtcLab(),signalOrigin=new URL(lab.url).origin.replace(/^ws/,'http');
 let host,browser,pageServer;const clients=[];const errors=[];
 try{
  host=await mobileBrowserFixture({signalOrigin,uiDirectory:base+'/desktop-ui',base});await host.ready;
  browser=await chromium.launch({channel:'chrome',headless:true});
  const desktop=await browser.newPage({viewport:{width:1280,height:900}});desktop.on('pageerror',e=>errors.push(e.message));desktop.setDefaultTimeout(15000);
  await desktop.goto(host.url);await desktop.getByRole('button',{name:'设置',exact:true}).click();await desktop.getByRole('tab',{name:'移动设备',exact:true}).click();
  await desktop.getByText('还没有绑定设备',{exact:true}).waitFor();
  pageServer=createServer((req,res)=>{res.writeHead(req.url==='/'?200:404,{'Content-Type':'text/html'});res.end(req.url==='/'?html:'');});pageServer.listen(0,'127.0.0.1');await once(pageServer,'listening');
  const add=async(name)=>{
   const response=desktop.waitForResponse(r=>r.url().endsWith('/api/mobile/invite')&&r.request().method()==='POST');
   await desktop.getByRole('button',{name:/^(添加移动设备|添加设备|重新生成二维码)$/}).click();const invite=await(await response).json();const u=new URL(invite.url);
   const qr=desktop.getByRole('img',{name:'用 Homer App 扫描此二维码连接主端',exact:true});await qr.waitFor();assert.equal(await qr.evaluate(img=>img.complete&&img.naturalWidth>0),true);
   const phone=await browser.newPage({viewport:{width:393,height:852}});phone.on('pageerror',e=>errors.push(e.message));
   await phone.addInitScript(()=>{window.__homerMobileNonce='synthetic';window.__qa=[];window.ReactNativeWebView={postMessage:value=>{
    if(value.startsWith('homer-paired-file:'))return;
    const message=JSON.parse(value);window.__qa.push(message);
    if(message.type==='appearance-ready')window.dispatchEvent(new CustomEvent('homer-mobile-appearance',{detail:{document:'synthetic-document',appearance:{preference:'system',theme:'light'}}}));
   }};});
   await phone.goto('http://127.0.0.1:'+pageServer.address().port+'/');await phone.getByRole('textbox').first().waitFor();
   await phone.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),{signalOrigin,routeId:u.pathname.split('/').at(-1),invitation:u.hash.slice(1),deviceName:name});
   await desktop.getByRole('region',{name:'待确认设备',exact:true}).getByText(name,{exact:true}).waitFor();await desktop.getByRole('button',{name:'确认绑定',exact:true}).click();
   await phone.waitForFunction(()=>window.__qa.some(v=>v.type==='connection-status'&&v.code==='active'));
   const binding=await phone.evaluate(signalOrigin=>({signalOrigin,routeId:window.__qa.find(v=>v.type==='credential').routeId,credential:window.__qa.find(v=>v.type==='credential').credential}),signalOrigin);
   clients.push({page:phone,binding});return clients.at(-1);
  };
  const first=await add('合成手机一'),second=await add('合成手机二');
  let row=desktop.getByRole('region',{name:'合成手机一',exact:true});await row.getByRole('button',{name:'重命名合成手机一',exact:true}).click();await row.getByRole('textbox',{name:'设备名称',exact:true}).fill('合成手机改名');await row.getByRole('button',{name:'保存',exact:true}).click();
  row=desktop.getByRole('region',{name:'合成手机改名',exact:true});await row.getByRole('button',{name:'停用合成手机改名',exact:true}).click();await row.getByText('已停用',{exact:true}).waitFor();
  await first.page.waitForFunction(()=>window.__qa.some(v=>v.code==='unavailable'));
  await second.page.getByRole('textbox').first().fill('合成设备二仍可发送');await second.page.getByRole('button',{name:'发送消息',exact:true}).click();await second.page.getByText('合成主端回复',{exact:true}).first().waitFor();assert.equal(host.history.list('synthetic-mobile-main').filter(v=>v.text==='合成设备二仍可发送').length,1);
  await row.getByRole('button',{name:'启用合成手机改名',exact:true}).click();await row.getByText('已启用',{exact:true}).waitFor();
  await first.page.reload();await first.page.getByRole('textbox').first().waitFor();await first.page.evaluate(binding=>window.dispatchEvent(new CustomEvent('homer-mobile-connect',{detail:binding})),first.binding);
  await first.page.waitForFunction(()=>window.__qa.some(v=>v.code==='active'));
  await row.getByRole('button',{name:'删除合成手机改名',exact:true}).click();await desktop.getByRole('alertdialog').getByRole('button',{name:'删除绑定',exact:true}).click();await row.waitFor({state:'detached'});
  await first.page.waitForFunction(()=>window.__qa.some(v=>v.code==='unavailable'));
  const state=await(await fetch(host.url+'/api/mobile/state')).json();assert.equal(state.devices.length,1);assert.equal(state.devices[0].name,'合成手机二');
  await second.page.getByRole('textbox').first().fill('删除其他设备后仍可发送');await second.page.getByRole('button',{name:'发送消息',exact:true}).click();await second.page.getByText('合成主端回复',{exact:true}).nth(1).waitFor();assert.equal(host.history.list('synthetic-mobile-main').filter(v=>v.text==='删除其他设备后仍可发送').length,1);assert.deepEqual(errors,[]);
  await desktop.screenshot({path:base+'/devices.png'});
  const result={desktopSettings:true,qrRendered:true,approvedTwoDevices:true,rename:true,disableIsolated:true,enableRestoresSameBinding:true,deleteIsolated:true,remainingDeviceCanSend:true,pageErrors:errors.length,syntheticOnly:true,nativeQr:false};writeFileSync(base+'/result.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
 }finally{await browser?.close();pageServer?.closeAllConnections();if(pageServer)await new Promise(resolve=>pageServer.close(resolve));await host?.close();await lab.close();}
});
