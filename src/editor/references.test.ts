import { acceptCompletion, completionStatus, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import cases from "./links.cases.json";
import { editorState, textOf } from "./markdown";
import { findLinks, matcher, setEntities, type Target } from "./references";

let view: EditorView;

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

const entity = (name: string, key: string, deleted = false): EntitySummary => ({
  id: key,
  entryId: `p-${key}`,
  name,
  key,
  typeKey: "other",
  description: "",
  deleted,
});
const elara = entity("Elara Moon", "elara");

function open(text: string, entities: EntitySummary[] | null = [elara], onFollow: (target: Target, write: boolean) => void = () => undefined) {
  view = new EditorView({ state: editorState(text, () => undefined, { entities, onFollow, typeOf: () => "Place" }), parent: document.body });
  return view;
}

afterEach(() => view?.destroy());

const shown = () => view.contentDOM.querySelector(".cm-line")?.textContent;
const ref = (n = 0) => view.contentDOM.querySelectorAll<HTMLElement>(".at-ref")[n];
const press = (el: HTMLElement, ctrlKey: boolean) =>
  el.dispatchEvent(new MouseEvent("mousedown", { ctrlKey, bubbles: true, cancelable: true, button: 0 }));

test("REF-01 REF-07 links match the same way in the editor and in the core", () => {
  const match = matcher(cases.entities.map((e) => entity(e.name, e.key, e.deleted)));
  for (const { text, links } of cases.cases) {
    const found = findLinks(text).map(({ from, to }) => {
      const raw = text.slice(from, to);
      return [raw, match(raw).entity?.key ?? null];
    });
    expect(found, text).toEqual(links);
  }
});

test("REF-07 a known link shows the entity's name until the cursor touches it", () => {
  open("met [[ELARA]] today");
  expect(shown()).toBe("met Elara Moon today");
  expect(ref().className).toBe("at-ref");
  view.focus();
  view.dispatch({ selection: { anchor: 6 } });
  expect(shown()).toBe("met [[ELARA]] today");
  expect(textOf(view.state)).toBe("met [[ELARA]] today");
});

test("REF-07 unknown and shared names are marked and say what to do", () => {
  open("[[Old Tom]] [[Twin]] ![[map.png]]", [entity("Twin", "a"), entity("Twin", "b")]);
  expect(shown()).toBe("Old Tom Twin ![[map.png]]");
  expect(ref(0).className).toBe("at-ref at-ref-new");
  expect(ref(0).title).toBe("No entity has this name or key. Ctrl+click to create it.");
  expect(ref(1).className).toBe("at-ref at-ref-new");
  expect(ref(1).title).toBe("More than one entity has this name. Use a lookup key.");
});

test("REF-04 REF-07 links change when the entities do, and the cursor and undo stay", () => {
  open("[[Tom]] x", []);
  view.dispatch({ changes: { from: 9, insert: "y" }, selection: { anchor: 10 } });
  view.dispatch({ effects: setEntities.of([entity("Tom", "tom")]) });
  expect(ref().className).toBe("at-ref");
  expect(view.state.selection.main.head).toBe(10);
});

test("REF-07 REF-08 Ctrl+click follows a link, a plain click doesn't", () => {
  const follow = vi.fn();
  open("[[elara]] [[ Old Tom ]] [[Twin]]", [elara, entity("Twin", "a"), entity("Twin", "b")], follow);
  press(ref(0), false);
  expect(follow).not.toHaveBeenCalled();
  press(ref(0), true);
  expect(follow).toHaveBeenLastCalledWith({ entryId: "p-elara" }, false);
  press(ref(1), true);
  expect(follow).toHaveBeenLastCalledWith({ create: "Old Tom" }, false);
  press(ref(2), true);
  expect(follow).toHaveBeenCalledTimes(2);
});

async function suggest(text: string, entities: EntitySummary[], follow?: (target: Target, write: boolean) => void) {
  const at = text.indexOf("|");
  open(text.replace("|", ""), entities, follow);
  view.focus();
  view.dispatch({ selection: { anchor: at } });
  startCompletion(view);
  await vi.waitFor(() => expect(completionStatus(view.state)).not.toBe("pending"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  return currentCompletions(view.state).map((c) => `${c.label} ${c.detail ?? ""}`);
}

test("REF-06 [[ suggests by name or key, best first, without deleted ones", async () => {
  const all = [entity("Queen Moon", "queen"), entity("Moon Gate", "gate"), elara, entity("Tom", "moonless")];
  expect(await suggest("see [[moo|", [...all, entity("Moon", "gone", true)])).toEqual([
    "Moon Gate Place · gate",
    "Tom Place · moonless",
    "Elara Moon Place · elara",
    "Queen Moon Place · queen",
    "Create “moo” ",
  ]);
  view.destroy();
  const many = Array.from({ length: 20 }, (_, n) => entity(`E${n}`, `e${n}`));
  expect(await suggest("[[|]]", many)).toHaveLength(8);
  view.destroy();
  expect(await suggest("[[zzz|", all)).toEqual(["Create “zzz” "]);
  view.destroy();
  expect(await suggest("[[ TOM|", [entity("Tom", "tom")])).toEqual(["Tom Place"]);
  view.destroy();
  expect(await suggest("[[twin|", [entity("Twin", "a"), entity("Twin", "b")])).toHaveLength(2);
  view.destroy();
  expect(await suggest("[[ |", [])).toEqual([]);
  view.destroy();
  expect(await suggest("![[moo|", all)).toEqual([]);
  view.destroy();
  expect(await suggest("moo|", all)).toEqual([]);
});

test("REF-06 picking a suggestion writes the lookup key and closes the link once", async () => {
  for (const [before, after] of [
    ["[[El|", "[[elara]]|"],
    ["[[El|]] x", "[[elara]]| x"],
    ["[[Ela|ra Moon]] x", "[[elara]]| x"],
    ["[[El| and [[tom]]", "[[elara]]| and [[tom]]"],
    ["[[El| left", "[[elara]]| left"],
  ]) {
    await suggest(before, [elara]);
    expect(acceptCompletion(view)).toBe(true);
    const { head } = view.state.selection.main;
    const text = textOf(view.state);
    expect(`${text.slice(0, head)}|${text.slice(head)}`).toBe(after);
    view.destroy();
  }
});

test("REF-07 Ctrl+Enter follows the link at the cursor, and is an ordinary key elsewhere", () => {
  const follow = vi.fn();
  const enter = () =>
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  open("[[elara]] or [[Old Tom]] [[Twin]]", [elara, entity("Twin", "a"), entity("Twin", "b")], follow);
  for (const at of [0, 4, 9]) {
    view.dispatch({ selection: { anchor: at } });
    enter();
  }
  expect(follow.mock.calls).toEqual(Array(3).fill([{ entryId: "p-elara" }, true]));
  view.dispatch({ selection: { anchor: 16 } });
  enter();
  expect(follow).toHaveBeenLastCalledWith({ create: "Old Tom" }, true);
  view.dispatch({ selection: { anchor: 30 } });
  enter();
  expect(follow).toHaveBeenCalledTimes(4);
  expect(view.state.doc.lines).toBe(1);
  view.dispatch({ selection: { anchor: 11 } });
  enter();
  expect(view.state.doc.lines).toBe(2);
});

test("REF-07 Ctrl+Enter on a link never adds a line, even before the entities are known", () => {
  const follow = vi.fn();
  open("[[elara]]", null, follow);
  view.dispatch({ selection: { anchor: 4 } });
  view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true, cancelable: true }));
  expect(textOf(view.state)).toBe("[[elara]]");
  expect(follow).not.toHaveBeenCalled();
});

test("REF-08 picking Create finishes the link and creates the entity", async () => {
  const follow = vi.fn();
  await suggest("met [[Old Tom|]] here", [elara], follow);
  expect(acceptCompletion(view)).toBe(true);
  expect(textOf(view.state)).toBe("met [[Old Tom]] here");
  expect(view.state.selection.main.head).toBe(15);
  expect(follow).toHaveBeenCalledExactlyOnceWith({ create: "Old Tom" }, true);
});

test("REF-06 Enter inside a link jumps past it instead of breaking it", () => {
  const enter = () =>
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  open("[[Old Tom]] x");
  for (const at of [2, 5, 9]) {
    view.dispatch({ selection: { anchor: at } });
    enter();
    expect(textOf(view.state)).toBe("[[Old Tom]] x");
    expect(view.state.selection.main.head).toBe(11);
  }
  enter();
  expect(view.state.doc.lines).toBe(2);
});

test("REF-07 REF-08 with the cursor in a link a line under it says how to open it", () => {
  open("a [[elara]] [[Bob]] [[Twin]]", [elara, entity("Twin", "a"), entity("Twin", "b")]);
  const hint = () => document.querySelector(".md-hint")?.textContent;
  view.focus();
  expect(hint()).toBeUndefined();
  view.dispatch({ selection: { anchor: 6 } });
  expect(hint()).toBe("Ctrl+click or Ctrl+Enter opens Elara Moon.");
  view.dispatch({ selection: { anchor: 15 } });
  expect(hint()).toBe("Ctrl+click or Ctrl+Enter creates “Bob” and opens its page.");
  view.dispatch({ selection: { anchor: 24 } });
  expect(hint()).toBe("More than one entity has this name. Use a lookup key.");
  view.dispatch({ selection: { anchor: 0 } });
  expect(hint()).toBeUndefined();
});
