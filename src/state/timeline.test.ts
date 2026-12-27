import { expect, test } from "vitest";
import type { Span } from "../api/bindings/Span";
import { currentOf, eyeOf, linesOf, nearest, overlapsOf, statsOf, stretchOf, windowAt } from "./timeline";

const span = (start: number, end: number, mic = false): Span => ({ start, end, mic });
const TEXT = [
  "\uFEFF[0:00:31] **Noor:** There is a man by the crates.",
  "",
  "[0:00:35] **Dana:** Oh, I hate him already.",
  "",
  "[0:00:37] **Me:** Is that him?",
  "A line somebody added.",
  "",
  "[1:00:41] **Noor:** You think so.",
  "",
].join("\n");
const SPANS = [span(31.5, 39.5), span(35.2, 38.2), span(37.1, 40.6, true), span(3641, 3646)];

test("TRN-22 every spoken line gets its row, its exact times and who it talks over", () => {
  expect(linesOf(TEXT, SPANS)).toEqual([
    { row: 0, who: "Noor", start: 31.5, end: 39.5, mic: false, exact: true, over: [] },
    { row: 2, who: "Dana", start: 35.2, end: 38.2, mic: false, exact: true, over: ["Noor"] },
    { row: 4, who: "Me", start: 37.1, end: 40.6, mic: true, exact: true, over: ["Noor", "Dana"] },
    { row: 7, who: "Noor", start: 3641, end: 3646, mic: false, exact: true, over: [] },
  ]);
  expect(overlapsOf(linesOf(TEXT, SPANS)).map((times) => times.map((at) => Number(at.toFixed(1))))).toEqual([
    [35.2, 38.2],
    [37.1, 39.5],
    [37.1, 38.2],
  ]);
});

test("TRN-22 without exact times the ends are guessed and nobody is said to talk over anybody", () => {
  const lines = linesOf(TEXT.split("\n").join("\r\n"), []);
  expect(lines.map(({ start, end, exact, over }) => [start, end, exact, over])).toEqual([
    [31, 33, false, []],
    [35, 37, false, []],
    [37, 38, false, []],
    [3641, 3642, false, []],
  ]);
  expect(lines[2].mic).toBe(true);
  expect(overlapsOf(lines)).toEqual([]);
});

test("TRN-22 an edited transcript keeps the exact times of the lines that are left", () => {
  const cut = TEXT.replace("[0:00:35] **Dana:** Oh, I hate him already.\n\n", "").replace("crates", "boats");
  expect(linesOf(cut, SPANS).map(({ row, end }) => [row, end])).toEqual([[0, 39.5], [2, 40.6], [5, 3646]]);
});

test("TRN-22 the lines being said now, and the line nearest to a time, count only the people shown", () => {
  const lines = linesOf(TEXT, SPANS);
  const all = () => true;
  const dana = (who: string) => who === "Dana";
  expect(currentOf(lines, 37.5, all)).toEqual([0, 1, 2]);
  expect(currentOf(lines, 37.5, dana)).toEqual([1]);
  expect(currentOf(lines, 100, all)).toEqual([]);
  expect([0, 37.5, 100, 9000].map((at) => nearest(lines, at, all))).toEqual([0, 0, 2, 3]);
  expect([0, 37.5, 100, 9000].map((at) => nearest(lines, at, dana))).toEqual([1, 1, 1, 1]);
  expect(nearest([], 5, all)).toBe(-1);
});

test("TRN-23 everyone together is the whole recording, piece by piece", () => {
  const all = { lines: linesOf(TEXT, SPANS), shown: null, skip: true, whole: 3650 };
  expect(stretchOf(all, 0, 10)).toEqual({ from: 0, to: 10, mic: [[0, 10]], others: [[0, 10]] });
  expect(stretchOf(all, 3645, 10)).toEqual({ from: 3645, to: 3650, mic: [[3645, 3650]], others: [[3645, 3650]] });
  expect(stretchOf(all, 3650, 10)).toBeNull();
});

test("TRN-23 only the shown people are heard, and the time in between is skipped or silent", () => {
  const lines = linesOf(TEXT, SPANS);
  const some = (names: string[], skip: boolean) => ({ lines, shown: (who: string) => names.includes(who), skip, whole: 3650 });
  const rounded = (at: number, names: string[], skip = true) =>
    JSON.parse(JSON.stringify(stretchOf(some(names, skip), at, 10), (_, v) => (typeof v === "number" ? Number(v.toFixed(2)) : v)));
  expect(rounded(0, ["Dana"])).toEqual({ from: 35.05, to: 38.35, mic: [], others: [[35.05, 38.35]] });
  expect(rounded(36, ["Dana"])).toEqual({ from: 36, to: 38.35, mic: [], others: [[35.05, 38.35]] });
  expect(rounded(0, ["Dana", "Me"])).toEqual({ from: 35.05, to: 40.75, mic: [[36.95, 40.75]], others: [[35.05, 38.35]] });
  expect(rounded(41, ["Dana"])).toBeNull();
  expect(rounded(30, ["Dana"], false)).toEqual({ from: 30, to: 40, mic: [], others: [[35.05, 38.35]] });
  expect(rounded(0, ["Noor"])).toEqual({ from: 31.35, to: 39.65, mic: [], others: [[31.35, 39.65]] });
  expect(rounded(39.7, ["Noor"]).from).toBe(3640.85);
});

test("TRN-22 the zoomed part moves on near its edges and jumps when the time is far away", () => {
  expect(windowAt(30, 20, 60, 600)).toBe(20);
  expect(windowAt(76, 20, 60, 600)).toBeCloseTo(76 - 60 * 0.88);
  expect(windowAt(21, 20, 60, 600)).toBeCloseTo(21 - 60 * 0.06);
  expect(windowAt(300, 20, 60, 600)).toBeCloseTo(300 - 60 * 0.35);
  expect(windowAt(599, 20, 60, 600)).toBe(540);
  expect(windowAt(5, 20, 60, 30)).toBe(0);
});

test("TRN-22 the line that plays stops below the controls, however little room there is", () => {
  expect(eyeOf(800, 100)).toBe(240);
  expect(eyeOf(500, 170)).toBe(182);
});

test("TRN-23 deleting one of two lines from the same second leaves the other its own track", () => {
  const spans = [span(1, 4, true), span(5, 8), span(49, 51), span(49.4, 52, true)];
  const before = "[0:00:01] **Aly:** Hi.\n\n[0:00:05] **Noor:** Hi.\n";
  const of = (text: string) => linesOf(before + text, spans).slice(2).map(({ who, start, mic }) => [who, start, mic]);
  expect(of("[0:00:49] **Aly:** Yes.")).toEqual([["Aly", 49.4, true]]);
  expect(of("[0:00:49] **Noor:** No.")).toEqual([["Noor", 49, false]]);
  expect(of("[0:00:49] **Noor:** No.\n[0:00:49] **Aly:** Yes.")).toEqual([
    ["Noor", 49, false],
    ["Aly", 49.4, true],
  ]);
});

test("TRN-26 words, speaking time and talking over others are counted for each speaker", () => {
  const all = statsOf(TEXT, SPANS);
  expect(all.rough).toBe(false);
  expect(all.speakers).toEqual([
    { who: "Noor", words: 10, seconds: 13, lines: 2, longest: 8, over: 0 },
    { who: "Me", words: 3, seconds: 3.5, lines: 1, longest: 3.5, over: 1 },
    { who: "Dana", words: 5, seconds: 3, lines: 1, longest: 3, over: 1 },
  ]);
  const odd = statsOf("[0:00:01] **Zoë:** It's a well-known café - 12 of them…\n[0:00:09] **Zoë:** …\n", []);
  expect(odd.rough).toBe(true);
  expect(odd.speakers.map(({ words, lines }) => [words, lines])).toEqual([[7, 2]]);
  expect(statsOf("", []).speakers).toEqual([]);
});
