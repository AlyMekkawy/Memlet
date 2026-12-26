import type { MapDocument } from "../api/bindings/MapDocument";
import type { MapElement } from "../api/bindings/MapElement";
import type { Background } from "../api/bindings/Background";
import type { LineKind } from "../api/bindings/LineKind";
import type { Terrain } from "../api/bindings/Terrain";
import { boxOf, distance, nearestOn, type Point, simplified } from "./geometry";

export type Tool = "select" | "pen" | "freehand" | "marker";
export type Shape = "region" | "line";
export type Corner = { id: string; index: number };
export type Pointer = { at: Point; zoom: number; id?: string; corner?: Corner; shift?: boolean; alt?: boolean };
type Changes<T> = T extends MapElement ? Partial<Omit<T, "kind" | "id">> : never;
type Drag = { corner: Corner | null; last: Point; moved: boolean };

export type EditorState = {
  map: MapDocument;
  past: MapDocument[];
  future: MapDocument[];
  tool: Tool;
  shape: Shape;
  terrain: Terrain;
  line: LineKind | null;
  selected: string[];
  corner: Corner | null;
  pen: Point[] | null;
  stroke: Point[] | null;
  box: { from: Point; to: Point } | null;
  cursor: Point | null;
  snap: Point | null;
  copied: MapElement[];
  linking: string | null;
  toast: { text: string; gone?: MapElement[]; undo?: boolean } | null;
};

const STEPS = 200;
const PAUSE = 700;
const SNAP = 8;
const CLOSE = 10;
const ENDS_MEET = 30;
const BESIDE = 30;

const round = (n: number) => Number(n.toFixed(1));
const rounded = ([x, y]: Point): Point => [round(x), round(y)];
const fewest = (kind: Shape) => (kind === "region" ? 3 : 2);
export const canBlend = (e: MapElement) => e.kind === "region" && e.terrain !== "water" && e.terrain !== "none";
export const lineOf = ({ line, tool }: Pick<EditorState, "line" | "tool">): LineKind => line ?? (tool === "freehand" ? "river" : "road");
export const pointsOf = (e: MapElement): Point[] => (e.kind === "marker" ? [[e.x, e.y]] : e.points);

function moved(e: MapElement, dx: number, dy: number): MapElement {
  if (e.kind === "marker") return { ...e, x: round(e.x + dx), y: round(e.y + dy) };
  return { ...e, points: e.points.map(([x, y]) => rounded([x + dx, y + dy])) };
}

function newId(taken: MapElement[]) {
  for (;;) {
    const id = `e${Math.floor(Math.random() * 1e6)}`;
    if (!taken.some((e) => e.id === id)) return id;
  }
}

export class MapEditor {
  state: EditorState;
  private watching = new Set<() => void>();
  private drag: Drag | null = null;
  private pasted = 0;
  private step = { key: "", at: 0 };

  constructor(
    map: MapDocument,
    private readonly onEdit: (map: MapDocument) => void,
    history?: Pick<EditorState, "past" | "future">,
  ) {
    this.state = {
      map,
      past: history?.past ?? [],
      future: history?.future ?? [],
      tool: "select",
      shape: "region",
      terrain: "land",
      line: null,
      selected: [],
      corner: null,
      pen: null,
      stroke: null,
      box: null,
      cursor: null,
      snap: null,
      copied: [],
      linking: null,
      toast: null,
    };
  }

  watch = (run: () => void) => {
    this.watching.add(run);
    return () => void this.watching.delete(run);
  };
  read = () => this.state;

  private set(part: Partial<EditorState>) {
    this.state = { ...this.state, ...part };
    this.watching.forEach((run) => run());
  }

  say(text: string, undo = false) {
    this.set({ toast: { text, undo } });
  }
  quiet = () => this.set({ toast: null });

  private remember(key = "") {
    const now = Date.now();
    const same = key !== "" && key === this.step.key && now - this.step.at < PAUSE;
    this.step = { key, at: now };
    if (!same) this.set({ past: [...this.state.past, this.state.map].slice(-STEPS), future: [], toast: null });
  }

  private change(map: MapDocument, part: Partial<EditorState> = {}, key?: string) {
    this.remember(key);
    this.set({ ...part, map });
    this.onEdit(map);
  }

  private get elements() {
    return this.state.map.elements;
  }
  private with = (elements: MapElement[]): MapDocument => ({ ...this.state.map, elements });
  find = (id: string) => this.elements.find((e) => e.id === id);

  private add(element: MapElement, part: Partial<EditorState> = {}) {
    this.change(this.with([...this.elements, element]), { ...part, selected: [element.id], corner: null });
  }

  addAll(added: MapElement[]) {
    const elements = [...this.elements];
    for (const e of added) elements.push({ ...e, id: newId(elements) });
    this.change(this.with(elements), { selected: [], corner: null });
  }

  update(id: string, changes: Changes<MapElement>, key?: string) {
    const changed = (e: MapElement) => (e.id === id ? ({ ...e, ...changes } as MapElement) : e);
    this.change(this.with(this.elements.map(changed)), {}, key && `${key} ${id}`);
  }

  setBackground(changes: Partial<Background>, key?: string) {
    const { map } = this.state;
    this.change({ ...map, background: { ...map.background, ...changes } }, {}, key);
  }

  replace(map: MapDocument) {
    this.change(map, { selected: [], corner: null });
  }

  private travel(from: "past" | "future", to: "past" | "future") {
    const map = this.state[from][this.state[from].length - 1];
    if (!map) return;
    this.step = { key: "", at: 0 };
    this.set({
      map,
      [from]: this.state[from].slice(0, -1),
      [to]: [...this.state[to], this.state.map],
      selected: this.state.selected.filter((id) => map.elements.some((e) => e.id === id)),
      corner: null,
      toast: null,
    });
    this.onEdit(map);
  }
  undo = () => this.travel("past", "future");
  redo = () => this.travel("future", "past");

  setTool(tool: Tool) {
    this.set({ tool, pen: tool === "pen" ? this.state.pen : null, stroke: null, snap: null });
  }
  setShape(shape: Shape) {
    this.set({ shape, pen: null });
  }
  draws(kind: Partial<Pick<EditorState, "terrain" | "line">>) {
    this.set(kind);
  }
  select(selected: string[]) {
    this.set({ selected, corner: null });
  }
  toggle(id: string) {
    const { selected } = this.state;
    this.select(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]);
  }
  selectAll = () => this.select(this.elements.map((e) => e.id));
  link(id: string | null) {
    this.set({ linking: id });
  }

  escape() {
    if (this.state.pen) this.set({ pen: null, snap: null });
    else if (this.state.tool !== "select") this.setTool("select");
    else this.select([]);
  }

  private snapped(at: Point, { zoom, alt }: Pointer, except?: Corner | null) {
    let best: Point | null = null;
    if (!alt) {
      let near = SNAP / zoom;
      for (const e of this.elements) {
        if (e.kind === "marker") continue;
        e.points.forEach((p, index) => {
          if (except?.id === e.id && except.index === index) return;
          const away = distance(at, p);
          if (away < near) [near, best] = [away, p];
        });
      }
    }
    return { snap: best, point: best ?? at };
  }

  addMarker(at: Point) {
    const [x, y] = rounded(at);
    const id = newId(this.elements);
    this.add({ kind: "marker", id, name: "", icon: "landmark", x, y, image: null, link: null }, { linking: id, tool: "select" });
  }

  private addShape(points: Point[], smooth: boolean) {
    const { shape, terrain } = this.state;
    const line = lineOf(this.state);
    const base = { id: newId(this.elements), name: "", smooth, link: null, points: points.map(rounded) };
    const done = { pen: null, snap: null };
    if (shape === "line") this.add({ kind: "line", line, ...base }, done);
    else this.add({ kind: "region", terrain, blend: true, ...base }, done);
  }

  press(p: Pointer) {
    const { tool, shape, pen, selected } = this.state;
    if (tool === "marker") return this.addMarker(p.at);
    if (tool === "freehand") return this.set({ stroke: [p.at] });
    if (tool === "pen") {
      const { point } = this.snapped(p.at, p);
      const points = pen ?? [];
      if (shape === "region" && points.length >= 3 && distance(point, points[0]) < CLOSE / p.zoom) return this.finishPen();
      return this.set({ pen: [...points, point], snap: null });
    }
    if (p.corner) {
      this.drag = { corner: p.corner, last: p.at, moved: false };
      return this.set({ corner: p.corner });
    }
    if (p.id === undefined) return this.set({ box: { from: p.at, to: p.at }, ...(!p.shift && { selected: [], corner: null }) });
    this.drag = { corner: null, last: p.at, moved: false };
    if (p.shift) this.toggle(p.id);
    else this.select(selected.includes(p.id) ? selected : [p.id]);
  }

  hover(p: Pointer) {
    const { tool, pen, box, stroke, selected } = this.state;
    const drag = this.drag;
    if (drag) {
      const [dx, dy] = [p.at[0] - drag.last[0], p.at[1] - drag.last[1]];
      if (!drag.moved) {
        if (!drag.corner && Math.hypot(dx, dy) * p.zoom < 3) return;
        this.remember();
        drag.moved = true;
      }
      drag.last = p.at;
      if (!drag.corner)
        return this.set({ map: this.with(this.elements.map((e) => (selected.includes(e.id) ? moved(e, dx, dy) : e))) });
      const { id, index } = drag.corner;
      const { point, snap } = this.snapped(p.at, p, drag.corner);
      return this.set({
        snap,
        map: this.with(
          this.elements.map((e) =>
            e.id === id && e.kind !== "marker" ? { ...e, points: e.points.map((q, i) => (i === index ? rounded(point) : q)) } : e,
          ),
        ),
      });
    }
    if (box) return this.set({ box: { ...box, to: p.at } });
    if (stroke) {
      if (distance(stroke[stroke.length - 1], p.at) * p.zoom > 2) this.set({ stroke: [...stroke, p.at] });
      return;
    }
    if (tool !== "pen") return;
    const { point, snap } = this.snapped(p.at, p);
    this.set(pen ? { cursor: point, snap } : { cursor: p.at, snap });
  }

  release(p: Pointer) {
    const { box, stroke, selected } = this.state;
    if (this.drag) {
      const { moved: changed } = this.drag;
      this.drag = null;
      this.set({ snap: null });
      if (changed) this.onEdit(this.state.map);
    } else if (box) {
      const area = boxOf([box.from, box.to]);
      const wide = Math.max(area.x1 - area.x0, area.y1 - area.y0) * p.zoom > 4;
      const hit = this.elements
        .filter((e) => {
          const b = boxOf(pointsOf(e));
          return b.x0 >= area.x0 && b.x1 <= area.x1 && b.y0 >= area.y0 && b.y1 <= area.y1;
        })
        .map((e) => e.id);
      this.set({
        box: null,
        ...(wide && { selected: [...new Set([...(p.shift ? selected : []), ...hit])] }),
      });
    } else if (stroke) {
      this.set({ stroke: null });
      this.finishStroke(stroke, p.zoom);
    }
  }

  private finishStroke(stroke: Point[], zoom: number) {
    const length = stroke.reduce((sum, p, i) => sum + (i ? distance(stroke[i - 1], p) : 0), 0);
    if (length < 8) return this.say("Too short. Thrown away.");
    let points = simplified(stroke, 1.5 / zoom);
    if (this.state.shape === "region") {
      if (points.length >= 2 && distance(points[0], points[points.length - 1]) < ENDS_MEET / zoom) points = points.slice(0, -1);
      if (points.length < 3) return this.say("Needs at least 3 points for a region.");
    }
    this.addShape(points, true);
  }

  finishPen() {
    const { pen, shape } = this.state;
    if (!pen) return;
    if (pen.length < fewest(shape)) return this.say(`Needs at least ${fewest(shape)} points.`);
    this.addShape(pen, false);
  }

  unpen() {
    const pen = this.state.pen?.slice(0, -1);
    this.set({ pen: pen?.length ? pen : null });
  }

  double({ at, zoom }: Pointer) {
    const { tool, pen, selected } = this.state;
    if (tool === "pen" && pen) {
      this.set({ pen: pen.slice(0, -1) });
      return this.finishPen();
    }
    const only = selected.length === 1 && this.find(selected[0]);
    if (tool !== "select" || !only || only.kind === "marker") return;
    const { points } = only;
    let near = CLOSE / zoom;
    let found: { index: number; point: Point } | null = null;
    for (let i = 0; i < points.length - (only.kind === "region" ? 0 : 1); i++) {
      const { point, away } = nearestOn(at, points[i], points[(i + 1) % points.length]);
      if (away < near) [near, found] = [away, { index: i + 1, point: rounded(point) }];
    }
    if (!found) return;
    this.update(only.id, { points: [...points.slice(0, found.index), found.point, ...points.slice(found.index)] });
    this.set({ corner: { id: only.id, index: found.index } });
  }

  remove = () => {
    const { corner, selected } = this.state;
    const shape = corner && this.find(corner.id);
    if (corner && shape && shape.kind !== "marker") {
      this.set({ corner: null });
      if (shape.points.length <= fewest(shape.kind))
        return this.say(
          `A ${shape.kind} needs at least ${fewest(shape.kind)} points. Delete the whole ${shape.kind} instead.`,
        );
      return this.update(shape.id, { points: shape.points.filter((_, i) => i !== corner.index) });
    }
    if (selected.length === 0) return;
    const gone = this.elements.filter((e) => selected.includes(e.id));
    this.change(this.with(this.elements.filter((e) => !gone.includes(e))), { selected: [], toast: { text: "", gone } });
  };

  reorder(by: 1 | -1, all = false) {
    const { selected } = this.state;
    if (selected.length === 0) return;
    const order = [...this.elements];
    for (const id of selected) {
      const from = order.findIndex((e) => e.id === id);
      const to = all ? (by > 0 ? order.length - 1 : 0) : from + by;
      const [element] = order.splice(from, 1);
      order.splice(Math.max(0, Math.min(order.length, to)), 0, element);
    }
    this.change(this.with(order));
  }

  nudge(dx: number, dy: number) {
    const { selected } = this.state;
    if (selected.length === 0) return;
    this.change(this.with(this.elements.map((e) => (selected.includes(e.id) ? moved(e, dx, dy) : e))), {}, "nudge");
  }

  copy = () => {
    const copied = this.state.selected.flatMap((id) => this.find(id) ?? []);
    if (copied.length === 0) return false;
    this.pasted = 0;
    this.set({ copied });
    this.say(`${copied.length} copied`);
    return true;
  };

  cut = () => {
    if (!this.copy()) return;
    this.set({ corner: null });
    this.remove();
  };

  paste(at?: Point) {
    const { copied } = this.state;
    if (copied.length === 0) return this.say("Nothing copied yet.");
    const { x0, y0, x1, y1 } = boxOf(copied.flatMap(pointsOf));
    if (!at) this.pasted++;
    const [dx, dy] = at ? [at[0] - (x0 + x1) / 2, at[1] - (y0 + y1) / 2] : [BESIDE * this.pasted, BESIDE * this.pasted];
    const elements = [...this.elements];
    for (const e of copied) elements.push({ ...moved(e, dx, dy), id: newId(elements) });
    this.change(this.with(elements), { selected: elements.slice(-copied.length).map((e) => e.id), corner: null });
  }

  duplicate = () => {
    if (this.copy()) this.paste();
  };
}
