import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {nodeSampleClock, sampleNodeWindow} from '../src/node-diagnostic-window.js';

test('a late sample command does not measure work outside its start window', async () => {
  assert.equal(await sampleNodeWindow(nodeSampleClock() - 2_001, 80), undefined);
});

test('samples describe the actual local time window and detect a synchronous stall', async () => {
  const requestedMs = nodeSampleClock();
  const sample = sampleNodeWindow(requestedMs, 160);
  await wait(45);
  const blockedUntil = nodeSampleClock() + 55;
  while (nodeSampleClock() < blockedUntil) { /* synthetic blocking work */ }
  // Keep this isolated test alive while the production timer is unref'ed.
  const [result] = await Promise.all([sample, wait(100)]);
  assert.ok(result);
  assert.equal(result.pid, process.pid);
  assert.ok(result.startedMs >= requestedMs && result.endedMs >= result.startedMs + 150);
  assert.ok(result.loopMaxMs >= 40);
  assert.ok(result.cpuMicros > 0);
  assert.ok(result.utilization >= 0 && result.utilization <= 1);
});
