// Product UI, synthetic messages and an isolated Chrome profile.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??'dist/web');
const evidence=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/message-link-copy');
const url='https://example.invalid/guide?q=a%20b#section';
const file='/tmp/Homer%20Demo/%E6%A0%B7%E4%BE%8B%25.md:42';
const attachment='/api/media/link-assistant/asset-00000000-0000-0000-0000-000000000001/2';
const internal='#homer/v1/message/link-user';
const message=(id,role,text)=>({id,role,text,threadId:'composer-review',requestId:'request-'+id,createdAt:1700000000000,status:'completed'});
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png')});
fixture.reset({features:{draftUpload:true,historyMessageLink:1},messages:[
  message('link-user','user','[指南]('+url+')'),
  message('link-assistant','assistant','核对 [本地文件]('+file+')、[固定附件]('+attachment+')、[原消息]('+internal+')。\n\n[![封面](/branding/homer.png)]('+file+')'),
]});

let chrome;
try{
  chrome=await isolatedChrome(evidence,{mockKeychain:true});
  for(const {width,desktop} of [{width:1440,desktop:true},{width:320,desktop:true},{width:768,desktop:false}]){
    const page=await chrome.page(fixture.url,width);
    try{
      if(desktop)await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`window.homerBrowserPreview={list:async()=>[],onChanged:()=>()=>{},onShow:()=>()=>{}}`});
      for(const name of ['clipboard-read','clipboard-write']){
        await chrome.command('Browser.setPermission',{origin:fixture.url,browserContextId:page.browserContextId,permission:{name},setting:'granted'});
      }
      await page.navigate();
      const selector='.message .markdown a:not(:has(img))';
      const item='[role="menuitem"]:not([data-disabled])';
      await page.until(`document.querySelectorAll('${selector}').length===4`,5000);
      await page.evaluate(() => { window.__linkClicks=[]; document.addEventListener('click',event=>{
        const link=event.target.closest('.markdown a');
        if(link)window.__linkClicks.push({trusted:event.isTrusted,href:link.getAttribute('href')});
      }); });
      const press=async(key,windowsVirtualKeyCode,modifiers=0)=>{
        await page.command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode,modifiers,...(key==='Enter'?{text:'\r'}:{})});
        await page.command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode,modifiers});
      };
      const mouse=async(button,x,y)=>{
        await page.command('Input.dispatchMouseEvent',{type:'mousePressed',button,buttons:button==='right'?2:1,clickCount:1,x,y});
        await page.command('Input.dispatchMouseEvent',{type:'mouseReleased',button,buttons:0,clickCount:1,x,y});
      };
      const focusLink=index=>page.evaluate(`document.querySelectorAll('${selector}')[${index}].focus()`);
      const clipboard=()=>page.evaluate('navigator.clipboard.readText()');
      const target=async(index)=>{
        const point=await page.evaluate(`(()=>{const a=document.querySelectorAll('${selector}')[${index}];a.scrollIntoView({block:'nearest'});const r=a.getClientRects()[0];return {x:r.left+4,y:r.top+r.height/2}})()`);
        await mouse('right',point.x,point.y);
      };
      const waitForMenu=()=>page.until(`document.querySelector('${item}')?.textContent==='复制链接'`,2500);
      if(!desktop)assert.equal(await page.evaluate(()=>
        document.querySelector('#message-link-user .markdown a').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))),true);
      for(const [index,value] of [url,file,attachment,internal].entries()){
        if(index===0&&!desktop)continue;
        await target(index);
        await waitForMenu();
        const bounds=await page.evaluate(`(()=>{const r=document.querySelector('${item}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,fits:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}})()`);
        assert.equal(bounds.fits,true,`link menu fits viewport at ${width}px`);
        if(width===320&&index===1)await page.screenshot('link-copy-narrow.png');
        await mouse('left',bounds.x,bounds.y);
        await page.until(`navigator.clipboard.readText().then(text=>text===${JSON.stringify(value)})`,3000);
        assert.equal(await clipboard(),value);
      }

      await focusLink(1);
      await press('F10',121,8);
      await waitForMenu();
      await press('Escape',27);
      await page.until(`document.activeElement===document.querySelectorAll('${selector}')[1]`,2500);
      await press('F10',121,8);
      await waitForMenu();
      await page.until(`document.activeElement===document.querySelector('${item}')`,2500);
      await press('Enter',13);
      await page.until(`navigator.clipboard.readText().then(text=>text===${JSON.stringify(file)})`,3000);
      assert.equal(await page.evaluate('window.__linkClicks.length'),0);

      const selected=await page.evaluate(()=>{
        const link=document.querySelector('#message-link-assistant .markdown a'),selection=getSelection();
        const range=document.createRange();range.selectNodeContents(link);selection.removeAllRanges();selection.addRange(range);
        const preserved=link.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
        const value=selection.toString();selection.removeAllRanges();return {preserved,value};
      });
      assert.deepEqual(selected,{preserved:true,value:'本地文件'});

      assert.equal(await page.evaluate(()=>{
        const image=document.querySelector('.message .markdown a img');
        return image.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));
      }),true);
      // Right-click and copy leave the existing preview route to the original click handler.
      assert.equal(page.requests.some(request=>request.path.startsWith('/api/preview/')),false);
      await focusLink(1);
      await press('Enter',13);
      await page.until('window.__linkClicks.length===1',2500);
      assert.deepEqual(await page.evaluate('window.__linkClicks'),[{trusted:true,href:'#'}]);
      if(desktop)await page.until('document.querySelector("#canvas-panel")?.textContent.includes("样例%.md:42")',2500);
      else await page.until('document.body.textContent.includes("请在电脑端打开此本地文件。")',2500);
      assert.deepEqual(page.blocked,[]);
      assert.deepEqual(page.errors,[]);
      console.log(`PASS ${width}px ${desktop?'desktop':'Web'} clipboard, menu geometry, keyboard, selection and click routing`);
    }finally{await page.close();}
  }
}finally{
  try{
    if(chrome){
      const receipt=await chrome.close();
      assert.deepEqual({code:receipt.code,forced:receipt.forced,watchdog:receipt.watchdog},{code:0,forced:false,watchdog:false});
    }
  }finally{await fixture.close();}
}
