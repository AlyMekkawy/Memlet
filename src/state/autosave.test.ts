import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "../api/entries";
import { EntryBuffer, flushAll, SAVE_DELAY, saveThenClose } from "./autosave";

vi.mock("../api/entries", () => ({ saveEntry: vi.fn(), closeWindow: vi.fn() }));

const save = vi.mocked(api.saveEntry);
const close = vi.mocked(api.closeWindow);
const hooks = { onStatus: vi.fn(), onConflict: vi.fn(), onStale: vi.fn() };
let buffer: EntryBuffer;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  save.mockImplementation(async (_id, _patch, base) => ({
    revision: base + 1,
    conflictCopy: null,
  }));
  buffer = new EntryBuffer("e1", hooks);
  buffer.revision = 3;
});

afterEach(() => {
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
  expect(hooks.onStatus).toHaveBeenLastCalledWith("Saving…");
  await flushAll();
  expect(hooks.onStatus).toHaveBeenLastCalledWith("Saved");
});

test("a flush with nothing to save never makes the entry look busy", () => {
  void buffer.flush();
  expect(buffer.dirty).toBe(false);
});

test("typing during a save is saved after it, on the new revision", async () => {
  let finish: (r: { revision: number; conflictCopy: null }) => void = () => undefined;
  save.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  buffer.edit({ text: "one" });
  const flushed = flushAll();
  buffer.edit({ text: "two" });
  finish({ revision: 4, conflictCopy: null });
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
  expect(hooks.onStatus).toHaveBeenLastCalledWith("Not saved. The disk is full.");
  expect(buffer.dirty).toBe(true);
  buffer.edit({ text: "new" });
  await flushAll();
  expect(save).toHaveBeenLastCalledWith("e1", { text: "new", title: "T" }, 3);
});

test("a save that lands on top of someone else's change asks for a reload", async () => {
  save.mockResolvedValueOnce({ revision: 6, conflictCopy: "e1.conflict-x.md" });
  buffer.edit({ text: "a" });
  await flushAll();
  expect(hooks.onConflict).toHaveBeenCalledWith("e1.conflict-x.md");
  expect(hooks.onStale).toHaveBeenCalledOnce();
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
