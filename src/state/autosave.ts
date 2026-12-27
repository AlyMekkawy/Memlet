import { useEffect, useState } from "react";
import type { EntryPatch } from "../api/bindings/EntryPatch";
import { messageOf } from "../api/campaign";
import { closeHeard, closeRefused, closeWindow, saveEntry } from "../api/entries";

export const SAVE_DELAY = 600;

type Hooks = {
  onConflict: (file: string) => void;
  onStale: () => void;
  onBlocked: () => void;
  onSaved: (patch: EntryPatch) => void;
};

export type Pending = { state: Saving; flush: () => Promise<void> };
const open = new Set<Pending>();
type Failed = (failed: boolean, message?: string) => void;
const watchers = new Set<Failed>();
const closeFailed: Failed = (failed, message) => watchers.forEach((run) => run(failed, message));

export type Saving = { text: string; failed: boolean };
export const QUIET: Saving = { text: "", failed: false };
const savers = new Set<(saving: Saving) => void>();
let staying = false;

function tell() {
  const states = [...open].map((buffer) => buffer.state);
  const failure = states.find((s) => s.failed);
  staying &&= failure !== undefined;
  const next = failure
    ? { failed: true, text: `${staying ? "Not saved, so this page stays open." : "Not saved."} ${failure.text}` }
    : (states.find((s) => s.text === "Saving…") ?? states.find((s) => s.text) ?? QUIET);
  savers.forEach((run) => run(next));
}

export function track(buffer: Pending) {
  open.add(buffer);
  return {
    tell,
    saved: () => closeFailed(false),
    drop: () => {
      open.delete(buffer);
      tell();
    },
  };
}

export function stayed() {
  staying = true;
  tell();
}

export function onSaving(run: (saving: Saving) => void) {
  savers.add(run);
  return () => void savers.delete(run);
}

export function useSaving() {
  const [saving, setSaving] = useState(QUIET);
  useEffect(() => onSaving(setSaving), []);
  return saving;
}

const refusals = new Set<(message: string) => void>();

export function onRenameRefused(run: (message: string) => void) {
  refusals.add(run);
  return () => void refusals.delete(run);
}

export function onCloseFailed(run: Failed) {
  watchers.add(run);
  return () => void watchers.delete(run);
}

export const codeOf = (e: unknown) => (e as { code?: string } | null)?.code;

export class EntryBuffer {
  revision = 0;
  stale = false;
  state = QUIET;
  private textRevision = 0;
  private patch: EntryPatch = {};
  private held: EntryPatch = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private closed = false;

  constructor(
    private readonly id: string,
    private readonly hooks: Hooks,
    private readonly write?: typeof saveEntry,
  ) {
    open.add(this);
  }

  get dirty() {
    return this.running !== null || Object.keys(this.patch).length > 0;
  }

  get holding() {
    return Object.keys(this.held).length > 0;
  }

  private report(text: string, failed = false) {
    this.state = { text, failed };
    tell();
  }

  loaded(revision: number) {
    this.revision = revision;
    this.textRevision = revision;
    this.stale = false;
  }

  edit(part: EntryPatch) {
    this.patch = { ...this.patch, ...part };
    this.report("Saving…");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.send().catch(() => undefined), SAVE_DELAY);
  }

  hold(part: EntryPatch) {
    this.held = { ...this.held, ...part };
  }

  flush(): Promise<void> {
    this.patch = { ...this.patch, ...this.held };
    this.held = {};
    return this.send();
  }

  send(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.running && Object.keys(this.patch).length === 0) return Promise.resolve();
    this.running ??= this.save().finally(() => {
      this.running = null;
      this.leave();
    });
    return this.running;
  }

  close() {
    this.closed = true;
    void this.flush().catch(() => undefined);
    this.leave();
  }

  private leave() {
    if (!this.closed || this.dirty) return;
    open.delete(this);
    tell();
  }

  private async save() {
    let saved = false;
    while (Object.keys(this.patch).length > 0) {
      const sending = this.patch;
      this.patch = {};
      try {
        const base = this.revision;
        const result = await (this.write ?? saveEntry)(this.id, sending, this.textRevision);
        this.revision = result.revision;
        if (sending.text !== undefined) this.textRevision = result.revision;
        saved = true;
        this.hooks.onSaved(sending);
        this.stale ||= result.revision > base + (result.changed ? 1 : 0);
        if (result.conflictCopy) this.hooks.onConflict(result.conflictCopy);
      } catch (e) {
        this.patch = { ...sending, ...this.patch };
        if (codeOf(e) === "RENAME_BLOCKED") {
          delete this.patch.title;
          this.hooks.onBlocked();
          refusals.forEach((run) => run(`The new name wasn't saved. ${messageOf(e)}`));
        }
        const waiting = Object.keys(this.patch).length > 0;
        this.report(waiting ? messageOf(e) : "", waiting);
        throw e;
      }
    }
    if (saved) {
      this.report("Saved");
      closeFailed(false);
    }
    if (this.stale) queueMicrotask(this.hooks.onStale);
  }
}

export async function flushAll() {
  await Promise.all([...open].map((buffer) => buffer.flush()));
}

async function allSaved() {
  try {
    await flushAll();
    return true;
  } catch {
    closeFailed(true);
    void closeRefused().catch(() => undefined);
    return false;
  }
}

export async function saveThenClose(closeOthers?: () => Promise<unknown>) {
  void closeHeard().catch(() => undefined);
  if (!(await allSaved())) return;
  try {
    await closeOthers?.();
  } catch (e) {
    closeFailed(true, messageOf(e));
    return;
  }
  if (await allSaved()) await closeWindow();
}
