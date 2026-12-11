// Product UI with a synthetic web owner and native-browser bridge.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {standardElicitation} from '../src/mcp-elicitation.ts';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE);
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??process.env.HISTORY_FOLLOWUP_BUILD);
mkdirSync(destination,{recursive:true});
const browser=await isolatedChrome(destination,{mockKeychain:true});
const results=[];
try{
 for(const width of [1440,390,320]){
  const form=standardElicitation({mode:'form',serverName:'合成目录服务',message:'选择要发送给此服务的字段。',
   requestedSchema:{type:'object',required:['count','confirmed','topics'],properties:{
    count:{type:'integer',title:'数量',minimum:0,maximum:5,default:0},
    confirmed:{type:'boolean',title:'包含历史',default:false},
    topics:{type:'array',title:'主题',items:{anyOf:[{const:'alpha',title:'交付状态'},{const:'beta',title:'复核计划'}]}},
    info:{type:'string',title:'补充说明',description:'可留空',maxLength:100},
   }}});
  const url='https://account.example.test/verify?challenge='+ 'isolated-segment-'.repeat(12);
  const link=standardElicitation({mode:'url',serverName:'合成验证服务',message:'请在系统浏览器完成验证。',url,elicitationId:'link'});
  const item=(id,elicitation)=>({id,workTitle:id==='form'?'主对话':'发布准备事项',runId:'fixture',kind:'authorization',question:'MCP 服务请求用户决定',reason:null,elicitation});
  const interactions=[item('form',form),item('link',link)],received=[];
  let recover=false;
  const fixture=await composerFixture({webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-64.png'),interaction({url,body,json}){
   received.push(body.elicitation);
   if(recover&&body.elicitation.action==='claim')fixture.update({elicitationInteractions:[{...item('link',link),elicitationClaimed:true}]});
   if(['accept','opened','cancel'].includes(body.elicitation.action)){
    const id=url.pathname.split('/').at(-1);
    fixture.update({elicitationInteractions:interactions.filter(i=>i.id!==id&&!(id==='link'&&received.some(r=>r.action==='accept')))});
   }
   return json({ok:true});
  }});
  fixture.reset({messages:[],elicitationInteractions:interactions});
  const page=await browser.page(fixture.url,width);
  try{
   await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
     window.linkChecks={confirmations:[],openings:[],confirm:false,opened:false};
     window.homerElicitationLink={
       confirm:async(ticket,address)=>{window.linkChecks.confirmations.push({ticket,address});return window.linkChecks.confirm;},
       open:async(ticket)=>{window.linkChecks.openings.push(ticket);if(window.linkChecks.lose)throw Error('synthetic_lost_result');return window.linkChecks.opened;}
     };`});
   await page.navigate();
   await page.until(()=>!!document.querySelector('#task-interaction-form input'));
   assert.equal(await page.evaluate(()=>!!document.querySelector('#task-interaction-form').closest('.interaction-elicitation').querySelector('.message-task-title')),false);
   assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('.mcp-elicitation a')).length),0);
   assert.deepEqual(await page.evaluate(()=>({count:document.querySelector('.mcp-form-field input').value,
    flag:document.querySelector('.mcp-form-field select').value,
    overflow:document.documentElement.scrollWidth>innerWidth})),{count:'0',flag:'no',overflow:false});
   const button=(id,label)=>page.evaluate(`[...document.querySelectorAll('#task-interaction-'+${JSON.stringify(id)}+' button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
   await page.evaluate(()=>document.querySelector('#task-interaction-form').scrollIntoView({block:'start'}));
   await page.screenshot('form-'+width+'.png');
   await button('form','提交表单');
   await page.until(()=>document.body.textContent.includes('请检查必填项'));
   assert.deepEqual(received,[]);
   const choice='.mcp-form-choices label:first-of-type';
   if(width===1440){
    await page.evaluate(()=>document.querySelector('.mcp-form-choices input').focus());
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,text:' '});
    await page.command('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
   }else{
    await page.command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    const point=await page.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(choice)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
    await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }
   await page.until(()=>document.querySelector('.mcp-form-choices input').checked);
   await button('form','提交表单');
   await page.until(()=>document.body.textContent.includes('已提交表单'));
   assert.deepEqual(received,[{action:'accept',content:{count:0,confirmed:false,topics:['alpha']}}]);
   for(const [state,text] of [['awaiting_main','等待荷马回复原请求'],['expired','原 MCP 请求已失效']]){
    fixture.update({elicitationReceipt:{id:'form',action:'approve',state}});
    await page.until(`document.querySelector('.mcp-receipt')?.textContent.includes(${JSON.stringify(text)})`);
   }
   fixture.update({elicitationReceipt:undefined});
   await page.evaluate(()=>document.querySelector('#task-interaction-link').scrollIntoView({block:'center'}));
   await page.screenshot('url-'+width+'.png');
   assert.equal(await page.evaluate(()=>document.querySelector('.mcp-link-address code').textContent),url);
   await button('link','打开系统浏览器');
   await page.until(()=>window.linkChecks.confirmations.length===1&&!document.querySelector('#task-interaction-link button').disabled);
   assert.equal(received.length,1);
   await page.evaluate(()=>window.linkChecks.confirm=true);
   await button('link','打开系统浏览器');
   await page.until(()=>document.body.textContent.includes('系统浏览器未能打开'));
   assert.deepEqual(received.slice(1).map(value=>value.action),['claim','failed']);
   assert.equal(received[1].ticket,received[2].ticket);
   await page.evaluate(()=>window.linkChecks.opened=true);
   await button('link','打开系统浏览器');
   await page.until(()=>document.body.textContent.includes('已提交打开决定'));
   assert.deepEqual(received.slice(3).map(value=>value.action),['claim','opened']);
   assert.notEqual(received[1].ticket,received[3].ticket);
   assert.deepEqual(await page.evaluate(()=>window.linkChecks.openings),[received[1].ticket,received[3].ticket]);
   assert.match(await page.evaluate(()=>document.body.textContent),/已提交打开决定/);
   recover=true;
   fixture.update({elicitationInteractions:[item('link',link)]});
   await page.until(()=>!!document.querySelector('#task-interaction-link'));
   await page.evaluate(()=>window.linkChecks.lose=true);
   await button('link','打开系统浏览器');
   await page.until(()=>document.body.textContent.includes('浏览器打开或决定回传结果未确认'));
   assert.equal(received.at(-1).action,'claim');
   assert.equal(await page.evaluate(()=>window.linkChecks.openings.length),3);
   await page.command('Page.reload');
   await page.until(()=>document.querySelector('#task-interaction-link')?.textContent.includes('取消请求只会结束 MCP 等待'));
   assert.equal(await page.evaluate(()=>document.querySelector('#task-interaction-link').closest('.interaction-elicitation').querySelector('.message-task-title').textContent),'发布准备事项');
   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#task-interaction-link button')].find(b=>b.textContent==='打开系统浏览器').disabled),true);
   await page.evaluate(()=>document.querySelector('#task-interaction-link').scrollIntoView({block:'center'}));
   await page.screenshot('recovery-'+width+'.png');
   await button('link','取消请求');
   await page.until(()=>document.body.textContent.includes('已提交取消'));
   assert.deepEqual(received.slice(5).map(value=>value.action),['claim','cancel']);
   assert.deepEqual(await page.evaluate(()=>window.linkChecks.openings),[]);
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
   results.push({width,form:true,systemConfirmationCancel:true,openFailed:true,openAccepted:true,reconnectCancel:true});
  }finally{await page.close();await fixture.close();}
 }
 for(const observeCancellation of [false,true]){
  const item={id:'race',runId:'fixture',workTitle:'发布准备事项',kind:'authorization',reason:null,
   elicitation:standardElicitation({mode:'url',serverName:'合成验证服务',message:'打开验证页面。',
    url:'https://example.test/verify',elicitationId:'race'})};
  const received=[];
  let releaseClaim,cancelled=false,a,b;
  const cancelledState={elicitationInteractions:[],elicitationReceipt:{id:item.id,action:'cancel',state:'resolved'}};
  const config={webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-64.png')};
  a=await composerFixture({...config,interaction({body,json}){
   received.push(body.elicitation.action);
   if(body.elicitation.action==='claim'){
    b.update({elicitationInteractions:[{...item,elicitationClaimed:true}]});
    return new Promise(resolve=>{releaseClaim=()=>{releaseClaim=undefined;json({claimed:true});resolve();};});
   }
   assert.equal(cancelled,true);
   return json({error:'interaction_not_live'},409);
  }});
  b=await composerFixture({...config,interaction({body,json}){
   received.push(body.elicitation.action);
   assert.equal(body.elicitation.action,'cancel');
   cancelled=true;
   b.update(cancelledState);
   if(observeCancellation)a.update(cancelledState);
   return json({ok:true});
  }});
  a.reset({messages:[],elicitationInteractions:[item]});
  b.reset({messages:[],elicitationInteractions:[item]});
  const opener=await browser.page(a.url,390),canceller=await browser.page(b.url,390);
  try{
   await opener.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.opens=0;
    window.homerElicitationLink={confirm:async()=>true,open:async()=>{window.opens++;return true;}};
    const wrapped=window.fetch;
    window.fetch=async(...args)=>{const response=await wrapped(...args);
     if(typeof args[1]?.body==='string'&&JSON.parse(args[1].body)?.elicitation?.action==='claim'){
      const read=response.json.bind(response);
      response.json=async()=>{const value=await read();window.claimReceived=true;return value;};
     }
     return response;
    };`});
   await Promise.all([opener.navigate(),canceller.navigate()]);
   const button=(label)=>`[...document.querySelectorAll('#task-interaction-race button')].find(b=>b.textContent===${JSON.stringify(label)})`;
   await opener.until(`!!${button('打开系统浏览器')}`);
   await opener.evaluate(`${button('打开系统浏览器')}.click()`);
   await canceller.until(()=>document.querySelector('#task-interaction-race')?.textContent.includes('已发出的打开操作仍可能启动系统浏览器'));
   await canceller.command('Page.bringToFront');
   const focus=await canceller.evaluate(`(()=>{const btn=${button('取消请求')};btn.scrollIntoView({block:'center'});btn.focus();
    return document.activeElement===btn&&${button('打开系统浏览器')}.disabled;})()`);
   assert.equal(focus,true);
   if(!observeCancellation)await canceller.screenshot('cross-device-cancel-390.png');
   await canceller.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
   await canceller.command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   await canceller.until(()=>document.body.textContent.includes('MCP 等待已结束'));
   if(observeCancellation)await opener.until(()=>document.body.textContent.includes('MCP 等待已结束'));
   releaseClaim();
   await opener.until(()=>window.claimReceived===true);
   if(!observeCancellation)await opener.until(()=>window.opens===1&&document.body.textContent.includes('结果未确认'));
   assert.equal(await opener.evaluate(()=>window.opens),observeCancellation?0:1);
   assert.deepEqual(received,observeCancellation?['claim','cancel']:['claim','cancel','opened']);
   if(!observeCancellation){
    a.update(cancelledState);
    await opener.until(()=>!document.querySelector('#task-interaction-race'));
    assert.equal(await opener.evaluate(()=>window.opens),1);
   }
   assert.deepEqual([...opener.errors,...canceller.errors,...opener.blocked,...canceller.blocked],[]);
   results.push({observeCancellation,opens:observeCancellation?0:1,cancelledOnce:true,keyboard:true});
  }finally{releaseClaim?.();await Promise.all([opener.close(),canceller.close(),a.close(),b.close()]);}
 }
}finally{
 const exit=await browser.close();
 assert.equal(exit.code,0);
 assert.equal(exit.watchdog,false);
 assert.equal(exit.forced,false);
}
writeFileSync(join(destination,'browser-results.json'),JSON.stringify(results,null,2));
console.log(JSON.stringify(results));
