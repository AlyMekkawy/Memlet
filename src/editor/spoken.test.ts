import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import { StateEffect } from "@codemirror/state";
import { afterEach, expect, test, vi } from "vitest";
import { jumpTo } from "./find";
import { editorState, textOf } from "./markdown";
import { setNow, setSpoken, type Spoken, spoken } from "./spoken";

let view: EditorView;
const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;
afterEach(() => view?.destroy());

const TEXT = "[0:00:01] **Noor:** A dog barks.\n\n[0:00:02] **Me:** The dog.\n\n[0:00:09] **Noor:** A dog.\n";
const line = (row: number, part: Partial<Spoken> = {}): Spoken => ({ row, face: "cat.svg", over: "", hidden: false, offer: false, ...part });
const [play, put] = [vi.fn(), vi.fn()];

function open(lines: Spoken[]) {
  view = new EditorView({ state: editorState(TEXT, () => undefined), parent: document.body });
  view.dispatch({ effects: StateEffect.appendConfig.of(spoken({ onPlay: play, onPut: put })) });
  view.dispatch({ effects: setSpoken.of(lines) });
}
const rows = () => [...view.contentDOM.querySelectorAll(".cm-line")].map((each) => each.textContent);
const press = (el: Element | null) => el?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));

test("TRN-24 TRN-22 every speaker has an avatar and says who they talk over, and the text itself stays the same", () => {
  open([line(0), line(2, { face: "dog.svg", over: "over Noor" }), line(4)]);
  expect([...view.contentDOM.querySelectorAll("img.at-avatar")].map((img) => img.getAttribute("src"))).toEqual(["cat.svg", "dog.svg", "cat.svg"]);
  expect(rows()[2]).toBe("[0:00:02] Me over Noor: The dog.");
  expect(textOf(view.state)).toBe(TEXT);
  view.dispatch({ changes: { from: 0, insert: "New.\n" } });
  expect(rows()[3]).toBe("[0:00:02] Me over Noor: The dog.");
  undo(view);
  view.dispatch({ effects: setSpoken.of([]) });
  expect(view.contentDOM.querySelector("img.at-avatar")).toBeNull();
});

test("TRN-22 the line being said is marked", () => {
  open([line(0), line(2), line(4)]);
  view.dispatch({ effects: setNow.of([0, 2]) });
  expect([...view.contentDOM.querySelectorAll(".at-now")].map((each) => each.textContent?.slice(0, 9))).toEqual(["[0:00:01]", "[0:00:02]"]);
  view.dispatch({ effects: setNow.of([4, 99]) });
  expect(view.contentDOM.querySelectorAll(".at-now").length).toBe(1);
});

test("TRN-22 lines of hidden speakers are not shown, not found and can't be changed", () => {
  open([line(0, { hidden: true }), line(2), line(4, { hidden: true })]);
  expect(rows().filter(Boolean)).toEqual(["[0:00:02] Me: The dog."]);
  expect(view.state.readOnly).toBe(true);
  jumpTo(view, "dog", false);
  expect(view.dom.querySelector(".md-find [role=status]")?.textContent).toBe("1 of 1");
  view.dispatch({ effects: setSpoken.of([line(0), line(2), line(4)]) });
  expect(view.state.readOnly).toBe(false);
  expect(view.dom.querySelector(".md-find [role=status]")?.textContent).toBe("1 of 3");
  expect(textOf(view.state)).toBe(TEXT);
});

test("TRN-23 the time of a line plays it, and so does the button on the line the cursor is in", () => {
  open([line(0), line(2, { offer: true }), line(4)]);
  const time = view.contentDOM.querySelectorAll(".at-time")[2];
  expect(time.textContent).toBe("[0:00:09]");
  press(time);
  expect(play).toHaveBeenLastCalledWith(4);
  const button = view.contentDOM.querySelector<HTMLElement>("button.at-from-here");
  expect(button?.textContent).toBe("Play From Here");
  button?.click();
  expect(play).toHaveBeenLastCalledWith(2);
});
