import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { play } from "./player";
import type { Stretch } from "./timeline";

type Source = { buffer: { duration: number }; at: number; onended: () => void };
let sources: Source[];
const clock = { currentTime: 0 };
const closed = vi.fn(async () => undefined);

beforeEach(() => {
  sources = [];
  clock.currentTime = 0;
  closed.mockClear();
  vi.stubGlobal(
    "AudioContext",
    class {
      get currentTime() {
        return clock.currentTime;
      }
      destination = {};
      close = closed;
      decodeAudioData = async (bytes: ArrayBuffer) => ({ duration: (bytes.byteLength - 44) / 10 });
      createBufferSource = () => {
        const source = { connect: vi.fn(), start: (at: number) => void (source.at = at), at: 0 } as unknown as Source;
        sources.push(source);
        return source;
      };
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((done) => setTimeout(done, 5));
const all = (at: number, long: number): Stretch | null => (at < 40 ? { from: at, to: Math.min(40, at + long), mic: [], others: [] } : null);
const load = vi.fn(async ({ from, to }: Stretch) => new ArrayBuffer(44 + Math.round((to - from) * 10)));

test("TRN-23 pieces are asked for a little ahead and follow each other without a gap", async () => {
  const ended = vi.fn();
  const sound = play(2, all, load, ended);
  await settle();
  expect(sources.length).toBeLessThan(4);
  sources.slice(1).forEach((source, n) => expect(source.at).toBeCloseTo(sources[n].at + sources[n].buffer.duration));
  clock.currentTime = sources[0].at + 3;
  expect(sound.at()).toBeCloseTo(5);
  while (sources.some((source) => source.onended)) {
    const [next] = sources.filter((source) => source.onended);
    clock.currentTime = next.at + next.buffer.duration;
    const done = next.onended;
    next.onended = undefined as unknown as () => void;
    done();
    await settle();
  }
  expect(load.mock.lastCall?.[0].to).toBe(40);
  expect(ended).toHaveBeenCalledExactlyOnceWith(undefined);
  expect(sound.at()).toBeCloseTo(40);
  expect(closed).toHaveBeenCalledOnce();
});

test("TRN-23 the time jumps over what is skipped", async () => {
  const parts: Stretch[] = [
    { from: 10, to: 12, mic: [], others: [] },
    { from: 90, to: 95, mic: [], others: [] },
  ];
  const sound = play(3, (at) => parts.find((part) => part.to > at) ?? null, load, vi.fn());
  expect(sound.at()).toBe(3);
  await settle();
  clock.currentTime = sources[0].at + 1;
  expect(sound.at()).toBeCloseTo(11);
  clock.currentTime = sources[1].at + 1;
  expect(sound.at()).toBeCloseTo(91);
});

test("TRN-23 a problem ends the sound and is told, and only one thing plays at a time", async () => {
  const [first, second] = [vi.fn(), vi.fn()];
  play(0, all, load, first);
  play(0, all, async () => Promise.reject({ message: "It is gone." }), second);
  expect(first).toHaveBeenCalledExactlyOnceWith(undefined);
  await settle();
  expect(second).toHaveBeenCalledExactlyOnceWith({ message: "It is gone." });
});

test("TRN-23 a recording that is shorter than its transcript ends where the sound ends", async () => {
  const ended = vi.fn();
  play(0, all, async () => new ArrayBuffer(44), ended);
  await settle();
  expect(ended).toHaveBeenCalledOnce();
});
