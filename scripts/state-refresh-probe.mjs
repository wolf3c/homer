// Diagnostic branch only. Never inspect or serialize a business payload.
import {performance} from 'node:perf_hooks';

export const monotonicMs = () => Number(process.hrtime.bigint() / 1000000n);
const intervalMs = 250;
const slowMs = 100;
const groupNames = ['state', 'history', 'tasks', 'media', 'preview', 'account',
  'power', 'input', 'output', 'model', 'lifecycle', 'other'];

export function ipcGroup(message) {
  if (message.kind === 'web') {
    const method = typeof message.method === 'string' ? message.method : '';
    if (method === 'history.state') return 'state';
    if (method.startsWith('history.')) return 'history';
    if (method.startsWith('taskOverview.')) return 'tasks';
    if (method.startsWith('media.')) return 'media';
    if (method.startsWith('preview.')) return 'preview';
  }
  if (['desktop_account', 'chat_unavailable'].includes(message.kind)) return 'account';
  if (['desktop_power', 'desktop_power_ack', 'power_state', 'power_acquire'].includes(message.kind)) return 'power';
  if (['ingress', 'ingress_result', 'line', 'settled'].includes(message.kind)) return 'input';
  if (['output', 'written', 'state_invalidated'].includes(message.kind)) return 'output';
  if (['init', 'ready', 'management_ready', 'stop', 'prepare', 'handoff'].includes(message.kind)) return 'lifecycle';
  return 'other';
}

export class RefreshProbe {
  pending = 0;
  lastPressure = null;
  lastSlowWork = null;
  work = Object.fromEntries(groupNames.map(group => [group, {count:0, total:0}]));


  // The call-return duration includes synchronous IPC serialization. The
  // callback confirms only local send completion, never remote dispatch.
  send(send, callback, observe) {
    const started = monotonicMs();
    this.pending++;
    let returned, backpressure;
    try {
      backpressure = send(error => {
        this.pending--;
        observe?.({returned, callback:monotonicMs(), backpressure, failed:!!error});
        callback(error);
      }) === false;
      returned = monotonicMs();
      if (backpressure) this.lastPressure = returned;
      observe?.({returned, backpressure, failed:false});
    } catch (error) {
      this.pending--;
      observe?.({returned:monotonicMs(), backpressure:null, failed:true});
      throw error;
    }
  }

  measure(group, work) {
    const started = monotonicMs();
    try { return work(); }
    finally {
      const ended = monotonicMs();
      const entry = this.work[group];
      entry.count++;
      entry.total += ended - started;
      if (ended - started >= slowMs) this.lastSlowWork = {group, started, ended};
    }
  }

  sample(emit) {
    let previous = monotonicMs();
    let cpu = process.cpuUsage();
    let utilization = performance.eventLoopUtilization();
    const timer = setInterval(() => {
      const now = monotonicMs();
      const elapsed = now - previous;
      if (elapsed >= intervalMs * 2) {
        const {user, system} = process.cpuUsage(cpu);
        const {active} = performance.eventLoopUtilization(utilization);
        emit({at:Date.now(), from:previous, to:now, lag:elapsed - intervalMs,
          cpu:Math.round((user + system) / 1000), active:Math.round(active),
          pending:this.pending, pressure:this.lastPressure,
          work:this.lastSlowWork?.ended >= previous ? this.lastSlowWork : null,
          workTotals:Object.fromEntries(Object.entries(this.work).filter(([,entry])=>entry.count).map(([group,entry])=>[group,{...entry}]))});
      }
      for (const entry of Object.values(this.work)) entry.count = entry.total = 0;
      previous = now;
      cpu = process.cpuUsage();
      utilization = performance.eventLoopUtilization();
    }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}

// Reconstruct data crossing the diagnostic IPC boundary. No free-form strings.
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
export function sendSample(value, base) {
  if (!value || typeof value !== 'object') return null;
  const offset = value => number(value) === null ? null : value - base;
  return {returned:offset(value.returned), callback:offset(value.callback),
    backpressure:typeof value.backpressure === 'boolean' ? value.backpressure : null, failed:value.failed === true};
}
export function loopSample(value) {
  if (!value || number(value.from) === null || number(value.to) === null) return null;
  const work = value.work;
  return {at:number(value.at), from:value.from, to:value.to, lag:number(value.lag),
    cpu:number(value.cpu), active:number(value.active), pending:number(value.pending),
    pressure:number(value.pressure),
    workTotals:Object.fromEntries(groupNames.flatMap(group => {
      const item=value.workTotals?.[group];
      return item && number(item.count)>0 ? [[group,{count:item.count,total:number(item.total)}]] : [];
    })),
    work:work && groupNames.includes(work.group) ? {group:work.group, started:number(work.started), ended:number(work.ended)} : null};
}

// Active only inside the instrumented desktop host.
export let hostProbe;
export function enableHostProbe() { return hostProbe = new RefreshProbe(); }
