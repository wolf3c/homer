import {monitorEventLoopDelay, performance} from 'node:perf_hooks';
import {setTimeout as wait} from 'node:timers/promises';

export const nodeSampleClock = () => Number(process.hrtime.bigint() / 1_000_000n);

export async function sampleNodeWindow(requestedMs: number, durationMs = 15_000) {
  const startedMs = nodeSampleClock();
  if (!Number.isSafeInteger(requestedMs) || requestedMs > startedMs || startedMs - requestedMs > 2_000) return;
  const loop = monitorEventLoopDelay({resolution: 20});
  const cpu = process.cpuUsage();
  const start = performance.eventLoopUtilization();
  loop.enable();
  try {
    await wait(durationMs, undefined, {ref: false});
    const endedMs = nodeSampleClock();
    const {user, system} = process.cpuUsage(cpu);
    return {
      pid: process.pid, startedMs, endedMs, endedAt: Date.now(),
      cpuMicros: user + system, utilization: performance.eventLoopUtilization(start).utilization,
      loopP95Ms: loop.percentile(95) / 1e6, loopMaxMs: loop.max / 1e6,
    };
  } finally {
    loop.disable();
  }
}
