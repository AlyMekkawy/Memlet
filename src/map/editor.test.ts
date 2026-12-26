import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { MapDocument } from "../api/bindings/MapDocument";
import { MapEditor } from "./editor";
import { line, mapOf, marker, region, square } from "./fixtures";
import type { Point } from "./geometry";

const saved = vi.fn<(map: MapDocument) => void>();
const at = (x: number, y: number, more = {}) => ({ at: [x, y] as Point, zoom: 1, ...more });
const start = (...elements: Parameters<typeof mapOf>) => new MapEditor(mapOf(...elements), saved);
const ids = (editor: MapEditor) => editor.state.map.elements.map((e) => e.id);
const last = (editor: MapEditor) => editor.state.map.elements[editor.state.map.elements.length - 1];

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => {
  vi.useRealTimers();
  saved.mockClear();
});

test("MAP-10 the pen makes a straight land region when its first point is clicked again", () => {
  const editor = start();
  editor.setTool("pen");
  for (const [x, y] of [[0, 0], [100, 0], [100, 100.26]]) editor.press(at(x, y));
  expect(saved).not.toHaveBeenCalled();
  editor.press(at(6, 6));
  expect(last(editor)).toMatchObject({
    kind: "region",
    terrain: "land",
    smooth: false,
    blend: true,
    name: "",
    points: [[0, 0], [100, 0], [100, 100.3]],
  });
  expect(editor.state.selected).toEqual([last(editor).id]);
  expect(editor.state.pen).toBeNull();
  expect(saved).toHaveBeenCalledExactlyOnceWith(editor.state.map);
});

test("MAP-10 the pen makes a road with Enter, takes points back, and refuses too few", () => {
  const editor = start();
  editor.setShape("line");
  editor.setTool("pen");
  editor.press(at(0, 0));
  editor.finishPen();
  expect(editor.state.toast?.text).toBe("Needs at least 2 points.");
  editor.press(at(50, 0));
  editor.press(at(90, 0));
  editor.unpen();
  editor.finishPen();
  expect(last(editor)).toMatchObject({ kind: "line", line: "road", smooth: false, points: [[0, 0], [50, 0]] });
  editor.press(at(300, 0));
  editor.unpen();
  expect(editor.state.pen).toBeNull();
});

test("MAP-10 a double-click finishes the pen without its extra point", () => {
  const editor = start();
  editor.setShape("line");
  editor.setTool("pen");
  editor.press(at(0, 0));
  editor.press(at(80, 0));
  editor.press(at(80, 0));
  editor.double(at(80, 0));
  expect(last(editor)).toMatchObject({ points: [[0, 0], [80, 0]] });
});

test("MAP-10 freehand smooths itself into a river or land and throws away a twitch", () => {
  const editor = start();
  editor.setTool("freehand");
  const stroke = (points: number[][]) => {
    editor.press(at(points[0][0], points[0][1]));
    for (const [x, y] of points.slice(1)) editor.hover(at(x, y));
    editor.release(at(0, 0));
  };
  stroke([[0, 0], [3, 0]]);
  expect(editor.state.toast?.text).toBe("Too short. Thrown away.");
  stroke([[0, 0], [50, 0]]);
  expect(editor.state.toast?.text).toBe("Needs at least 3 points for a region.");
  expect(ids(editor)).toEqual([]);
  stroke([[0, 0], [50, 0.5], [100, 0], [100, 100], [0, 100], [2, 5]]);
  expect(last(editor)).toMatchObject({ kind: "region", smooth: true, points: [[0, 0], [100, 0], [100, 100], [0, 100]] });
  editor.setShape("line");
  stroke([[300, 0], [400, 80], [500, 0]]);
  expect(last(editor)).toMatchObject({ kind: "line", line: "river", smooth: true });
});

test("MAP-10 a marker is placed where the user clicks and asks for its link", () => {
  const editor = start();
  editor.setTool("marker");
  editor.press(at(10.04, 20.06));
  expect(last(editor)).toMatchObject({ kind: "marker", icon: "landmark", x: 10, y: 20.1, image: null, link: null });
  expect(editor.state.linking).toBe(last(editor).id);
});

test("MAP-10 a new point snaps to a close one unless Alt is held", () => {
  const editor = start(region("a", square(0, 0, 100)));
  editor.setTool("pen");
  editor.press(at(105, 3));
  editor.press(at(205, 3));
  editor.press(at(105, 103, { alt: true }));
  expect(editor.state.pen).toEqual([[100, 0], [205, 3], [105, 103]]);
  editor.hover(at(4, 4, { zoom: 3 }));
  expect(editor.state.snap).toBeNull();
  editor.hover(at(2, 1, { zoom: 3 }));
  expect(editor.state.snap).toEqual([0, 0]);
});

test("MAP-11 dragging moves the selection as one step and saves once, when it is let go", () => {
  const editor = start(marker("m", 0, 0), region("r", square(0, 0, 100)));
  editor.press(at(0, 0, { id: "m" }));
  editor.release(at(0, 0));
  editor.press(at(50, 50, { id: "r", shift: true }));
  expect(editor.state.selected).toEqual(["m", "r"]);
  editor.hover(at(51, 51));
  expect(editor.state.map.elements[0]).toMatchObject({ x: 0 });
  editor.hover(at(60, 50));
  editor.hover(at(70, 55));
  expect(saved).not.toHaveBeenCalled();
  editor.release(at(70, 55));
  expect(saved).toHaveBeenCalledTimes(1);
  expect(editor.state.map.elements).toMatchObject([{ x: 20, y: 5 }, { points: square(20, 5, 100) }]);
  editor.undo();
  expect(editor.state.map.elements).toMatchObject([{ x: 0, y: 0 }, { points: square(0, 0, 100) }]);
  expect(editor.state.past).toHaveLength(0);
});

test("MAP-11 a corner can be dragged, added with a double-click and deleted down to the smallest shape", () => {
  const editor = start(region("r", square(0, 0, 100)));
  editor.press(at(50, 50, { id: "r" }));
  editor.release(at(50, 50));
  editor.press(at(100, 0, { corner: { id: "r", index: 1 } }));
  editor.hover(at(120, -10));
  editor.release(at(120, -10));
  expect(last(editor)).toMatchObject({ points: [[0, 0], [120, -10], [100, 100], [0, 100]] });
  editor.double(at(50, 103));
  expect(editor.state.corner).toEqual({ id: "r", index: 3 });
  expect(last(editor)).toMatchObject({ points: [[0, 0], [120, -10], [100, 100], [50, 100], [0, 100]] });
  editor.remove();
  editor.press(at(0, 0, { corner: { id: "r", index: 0 } }));
  editor.release(at(0, 0));
  editor.remove();
  expect(last(editor)).toMatchObject({ points: [[120, -10], [100, 100], [0, 100]] });
  editor.press(at(100, 100, { corner: { id: "r", index: 1 } }));
  editor.release(at(100, 100));
  editor.remove();
  expect(editor.state.toast?.text).toBe("A region needs at least 3 points. Delete the whole region instead.");
  editor.remove();
  expect(ids(editor)).toEqual([]);
});

test("MAP-11 a box selects what lies completely inside it", () => {
  const editor = start(region("r", square(0, 0, 100)), marker("m", 200, 20), marker("far", 900, 900));
  editor.press(at(-10, -10));
  editor.hover(at(250, 90));
  editor.release(at(250, 90));
  expect(editor.state.selected).toEqual(["m"]);
  editor.press(at(-10, -10, { shift: true }));
  editor.hover(at(110, 110));
  editor.release(at(110, 110, { shift: true }));
  expect(editor.state.selected).toEqual(["m", "r"]);
  editor.press(at(500, 500));
  editor.release(at(500, 500));
  expect(editor.state.selected).toEqual([]);
});

test("MAP-11 order changes one place at a time or all the way", () => {
  const editor = start(marker("a", 0, 0), marker("b", 0, 0), marker("c", 0, 0));
  editor.select(["a"]);
  editor.reorder(1);
  expect(ids(editor)).toEqual(["b", "a", "c"]);
  editor.reorder(1, true);
  expect(ids(editor)).toEqual(["b", "c", "a"]);
  editor.reorder(-1, true);
  expect(ids(editor)).toEqual(["a", "b", "c"]);
});

test("MAP-11 copies land beside the original or at the pointer, with new ids", () => {
  const editor = start(line("l", [[0, 0], [10, 0]]), marker("m", 5, 5));
  editor.paste();
  expect(editor.state.toast?.text).toBe("Nothing copied yet.");
  editor.select(["l"]);
  expect(editor.copy()).toBe(true);
  expect(editor.state.toast?.text).toBe("1 copied");
  editor.paste();
  editor.paste();
  expect(editor.state.map.elements.slice(2)).toMatchObject([{ points: [[30, 30], [40, 30]] }, { points: [[60, 60], [70, 60]] }]);
  editor.paste([100, 200]);
  expect(last(editor)).toMatchObject({ points: [[95, 200], [105, 200]] });
  expect(new Set(ids(editor)).size).toBe(5);
  expect(editor.state.selected).toEqual([last(editor).id]);
  editor.cut();
  expect(ids(editor)).toHaveLength(4);
});

test("MAP-11 typing or nudging is one undo step until the user pauses, and 200 steps are kept", () => {
  const editor = start(marker("m", 0, 0));
  editor.select(["m"]);
  editor.nudge(1, 0);
  vi.advanceTimersByTime(500);
  editor.nudge(1, 0);
  vi.advanceTimersByTime(800);
  editor.nudge(0, 10);
  expect(editor.state.past).toHaveLength(2);
  editor.undo();
  expect(last(editor)).toMatchObject({ x: 2, y: 0 });
  editor.redo();
  expect(last(editor)).toMatchObject({ x: 2, y: 10 });
  for (let i = 0; i < 250; i++) editor.update("m", { name: `n${i}` });
  expect(editor.state.past).toHaveLength(200);
  expect(editor.state.future).toHaveLength(0);
});

test("MAP-11 new ids are short, so every place gets its own scattered houses", () => {
  const editor = start();
  editor.setTool("marker");
  for (let i = 0; i < 50; i++) editor.addMarker([i, i]);
  expect(new Set(ids(editor)).size).toBe(50);
  for (const id of ids(editor)) expect(id).toMatch(/^e\d{1,6}$/);
});

test("MAP-11 Escape puts the pen down first and clears the selection next", () => {
  const editor = start(marker("m", 0, 0));
  editor.select(["m"]);
  editor.setTool("pen");
  editor.press(at(300, 300));
  editor.escape();
  expect(editor.state.pen).toBeNull();
  expect(editor.state.selected).toEqual(["m"]);
  editor.escape();
  editor.escape();
  expect(editor.state.selected).toEqual([]);
});

test("MAP-11 Escape leaves a tool before it clears the selection, and a placed marker puts its tool down", () => {
  const editor = start(marker("m", 0, 0));
  editor.select(["m"]);
  editor.setTool("freehand");
  editor.escape();
  expect(editor.state).toMatchObject({ tool: "select", selected: ["m"] });
  editor.setTool("marker");
  editor.press(at(300, 300));
  expect(editor.state.tool).toBe("select");
});
