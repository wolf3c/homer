export type DeltaTiming={readAt?:number;dispatchAt?:number;handledAt:number;bytes:number};
type Window={
 firstSequence:number;lastSequence:number;count:number;bytes:number;
 firstHandledAt:number;lastHandledAt:number;firstReadAt?:number;lastReadAt?:number;
 readMeasured:number;readToDispatchMaxMs:number;dispatchToHandledMaxMs:number;
};
// Counts every accepted main delta. No content or native identifiers reach the accumulator.
export class DiagnosticStream {
 sequence=0;
 private window?:Window;
 record(delta:DeltaTiming){
  const sequence=++this.sequence;
  const w=this.window??={firstSequence:sequence,lastSequence:sequence,count:0,bytes:0,firstHandledAt:delta.handledAt,lastHandledAt:delta.handledAt,
   readMeasured:0,readToDispatchMaxMs:0,dispatchToHandledMaxMs:0};
  w.lastSequence=sequence;
  w.count++;
  w.bytes+=delta.bytes;
  w.lastHandledAt=delta.handledAt;
  if(delta.readAt!==undefined&&delta.dispatchAt!==undefined){
   w.firstReadAt=Math.min(w.firstReadAt??delta.readAt,delta.readAt);
   w.lastReadAt=Math.max(w.lastReadAt??delta.readAt,delta.readAt);
   w.readMeasured++;
   w.readToDispatchMaxMs=Math.max(w.readToDispatchMaxMs,delta.dispatchAt-delta.readAt);
   w.dispatchToHandledMaxMs=Math.max(w.dispatchToHandledMaxMs,delta.handledAt-delta.dispatchAt);
  }
 }
 drain(){const w=this.window;this.window=undefined;return w;}
}
