import { existsSync } from 'node:fs';
import { EOL } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import log from 'electron-log/node.js';

const packageUrl = new URL('../', import.meta.url);
const packagePath = fileURLToPath(packageUrl);
const fatalCodes = new Set([
  'desktop_resource_identity_required', 'dev_already_initialized', 'desktop_pause_scope_invalid',
  'desktop_constructor_cleanup_unconfirmed', 'desktop_start_owner_unconfirmed',
  'engine_protocol_error', 'engine_spawn_failed', 'main_tools_migration_required',
  'prompt_file_missing:main.md', 'prompt_file_unreadable:main.md', 'prompt_file_empty:main.md',
  'prompt_file_missing:worker.md', 'prompt_file_unreadable:worker.md', 'prompt_file_empty:worker.md',
  'runtime_already_open', 'runtime_lock_identity_unverified',
]);
const errorNames = new Set(['Error','TypeError','RangeError','ReferenceError','SyntaxError','URIError','EvalError','AggregateError']);
const file = log.transports.file;
file.setAppName('Homer');
file.sync = true;
file.maxSize = 63 * 1024;
file.writeOptions = {...file.writeOptions, mode: 0o600};
file.format = ({data}) => data;
file.resolvePathFn = (_variables, message) => message?.variables?.faultPath;
// The library reports file failures directly through this writer, bypassing level filtering.
log.transports.console.writeFn = () => {};

export function safeDesktopFatalCode(code: unknown) {
  return typeof code === 'string' && fatalCodes.has(code) ? code : 'other';
}

export function writeDesktopFault(runtime: string, name: 'host-exit' | 'host-fatal', record: object) {
  try {
    const line = JSON.stringify(record);
    if (Buffer.byteLength(line + EOL) > 1024) return;
    log.processMessage({
      data: [line], date: new Date(), level: 'error',
      variables: {processType: 'node', faultPath: join(runtime, 'gateway', name+'.log')},
    }, {transports: ['file']});
  } catch { /* Diagnostics must not change the outcome of the exit. */ }
}

function faultLocation(error: Error) {
  const stack = error?.stack;
  if (typeof stack !== 'string') return;
  const header = Error.prototype.toString.call(error)+'\n';
  if (!stack.startsWith(header)) return;
  for (const frame of stack.slice(header.length, header.length+16384).split('\n')) {
    const match = /^\s+at (?:.*? \()?(.+):(\d+):\d+\)?$/.exec(frame);
    if (!match?.[1]) continue;
    const absolute = match[1];
    const prefix = [packagePath, packageUrl.href].find(prefix => absolute.startsWith(prefix));
    if (!prefix) continue;
    const module = absolute.slice(prefix.length).replaceAll('\\','/');
    if (!/^(?:dist|scripts)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:js|mjs)$/i.test(module) || !existsSync(join(packagePath, module))) continue;
    const line = Number(match[2]);
    if (Number.isSafeInteger(line) && line > 0) return {module, line};
  }
  return undefined;
}

export function monitorDesktopFaults(runtime: string) {
  process.once('uncaughtExceptionMonitor', (error, origin) => {
    try {
      writeDesktopFault(runtime, 'host-fatal', {
        at: Date.now(), pid: process.pid, origin,
        error: errorNames.has(error?.name) ? error.name : 'other',
        ...faultLocation(error),
      });
    } catch { /* Keep Node's original uncaught exception and exit behavior. */ }
  });
}
