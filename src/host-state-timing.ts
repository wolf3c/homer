// Synchronous work in the host process. The labels are independent of
// protocol method names, user content and operation identities.
type NativeRole = 'main' | 'worker';
type NativeKind = 'notification' | 'reply' | 'request';
type Category = `${NativeRole}_native_${NativeKind}` | 'main_text' | 'host_ipc';
type Work = {decodeMs: number; handleMs: number; maxMs: number; count: number};
let window: {start: number; last: number; cpu: NodeJS.CpuUsage; work: Map<Category, Work>} | undefined;

export function startHostStateTiming(){
  const start=performance.now();
  window={start,last:start,cpu:process.cpuUsage(),work:new Map()};
}

export function hostWorkStart(){
  if(!window)return 0;
  const start=performance.now();
  if(start-window.last>15000)startHostStateTiming();
  window!.last=start;
  return start;
}

export function recordHostWork(category: Category, start: number, decoded = start){
  if(!window||!start)return;
  const end=performance.now();
  const work=window.work;
  let entry=work.get(category);
  if(!entry){entry={decodeMs:0,handleMs:0,maxMs:0,count:0};work.set(category,entry);}
  entry.decodeMs+=decoded-start;
  entry.handleMs+=end-decoded;
  entry.maxMs=Math.max(entry.maxMs,end-start);
  entry.count++;
}

export function takeHostWork(){
  if(!window)return;
  const elapsed=performance.now()-window.start;
  const cpu=process.cpuUsage(window.cpu);
  let longest: {category: Category; work: Work} | undefined;
  for(const [category,work] of window.work){
    if(!longest || work.decodeMs+work.handleMs>longest.work.decodeMs+longest.work.handleMs)longest={category,work};
  }
  startHostStateTiming();
  return {windowMs:Math.round(elapsed),cpuMs:Math.round((cpu.user+cpu.system)/1000),
    ...(longest?{category:longest.category,decodeMs:Math.round(longest.work.decodeMs),
      handleMs:Math.round(longest.work.handleMs),maxMs:Math.round(longest.work.maxMs),count:longest.work.count}:{})};
}
