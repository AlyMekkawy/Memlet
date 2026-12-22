import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EntryChanged } from "./bindings/EntryChanged";
import type { EntryFull } from "./bindings/EntryFull";
import type { EntryPatch } from "./bindings/EntryPatch";
import type { EntrySaved } from "./bindings/EntrySaved";
import type { EntrySummary } from "./bindings/EntrySummary";
import type { EntryType } from "./bindings/EntryType";
import type { ReconcileFinished } from "./bindings/ReconcileFinished";

export const listEntries = () => invoke<EntrySummary[]>("entry_list");
export const getEntry = (id: string) => invoke<EntryFull>("entry_get", { id });
export const createEntry = (entryType: EntryType, title: string) =>
  invoke<EntryFull>("entry_create", { entryType, title });
export const saveEntry = (id: string, patch: EntryPatch, baseRevision: number) =>
  invoke<EntrySaved>("entry_save", { id, patch, baseRevision });
export const convertEntry = (id: string, entryType: EntryType) => invoke<null>("entry_convert", { id, entryType });
export const deleteEntry = (id: string) => invoke<null>("entry_delete", { id });
export const restoreEntry = (id: string, key?: string) => invoke<null>("entry_restore", { id, key });
export const closeHeard = () => invoke<null>("close_heard");
export const closeWindow = () => invoke<null>("close_ack");

export function on<T>(event: string, run: (payload: T) => void): () => void {
  const listening = listen<T>(event, (e) => run(e.payload));
  return () => void listening.then((stop) => stop());
}

export const onEntryChanged = (run: (change: EntryChanged) => void) => on("entry-changed", run);
export const onReconcileFinished = (run: (result: ReconcileFinished) => void) => on("reconcile-finished", run);
export const onCloseRequested = (run: () => void) => on<null>("close-requested", run);
