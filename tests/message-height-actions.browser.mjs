// Isolated fixture for the production message actions and bubble layout.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/message-height-actions');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??'dist/web');
const message=(id,role,text)=>({id,role,text,threadId:'composer-review',requestId:id,status:'completed',createdAt:1700000000000});
const long='这里是用于核对气泡按钮的合成段落。';
const growShort='宽'.repeat(42);
const messages=[message('user','user','短消息'),message('assistant','assistant','收到。'),message('long','user',long.repeat(3)+'\n\n'+long.repeat(3)),message('grow','assistant',growShort)];
const taskId='synthetic-task';
const taskReply=message('task-short','assistant','你希望归档哪个事项？请告诉我事项名称或 Task ID。');
const taskMedium=message('task-medium','assistant',taskReply.text+'\n\n补充：请提供事项名称。');
const taskEntry={...message('task-entry','assistant','事项入口'),createdTasks:[{taskId,title:'核对合成材料'}]};
const saved=new Set(),checks=[];
const fixture=await composerFixture({webDir,historyPage:({body,json,revision})=>{
  if(body.request.taskId===taskId)return json({protocol:3,threadId:taskReply.threadId,revision,
    messages:[taskReply,taskMedium],units:[taskReply.id,taskMedium.id],before:null,after:null,artifacts:[],scope:{taskId,range:'task-range',tail:'task-tail'}});
  return json({error:'unexpected_history_request'},404);
},favorites:({action,body,json})=>{
  if(action==='status')return json(Object.fromEntries(body.ids.map(id=>[id,saved.has(id)])));
  if(action==='set'){
    if(body.favorite)saved.add(body.messageId);
    else saved.delete(body.messageId);
    return json({favorite:body.favorite});
  }
  return json({entries:[],cursor:null});
}});
fixture.reset({messages,features:{draftUpload:true,taskOverview:false,messageFavorites:true}});
try{
  for(const width of [1440,390,320]){
    const chrome=await isolatedChrome(resolve(destination,String(width)),{mockKeychain:true});
    const touch=width!==1440;
    const page=await chrome.page(fixture.url,width);
    const evaluate=(fn,args)=>page.evaluate('('+fn+')('+JSON.stringify(args)+')');
    const rail=id=>'#message-'+id+' .message-actions';
    const more=rail('grow')+' button[aria-label="更多"]';
    const popup='[role="menu"]:not([data-ending-style])';
    const labels=id=>evaluate(selector=>[...document.querySelectorAll(selector+' button')].map(b=>b.getAttribute('aria-label')),rail(id));
    const expect=async(id,want,orientation='vertical')=>{
      await page.until(`JSON.stringify([...document.querySelectorAll(${JSON.stringify(rail(id)+' button')})].map(b=>b.getAttribute('aria-label')))===${JSON.stringify(JSON.stringify(want))}`,5000);
      if(want.includes('收藏消息')&&want.includes('复制')){
        assert.ok(await evaluate(({selector,orientation})=>{
          const bar=document.querySelector(selector);
          const bookmark=bar.querySelector('[aria-label="收藏消息"]').getBoundingClientRect();
          const copy=bar.querySelector('[aria-label="复制"]').getBoundingClientRect();
          return orientation==='horizontal'?bookmark.right<=copy.left&&bookmark.top===copy.top:bookmark.bottom<=copy.top;
        },{selector:rail(id),orientation}),`${id}: ${orientation} action order`);
      }
      checks.push({width,id,buttons:want});
    };
    const key=async(key,code)=>{
      await page.command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:code,...(key==='Enter'?{text:'\r'}:{})});
      await page.command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:code});
    };
    const update=text=>fixture.update({messages:messages.map(m=>m.id==='grow'?{...m,text}:m)});
    const short=touch?['引用','更多']:['更多'];
    try{
      if(touch)await page.command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
      await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`window.__copies=[];
        const fetchStatus=window.fetch;window.fetch=async(...args)=>{const response=await fetchStatus(...args);if(String(args[0]).includes('/api/favorites/status'))setTimeout(()=>window.__favoriteStatusReady=true,100);return response;};
        Object.defineProperty(navigator,'clipboard',{value:{writeText(text){window.__copies.push(text);return Promise.resolve()}}})`});
      await page.navigate();
      const shortWide=touch?short:['引用','收藏消息','复制'];
      await expect('user',shortWide,'horizontal');
      await expect('assistant',shortWide,'horizontal');
      await expect('grow',short);
      await expect('long',touch?short:['引用','收藏消息','复制']);
      if(touch){
        const topMore=rail('user')+' button[aria-label="更多"]';
        await page.until(()=>window.__favoriteStatusReady===true,5000);
        const tap=async point=>{
          await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
          await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        };
        const opener=await evaluate(selector=>{
          const button=document.querySelector(selector),r=button.getBoundingClientRect();
          const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
          if(!button.contains(document.elementFromPoint(x,y)))throw Error('More not hit');
          return {x,y};
        },topMore);
        await tap(opener);
        await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
        const fit=await evaluate(selector=>{
          const menu=document.querySelector(selector);
          const bounds=menu.getBoundingClientRect();
          return {top:bounds.top,bottom:bounds.bottom,height:bounds.height,headerBottom:document.querySelector('.conversation-header').getBoundingClientRect().bottom,
            items:[...menu.querySelectorAll('[role=menuitem]')].map(item=>item.getBoundingClientRect().height),
            scrollable:menu.scrollHeight>menu.clientHeight};
        },popup);
        assert.ok(fit.top>=fit.headerBottom&&fit.bottom<=900&&fit.height>=44&&fit.items.length===2,JSON.stringify(fit));
        checks.push({width,topMenu:fit});
        await page.screenshot(`top-menu-${width}.png`);
        const outside=await page.evaluate(()=>{
          const target=document.querySelector('.conversation-header button[aria-label="设置"]');
          const r=target.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
          const hit=document.elementFromPoint(x,y);
          if(!target.contains(hit))throw Error('Outside settings tap hit '+hit?.outerHTML.slice(0,200));
          return {x,y};
        });
        await tap(outside);
        await page.until(()=>!document.querySelector('[role="menu"]'),5000);
        await page.until(()=>!!document.querySelector('.desktop-settings-popup'),5000);
        const closeSettings=await page.evaluate(()=>{
          const button=document.querySelector('[aria-label="关闭设置"]'),r=button.getBoundingClientRect();
          const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
          if(!button.contains(document.elementFromPoint(x,y)))throw Error('Settings close not hit');
          return {x,y};
        });
        await tap(closeSettings);
        await page.until(()=>!document.querySelector('.desktop-settings-popup'),5000);

        const header=await page.evaluate(async()=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const button=document.querySelector('.conversation-header button[aria-label="定时任务"]');
          const r=button.getBoundingClientRect();
          const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
          if(!button.contains(document.elementFromPoint(x,y)))throw Error('Header hit '+document.elementFromPoint(x,y)?.outerHTML.slice(0,220)+' at '+x+','+y);
          return {x,y};
        });
        if(!await page.evaluate(()=>!!document.querySelector('#canvas-panel')))await tap(header);
        await page.until(()=>!!document.querySelector('#canvas-panel'),5000);
        await page.screenshot(`header-schedules-${width}.png`);
        await page.evaluate(()=>document.querySelector('.canvas-collapse').click());
        await page.until(()=>!document.querySelector('#canvas-panel'),5000);
      }
      for(const id of ['user','assistant','long']){
        assert.ok(await evaluate(({id,touch})=>{
          const row=document.querySelector('#message-'+id+' .message-bubble-row');
          const bubble=row.firstElementChild.getBoundingClientRect(),bar=row.querySelector('.message-actions').getBoundingClientRect();
          const buttons=[...row.querySelectorAll('.message-actions button')].map(b=>b.getBoundingClientRect());
          const size=touch?44:36;
          return buttons.every(b=>b.height===size&&b.width===size)&&
            (touch?bar.top>=bubble.bottom&&bar.right<=innerWidth:row.getBoundingClientRect().height===bubble.height&&
              bar.bottom<=bubble.bottom&&(id==='assistant'?bar.left>=bubble.right:bar.right<=bubble.left));
        },{id,touch}),`${width} ${id} rail geometry`);
      }
      if(!touch){
        const quote=rail('assistant')+' button[aria-label="引用"]';
        await evaluate(selector=>document.querySelector(selector).focus(),quote);
        await page.screenshot('wide-assistant.png');
        await key('Enter',13);
        await page.until(()=>!!document.querySelector('[aria-label="编辑引用 1"]'),5000);
        const draft=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('homer-draft:composer-review')));
        assert.equal(draft.quotes[0].messageId,'assistant');
        assert.equal(draft.quotes[0].text,'收到。');
        await page.until(()=>!document.querySelector('[role="menu"]')&&document.activeElement?.matches('[contenteditable=true]'),5000);
        await page.command('Input.insertText',{text:'继续输入'});
        await page.until(()=>document.querySelector('[contenteditable=true]')?.textContent==='继续输入',5000);
      }
      if(!touch){
        update(growShort+'\n\n'+long);
        await expect('grow',['引用','更多']);
        await evaluate(selector=>document.querySelector(selector).focus(),more);
        await key('Enter',13);
        await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
        update(growShort);
        await expect('grow',short);
        await page.until(`!document.querySelector('[role="menu"]')&&document.activeElement===document.querySelector(${JSON.stringify(more)})`,5000);
        await key('Tab',9);
      }
      await evaluate(selector=>document.querySelector(selector).focus(),more);
      await key('Enter',13);
      await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
      const menuLabels=()=>evaluate(selector=>[...document.querySelectorAll(selector+' [role=menuitem]')].map(x=>x.textContent.trim()),popup);
      await page.until(`document.querySelectorAll(${JSON.stringify(popup+' [role=menuitem]')}).length===${touch?2:3}`,5000);
      assert.deepEqual(await menuLabels(),touch?['收藏消息','复制消息']:['引用','收藏消息','复制消息']);
      const middle=growShort+'\n\n'+long;
      const expanded=middle+'\n\n'+long+'\n\n'+long;
      update(expanded);
      await page.until(()=>document.querySelector('#message-grow .markdown')?.textContent.includes('合成段落'),5000);
      assert.deepEqual(await labels('grow'),short);
      assert.equal(await evaluate(selector=>document.querySelector(selector).getAttribute('aria-expanded'),more),'true');
      if(touch){
        await page.until(()=>!!document.querySelector('.scroll-latest:not(:disabled)'),5000);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      }
      const geometry=await evaluate(selector=>{
        const {left,right,top,bottom}=document.querySelector(selector).getBoundingClientRect();
        const latest=document.querySelector('.scroll-latest:not(:disabled)');
        const button=latest?.getBoundingClientRect();
        return {fits:left>=0&&top>=0&&right<=innerWidth&&bottom<=innerHeight,
          latest:button&&{menuBottom:bottom,buttonTop:button.top,
            hit:latest.contains(document.elementFromPoint((button.left+button.right)/2,(button.top+button.bottom)/2))}};
      },popup);
      assert.ok(geometry.fits,`${width} menu fits viewport`);
      if(touch)assert.ok(geometry.latest?.hit&&geometry.latest.menuBottom<=geometry.latest.buttonTop,JSON.stringify(geometry));
      checks.push({width,geometry});
      await page.screenshot(`menu-${width}.png`);
      await key('Escape',27);
      await page.until(`!document.querySelector(${JSON.stringify(popup)})`,5000);
      await page.until(`document.activeElement===document.querySelector(${JSON.stringify(more)})`,5000);
      if(touch){
        await page.until(()=>!document.querySelector('[role=menu]'),5000);
        await evaluate(selector=>document.querySelector(selector).scrollIntoView({block:'center',behavior:'instant'}),more);
        const point=await evaluate(async selector=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const trigger=document.querySelector(selector);
          const r=trigger.getBoundingClientRect();
          const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
          if(!trigger.contains(document.elementFromPoint(x,y)))throw Error('More is not the touch target');
          return {x,y};
        },more);
        await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
        await evaluate(selector=>[...document.querySelectorAll(selector+' [role="menuitem"]')].find(item=>item.textContent==='复制消息').click(),popup);
        await page.until(()=>window.__copies.length===1,5000);
        assert.equal(await page.evaluate(()=>window.__copies[0]),expanded);
      }
      await key('Tab',9);
      await expect('grow',touch?short:['引用','收藏消息','复制']);
      if(!touch){
        await page.screenshot('expanded-1440.png');
        await evaluate(selector=>document.querySelector(selector).click(),rail('grow')+' button[aria-label="复制"]');
        await page.until(()=>window.__copies.length===1,5000);
        assert.equal(await page.evaluate(()=>window.__copies[0]),expanded);
        await evaluate(selector=>document.querySelector(selector).click(),rail('grow')+' button[aria-label="收藏消息"]');
        await expect('grow',['引用','取消收藏','复制']);
        await page.until(()=>!!document.querySelector('#message-grow [aria-label="已收藏"]'),5000);
        await evaluate(selector=>document.querySelector(selector).click(),rail('grow')+' button[aria-label="取消收藏"]');
        await expect('grow',['引用','收藏消息','复制']);
        await page.evaluate(()=>document.querySelector('#message-grow .markdown p').dispatchEvent(
          new MouseEvent('contextmenu',{bubbles:true,button:2,clientX:920,clientY:550,cancelable:true})));
        await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
        assert.deepEqual(await menuLabels(),['引用','收藏消息','复制消息']);
        await key('Escape',27);
        await page.until(`!document.querySelector(${JSON.stringify(popup)})`,5000);
        update(middle);
        await expect('grow',['引用','更多']);
        update(growShort);
        await expect('grow',short);
        await page.command('Emulation.setDeviceMetricsOverride',{width:440,height:900,deviceScaleFactor:1,mobile:false});
        await page.until(()=>innerWidth===440,5000);
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth&&
          [...document.querySelectorAll('.message-bubble-row')].every(row=>{
            const bubble=row.firstElementChild.getBoundingClientRect();
            const rail=row.querySelector('.message-actions').getBoundingClientRect();
            return rail.right<=bubble.left||rail.left>=bubble.right;
          })));
        await page.screenshot('desktop-narrow.png');

        fixture.reset({messages:[taskEntry],features:{draftUpload:true,taskOverview:false,messageFavorites:true,taskConversation:1}});
        await page.command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
        await page.navigate();
        const entry='#message-task-entry .message-created-task-open';
        await page.until(`!!document.querySelector(${JSON.stringify(entry)})`,5000);
        await evaluate(selector=>document.querySelector(selector).click(),entry);
        const taskRail='#task-message-task-short .message-actions';
        const taskLabels=()=>evaluate(selector=>[...document.querySelectorAll(selector+' button')].map(button=>button.getAttribute('aria-label')),taskRail);
        await page.until(`document.querySelectorAll(${JSON.stringify(taskRail+'[data-horizontal] button')}).length===4`,7000);
        assert.deepEqual(await taskLabels(),['引用','收藏消息','复制','在主对话查看']);
        const origin=taskRail+' [aria-label="在主对话查看"]';
        const point=await evaluate(selector=>{
          const button=document.querySelector(selector),bounds=button.getBoundingClientRect();
          const bubble=button.closest('.message-bubble-row').firstElementChild.getBoundingClientRect();
          const lane=button.closest('.messages').getBoundingClientRect();
          if(bounds.left<bubble.right||bounds.right>lane.right)throw Error('Task rail overlaps the bubble or exceeds its lane');
          return {x:bubble.right-12,y:bounds.top+bounds.height/2};
        },origin);
        await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
        await page.screenshot('task-wide-1440.png');
        await evaluate(selector=>document.querySelector(selector).focus(),origin);
        await page.command('Emulation.setDeviceMetricsOverride',{width:1180,height:900,deviceScaleFactor:1,mobile:false});
        const mediumMore='#task-message-task-medium .message-actions[data-horizontal] [aria-label="更多"]';
        await page.until(`!!document.querySelector(${JSON.stringify(mediumMore)})`,7000);
        await evaluate(selector=>document.querySelector(selector).focus(),mediumMore);
        await key('Enter',13);
        await page.until(`!!document.querySelector(${JSON.stringify(popup)})`,5000);
        assert.ok(await evaluate(selector=>{
          const menu=document.querySelector(selector).getBoundingClientRect();
          const bubble=document.querySelector('#task-message-task-medium .assistant-message-bubble').getBoundingClientRect();
          return menu.bottom<=bubble.top||menu.top>=bubble.bottom;
        },popup),'centered horizontal More does not cover either line of the bubble');
        await key('Escape',27);
        await page.until(()=>!document.querySelector('[role=menu]'),5000);
        await page.command('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
        await page.until(`!!document.querySelector(${JSON.stringify(origin)})`,5000);
        await evaluate(selector=>document.querySelector(selector).focus(),origin);
        await page.command('Emulation.setDeviceMetricsOverride',{width:1000,height:900,deviceScaleFactor:1,mobile:false});
        const taskMore=taskRail+' [aria-label="更多"]';
        await page.until(`!!document.querySelector(${JSON.stringify(taskMore)})`,7000);
        assert.ok((await taskLabels()).includes('更多'));
        assert.ok(await evaluate(selector=>document.querySelector(selector).contains(document.activeElement),taskRail),'focus stays in the resized task rail');
        const morePoint=await evaluate(async selector=>{
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const button=document.querySelector(selector),bounds=button.getBoundingClientRect();
          return {x:bounds.left+bounds.width/2,y:bounds.top+bounds.height/2};
        },taskMore);
        await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',...morePoint});
        for(const type of ['mousePressed','mouseReleased']){
          await page.command('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...morePoint});
        }
        await page.until(`document.querySelector(${JSON.stringify(taskMore)})?.getAttribute('aria-expanded')==='true'&&!!document.querySelector(${JSON.stringify(popup)})`,5000);
        assert.ok((await evaluate(selector=>[...document.querySelectorAll(selector+' [role=menuitem]')].map(item=>item.textContent.trim()),popup)).includes('在主对话查看'));
        assert.ok(await evaluate(({popup,taskMore})=>{
          const menu=document.querySelector(popup).getBoundingClientRect();
          const trigger=document.querySelector(taskMore).getBoundingClientRect();
          return Math.abs(menu.right-trigger.right)<16&&menu.top>=trigger.bottom;
        },{popup,taskMore}),'narrow menu remains anchored to its own More button');
        await page.screenshot('task-narrow-1000.png');
        await key('Escape',27);
        await page.until(`document.activeElement===document.querySelector(${JSON.stringify(taskMore)})`,5000);
        checks.push({width,taskWide:true,taskNarrow:true,taskOrigin:true,taskFocus:true});
      }
      assert.deepEqual(page.errors,[]);
      checks.push({width,geometry:true,menu:true,growth:true,...(!touch?{shrink:true,copy:true,favorite:true,contextMenu:true,quote:true}:{})});
    }catch(error){
      console.error(JSON.stringify(await page.evaluate(()=>({text:document.body.innerText.slice(-1200),rows:[...document.querySelectorAll('[data-conversation-message]')].map(row=>[row.id,[...row.querySelectorAll('.message-actions button')].map(b=>b.getAttribute('aria-label')),row.querySelector('.message-bubble-row')?.getBoundingClientRect().toJSON(),row.querySelector('.message-actions')?.getBoundingClientRect().toJSON()]),menus:[...document.querySelectorAll('[role=menu],[aria-expanded][aria-label=更多]')].map(menu=>menu.outerHTML.slice(0,390)),desktop:matchMedia('(pointer:fine)').matches}))),page.errors,page.requests.slice(-12));
      await page.screenshot('failure-'+width+'.png');
      throw error;
    }finally{
      await page.close();
      fixture.reset({messages,features:{draftUpload:true,taskOverview:false,messageFavorites:true}});
      const receipt=await chrome.close();
      checks.push({width,chromeExit:receipt.code,watchdog:receipt.watchdog,forced:receipt.forced});
    }
  }
  writeFileSync(resolve(destination,'checks.json'),JSON.stringify(checks,null,2));
}finally{
  await fixture.close();

}
for(const check of checks.filter(check=>'chromeExit' in check)){
  assert.equal(check.chromeExit,0,`Chrome exit at ${check.width}px`);
  assert.equal(check.watchdog,false);
  assert.equal(check.forced,false);
}
console.log(`Passed ${checks.length} evidence groups`);
