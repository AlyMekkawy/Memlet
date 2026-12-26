import type { Stretch } from "./timeline";

export type Sound = { at: () => number; stop: () => void };

const RATE = 16_000;
const HEADER = 44;
const AHEAD = 12;
const FIRST = 4;
const LONG = 10;
const SOON = 0.05;
const SHORT = 0.5;

let sounding: (() => void) | null = null;

export function play(
  from: number,
  next: (at: number, long: number) => Stretch | null,
  load: (stretch: Stretch) => Promise<ArrayBuffer>,
  ended: (problem?: unknown) => void,
): Sound {
  sounding?.();
  const out = new AudioContext({ sampleRate: RATE });
  let queue: { from: number; begins: number; ends: number }[] = [];
  let [ahead, free, waiting, place] = [from, 0, 0, from];
  let [last, busy, over] = [false, false, false];

  function at() {
    if (over) return place;
    const now = out.currentTime;
    const begun = queue.filter(({ begins }) => begins <= now);
    const playing = begun[begun.length - 1];
    if (playing) {
      place = playing.from + Math.min(now, playing.ends) - playing.begins;
      queue = queue.slice(begun.length - 1);
    }
    return place;
  }

  function stop() {
    if (over) return;
    at();
    over = true;
    if (sounding === quit) sounding = null;
    void out.close();
  }

  function quit(problem?: unknown) {
    if (over) return;
    stop();
    ended(problem);
  }

  async function fill() {
    if (busy || over) return;
    busy = true;
    try {
      while (!over && !last && free - out.currentTime < AHEAD) {
        const wanted = next(ahead, waiting === 0 ? FIRST : LONG);
        const bytes = wanted && (await load(wanted));
        if (!bytes || bytes.byteLength <= HEADER) {
          last = true;
          break;
        }
        const buffer = await out.decodeAudioData(bytes);
        if (over) return;
        const source = out.createBufferSource();
        source.buffer = buffer;
        source.connect(out.destination);
        source.onended = () => {
          waiting -= 1;
          void fill();
        };
        const begins = Math.max(free, out.currentTime + SOON);
        free = begins + buffer.duration;
        source.start(begins);
        queue.push({ from: wanted.from, begins, ends: free });
        waiting += 1;
        ahead = wanted.to;
        last = buffer.duration < wanted.to - wanted.from - SHORT;
      }
    } catch (e) {
      quit(e);
    }
    busy = false;
    if (last && waiting === 0) quit();
  }

  sounding = quit;
  void fill();
  return { at, stop };
}
