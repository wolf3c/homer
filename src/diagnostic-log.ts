import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {writePerformanceBatch} from './desktop-fault-log.js';

const batchBytes = 32 * 1024;
const maxRowBytes = 1024;
const pendingBytes = batchBytes - maxRowBytes;

export class DiagnosticBatch {
  private rows: {line:string; bytes:number; detail:boolean}[] = [];
  private bytes = 0;
  private dropped = 0;
  private pending = false;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private session:string, private deliver:(batch:string, done:(ok:boolean)=>void)=>void,
    private onClosed?:()=>void) {}

  write(record:object){
    this.add(JSON.stringify(record));
  }

  forward(batch:unknown){
    if(typeof batch!=='string'||Buffer.byteLength(batch)>batchBytes)return;
    for(const line of batch.split('\n'))if(line)this.add(line);
  }

  private add(line:string){
    if(this.closed)return;
    const bytes = Buffer.byteLength(line)+1;
    const detail=line.includes('"event":"host_work"');
    if(bytes>maxRowBytes){
      this.dropped++;
    }else{
      if(!this.pending&&this.bytes+bytes>pendingBytes)this.flush();
      while(this.bytes+bytes>pendingBytes){
        const oldestDetail=this.rows.findIndex(row=>row.detail);
        this.dropped++;
        // Keep turn and refresh boundaries when a burst fills the batch with frames.
        if(detail&&oldestDetail<0){this.schedule();return;}
        this.bytes-=this.rows.splice(Math.max(0,oldestDetail),1)[0]!.bytes;
      }
      this.rows.push({line,bytes,detail});
      this.bytes+=bytes;
    }
    this.schedule();
  }

  private schedule(){
    if(this.timer||this.pending||(!this.rows.length&&!this.dropped))return;
    this.timer=setTimeout(()=>this.flush(),200);
    this.timer.unref();
  }

  private flush(){
    clearTimeout(this.timer);this.timer=undefined;
    if(this.pending)return;
    if(!this.rows.length&&!this.dropped){if(this.closed)this.onClosed?.();return;}
    const lines=this.rows.map(({line})=>line);
    const lost=this.dropped;
    this.rows=[];this.bytes=0;this.dropped=0;
    if(lost)lines.unshift(JSON.stringify({v:1,event:'diagnostic_gap',session:this.session,at:Date.now(),pid:process.pid,dropped:lost}));
    this.pending=true;
    this.deliver(lines.join('\n'),ok=>{
      this.pending=false;
      if(!ok){
        this.dropped+=lines.length-(lost?1:0)+lost;
        if(this.closed)this.onClosed?.();
        return;
      }
      if(this.closed)this.flush();else this.schedule();
    });
  }

  close(){
    if(this.closed)return;
    this.closed=true;
    this.flush();
  }
}

// The filesystem can block indefinitely. Only this thread calls the high-volume file transport.
export function createPerformanceLog(runtime:string,session:string){
  let worker:Worker|undefined;
  let failed=false;
  let settled:((ok:boolean)=>void)|undefined;
  const fail=()=>{
    failed=true;
    const done=settled;settled=undefined;
    done?.(false);
  };
  return new DiagnosticBatch(session,(batch,done)=>{
    if(failed){done(false);return;}
    settled=done;
    try{
      if(!worker){
        worker=new Worker(new URL(import.meta.url),{workerData:{diagnosticRuntime:runtime},execArgv:[]});
        worker.on('error',fail);
        worker.on('exit',fail);
        worker.on('message',()=>{
          const ack=settled;settled=undefined;
          ack?.(true);
        });
        worker.unref();
      }
      worker.postMessage(batch);
    }catch{fail();}
  },()=>{if(!failed)worker?.postMessage(null);});
}

if(!isMainThread&&parentPort&&typeof workerData?.diagnosticRuntime==='string'){
  const port=parentPort;
  const runtime=workerData.diagnosticRuntime;
  port.on('message',(batch:string|null)=>{
    if(batch===null){port.close();return;}
    writePerformanceBatch(runtime,batch);
    port.postMessage(true);
  });
}
