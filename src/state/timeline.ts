import type { Span } from "../api/bindings/Span";
import { ME } from "./jobs";

export type Line = Span & { row: number; who: string; exact: boolean; over: string[] };
export type Times = [number, number];
export type Shown = (who: string) => boolean;
export type Heard = { lines: Line[]; shown: Shown | null; skip: boolean; whole: number };
export type Stretch = { from: number; to: number; mic: Times[]; others: Times[] };

const SPOKEN = /^\uFEFF?\[(\d+):(\d\d):(\d\d)\] \*\*(.+?):\*\*(.*)$/;
const LETTERS = 15;
const TOGETHER = 0.3;
const PAD = 0.15;

export function linesOf(text: string, spans: Span[]): Line[] {
  const known = new Map<number, Span[]>();
  for (const span of spans) {
    const second = Math.floor(span.start);
    known.set(second, [...(known.get(second) ?? []), span]);
  }
  const said = text.split("\n").flatMap((each, row) => {
    const found = SPOKEN.exec(each.trimEnd());
    if (!found) return [];
    const [, hours, minutes, seconds, who, words] = found;
    return [{ row, who, words: words.trim(), at: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) }];
  });
  const counts = new Map<number, number>();
  said.forEach(({ at }) => counts.set(at, (counts.get(at) ?? 0) + 1));
  const whole = new Set([...known].flatMap(([at, each]) => (each.length === counts.get(at) ? [at] : [])));
  const onMic = new Map<string, boolean>();
  const lines = said.map(({ row, who, words, at }): Line => {
    const span = whole.has(at) ? known.get(at)?.shift() : undefined;
    if (span) onMic.set(who, span.mic);
    const guess = { start: at, end: at + Math.max(1, Math.round(words.length / LETTERS)), mic: who === ME };
    return { row, who, exact: span !== undefined, over: [], ...(span ?? guess) };
  });
  said.forEach(({ at }, n) => {
    const line = lines[n];
    if (line.exact) return;
    line.mic = onMic.get(line.who) ?? line.mic;
    const rest = known.get(at) ?? [];
    const fits = rest.findIndex(({ mic }) => mic === line.mic);
    if (fits >= 0) Object.assign(line, rest.splice(fits, 1)[0], { exact: true });
  });
  let open: Line[] = [];
  for (const line of inOrder(lines)) {
    open = open.filter((each) => each.end > line.start + TOGETHER);
    if (!line.exact) continue;
    line.over = [...new Set(open.map((each) => each.who))].filter((who) => who !== line.who);
    open.push(line);
  }
  return lines;
}

const WORDS = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export function statsOf(text: string, spans: Span[]) {
  const lines = linesOf(text, spans);
  const rows = text.split("\n");
  const people = new Map<string, { who: string; words: number; seconds: number; lines: number; longest: number; over: number }>();
  for (const { row, who, start, end, over } of lines) {
    const now = people.get(who) ?? { who, words: 0, seconds: 0, lines: 0, longest: 0, over: 0 };
    const said = SPOKEN.exec(rows[row].trimEnd())?.[5] ?? "";
    people.set(who, {
      who,
      words: now.words + (said.match(WORDS)?.length ?? 0),
      seconds: now.seconds + end - start,
      lines: now.lines + 1,
      longest: Math.max(now.longest, end - start),
      over: now.over + (over.length > 0 ? 1 : 0),
    });
  }
  return { rough: spans.length === 0, speakers: [...people.values()].sort((a, b) => b.seconds - a.seconds) };
}

const inOrder = (lines: Line[]) => [...lines].sort((a, b) => a.start - b.start);

export function overlapsOf(lines: Line[]): Times[] {
  const found: Times[] = [];
  let open: Line[] = [];
  for (const line of inOrder(lines).filter((each) => each.exact)) {
    open = open.filter((each) => each.end > line.start);
    open.forEach((each) => each.who !== line.who && found.push([line.start, Math.min(each.end, line.end)]));
    open.push(line);
  }
  return found;
}

export const currentOf = (lines: Line[], at: number, shown: Shown) =>
  lines.flatMap(({ start, end, who }, n) => (start <= at && at < end && shown(who) ? [n] : []));

export function nearest(lines: Line[], at: number, shown: Shown) {
  let [now, last, first] = [-1, -1, -1];
  lines.forEach(({ start, end, who }, n) => {
    if (!shown(who)) return;
    if (first < 0 || start < lines[first].start) first = n;
    if (start > at) return;
    if (at < end && (now < 0 || start < lines[now].start)) now = n;
    if (last < 0 || start >= lines[last].start) last = n;
  });
  return now >= 0 ? now : last >= 0 ? last : first;
}

export function stretchOf({ lines, shown, skip, whole }: Heard, at: number, long: number): Stretch | null {
  if (at >= whole) return null;
  if (!shown) {
    const all: Times = [at, Math.min(at + long, whole)];
    return { from: all[0], to: all[1], mic: [all], others: [all] };
  }
  const wanted = inOrder(lines.filter(({ who, end }) => shown(who) && end + PAD > at));
  const times = ({ start, end }: Line): Times => [Math.max(0, start - PAD), Math.min(whole, end + PAD)];
  if (wanted.length === 0) return null;
  const from = skip ? Math.max(at, times(wanted[0])[0]) : at;
  let to = skip ? from : Math.min(at + long, whole);
  for (const line of wanted) {
    const [start, end] = times(line);
    if (skip && start <= to) to = Math.min(from + long, Math.max(to, end));
  }
  const of = (mic: boolean) => wanted.filter((line) => line.mic === mic).map(times).filter(([start]) => start < to);
  return { from, to, mic: of(true), others: of(false) };
}

const EYE = 0.3;
const CLEAR = 12;

export const eyeOf = (tall: number, covered: number) => Math.max(tall * EYE, covered + CLEAR);

export function windowAt(at: number, from: number, long: number, whole: number) {
  const [low, high] = [long * 0.06, long * 0.88];
  const next =
    at < from - low || at > from + long + low
      ? at - long * 0.35
      : at < from + low
        ? at - low
        : at > from + high
          ? at - high
          : from;
  return Math.max(0, Math.min(whole - long, next));
}
