// Actual Homer UI, isolated Chrome/profile and synthetic HTTP only; no account or model.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {openBrowser} from './helpers/image-zoom-browser.mjs';
const destination=resolve(process.env.HOMER_IMAGE_EVIDENCE??process.env.HOMER_BROWSER_EVIDENCE);
const webDir=resolve(process.env.HOMER_IMAGE_BUILD??process.env.HOMER_COMPONENT_BUILD??process.env.HISTORY_FOLLOWUP_BUILD);
mkdirSync(destination,{recursive:true});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64');
const media=(assetId,state='ready',kind='image')=>({assetId,revision:1,state,kind,filename:assetId+(kind==='image'?'.png':'.txt'),mime:kind==='image'?'image/png':'text/plain',size:94720,error:null});
const assets=[media('normal'),media('document','ready','file'),media('pending','downloading'),media('failed','failed'),media('expired','expired'),media('fetch-error'),media('decode-error')];
const message=(items,references=[])=>({id:'attachment-fixture',threadId:'composer-review',requestId:'attachment-fixture-request',role:'user',text:'合成图片附件验收',status:'completed',createdAt:1700000000000,media:items,resourceReferences:references});
const images=new Map();
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),resource(req,res,url){
 const [,id,revision]=url.pathname.match(/^\/api\/media\/attachment-fixture\/([^/]+)\/(\d+)$/)??[];
 if(!id){res.writeHead(404);res.end();return;}
 if(id==='fetch-error'||revision!=='1'){res.writeHead(503);res.end('synthetic unavailable');return;}
 const data=id==='document'?Buffer.from('synthetic file'):images.get(id)??png;
 res.writeHead(200,{'Content-Type':id==='document'?'text/plain':'image/png','X-Homer-Artifact-Hash':createHash('sha256').update(data).digest('hex')});
 res.end(id==='decode-error'?Buffer.from('synthetic invalid image bytes'):data);
}});
// Keep this synthetic browser away from the user's credential store as well as their profile.
const chrome=await openBrowser(destination,{mockKeychain:true}),checks=[],browserVersion=chrome.browser.version();
let failure,exit;
try{
 const seed=await chrome.browser.newPage();
 const ids=[1,2,3,4,5,6].map(i=>'asset-00000000-0000-4000-8000-'+String(i).padStart(12,'0'));
 for(const [index,width,height] of [[0,960,540],[1,540,960],[5,1500,300]]){
  const bytes=await seed.evaluate(({width,height})=>{
   const c=document.createElement('canvas');c.width=width;c.height=height;
   const ctx=c.getContext('2d');ctx.fillStyle='#e7e8de';ctx.fillRect(0,0,width,height);ctx.fillStyle='#30382d';ctx.font='36px sans-serif';ctx.fillText('合成图片 '+width+' × '+height,30,70);
   ctx.strokeStyle='#818d70';ctx.strokeRect(width*.1,height*.2,width*.25,height*.25);
   return c.toDataURL('image/png').split(',')[1];
  },{width,height});images.set(ids[index],Buffer.from(bytes,'base64'));
 }
 await seed.close();
 for(const width of [1440,390,320]){
  const context=await chrome.browser.newContext({viewport:{width,height:1000},hasTouch:width<400}),page=await context.newPage(),errors=[],blocked=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==fixture.url&&!['about:','blob:','data:'].includes(url.protocol)){blocked.push(url.origin);return route.abort();}return route.continue();});
  const check=async(label,fn)=>{assert.ok(await page.evaluate(fn),label);checks.push({width,label});};
  const first=()=>page.locator('.message-attachment').first();
  try{
   fixture.reset({features:{draftUpload:true,taskOverview:false},messages:[message(assets)]});
   await page.goto(fixture.url);await page.waitForFunction(()=>document.querySelectorAll('.message-attachment').length===7);
   await first().scrollIntoViewIfNeeded();await page.waitForFunction(()=>document.querySelector('.message-attachment img')?.naturalWidth===4);
   await check('ready image has one preview without duplicate file metadata',()=>{const f=document.querySelector('.message-attachment');return f.querySelectorAll('[data-slot="image-preview"]').length===1&&!f.querySelector('figcaption,[data-slot="file-root"],.media-preview-placeholder');});
   const trigger=first().getByRole('button',{name:'放大图片'});await trigger.focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.querySelector('[data-slot="image-zoom-content"]')?.naturalWidth===4);
   await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('[data-slot="image-zoom-overlay"]'));
   assert.ok(await trigger.evaluate(e=>e===document.activeElement));checks.push({width,label:'keyboard zoom closes with Escape and restores focus'});
   await check('ordinary files keep downloads and unavailable images keep status',()=>{const f=document.querySelectorAll('.message-attachment');return f[1].textContent.includes('document.txt')&&f[1].querySelector('[data-slot="file-size"]')&&f[1].querySelector('[data-slot="file-download"]')&&f[2].textContent.includes('准备中')&&f[3].textContent.includes('准备失败')&&f[4].textContent.includes('已过期');});
   await page.locator('.message-attachment').nth(6).scrollIntoViewIfNeeded();await page.waitForSelector('[data-slot="image-preview-error"]');
   await check('decode failures keep the official error and named download fallback',()=>{const f=document.querySelectorAll('.message-attachment')[6];return f.querySelector('[data-slot="image-preview-error"]')&&f.textContent.includes('decode-error.png')&&f.querySelector('[data-slot="file-download"]');});
   const http=page.locator('.message-attachment').nth(5);await http.scrollIntoViewIfNeeded();
   await page.waitForFunction(()=>document.querySelectorAll('.message-attachment')[5].textContent.includes('附件预览暂不可用'));
   await http.locator('[data-slot="file-download"]').click();await page.waitForFunction(()=>document.querySelectorAll('.message-attachment')[5].textContent.includes('下载未完成'));
   checks.push({width,label:'HTTP failure stops loading and fallback download reports failure'});
   await page.screenshot({path:join(destination,'image-fallback-'+width+'.png')});
   await first().evaluate(e=>{e.style.transform='translateY(-4000px)';});
   await page.waitForFunction(()=>!document.querySelector('.message-attachment img'));
   await check('lazy unloading keeps the preview-only loading contract',()=>!document.querySelector('.message-attachment').querySelector('[data-slot="file-root"]'));
   await first().evaluate(e=>{e.style.transform='';});await first().scrollIntoViewIfNeeded();await page.waitForFunction(()=>document.querySelector('.message-attachment').querySelector('img')?.naturalWidth===4&&!document.querySelector('.message-attachment').querySelector('figcaption'));
   checks.push({width,label:'an unloaded image decodes successfully on return'});
   fixture.update({messages:[message([{...assets[0],revision:2}])]});
   await page.waitForFunction(()=>document.querySelectorAll('.message-attachment').length===1&&!!document.querySelector('.message-attachment [data-slot="file-download"]'));
   await check('new revisions cannot reuse old image success',()=>!document.querySelector('.message-attachment img')&&document.querySelector('.message-attachment').textContent.includes('normal.png'));
   fixture.update({messages:[message([{...assets[0],state:'revoked'}])]});await page.waitForFunction(()=>document.querySelector('.message-attachment').textContent.includes('已撤回'));
   await check('revoked images keep names without live downloads',()=>document.querySelector('.message-attachment').textContent.includes('normal.png')&&!document.querySelector('.message-attachment [data-slot="file-download"]'));
   const note='第一条完整批注\n保留原始换行。'+('长批注应完整展示且不撑破气泡。'.repeat(8));
   const ref=(index,w,h)=>({kind:'image',source:{kind:'draft-image'},width:w,height:h,image:{assetId:ids[index],revision:1},annotations:[{id:'one',region:{x:w*.1,y:h*.2,width:w*.25,height:h*.25},comment:note},{id:'two',region:{x:w*.5,y:h*.4,width:w*.2,height:h*.15},comment:'第二条批注保留原序'}]});
   const wide={...ref(0,960,540),ax:[{role:'AXStaticText',name:'批注截图中的 AX 摘录'}]},portrait={...ref(1,540,960),annotations:undefined,region:{x:54,y:192,width:135,height:240},comment:'旧单区域竖图批注'};
   const different={...ref(2,960,540),annotations:[{id:'different',region:wide.annotations[0].region,comment:'修订不符仍保留批注'}]},missing={...ref(4,960,540),annotations:[{id:'missing',region:wide.annotations[0].region,comment:'缺图仍保留批注'}]};
   const ax={...ref(3,4,4),annotations:[],ax:[{role:'AXStaticText',name:'原窗口文字摘录'}]};
   fixture.reset({features:{draftUpload:true,taskOverview:false},messages:[message(ids.slice(0,4).map((id,i)=>({...media(id),revision:i===2?2:1})),[wide,portrait,different,missing,ax])]});
   await page.reload();await page.waitForFunction(()=>document.querySelectorAll('.image-reference-image').length===2);
   await page.locator('.thread-viewport').hover();await page.mouse.wheel(0,-10000);
   await page.waitForFunction(()=>{const e=document.querySelector('.image-reference-image'),img=e?.querySelector('img'),r=e?.getBoundingClientRect();return r?.top>=0&&r.top<innerHeight/2&&img?.naturalWidth===960&&!img.classList.contains('invisible');});
   await check('exact identities pair once; missing or different revisions keep all notes',()=>document.querySelectorAll('.message-attachment').length===4&&document.body.textContent.includes('缺图仍保留批注')&&document.body.textContent.includes('修订不符仍保留批注')&&document.querySelector('.image-reference .web-annotation-comment').textContent.includes('保留原始换行'));
   const layout=await page.locator('.image-reference').first().evaluate(e=>{const image=e.querySelector('.image-reference-image').getBoundingClientRect(),notes=e.querySelector('ol').getBoundingClientRect();return {right:image.right,bottom:image.bottom,left:notes.left,top:notes.top};});
   assert.ok(layout.top>=layout.bottom,'image stays above its notes at every width');
   assert.equal(await page.locator('.image-reference .web-annotation-comment').first().textContent(),note);checks.push({width,label:'full ordered notes stay below the source image'});
   await check('paired images keep their natural ratio and numbered regions',()=>{const e=document.querySelector('.image-reference-image'),img=e.querySelector('img'),r=img.getBoundingClientRect();return Math.abs(r.width/r.height-960/540)<.01&&e.querySelectorAll('.image-reference-region').length===2&&getComputedStyle(e.querySelector('.image-reference-regions')).display!=='none';});
   await check('annotated screenshot has no source or AX disclosure in the bubble',()=>[...document.querySelectorAll('.image-reference')].every(e=>!e.textContent.match(/截图来源与区域|窗口文字|批注截图中的 AX 摘录/)));
   await page.screenshot({path:join(destination,'image-annotations-'+width+'.png')});
   const portraitFrame=page.locator('.image-reference-image').nth(1);await portraitFrame.scrollIntoViewIfNeeded();await page.waitForFunction(()=>document.querySelectorAll('.image-reference-image')[1]?.querySelector('img')?.naturalWidth===540);
   const portraitImage=portraitFrame.locator('img');
   assert.ok(await portraitImage.evaluate(e=>{const r=e.getBoundingClientRect();return Math.abs(r.width/r.height-540/960)<.01;}));
   await check('AX-only references keep text and an unpaired image',()=>document.querySelectorAll('.message-attachments .message-attachment').length===2&&document.body.textContent.includes('原窗口文字摘录'));
   await check('images and notes stay inside the viewport',()=>document.documentElement.scrollWidth<=innerWidth&&[...document.querySelectorAll('.image-reference-image,.image-reference ol')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;}));
   assert.deepEqual(fixture.received.denied,[]);
   fixture.reset({features:{draftUpload:true,taskOverview:false},messages:[message([media(ids[5])],[ref(5,1500,300)])]});
   await page.reload();
   const ultraImage=page.locator('.image-reference-image');
   await ultraImage.scrollIntoViewIfNeeded();
   await page.waitForFunction(()=>{const img=document.querySelector('.image-reference-image img');return img?.naturalWidth===1500&&!img.classList.contains('invisible');});
   await check('ultrawide region coordinates follow the visible image rather than its loading container',()=>{
    const e=document.querySelector('.image-reference-image'),img=e.querySelector('img').getBoundingClientRect(),region=e.querySelector('.image-reference-region').getBoundingClientRect();
    return Math.max(Math.abs(region.x-img.x-img.width*.1),Math.abs(region.y-img.y-img.height*.2),Math.abs(region.width-img.width*.25),Math.abs(region.height-img.height*.25))<1;
   });
   await check('annotation comments retain primary message typography',()=>[...document.querySelectorAll('.image-reference .web-annotation-comment')].every(e=>getComputedStyle(e).fontSize===getComputedStyle(document.querySelector('.web-annotation-comment')).fontSize));
   await page.screenshot({path:join(destination,'image-annotations-ultrawide-'+width+'.png')});
   const longId='asset-00000000-0000-4000-8000-000000000099';
   const longBytes=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=600;c.height=4000;const x=c.getContext('2d');x.fillStyle='#eee9db';x.fillRect(0,0,600,4000);x.fillStyle='#30382d';x.font='36px sans-serif';x.fillText('Synthetic long image',20,80);return c.toDataURL('image/png').split(',')[1];});
   images.set(longId,Buffer.from(longBytes,'base64'));
   const longComment='长批注全文与换行必须保留。\n'.repeat(40),longRef={...ref(0,600,4000),image:{assetId:longId,revision:1},annotations:[{id:'long',region:{x:60,y:800,width:150,height:1000},comment:longComment},{id:'short',region:{x:300,y:1600,width:120,height:600},comment:'短批注直接显示'}]};
   const another={...longRef,source:{kind:'browser',messageId:'synthetic-source',url:'https://synthetic.invalid/image',title:'同图另一组来源'},annotations:[{...longRef.annotations[1],id:'another',comment:'同图另一组批注不丢失'}]};
   fixture.reset({features:{draftUpload:true,taskOverview:false},messages:[message([media(longId)],[longRef,another])]});await page.reload();
   const longFrame=page.locator('.image-reference-image');await longFrame.scrollIntoViewIfNeeded();await page.waitForFunction(()=>{const i=document.querySelector('.image-reference-image img');return i?.naturalHeight===4000&&!i.classList.contains('invisible');});
   for(const zoom of [1,1.25]){
    await page.evaluate(z=>document.body.style.zoom=String(z),zoom);await longFrame.scrollIntoViewIfNeeded();
    const geometry=await (await page.waitForFunction(()=>{
     const frame=document.querySelector('.image-reference-image'),image=frame?.querySelector('img'),region=frame?.querySelector('.image-reference-region');
     if(image?.naturalHeight!==4000||!region)return false;
     const img=image.getBoundingClientRect(),r=region.getBoundingClientRect();
     return {height:img.height,error:Math.max(Math.abs(r.x-img.x-img.width*.1),Math.abs(r.y-img.y-img.height*.2),Math.abs(r.width-img.width*.25),Math.abs(r.height-img.height*.25))};
    })).jsonValue();
    assert.ok(geometry.height<=360*zoom&&geometry.error<1,JSON.stringify(geometry));checks.push({width,label:'long image height and region geometry at zoom '+zoom,...geometry});
   }
   await page.evaluate(()=>document.body.style.zoom='1');
   const full=page.locator('.image-reference .web-annotation-comment').filter({hasText:longComment.trim()});
   assert.equal(await full.textContent(),longComment);assert.ok(await full.isVisible());
   assert.equal(await page.locator('.image-reference details').count(),0);
   assert.equal(await page.locator('.message-attachment').count(),1);assert.ok(await page.getByText('同图另一组批注不丢失',{exact:true}).isVisible());assert.ok(await page.getByText('短批注直接显示',{exact:true}).isVisible());checks.push({width,label:'long notes show the full text; shared-image groups keep their text and one image'});
   await page.screenshot({path:join(destination,'image-long-note-'+width+'.png')});
   const longTrigger=longFrame.getByRole('button',{name:'放大图片'});await longFrame.scrollIntoViewIfNeeded();await longTrigger.scrollIntoViewIfNeeded();await longTrigger.focus();const source=await longFrame.locator('img').getAttribute('src');await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('[data-slot="image-zoom-content"]')?.naturalHeight===4000);
   assert.equal(await page.locator('[data-slot="image-zoom-content"]').getAttribute('src'),source);assert.equal(await page.locator('[data-slot="image-zoom-overlay"] .image-reference-region').count(),0);await page.keyboard.press('Escape');assert.ok(await longTrigger.evaluate(e=>e===document.activeElement));checks.push({width,label:'zoom keeps original image without markers and restores keyboard focus'});
   const longAsset={...media(longId),sha256:createHash('sha256').update(images.get(longId)).digest('hex')};
   fixture.reset({features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2},messages:[message([longAsset],[longRef])]});
   await page.reload();
   const imageCard=page.locator('.image-reference');
   await imageCard.locator('button.message-image-action').click();
   const detail=page.locator('#canvas-panel');
   await detail.locator('.image-read-marker').nth(1).waitFor();
   assert.equal(await detail.locator('.annotation-comment-read').count(),0,'a multi-note image opens with neither note selected');
   await detail.getByRole('button',{name:'收起预览'}).click();
   await imageCard.getByRole('button',{name:'定位第 2 条批注',exact:true}).click();
   await detail.locator('.annotation-comment-text').filter({hasText:'短批注直接显示'}).waitFor();
   await page.waitForFunction(()=>{
    const region=document.querySelector('.image-history-highlight')?.getBoundingClientRect(),body=document.querySelector('.canvas-image-body');
    if(!region||!body||body.scrollTop<=0)return false;
    const bounds=body.getBoundingClientRect();
    return region.top>=bounds.top-1&&region.bottom<=bounds.bottom+1;
   });
   await page.screenshot({path:join(destination,'long-image-history-'+width+'.png')});
   await detail.getByRole('button',{name:'收起预览'}).click();
   fixture.update({messages:[message([longAsset],[{...longRef,annotations:[longRef.annotations[1]]}])]});
   await page.waitForFunction(()=>document.querySelectorAll('.image-reference li').length===1);
   await imageCard.locator('button.message-image-action').click();
   await detail.locator('.annotation-comment-text').filter({hasText:'短批注直接显示'}).waitFor();
   await detail.getByRole('button',{name:'收起预览'}).click();
   checks.push({width,label:'single-image click opens its note, multi-image click stays plain, and numbered history reveals the deep region'});
   if(width===320){
    const stripId='asset-00000000-0000-4000-8000-000000000098',stripWidth=2920,stripHeight=30;
    const bytes=await page.evaluate(({width,height})=>{
     const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
     return canvas.toDataURL('image/png').split(',')[1];
    },{width:stripWidth,height:stripHeight});
    const strip=Buffer.from(bytes,'base64');images.set(stripId,strip);
    const region={x:30,y:14,width:100,height:10};
    const stripAsset={...media(stripId),sha256:createHash('sha256').update(strip).digest('hex')};
    for(const count of [8,20]){
     const crowded={...longRef,width:stripWidth,height:stripHeight,image:{assetId:stripId,revision:1},
      annotations:Array.from({length:count},(_,i)=>({id:'crowded-'+i,region,comment:'密集批注 '+(i+1)}))};
     fixture.reset({features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2},messages:[message([stripAsset],[crowded])]});
     await page.reload();
     await imageCard.locator('button.message-image-action').click();
     const stage=detail.locator('.image-annotation');
     await stage.locator('.image-read-marker').nth(count-1).waitFor();
     const samples=await stage.evaluate(async(stage,{region,width,height})=>{
      const picture=stage.querySelector('img');
      const frames=[];
      for(let frame=0;frame<16;frame++){
       await new Promise(resolve=>requestAnimationFrame(resolve));
       const image=picture.getBoundingClientRect();
       const outline=stage.querySelector('.image-read-outline').getBoundingClientRect();
       const rail=stage.querySelector('.image-marker-row');
       frames.push({
        height:image.height,
        numberCount:rail?.querySelectorAll('.image-read-marker').length??0,
        railOffset:rail&&rail.getBoundingClientRect().top-image.bottom,
        error:Math.max(
         Math.abs(outline.left-image.left-region.x*image.width/width),
         Math.abs(outline.top-image.top-region.y*image.height/height),
         Math.abs(outline.width-region.width*image.width/width),
         Math.abs(outline.height-region.height*image.height/height),
        ),
       });
      }
      return frames;
     },{region,width:stripWidth,height:stripHeight});
     assert.ok(samples.every(({height,numberCount,railOffset,error})=>
      height<4&&numberCount===count&&Math.abs(railOffset)<.05&&error<.05),JSON.stringify({count,samples}));
     for(let number=1;number<=count;number++){
      await detail.getByRole('button',{name:'查看批注 '+number,exact:true}).tap({timeout:2000});
      await detail.getByText('密集批注 '+number,{exact:true}).waitFor();
      await detail.getByRole('button',{name:'关闭批注',exact:true}).tap();
     }
     await page.screenshot({path:join(destination,'ultrawide-image-'+count+'-notes.png')});
     checks.push({width,label:count+' coincident annotations keep their image geometry, stable number row and independent touch targets',samples});
    }
   }
   const screenshot={assetId:ids[0],revision:1,width:960,height:540,region:{x:120,y:140,width:240,height:170}};
   const web={kind:'web',source:{kind:'browser',messageId:'attachment-fixture',url:'https://synthetic.invalid',title:'合成网页'},annotations:[
    {id:'no-frame',element:'标题',elementPath:'h1',comment:'第一条无图',x:0,y:0},
    {id:'with-frame',element:'按钮',elementPath:'button',comment:'第二条有图',x:120,y:140,screenshot}
   ]};
   const exact={...media(ids[0]),sha256:createHash('sha256').update(images.get(ids[0])).digest('hex')};
   fixture.reset({features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2},messages:[message([exact],[web])]});
   await page.reload();
   const thumb=page.getByRole('button',{name:'第 2 条批注截图',exact:true});
   await thumb.click();
   const preview=page.locator('#canvas-panel');
   await preview.locator('.image-region-number').waitFor();
   assert.equal(await preview.locator('.image-region-number').textContent(),'2');
   const marker=preview.getByRole('button',{name:'查看批注 2',exact:true});
   const comment=preview.locator('.annotation-comment-read');
   await comment.waitFor({timeout:3000});
   assert.equal(await comment.locator('.annotation-comment-text').textContent(),'第二条有图');
   assert.equal(await comment.locator('form,textarea,input').count(),0);
   assert.equal(await preview.locator('.preview-image-notes').count(),0);
   const colors=await marker.evaluate(e=>({
    number:getComputedStyle(e.querySelector('.annotation-marker')).backgroundColor,
    frame:getComputedStyle(e.closest('.image-annotation').querySelector('.annotation-outline')).borderColor,
   }));
   assert.equal(colors.number,colors.frame);
   await page.screenshot({path:join(destination,'html-screenshot-preview-'+width+'.png')});
   await comment.getByRole('button',{name:'关闭批注'}).click();
   assert.equal(await comment.count(),0);
   await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='查看批注 2');
   if(width<400)await marker.tap();
   else await marker.press('Space');
   await comment.waitFor();
   await page.keyboard.press('Escape');
   await comment.waitFor({state:'hidden'});
   assert.ok(await preview.isVisible(),'first Escape closes only the comment');
   await preview.getByRole('button',{name:'批注',exact:true}).click();
   assert.equal(await preview.locator('.image-region-number').count(),0);
   await preview.getByRole('button',{name:'退出图片批注',exact:true}).click();
   assert.ok(await preview.isVisible());
   assert.equal(await preview.locator('.image-region-number').textContent(),'2');
   assert.equal(await page.locator('.composer-area .aui-attachment-root').count(),0);
   await preview.getByRole('button',{name:'收起预览'}).click();
   const original=images.get(ids[0]);
   images.set(ids[0],png);
   await thumb.click();
   await preview.getByText('此文件的交付版本不可用，请重新打开。').waitFor();
   assert.equal(await preview.locator('.image-region-number').count(),0);
   assert.equal(await preview.getByRole('button',{name:'批注',exact:true}).count(),0);
   images.set(ids[0],original);
   checks.push({width,label:'HTML uses original note numbers, begins an independent session, and refuses changed bytes'});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   const filename='合成附件名称与预览区域宽度验证'.repeat(4)+'.md';
   const documentFile={...assets[1],filename,sha256:createHash('sha256').update('synthetic file').digest('hex')};
   assert.deepEqual(fixture.received.denied,[]);
   fixture.reset({features:{draftUpload:true,taskOverview:false},messages:[message([documentFile])]});
   await page.addInitScript(()=>{window.homerBrowserPreview={list:async()=>[],onChanged:()=>()=>{},onShow:()=>()=>{},onAnnotation:()=>()=>{},present:async()=>{}};});
   await page.reload();
   const card=page.getByRole('button',{name:'预览 '+filename,exact:true});
   await card.waitFor();
   await check('one file button stays inside the bubble',()=>{
    const row=document.querySelector('.message-attachment'),button=row.querySelector('button'),r=button.getBoundingClientRect(),bubble=row.closest('.user-message-bubble').getBoundingClientRect();
    return r.left>=bubble.left&&r.right<=bubble.right&&r.height>=44&&!row.querySelector('a')&&button.scrollWidth<=button.clientWidth;
   });
   await page.screenshot({path:join(destination,'file-card-'+width+'.png')});
   if(width<400)await card.tap();else await card.press('Enter');
   await preview.locator('.canvas-markdown').getByText('synthetic file').waitFor();
   await preview.getByRole('button',{name:'收起预览'}).click();
   await page.waitForFunction(()=>document.activeElement?.matches('.message-attachment button'));
   await card.press('Space');
   await preview.locator('.canvas-markdown').getByText('synthetic file').waitFor();
   assert.equal(await preview.getByRole('tab',{name:filename,exact:true}).count(),1);
   checks.push({width,label:'attachment opens Markdown, restores focus and reuses its tab'});
   assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(fixture.received.denied,[]);
  }catch(error){await page.screenshot({path:join(destination,'failure-'+width+'.png')});writeFileSync(join(destination,'failure-'+width+'.json'),JSON.stringify({error:error.stack,errors,dom:await page.locator('.user-message-bubble').evaluate(e=>e.outerHTML)},null,2));throw error;}
  finally{await context.close();}
 }
}catch(error){failure=error.stack??String(error);}
finally{
 await fixture.close();exit=await chrome.finish();
 writeFileSync(join(destination,'message-image-preview.json'),JSON.stringify({passed:!failure&&exit.confirmed&&exit.code===0&&!exit.forced&&!exit.watchdog,syntheticOnly:true,browser:browserVersion,checks,exit,failure},null,2));
}
assert.equal(failure,undefined,failure);assert.ok(exit.confirmed&&exit.code===0&&!exit.forced&&!exit.watchdog,JSON.stringify(exit));
console.log(JSON.stringify({passed:true,syntheticOnly:true,widths:[1440,390,320],checks:checks.length,cleanExit:true}));
