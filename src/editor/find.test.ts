import { foldedRanges, foldEffect } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, test } from "vitest";
import { jumpTo, matchesOf, openFind } from "./find";
import { editorState, textOf } from "./markdown";

let view: EditorView;

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

const TEXT = "The dragon slept.\n\n# Harbor\n\nA Dragon and a snapdragon met [[elara]].";
const elara = { id: "e", entryId: "p", name: "Elara Moon", key: "elara", typeKey: "other", description: "", deleted: false };

beforeEach(() => {
  view = new EditorView({
    state: editorState(TEXT, () => undefined, { entities: [elara], onFollow: () => undefined }),
    parent: document.body,
  });
});
afterEach(() => view.destroy());

const field = () => document.querySelector<HTMLInputElement>(".md-find input");
const count = () => document.querySelector(".md-find [role=status]")?.textContent;
const marks = () => [...view.contentDOM.querySelectorAll(".at-mark")].map((m) => m.textContent);
const now = () => view.contentDOM.querySelector(".at-mark-now")?.textContent;
const key = (on: Element | null, name: string, shiftKey = false) =>
  on?.dispatchEvent(new KeyboardEvent("keydown", { key: name, shiftKey, bubbles: true, cancelable: true }));
const ask = (words: string) => {
  const input = field() as HTMLInputElement;
  input.value = words;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

test("SRCH-04 matches ignore case and accents and point at the real text", () => {
  const found = (text: string, query: string, starts = false) =>
    matchesOf(text, query, starts).map(({ from, to }) => text.slice(from, to));
  expect(found("Café, CAFE, cafe\u0301!", "café")).toEqual(["Café", "CAFE", "cafe\u0301"]);
  expect(found("dragon snapdragon", "dragon")).toEqual(["dragon", "dragon"]);
  expect(found("dragonfly snapdragon Fire", "dragon fire", true)).toEqual(["dragon", "Fire"]);
  expect(found("İzmir 🐉 dragon", "dragon")).toEqual(["dragon"]);
  expect(found("aaa", "aa")).toEqual(["aa"]);
  expect(found("anything", "  ")).toEqual([]);
});

test("EDIT-01 the find field marks every match and steps through them, round and round", () => {
  openFind(view);
  expect(document.activeElement).toBe(field());
  ask("dragon");
  expect(marks()).toEqual(["dragon", "Dragon", "dragon"]);
  expect([count(), now()]).toEqual(["1 of 3", "dragon"]);
  key(field(), "Enter");
  expect([count(), now()]).toEqual(["2 of 3", "Dragon"]);
  key(field(), "Enter", true);
  key(field(), "Enter", true);
  expect(count()).toBe("3 of 3");
  ask("zzz");
  expect(count()).toBe("Not found");
  expect(textOf(view.state)).toBe(TEXT);
});

test("EDIT-01 Escape closes the find field and leaves the cursor after the match, with nothing selected", () => {
  openFind(view);
  ask("slept");
  key(field(), "Escape");
  expect(field()).toBeNull();
  expect(marks()).toEqual([]);
  expect(document.activeElement).toBe(view.contentDOM);
  const { empty, head } = view.state.selection.main;
  expect([empty, head]).toEqual([true, TEXT.indexOf("slept") + 5]);
});

test("EDIT-01 matches follow the text, a folded section opens, and a link is marked whole", () => {
  view.dispatch({ effects: foldEffect.of({ from: 27, to: TEXT.length }) });
  openFind(view);
  ask("snap");
  expect(foldedRanges(view.state).size).toBe(0);
  ask("elar");
  expect(marks()).toEqual(["Elara Moon"]);
  view.dispatch({ changes: { from: 0, insert: "elar " } });
  expect(count()).toBe("1 of 2");
});

test("EDIT-01 the find field starts with the selected words", () => {
  view.dispatch({ selection: { anchor: 4, head: 10 } });
  openFind(view);
  expect(field()?.value).toBe("dragon");
  expect(count()).toBe("1 of 3");
});

test("SRCH-04 a search result jumps to its first word, and to nothing when the text doesn't have it", () => {
  expect(jumpTo(view, "met drag")).toBe(true);
  expect(marks()).toEqual(["drag", "Drag", "met"]);
  expect(view.state.selection.main.head).toBe(8);
  expect(field()?.value).toBe("met drag");
  key(view.contentDOM, "Escape");
  expect(field()).toBeNull();
  expect(jumpTo(view, "wizard")).toBe(false);
  expect(field()).toBeNull();
});
