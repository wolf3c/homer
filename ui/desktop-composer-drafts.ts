type Change = [key: string, value: object | null];
type DraftBridge = {
  read(threadId: string): Promise<Record<string, object>>;
  write(threadId: string, changes: Change[]): Promise<boolean>;
};

declare global {
  interface Window { homerMainDraft?: DraftBridge }
}

export type SavedAnswerDraft = { text: string; revision: string };

export async function openDesktopComposerDrafts(bridge: DraftBridge, threadId: string, report: (saved: boolean) => void) {
  const records = new Map(Object.entries(await bridge.read(threadId)));
  const dirty = new Map<string, Change>();
  let lastWrite = Promise.resolve(true), reportedFailure = false;
  return {
    read<T>(key: string) { return records.get(key) as T | undefined; },
    answers() {
      return [...records].flatMap(([key, value]) => key.startsWith('answer:')
        ? [{id:key.slice('answer:'.length), ...(value as SavedAnswerDraft)}] : []);
    },
    write(key: string, value: object | undefined) {
      return this.update([[key, value ?? null]]);
    },
    update(changes: Change[]) {
      let changed = false;
      for (const [key, value] of changes) {
        if (JSON.stringify(records.get(key) ?? null) === JSON.stringify(value)) continue;
        if (value === null) records.delete(key);
        else records.set(key, value);
        dirty.set(key, [key, value]);
        changed = true;
      }
      return changed ? this.flush() : dirty.size ? lastWrite : Promise.resolve(true);
    },
    confirm(key: string) {
      return dirty.has(key)?this.flush():Promise.resolve(true);
    },
    flush() {
      if (!dirty.size) return Promise.resolve(true);
      const batch = [...dirty.values()];
      // Invocations share one renderer frame. The main process applies each
      // batch synchronously, before handling the next invocation.
      const write = bridge.write(threadId, batch).catch(() => false).then(saved => {
        if (saved) for (const change of batch) if (dirty.get(change[0]) === change) dirty.delete(change[0]);
        // Another reply can confirm the same set of changes even if the
        // most recently started invocation failed to return a receipt.
        if (lastWrite === write || (reportedFailure && !dirty.size)) {
          reportedFailure = dirty.size > 0;
          report(!reportedFailure);
        }
        return saved;
      });
      lastWrite = write;
      return write;
    },
  };
}

export type DesktopComposerDrafts = Awaited<ReturnType<typeof openDesktopComposerDrafts>>;
