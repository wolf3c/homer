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
   if(width===1440){
    // Test exact DOM boundary points using the actual conversation attachment DOM.
    for(const [end,offset,backward,accepted] of [
     ['title',0,false,true],['text',0,true,true],['text',1,false,false],['second',0,true,false],['time',0,false,false],['other',1,false,false],
    ]){
     await ev(`((kind,offset,backward)=>{
      const link=document.querySelector('.file-list-open[aria-label="预览 review.patch"]');
      const bubble=link.closest('.assistant-message-bubble'),body=bubble.querySelector('[data-aui-quote-selectable]');
      const title=link.querySelector('[data-slot=file-name]');
      const end={title,text:title.firstChild,second:bubble.querySelectorAll('[data-slot=file-name]')[1],
       time:bubble.querySelector('time'),other:document.querySelector('[data-conversation-message="source-live-patch"] .markdown a').firstChild}[kind];
      body.scrollIntoView({block:'center'});
      const selection=getSelection();
      if(backward)selection.setBaseAndExtent(end,offset,body,0);
      else selection.setBaseAndExtent(body,0,end,offset);
     })(${JSON.stringify(end)},${offset},${backward})`);
     await ev(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
     await until(accepted?()=>!!document.querySelector('[data-slot=selection-toolbar-quote]'):
      ()=>!document.querySelector('[data-slot=selection-toolbar-quote]')&&document.querySelector('.draft-notice')?.textContent.includes('同一条消息的正文'));
     if(accepted){
      await click('[data-slot=selection-toolbar-quote]');
      await until(()=>!!document.querySelector('.message-quote-editor textarea:focus'));
      assert.equal(await ev(()=>document.querySelector('.message-quote-editor blockquote').textContent),'合成文件预览');
      await click('.message-quote-editor button[type=button]');
     }
    }
   }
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
   if(width===1440){
    await ev(()=>{
     const root=document.querySelector('[data-preview-text=markdown]'),panel=document.querySelector('#canvas-panel');
     const unrelated=panel.nextElementSibling.cloneNode();
     panel.nextElementSibling.after(unrelated);
     getSelection().setBaseAndExtent(root.querySelector('p'),0,unrelated,0);
    });
    await ev(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await ev(()=>!!document.querySelector('[data-slot=selection-toolbar-quote]')),false);
    await ev(()=>{
     const root=document.querySelector('[data-preview-text=markdown]'),guard=document.querySelector('#canvas-panel').nextElementSibling;
     getSelection().removeAllRanges();
     guard.nextElementSibling.remove();
     const button=document.createElement('button');
     button.textContent='Intervening control';root.after(button);
     getSelection().setBaseAndExtent(root.querySelector('p'),0,guard,0);
    });
    await ev(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.match(await ev(()=>getSelection().toString()),/Intervening control/);
    assert.equal(await ev(()=>!!document.querySelector('[data-slot=selection-toolbar-quote]')),false);
    await ev(()=>{
     getSelection().removeAllRanges();document.querySelector('[data-preview-text=markdown]').nextElementSibling.remove();
    });
   }
   for(const backward of [false,true]){
    await ev(`(backward=>{
     const paragraph=document.querySelector('[data-preview-text=markdown] p');
     const guard=document.querySelector('#canvas-panel').nextElementSibling;
     if(!guard?.matches('[data-base-ui-focus-guard][data-type=inside]'))throw Error('missing trailing Preview focus guard');
     if(backward)getSelection().setBaseAndExtent(guard,0,paragraph,0);
     else getSelection().setBaseAndExtent(paragraph,0,guard,0);
    })(${backward})`);
    await until(()=>{
     const button=document.querySelector('[data-slot=selection-toolbar-quote]');
     if(!button)return false;
     const rect=button.getBoundingClientRect();
     return button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
    });
    // The exact synthetic guard endpoint is created by script. Exercise
    // keyboard activation in the narrow dialog and mouse activation at desktop width.
    if(width===390)await activate('[data-slot=selection-toolbar-quote]');
    else await click('[data-slot=selection-toolbar-quote]');
    await until(()=>document.activeElement===document.querySelector('.annotation-comment-form textarea'));
    assert.equal(await ev(()=>getSelection().isCollapsed),true,'opening consumes the accepted guard selection');
    if(backward){
     await page.command('Input.insertText',{text:'末段边界'});
     await page.screenshot('markdown-end-editor-'+width+'.png');
    }
    await ev(()=>{
     const text=document.querySelector('[data-preview-text=markdown] h1').firstChild;
     getSelection().setBaseAndExtent(text,0,text,text.length);
    });
    if(backward){
     await ev(()=>document.querySelector('.annotation-comment-form').requestSubmit());
     await until(()=>!document.querySelector('.annotation-comment-form'));
     assert.match((await find('末段边界')).text,/^渲染正文 与 /);
    }else{
     await ev(()=>document.querySelector('.annotation-comment-form button[type=button]').click());
     await until(()=>!document.querySelector('.annotation-comment-form'));
    }
    assert.equal(await ev(()=>getSelection().toString()),'合成标题','closing the editor preserves a later selection');
   }
   await ev(()=>getSelection().removeAllRanges());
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
   await until(()=>!!document.querySelector('.annotation-comment-read'));
   assert.equal(await ev(()=>!!document.querySelector('.annotation-comment-form textarea')),false);
   assert.equal(await ev(historyHighlighted),true);
   await page.screenshot('diff-history-read-'+width+'.png');
   await activate(historyCard+' .annotation-source-action');
   await until('!!document.querySelector("#canvas-panel")&&!document.querySelector(".annotation-comment-read")&&!('+historyHighlighted+')()');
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
