// Built Homer UI and HTTP gateway with isolated files, history and profiles.
import assert from 'node:assert/strict';
import {mkdirSync,rmSync,writeFileSync,realpathSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {detectMedia} from '../src/media-policy.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import {fixture} from './web-service-fixture.js';
import {createWebServer} from '../src/web-server.js';
import {homerWebBridge} from '../src/web-homer.js';
import {isolatedChrome} from './web-history-browser-cdp.mjs';
import {actualClick} from './helpers/html-preview-browser.mjs';

const out=resolve(process.env.HOMER_BROWSER_EVIDENCE),uiDirectory=resolve(process.env.HISTORY_FOLLOWUP_BUILD);
mkdirSync(out,{recursive:true});
const f=fixture(),token='a'.repeat(64),threadId='synthetic-main';
const patch='--- a/before.ts\r\n+++ b/after.ts\r\n@@ -8,4 +8,4 @@\r\n-same 😀\r\n+same 😀\r\n \r\n '+('折行正文'.repeat(48))+'\r\n last�\r\n\\ No newline at end of file\r\n@@ -300,0 +301,205 @@\r\n'+
 Array.from({length:205},(_,i)=>'+新增行 '+(i+301)+'\r\n').join('');
const oversized=Buffer.concat([Buffer.from('y'.repeat(128*1024-1)+'界'),Buffer.from('z'.repeat(128*1024))]);
const original=Buffer.from('\uFEFF'+patch);
const fixtures=[
 {filename:'review.patch',content:original},
 {filename:'README',content:'去掉 BOM 之前\r\n正文� 😀\r\n'},
 {filename:'源码.ts',content:'const emoji = "😀";\r\nconsole.log(emoji);'},
 {filename:'说明.md',content:'# 合成标题\r\n\r\n**渲染正文** 与 $x^2$。'},
 {filename:'说明.html',content:'<!doctype html><h1 id="source">合成网页</h1>'},
 {filename:'fallback.diff',content:'--- a/old\n+++ b/new\n@@ -8,2 +8,2 @@\n context\ninvalid prefix\n'},
 {filename:'big.diff',content:oversized},
 {filename:'invalid.txt',content:Buffer.from([0x61,0xff,0x62])},
 {filename:'binary.txt',content:Buffer.from([80,75,3,4,0])},
];
const checks=[];
let host,chrome;
const localPath=join(realpathSync.native(f.base),'workspace','live.patch'),localLink=pathToFileURL(localPath).href;
try{
 await f.app.start();
 commitSyntheticMessage(f.app,threadId,'合成文件预览',fixtures.map(file=>({...file,mime:
  /\.html$/.test(file.filename)?'text/html':/\.md$/.test(file.filename)?'text/markdown':detectMedia(Buffer.from(file.content))})));
 writeFileSync(localPath,original);
 f.app.history.record('source-live-patch',threadId,`[打开本地补丁](${localLink})`);
 host=await createWebServer({bridge:homerWebBridge(f.app),port:0,uiDirectory,desktopAccessToken:token});
 chrome=await isolatedChrome(out,{mockKeychain:true});
 for(const width of [1440,390]){
  const page=await chrome.page(host.url,width),ev=x=>page.evaluate(x),until=x=>page.until(x,8000);
  await page.command('Network.enable');
  await page.command('Network.setExtraHTTPHeaders',{headers:{'X-Homer-Desktop-Access':token}});
  const draft=()=>ev(()=>JSON.parse(sessionStorage.getItem('homer-draft:synthetic-main')??'{}'));
  const status=()=>ev(()=>document.querySelector('.draft-notice')?.textContent);
  const click=async selector=>{
   await until(`!!document.querySelector(${JSON.stringify(selector)})`);
   const box=await ev(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});node.scrollIntoView({block:'nearest'});return node.getBoundingClientRect().toJSON();})()`);
   if(width===1440)await actualClick(page,box);
   else{
    const point={x:box.x+box.width/2,y:box.y+box.height/2};
    await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }
  };
  const activate=async selector=>{
   await until(`!!document.querySelector(${JSON.stringify(selector)})`);
   await ev('document.querySelector('+JSON.stringify(selector)+').focus()');
   for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})});
  };
  const close=async()=>{
   const selector='.canvas-collapse, .conversation-header [aria-controls=canvas-panel][aria-expanded=true]:not([aria-hidden=true] *)';
   if(await ev(()=>!!document.querySelector('#canvas-panel')))await click(selector);
   await until(()=>!document.querySelector('#canvas-panel'));
  };
  const open=async(filename,selector)=>{
   await close();
   const target='.file-list-open[aria-label="预览 '+filename+'"]';
   await until(`!!document.querySelector(${JSON.stringify(target)})`);await click(target);
   await until(`!!document.querySelector(${JSON.stringify(selector)})`);
  };
  const select=async(selector,text,endSelector=selector,endText=text,exclusive=false)=>{
   await ev(`((a,text,z,tail,exclusive)=>{
    function endpoint(selector,wanted,end){
     const root=document.querySelector(selector),walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),nodes=[];
     for(let node=walker.nextNode();node;node=walker.nextNode())nodes.push(node);
     const at=nodes.map(n=>n.textContent).join('').indexOf(wanted);
     if(at<0)throw Error('missing selected text '+wanted);
     let offset=at+(end&&!exclusive?wanted.length:0);
     for(const node of nodes){if(offset<=node.length)return [node,offset];offset-=node.length;}
     throw Error('missing selection endpoint');
    }
    const range=document.createRange();range.setStart(...endpoint(a,text,false));range.setEnd(...endpoint(z,tail,true));
    const s=getSelection();s.removeAllRanges();s.addRange(range);document.dispatchEvent(new Event('selectionchange'));
   })(${[selector,text,endSelector,endText,exclusive].map(JSON.stringify).join(',')})`);
   await until(()=>!!document.querySelector('[data-slot=selection-toolbar-quote]'));
  };
  const note=async(comment,shot)=>{
   await click('[data-slot=selection-toolbar-quote]');
   await until(()=>document.activeElement===document.querySelector('.annotation-comment-form textarea'));
   await page.command('Input.insertText',{text:comment});
   if(shot)await page.screenshot(shot);
   await click('.annotation-comment-form button[type=submit]');
   await until(()=>!document.querySelector('.annotation-comment-form'));
  };
  const find=async comment=>(await draft()).resourceReferences?.flatMap(r=>r.annotations).find(n=>n.comment===comment);
  const rows='[data-preview-text=diff] [data-preview-diff-row=';
  try{
   if(width===390)await page.command('Emulation.setTouchEmulationEnabled',{enabled:true});
   await page.navigate();await until(()=>!!document.querySelector('.file-list-open'));
   await open('review.patch','[data-preview-text=diff]');
   const removal=rows+'"0:0"]',addition=rows+'"0:1"]',wrapped=rows+'"0:3"]';
   if(width===1440){
    // Real mouse selection within the deletion, with range coordinates from Chromium.
    const box=await ev(`(()=>{const n=document.querySelector(${JSON.stringify(removal)}).firstChild,r=document.createRange();r.setStart(n,0);r.setEnd(n,n.length);return r.getBoundingClientRect().toJSON();})()`);
    const y=box.y+box.height/2;
    await page.command('Input.dispatchMouseEvent',{type:'mousePressed',x:box.x+.5,y,button:'left',clickCount:1});
    await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:box.right-.5,y,button:'left',buttons:1});
    await page.command('Input.dispatchMouseEvent',{type:'mouseReleased',x:box.right-.5,y,button:'left',clickCount:1});
    await until(()=>getSelection()?.toString()==='same 😀');
   }else await select(removal,'same 😀');
   await note('旧第八行');
   const old=await find('旧第八行');assert.equal(old.text,'-same 😀');
   assert.equal(old.anchor.oldLine,8);assert.equal(old.anchor.newLine,undefined);
   await select(addition,'same 😀');await note('新第八行');
   const added=await find('新第八行');assert.equal(added.text,'+same 😀');
   assert.equal(added.anchor.newLine,8);assert.equal(added.anchor.oldLine,undefined);
   await select(removal,'same 😀',wrapped,'折',true);await note('混合与空行','diff-editor-'+width+'.png');
   const mixed=await find('混合与空行');assert.equal(mixed.text,'-same 😀\n+same 😀\n ');
   assert.equal(mixed.anchor.lastLine,2);
   const wrappedText='折行正文'.repeat(48);
   await select(wrapped,wrappedText);await note('同一行视觉折行');
   const wrapNote=await find('同一行视觉折行');
   assert.equal(wrapNote.text,' '+wrappedText);
   assert.equal(wrapNote.anchor.firstLine,wrapNote.anchor.lastLine);
   assert.equal(wrapNote.anchor.oldLine,10);assert.equal(wrapNote.anchor.newLine,10);
   await click('#canvas-panel details summary');
   await select('[data-preview-text=patch]',' last�\r\n');await note('补丁原文');
   assert.equal((await find('补丁原文')).text,' last�\r\n');
   await click('[data-slot=diff-viewer] button[aria-expanded=false]');
   await until(()=>!!document.querySelector('[data-preview-diff-row="1:204"]'));
   await ev(()=>document.querySelector('[data-preview-diff-row="1:204"]').scrollIntoView({block:'center'}));
   await select(rows+'"1:204"]','新增行 505');await note('折叠之后');
   await close();
   await click('.annotation-chip-open[aria-label*="折叠之后"]');
   await until(()=>!!document.querySelector('.annotation-comment-form'));
   assert.equal(await ev(()=>document.querySelector('.annotation-comment-form textarea').value),'折叠之后');
   await until(()=>{
    const editor=document.querySelector('.annotation-comment-form').getBoundingClientRect();
    const target=document.querySelector('[data-preview-diff-row="1:204"]').getBoundingClientRect();
    return editor.y>=0&&editor.bottom<=innerHeight&&target.y>=0&&target.bottom<=innerHeight;
   });
   await page.screenshot('diff-reopened-'+width+'.png');
   await close();
   await click('.annotation-chip-open[aria-label*="补丁原文"]');
   await until(()=>!!document.querySelector('#canvas-panel details[open]')&&!!document.querySelector('.annotation-comment-form'));
   assert.equal(await ev(()=>document.querySelector('.annotation-comment-form textarea').value),'补丁原文');
   await close();

   for(const [name,excerpt,view] of [['README','正文� 😀','source'],['源码.ts','emoji','source'],['说明.md','渲染正文','markdown'],['fallback.diff','invalid prefix','patch']]){
    const selector='[data-preview-text='+view+']';await open(name,selector);await select(selector,excerpt);await note(name+' 批注');
    assert.equal((await find(name+' 批注')).anchor.representation,view);
   }
   await open('说明.md','[data-preview-text=markdown]');
   await click('.canvas-source-location button');await until(()=>!!document.querySelector('[data-preview-text=source]'));
   await select('[data-preview-text=source]','**渲染正文**');await note('Markdown 源码');
   await close();await click('.annotation-chip-open[aria-label*="Markdown 源码"]');
   await until(()=>!!document.querySelector('[data-preview-text=source]')&&!!document.querySelector('.annotation-comment-form'));
   await close();
   await open('说明.html','iframe[title="隔离 HTML 成果"]');
   await click('.canvas-source-location button');await until(()=>!!document.querySelector('[data-preview-text=source]'));
   await select('[data-preview-text=source]','<h1 id="source">');await note('HTML 源码');
   await close();await click('.annotation-chip-open[aria-label*="HTML 源码"]');
   await until(()=>!!document.querySelector('[data-preview-text=source]')&&!!document.querySelector('.annotation-comment-form'));
   await close();
   await open('big.diff','[data-preview-text=patch]');
   assert.equal(await ev(()=>document.querySelector('[data-preview-text=patch]').textContent.length),128*1024-1);
   assert.equal(await ev(()=>document.querySelector('[data-preview-text=patch]').textContent.endsWith('�')),false);
   await open('invalid.txt','.canvas-file-fallback');assert.equal(await ev(()=>!!document.querySelector('[data-preview-text]')),false);
   await open('binary.txt','.canvas-file-fallback');assert.equal(await ev(()=>!!document.querySelector('[data-preview-text]')),false);
   await close();
   await click('.send-button');
   await until(()=>!document.querySelector('.annotation-chip-open'));
   for(let i=0;i<160&&!f.inputs.at(-1)?.includes('HTML 源码');i++)await new Promise(done=>setTimeout(done,50));
   assert.ok(f.inputs.at(-1)?.includes('HTML 源码'),JSON.stringify(await ev(()=>({notice:document.querySelector('.draft-notice')?.textContent,body:document.body.innerText.slice(-400),draft:JSON.parse(sessionStorage.getItem('homer-draft:synthetic-main')??'{}')}))));
   assert.ok(f.inputs.at(-1)?.includes('"oldLine":8'));
   await f.app.idle();
   checks.push({width,fixed:true,patchAndRawReopen:true,formats:true,submission:true});

   const historyCard='.preview-reference[aria-label="review.patch"]';
   const historyNote=historyCard+' li:nth-of-type(6) .annotation-excerpt-action';
   await activate(historyNote);
   await until(()=>{
    const row=document.querySelector('[data-preview-diff-row="1:204"]'),body=document.querySelector('[data-slot=canvas-split-body]');
    return row&&body.scrollTop>0&&row.getBoundingClientRect().bottom<=innerHeight;
   });
   const historyHighlighted=()=>[...CSS.highlights.values()].some(h=>[...h].some(range=>range.toString()==='新增行 505'));
   assert.equal(await ev(()=>!!document.querySelector('.annotation-comment-form')),false);
   assert.equal(await ev(historyHighlighted),true);
   await activate(historyCard+' .annotation-source-action');
   await until('!!document.querySelector("#canvas-panel")&&!('+historyHighlighted+')()');
   await page.screenshot('diff-history-cleared-'+width+'.png');
   await close();

   if(width===1440){
    await page.command('Page.addScriptToEvaluateOnNewDocument',{source:'window.homerBrowserPreview={list:async()=>[],onChanged:()=>()=>{},onShow:()=>()=>{}};'});
    await page.navigate();await until(()=>!!document.querySelector(`[data-conversation-message="source-live-patch"] a`));
    await activate('[data-conversation-message="source-live-patch"] a');
    await until(()=>!!document.querySelector('[data-preview-text=diff]'));
    await select(removal,'same 😀');await note('换版保留原注');await close();
    const before=await draft();writeFileSync(localPath,'changed '+patch);
    await click('.send-button');
    await until(()=>!!document.querySelector('.annotation-chip-open'));
    await until(()=>document.body.textContent.includes('引用来源未通过校验'));
    assert.deepEqual((await draft()).resourceReferences,before.resourceReferences);
    assert.ok((await status())?.includes('原草稿'));
    await click('.annotation-chip-open[aria-label*="换版保留原注"]');
    await until(()=>document.querySelector('#canvas-panel')?.textContent.includes('无法准确定位'));
    assert.equal(await ev(()=>!!document.querySelector('.annotation-comment-form')),false);
    await page.screenshot('local-version-restored.png');
    checks.push({width,localPatchChanged:true,rejectedDraftRestored:true,historyReadonly:true});
   }
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
  }catch(error){
   await page.screenshot('failure-'+width+'.png');
   writeFileSync(join(out,'failure.json'),JSON.stringify({width,error:String(error.stack??error),errors:page.errors,view:await ev(()=>Object.fromEntries(['[data-slot=canvas-split-body]','[data-preview-diff-row="1:204"]','.annotation-comment-form','.preview-selection-positioner'].map(selector=>{
    const node=document.querySelector(selector);return [selector,node&&{rect:node.getBoundingClientRect().toJSON(),scrollTop:node.scrollTop,clientHeight:node.clientHeight,scrollHeight:node.scrollHeight,overflow:getComputedStyle(node).overflowY,hidden:node.hasAttribute('data-anchor-hidden')}];
   }))),body:await ev(()=>document.body.innerText.slice(-650))},null,2));
   throw error;
  }finally{await page.close();}
 }
}finally{
 const receipt=await chrome?.close();
 await host?.close();await f.app.close();rmSync(f.base,{recursive:true,force:true});
 writeFileSync(join(out,'verification.json'),JSON.stringify({checks,receipt},null,2));
 if(receipt)assert.deepEqual([receipt.code,receipt.forced,receipt.watchdog],[0,false,false]);
}
