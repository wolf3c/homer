// Real product page served by task-status-browser-fixture.mjs. All mutations
// below replace synthetic read responses; they never call business write APIs.
import assert from 'node:assert/strict';

// Exercise the existing visibility owner, rather than a persistent manual control.
export async function restoreStatusVisibility(page){
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
}

export async function taskStatusRefreshRemoval(page,{destination,publish}={}){
 await page.setViewportSize({width:699,height:1000});
 const checks=[],metrics=[],errors=[],ok=(value,name)=>{assert.ok(value,name);checks.push(name);};
 page.on('pageerror',error=>errors.push(error.message));
 const trigger=page.locator('#task-status-trigger'),dialog=page.getByRole('dialog',{name:'工作状态卡片'});
 await trigger.click();
 await dialog.getByText('采购选型方案',{exact:true}).waitFor();
 const normal={footer:await dialog.locator('.status-footer').count(),refresh:await dialog.getByRole('button',{name:'刷新',exact:true}).count(),retry:await dialog.getByRole('button',{name:'重试',exact:true}).count()};
 await page.route('**/api/tasks',route=>route.fulfill({status:503,body:'synthetic_overview_failure'}));
 const failure=dialog.getByText('事项记录暂时无法读取。',{exact:false});
 const retry=dialog.getByRole('button',{name:'重试',exact:true});
 await restoreStatusVisibility(page);await failure.waitFor();
 const failed={retry:await retry.count(),items:await dialog.locator('[data-item-row]').count()};
 assert.deepEqual({normal,failed},{normal:{footer:0,refresh:0,retry:0},failed:{retry:0,items:3}},'读取失败保留已知数据，没有操作栏');
 checks.push('读取失败保留已知数据，没有操作栏');
 const automaticFailure=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks'&&r.status()===503);
 await automaticFailure;
 ok(await failure.isVisible()&&await dialog.locator('[data-item-row]').count()===3,'自动重试失败后仍保留已确认事项');
 await page.unroute('**/api/tasks');
 let releaseRequest;
 const started=new Promise(resolve=>{releaseRequest=resolve;});
 let held;
 await page.route('**/api/tasks',route=>{held=route;releaseRequest();});
 await started;
 ok(await failure.isVisible()&&await retry.count()===0,'自动重试期间保留提示，没有可重复触发的按钮');
 await held.continue();await page.unroute('**/api/tasks');
 await failure.waitFor({state:'hidden'});ok(await dialog.locator('[data-item-row]').count()===3,'自动重试成功移除提示');
 for(const width of [320,390,699]){
  await page.setViewportSize({width,height:844});
  await dialog.evaluate(el=>Promise.allSettled(el.getAnimations().map(animation=>animation.finished)));
  const bounds=await dialog.evaluate(el=>{const list=el.querySelector('.status-list'),root=list.parentElement,style=getComputedStyle(root);return {last:list===root.lastElementChild,extraGap:root.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom-parseFloat(style.paddingBottom)-parseFloat(style.borderBottomWidth),right:el.getBoundingClientRect().right,scroll:document.documentElement.scrollWidth};});
  ok(bounds.last&&Math.abs(bounds.extraGap)<1&&bounds.scroll===width&&bounds.right<=width,width+'px 正常列表后无空栏且无横向溢出 '+JSON.stringify(bounds));
  if(destination)await page.screenshot({path:destination+'/refresh-removal-'+width+'-normal.png',animations:'disabled'});
  await page.route('**/api/tasks',route=>route.fulfill({status:503,body:'synthetic_overview_failure'}));
  await restoreStatusVisibility(page);await failure.waitFor();
  if(destination)await page.screenshot({path:destination+'/refresh-removal-'+width+'-failure.png',animations:'disabled'});
  await page.unroute('**/api/tasks');await failure.waitFor({state:'hidden'});
 }
 // State notifications keep using the original snapshot owner.
 if(publish){
  let notifiedReads=0;const count= request=>{if(new URL(request.url()).pathname==='/api/tasks')notifiedReads++;};page.on('request',count);
  const automatic=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks');
  for(let n=0;n<50;n++)publish();await automatic;
  ok(notifiedReads<=2,'50 次连续状态通知沿原读取节流合并');metrics.push({stateNotifications:50,overviewReads:notifiedReads});page.off('request',count);
 }
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
 await page.waitForFunction(()=>document.querySelector('#task-status-panel').textContent.includes('显示上次记录'));
 ok(await retry.count()===0&&await failure.count()===0,'页面隐藏后的上次记录不冒称读取失败或显示重试');
 const restored=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks');
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await restored;
 await page.waitForFunction(()=>!document.querySelector('#task-status-panel').textContent.includes('显示上次记录'));
 ok(true,'hidden 恢复沿原 owner 自动读取最新总览');
 // No state notification means no poll.
 await page.clock.install();let overviewReads=0,progressReads=0;
 const count=request=>{const path=new URL(request.url()).pathname;if(path==='/api/tasks')overviewReads++;if(path.endsWith('/progress'))progressReads++;};page.on('request',count);
 await page.clock.runFor(3000);const settled=overviewReads;await page.clock.runFor(10000);
 ok(overviewReads===settled&&progressReads===0,'静止十秒无新增轮询，静态事项行不读取详情');
 metrics.push({idleMs:10000,overviewReads:overviewReads-settled,progressReads});
 await page.clock.resume();page.off('request',count);
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 ok(await trigger.evaluate(el=>el===document.activeElement),'关闭后焦点回工作状态入口');
 let firstReadFails=true;await page.route('**/api/tasks',route=>firstReadFails?route.fulfill({status:503,body:'synthetic_first_read_failure'}):route.continue());
 await page.reload();await trigger.click();await failure.waitFor();
 ok(await retry.count()===0&&await dialog.getByRole('heading',{name:'暂无事项'}).count()===0,'首次读取失败等待自动重试，不预报空态');
 firstReadFails=false;await dialog.getByText('采购选型方案',{exact:true}).waitFor();await failure.waitFor({state:'hidden'});await page.unroute('**/api/tasks');
 ok(true,'首次总览失败可原位重试恢复');await page.keyboard.press('Escape');
 ok(errors.length===0,'移除底栏及错误恢复无页面异常');
 return {checksPassed:checks.length,checks,metrics,errors};
}
