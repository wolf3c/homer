import {lstat, mkdir, open, rename, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {performance} from 'node:perf_hooks';

const bufferKiB = 8 * 1024;
const maxFileBytes = 12 * 1024 * 1024;
const traceConfig = {
  recording_mode: 'record-until-full',
  trace_buffer_size_in_kb: bufferKiB,
  included_categories: ['toplevel', 'input', 'renderer.scheduler', 'blink', 'cc', 'viz'],
};

export function createDesktopPerformanceTrace({
  tracing, directory, changed = () => {}, report = () => {}, durationMs = 30_000, confirmationMs = 5_000,
}) {
  const file = join(directory, 'latest.pftrace');
  const pending = join(directory, 'recording.partial');
  let state = 'idle';
  let active;
  const transition = next => { state = next; changed(); };
  const unconfirmed = session => {
    transition('unconfirmed');
    if (!session.warned) {
      session.warned = true;
      report({status: 'unconfirmed'});
    }
  };
  const watch = session => setTimeout(() => unconfirmed(session), confirmationMs).unref();
  const canStop = () => active?.requestedMs !== undefined && !active.stopping;

  async function start() {
    if (state !== 'idle') return;
    const session = active = {};
    transition('starting');
    session.confirmation = watch(session);
    let created = false;
    try {
      await mkdir(directory, {recursive: true, mode: 0o700});
      const info = await lstat(directory);
      if (!info.isDirectory() || process.platform !== 'win32' && (info.mode & 0o077)) throw Error('trace_directory_not_private');
      await rm(pending, {force: true});
      const handle = await open(pending, 'wx', 0o600);
      created = true;
      await handle.close();
      session.requestedMs = performance.now();
      // Chromium can start recording before its child-process acknowledgements arrive.
      session.expiry = setTimeout(() => void finish(session), durationMs).unref();
      const receipt = tracing.startRecording(traceConfig);
      changed();
      await receipt;
    } catch {
      if (active !== session || session.stopping) return;
      session.stopping = true;
      clearTimeout(session.expiry);
      clearTimeout(session.confirmation);
      if (created) await rm(pending, {force: true}).catch(() => {});
      active = undefined;
      transition('idle');
      report({status: 'failed'});
      return;
    }
    if (active !== session || session.stopping) return;
    clearTimeout(session.confirmation);
    session.startedMs = performance.now();
    transition('recording');
  }

  async function finish(session) {
    session.stopping = true;
    clearTimeout(session.expiry);
    clearTimeout(session.confirmation);
    transition('stopping');
    session.confirmation = watch(session);
    const stoppedMs = performance.now();
    let output;
    try {
      output = await tracing.stopRecording(pending);
    } catch {
      clearTimeout(session.confirmation);
      if (state !== 'unconfirmed') unconfirmed(session);
      return;
    }

    let outcome;
    try {
      if (output !== pending) throw Error('unexpected_trace_path');
      const info = await lstat(pending);
      if (!info.isFile() || !info.size || info.size > maxFileBytes ||
          process.platform !== 'win32' && (info.mode & 0o077)) throw Error('invalid_trace_file');
      await rename(pending, file);
      outcome = {status: 'saved', file, requestedMs: session.requestedMs, startedMs: session.startedMs, stoppedMs};
    } catch {
      await rm(pending, {force: true}).catch(() => {});
      outcome = {status: 'failed'};
    }
    clearTimeout(session.confirmation);
    active = undefined;
    transition('idle');
    report(outcome);
  }

  return {
    get state() { return state; },
    get canStop() { return canStop(); },
    file, start,
    stop() { if (canStop()) return finish(active); },
  };
}
