import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "../api/entries";
import { EntryBuffer, flushAll, onCloseFailed, onSaving, SAVE_DELAY, saveThenClose, stayed } from "./autosave";

vi.mock("../api/entries", () => ({ saveEntry: vi.fn(), closeWindow: vi.fn(), closeHeard: vi.fn(), closeRefused: vi.fn() }));

const save = vi.mocked(api.saveEntry);
const close = vi.mocked(api.closeWindow);
const hooks = { onConflict: vi.fn(), onStale: vi.fn(), onBlocked: vi.fn(), onSaved: vi.fn() };
let buffer: EntryBuffer;
const status = vi.fn();
let deaf: () => void;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  save.mockImplementation(async (_id, _patch, base) => ({
    revision: base + 1,
    changed: true,
    conflictCopy: null,
  }));
  vi.mocked(api.closeHeard).mockResolvedValue(null);
  vi.mocked(api.closeRefused).mockResolvedValue(null);
  deaf = onSaving(status);
  buffer = new EntryBuffer("e1", hooks);
  buffer.loaded(3);
});

afterEach(() => {
  deaf();
  buffer.close();
  vi.useRealTimers();
});

test("ENTRY-09 saves once after typing pauses", async () => {
  buffer.edit({ text: "a" });
  await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
  buffer.edit({ text: "ab" });
  await vi.advanceTimersByTimeAsync(SAVE_DELAY - 1);
  expect(save).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(save).toHaveBeenCalledExactlyOnceWith("e1", { text: "ab" }, 3);
  expect(buffer.revision).toBe(4);
  expect(buffer.dirty).toBe(false);
});

test("ENTRY-10 reports saving, then saved", async () => {
  buffer.edit({ title: "A" });
  expect(status).toHaveBeenLastCalledWith({ text: "Saving…", failed: false });
  await flushAll();
  expect(status).toHaveBeenLastCalledWith({ text: "Saved", failed: false });
});

test("a flush with nothing to save never makes the entry look busy", () => {
  void buffer.flush();
  expect(buffer.dirty).toBe(false);
});

test("SYS-02 text a closed page couldn't save is kept for the next flush, then let go", async () => {
  save.mockRejectedValueOnce({ message: "The disk is full." });
  buffer.edit({ text: "a" });
  buffer.close();
  await vi.advanceTimersByTimeAsync(0);
  expect(status).toHaveBeenLastCalledWith({ text: "Not saved. The disk is full.", failed: true });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "a" }, 3);
  expect(status).toHaveBeenLastCalledWith({ text: "", failed: false });
});

test("typing during a save is saved after it, on the new revision", async () => {
  let finish: (r: { revision: number; changed: boolean; conflictCopy: null }) => void = () => undefined;
  save.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  buffer.edit({ text: "one" });
  const flushed = flushAll();
  buffer.edit({ text: "two" });
  finish({ revision: 4, changed: true, conflictCopy: null });
  await flushed;
  expect(save.mock.calls).toEqual([
    ["e1", { text: "one" }, 3],
    ["e1", { text: "two" }, 4],
  ]);
});

test("a failed save keeps the text, says so, and the next flush retries with newer typing on top", async () => {
  save.mockRejectedValueOnce({ message: "The disk is full." });
  buffer.edit({ text: "old", title: "T" });
  await expect(flushAll()).rejects.toBeTruthy();
  expect(status).toHaveBeenLastCalledWith({ text: "Not saved. The disk is full.", failed: true });
  expect(buffer.dirty).toBe(true);
  buffer.edit({ text: "new" });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "new", title: "T" }, 3);
});

test("a save that lands on top of someone else's change asks for a reload", async () => {
  save.mockResolvedValueOnce({ revision: 6, changed: true, conflictCopy: "e1.conflict-x.md" });
  buffer.edit({ text: "a" });
  await flushAll();
  expect(hooks.onConflict).toHaveBeenCalledWith("e1.conflict-x.md");
  expect(hooks.onStale).toHaveBeenCalledOnce();
});

test("a save without text never claims to have seen newer text", async () => {
  save.mockResolvedValueOnce({ revision: 4, changed: false, conflictCopy: null });
  buffer.edit({ title: "T" });
  await flushAll();
  expect(hooks.onStale).toHaveBeenCalledOnce();
  buffer.edit({ text: "typed on the old text" });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "typed on the old text" }, 3);
});

test("a needed reload is asked for again until it happens", async () => {
  save.mockResolvedValueOnce({ revision: 6, changed: true, conflictCopy: null });
  buffer.edit({ title: "T" });
  await flushAll();
  save.mockResolvedValueOnce({ revision: 7, changed: true, conflictCopy: null });
  buffer.edit({ title: "Tx" });
  await flushAll();
  expect(hooks.onStale).toHaveBeenCalledTimes(2);
  buffer.loaded(7);
  save.mockResolvedValueOnce({ revision: 8, changed: true, conflictCopy: null });
  buffer.edit({ title: "Txy" });
  await flushAll();
  expect(hooks.onStale).toHaveBeenCalledTimes(2);
});

test("the window closes only once everything is saved", async () => {
  save.mockRejectedValueOnce({ message: "no" });
  buffer.edit({ text: "a" });
  await saveThenClose();
  expect(close).not.toHaveBeenCalled();
  await saveThenClose();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "a" }, 3);
  expect(close).toHaveBeenCalledOnce();
});

test("ENTRY-10 the page says it heard the close before the save finishes", async () => {
  let finish: (r: { revision: number; changed: boolean; conflictCopy: null }) => void = () => undefined;
  save.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  buffer.edit({ text: "a" });
  const closing = saveThenClose();
  expect(api.closeHeard).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(close).not.toHaveBeenCalled();
  finish({ revision: 4, changed: true, conflictCopy: null });
  await closing;
  expect(close).toHaveBeenCalledOnce();
});

test("ENT-10 a held name waits for a flush, even when other typing is saved", async () => {
  buffer.hold({ title: "Que" });
  expect(buffer.holding).toBe(true);
  expect(buffer.dirty).toBe(false);
  buffer.edit({ entity: { description: "tall" } });
  await vi.advanceTimersByTimeAsync(SAVE_DELAY);
  expect(save).toHaveBeenCalledExactlyOnceWith("e1", { entity: { description: "tall" } }, 3);
  buffer.hold({ title: "Queen" });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { title: "Queen" }, 3);
  expect(buffer.dirty).toBe(false);
});

test("ENT-10 a blocked name is given up, so the text can still be saved", async () => {
  save.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "Ledger is locked." });
  buffer.hold({ title: "Queen" });
  buffer.edit({ text: "a" });
  await expect(flushAll()).rejects.toBeTruthy();
  expect(hooks.onBlocked).toHaveBeenCalledOnce();
  expect(status).toHaveBeenLastCalledWith({ text: "Not saved. Ledger is locked.", failed: true });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "a" }, 3);
});

test("ENT-10 sending what is due leaves a half-typed name alone, and a saved name is reported", async () => {
  buffer.hold({ title: "Q" });
  buffer.edit({ text: "a" });
  await buffer.send();
  expect(save).toHaveBeenCalledExactlyOnceWith("e1", { text: "a" }, 3);
  expect(buffer.holding).toBe(true);
  await buffer.flush();
  expect(hooks.onSaved).toHaveBeenLastCalledWith({ title: "Q" });
  expect(buffer.holding).toBe(false);
});

test("POP-03 the main window closes last, and stays when another window can't save", async () => {
  const failed = vi.fn();
  const stop = onCloseFailed(failed);
  const others = vi.fn().mockRejectedValueOnce({ message: "A window refused." }).mockResolvedValue(null);
  save.mockRejectedValueOnce({ message: "no" });
  buffer.edit({ text: "a" });
  await saveThenClose(others);
  expect(others).not.toHaveBeenCalled();
  expect(api.closeRefused).toHaveBeenCalledOnce();
  await saveThenClose(others);
  expect(failed).toHaveBeenLastCalledWith(true, "A window refused.");
  expect(close).not.toHaveBeenCalled();
  await saveThenClose(others);
  expect(close).toHaveBeenCalledOnce();
  stop();
});

test("POP-03 text typed while the other windows close is saved before the main one goes", async () => {
  await saveThenClose(async () => buffer.edit({ text: "one more line" }));
  expect(save).toHaveBeenCalledExactlyOnceWith("e1", { text: "one more line" }, 3);
  expect(close).toHaveBeenCalledOnce();
  save.mockRejectedValueOnce({ message: "no" });
  await saveThenClose(async () => buffer.edit({ text: "and another" }));
  expect(close).toHaveBeenCalledOnce();
  expect(api.closeRefused).toHaveBeenCalledOnce();
});

test("ENT-10 a blocked name alone leaves nothing unsaved behind", async () => {
  save.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "Ledger is locked." });
  buffer.hold({ title: "Queen" });
  await expect(flushAll()).rejects.toBeTruthy();
  expect(status).toHaveBeenLastCalledWith({ text: "", failed: false });
});

test("ENTRY-10 with several entries open, one that can't save is shown first", async () => {
  const other = new EntryBuffer("e2", hooks);
  save.mockImplementation(async (id) => {
    if (id === "e1") throw { message: "The disk is full." };
    return { revision: 9, changed: true, conflictCopy: null };
  });
  buffer.edit({ text: "a" });
  other.edit({ text: "b" });
  await expect(flushAll()).rejects.toBeTruthy();
  await other.flush();
  expect(status).toHaveBeenLastCalledWith({ text: "Not saved. The disk is full.", failed: true });
  stayed();
  expect(status).toHaveBeenLastCalledWith({
    text: "Not saved, so this page stays open. The disk is full.",
    failed: true,
  });
  save.mockResolvedValue({ revision: 10, changed: true, conflictCopy: null });
  await flushAll();
  expect(status).toHaveBeenLastCalledWith({ text: "Saved", failed: false });
  buffer.edit({ text: "c" });
  save.mockRejectedValueOnce({ message: "Gone." });
  await expect(flushAll()).rejects.toBeTruthy();
  expect(status).toHaveBeenLastCalledWith({ text: "Not saved. Gone.", failed: true });
  other.close();
});
