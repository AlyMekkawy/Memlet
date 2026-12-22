import type { EntryPatch } from "../api/bindings/EntryPatch";
import { messageOf } from "../api/campaign";
import { closeWindow, saveEntry } from "../api/entries";

export const SAVE_DELAY = 600;

type Hooks = {
  onStatus: (status: string) => void;
  onConflict: (file: string) => void;
  onStale: () => void;
};

const open = new Set<EntryBuffer>();

export class EntryBuffer {
  revision = 0;
  private patch: EntryPatch = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;

  constructor(
    private readonly id: string,
    private readonly hooks: Hooks,
  ) {
    open.add(this);
  }

  get dirty() {
    return this.running !== null || Object.keys(this.patch).length > 0;
  }

  edit(part: EntryPatch) {
    this.patch = { ...this.patch, ...part };
    this.hooks.onStatus("Saving…");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => undefined), SAVE_DELAY);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.dirty) return Promise.resolve();
    this.running ??= this.save().finally(() => (this.running = null));
    return this.running;
  }

  close() {
    void this.flush()
      .catch(() => undefined)
      .finally(() => open.delete(this));
  }

  private async save() {
    let saved = false;
    let stale = false;
    while (Object.keys(this.patch).length > 0) {
      const sending = this.patch;
      this.patch = {};
      try {
        const base = this.revision;
        const result = await saveEntry(this.id, sending, base);
        this.revision = result.revision;
        saved = true;
        stale ||= result.revision > base + 1;
        if (result.conflictCopy) this.hooks.onConflict(result.conflictCopy);
      } catch (e) {
        this.patch = { ...sending, ...this.patch };
        this.hooks.onStatus(`Not saved. ${messageOf(e)}`);
        throw e;
      }
    }
    if (saved) this.hooks.onStatus("Saved");
    if (stale) queueMicrotask(this.hooks.onStale);
  }
}

export async function flushAll() {
  await Promise.all([...open].map((buffer) => buffer.flush()));
}

export async function saveThenClose() {
  try {
    await flushAll();
  } catch {
    return;
  }
  await closeWindow();
}
