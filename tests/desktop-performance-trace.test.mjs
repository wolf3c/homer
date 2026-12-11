import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {createDesktopPerformanceTrace} from '../packaging/electron/performance-trace.mjs';

async function fixture(t, overrides = {}, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'homer-trace-test-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const calls = [];
  const outcomes = [];
  const tracing = {
    async startRecording() { calls.push('start'); },
    async stopRecording(path) {
      calls.push('stop');
      await writeFile(path, 'synthetic trace');
      return path;
    },
    ...overrides,
  };
  const trace = createDesktopPerformanceTrace({tracing, directory, report: value => outcomes.push(value), ...options});
  return {trace, directory, calls, outcomes};
}

test('manual stop publishes one private completed file and replaces it on the next capture', async t => {
  const {trace, directory, calls, outcomes} = await fixture(t);
  await Promise.all([trace.start(), trace.start()]);
  assert.equal(trace.state, 'recording');
  await Promise.all([trace.stop(), trace.stop(), trace.start()]);
  assert.deepEqual(calls, ['start', 'stop']);
  assert.deepEqual(await readdir(directory), ['latest.pftrace']);
  assert.equal(await readFile(trace.file, 'utf8'), 'synthetic trace');
  if (process.platform !== 'win32') assert.equal((await stat(trace.file)).mode & 0o777, 0o600);
  assert.equal(outcomes[0].status, 'saved');
  assert.ok(outcomes[0].requestedMs <= outcomes[0].startedMs && outcomes[0].startedMs <= outcomes[0].stoppedMs);
  await trace.start();
  await trace.stop();
  assert.deepEqual(await readdir(directory), ['latest.pftrace']);
});

test('a missing stop receipt leaves the current capture unconfirmed', async t => {
  const stop = Promise.withResolvers();
  let path, stops = 0;
  const {trace, directory, outcomes} = await fixture(t, {
    stopRecording(value) { stops++; path = value; return stop.promise; },
  }, {confirmationMs: 10});
  await trace.start();
  const ending = trace.stop();
  await wait(30);
  assert.equal(trace.state, 'unconfirmed');
  assert.equal(outcomes[0].status, 'unconfirmed');
  await trace.start();
  assert.equal(stops, 1);
  assert.equal(trace.state, 'unconfirmed');
  await writeFile(path, 'late completed trace');
  stop.resolve(path);
  await ending;
  assert.equal(trace.state, 'idle');
  assert.equal(outcomes.at(-1).status, 'saved');
  assert.deepEqual(await readdir(directory), ['latest.pftrace']);
});

test('expiry requests one stop while the start and stop receipts are missing', async t => {
  const dispatched = Promise.withResolvers();
  const {trace, outcomes, calls} = await fixture(t, {
    startRecording() { dispatched.resolve(); return new Promise(() => {}); },
    stopRecording() { calls.push('stop'); return new Promise(() => {}); },
  }, {durationMs: 30, confirmationMs: 10});
  void trace.start();
  await dispatched.promise;
  await wait(100);
  assert.equal(trace.state, 'unconfirmed');
  await trace.start();
  void trace.stop();
  assert.deepEqual(calls, ['stop']);
  assert.ok(outcomes.some(row => row.status === 'unconfirmed'));
});

test('manual stop and expiry share one finish even if the start receipt arrives late', async t => {
  const dispatched = Promise.withResolvers();
  const acknowledged = Promise.withResolvers();
  const stop = Promise.withResolvers();
  const {trace, outcomes, directory, calls} = await fixture(t, {
    startRecording() { dispatched.resolve(); return acknowledged.promise; },
    stopRecording() { calls.push('stop'); return stop.promise; },
  }, {durationMs: 30, confirmationMs: 10});
  const starting = trace.start();
  await dispatched.promise;
  const ending = trace.stop();
  await wait(90);
  assert.deepEqual(calls, ['stop']);
  acknowledged.resolve();
  await starting;
  assert.equal(trace.state, 'unconfirmed');
  const partial = join(directory, 'recording.partial');
  await writeFile(partial, 'completed without a start receipt');
  stop.resolve(partial);
  await ending;
  assert.deepEqual(calls, ['stop']);
  assert.equal(outcomes.at(-1).status, 'saved');
  assert.equal(outcomes.at(-1).startedMs, undefined);
  assert.equal(trace.state, 'idle');
});

test('an invalid private directory leaves files at the linked location alone', {skip: process.platform === 'win32'}, async t => {
  const {directory} = await fixture(t);
  const link = join(directory, 'captures');
  const outside = join(directory, 'other');
  await mkdir(outside);
  await writeFile(join(outside, 'recording.partial'), 'pre-existing data');
  await symlink(outside, link, 'dir');
  const results = [];
  const trace = createDesktopPerformanceTrace({tracing:{}, directory:link, report: value => results.push(value.status)});
  await trace.start();
  assert.deepEqual(results, ['failed']);
  assert.equal(await readFile(join(outside, 'recording.partial'), 'utf8'), 'pre-existing data');
});
