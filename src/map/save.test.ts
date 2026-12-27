import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MapDocument } from "../api/bindings/MapDocument";
import { flushAll } from "../state/autosave";
import { mapOf, marker } from "./fixtures";
import { MapBuffer } from "./save";

vi.mock("../api/entries", () => ({ saveEntry: vi.fn() }));
vi.mock("../api/campaign", () => ({ messageOf: (e: { message: string }) => e.message }));

const [first, second] = [mapOf(), mapOf(marker("m", 1, 2))];
const write = vi.fn<(map: MapDocument) => Promise<void>>(async () => undefined);
const status = vi.fn<(text: string, failure: string) => void>();
let buffer: MapBuffer;

beforeEach(() => {
  vi.useFakeTimers();
  buffer = new MapBuffer(write, status);
  buffer.open();
});
afterEach(() => {
  buffer.close();
  vi.useRealTimers();
  vi.clearAllMocks();
});

test("MAP-11 a map saves itself 0.8 seconds after the last change and says when", async () => {
  buffer.edit(first);
  expect(status).toHaveBeenLastCalledWith("Saving…", "");
  await vi.advanceTimersByTimeAsync(700);
  buffer.edit(second);
  await vi.advanceTimersByTimeAsync(700);
  expect(write).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(100);
  expect(write).toHaveBeenCalledExactlyOnceWith(second);
  expect(status).toHaveBeenLastCalledWith(expect.stringMatching(/^Saved .*\d\d/), "");
});

test("MAP-11 leaving the app waits for an unsaved map", async () => {
  buffer.edit(first);
  await flushAll();
  expect(write).toHaveBeenCalledExactlyOnceWith(first);
});

test("MAP-11 a change made while saving is saved next, never at the same time", async () => {
  let finish = () => undefined as void;
  write.mockImplementationOnce(() => new Promise<void>((done) => (finish = done)));
  buffer.edit(first);
  const saving = buffer.flush();
  buffer.edit(second);
  await vi.advanceTimersByTimeAsync(800);
  expect(write).toHaveBeenCalledTimes(1);
  finish();
  await saving;
  expect(write.mock.calls.map(([map]) => map)).toEqual([first, second]);
});

test("MAP-11 a failed save is told, kept and tried again", async () => {
  write.mockRejectedValueOnce({ message: "The disk is full." });
  buffer.edit(first);
  await expect(flushAll()).rejects.toMatchObject({ message: "The disk is full." });
  expect(status).toHaveBeenLastCalledWith("Not saved", "The disk is full.");
  expect(buffer.state).toEqual({ text: "The disk is full.", failed: true });
  await flushAll();
  expect(write).toHaveBeenCalledTimes(2);
  expect(buffer.state.failed).toBe(false);
});
