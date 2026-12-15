import {normalizeTaskDraft,normalizePendingTasks,type UnconfirmedInput} from './conversation-client.js';

type Change = [key: string, value: object | null];
type DraftBridge = {
  read(threadId: string): Promise<Record<string, object>>;
  write(threadId: string, changes: Change[]): Promise<boolean>;
};

declare global {
  interface Window { homerMainDraft?: DraftBridge }
}

export type SavedAnswerDraft = { text: string; revision: string };

type DraftIssue = 'save' | 'cleanup';
export type PendingDraftIssue = [key: string, issue: DraftIssue];

export async function openDesktopComposerDrafts(bridge: DraftBridge, threadId: string) {
  const records = new Map(Object.entries(await bridge.read(threadId)));
  for(const [key,value] of records){
    if(key==='pending'&&Array.isArray(value))normalizePendingTasks(value as UnconfirmedInput[]);
    else if(key==='main'||key.startsWith('task:'))normalizeTaskDraft(value);
  }
  const dirty = new Map<string, Change>();
  const failed = new Set<string>();
  let confirmedPending = records.get('pending');
  let pendingWrite = 0, confirmedPendingWrite = 0;
  const pendingKeys = new Set<string>();
  const pendingIssues = new Map<string, DraftIssue>();
  let failedPendingIssues: ReadonlyMap<string, DraftIssue> = new Map();
  const inFlight = new Map<Change, Promise<boolean>>();
  const listeners = new Set<() => void>();

  function writeBatch(keys: string[], retry: boolean) {
    const selected = new Set(keys);
    if (selected.has('pending') || keys.some(key => pendingKeys.has(key))) {
      selected.add('pending');
      for (const key of pendingKeys) selected.add(key);
    }
    const batch = [...selected].flatMap(key => {
      const change = dirty.get(key);
      return change ? [change] : [];
    });
    if (!batch.length) return Promise.resolve(true);
    if (!retry) {
      const write = inFlight.get(batch[0]!);
      return write && batch.every(change => inFlight.get(change) === write) ? write : Promise.resolve(false);
    }

    const pendingChange = batch.find(([key]) => key === 'pending');
    const pendingVersion = pendingChange ? ++pendingWrite : 0;
    // The bridge applies batches in invocation order; replies may arrive out of order.
    const write = bridge.write(threadId, batch).catch(() => false).then(saved => {
      if (saved && pendingChange && pendingVersion > confirmedPendingWrite) {
        confirmedPending = pendingChange[1] ?? undefined;
        confirmedPendingWrite = pendingVersion;
      }
      for (const change of batch) {
        if (inFlight.get(change) === write) inFlight.delete(change);
        const [key] = change;
        if (dirty.get(key) !== change) continue;
        if (saved) {
          dirty.delete(key);
          failed.delete(key);
          pendingKeys.delete(key);
          if (key === 'pending') {
            pendingKeys.clear();
            pendingIssues.clear();
            failedPendingIssues = new Map();
          }
        } else {
          failed.add(key);
          if (key === 'pending') failedPendingIssues = new Map(pendingIssues);
        }
      }
      for (const listener of listeners) listener();
      return saved;
    });
    for (const change of batch) inFlight.set(change, write);
    return write;
  }

  return {
    read<T>(key: string) { return records.get(key) as T | undefined; },
    readConfirmedPending<T>() { return confirmedPending as T | undefined; },
    answers() {
      return [...records].flatMap(([key, value]) => key.startsWith('answer:')
        ? [{id:key.slice('answer:'.length), ...(value as SavedAnswerDraft)}] : []);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    issue(key: string): DraftIssue | undefined {
      const pendingIssue = failedPendingIssues.get(key);
      if (failed.has(key) && (pendingIssue !== 'cleanup' || records.has(key))) return 'save';
      return pendingIssue;
    },
    write(key: string, value: object | undefined) {
      return this.update([[key, value ?? null]]);
    },
    update(changes: Change[], issues: PendingDraftIssue[] = []) {
      const keys = changes.map(([key]) => key);
      let changed = false;
      for (const [key, value] of changes) {
        if (JSON.stringify(records.get(key) ?? null) === JSON.stringify(value)) continue;
        if (value === null) records.delete(key);
        else records.set(key, value);
        dirty.set(key, [key, value]);
        changed = true;
      }
      if (keys.includes('pending') && dirty.has('pending')) {
        for (const key of keys) if (key !== 'pending' && dirty.has(key)) pendingKeys.add(key);
        for (const [key, issue] of issues) {
          if (pendingIssues.get(key) !== 'save') pendingIssues.set(key, issue);
        }
      }
      return writeBatch(keys, changed);
    },
    confirm(key: string) {
      return writeBatch([key], true);
    },
    retry(key: string) {
      return writeBatch(pendingIssues.has(key) ? [key, 'pending'] : [key], true);
    },
  };
}

export type DesktopComposerDrafts = Awaited<ReturnType<typeof openDesktopComposerDrafts>>;
