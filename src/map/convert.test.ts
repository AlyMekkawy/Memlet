import { expect, test } from "vitest";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import { canvasFor, converted, pieces, stretched, told } from "./convert";
import { marker, region } from "./fixtures";
import type { Point } from "./geometry";

const SVG = `<svg viewBox="0 10 100 50"><path id="dread-wood" d="M0 0" style="fill:red" data-entity="Dread"/>
  <rect data-name="Harbor" width="9" height="9" data-entity="ghost"/><line x1="0" x2="5"/><circle r="0"/></svg>`;
const entity = (key: string, deleted = false): EntitySummary => ({
  id: `n-${key}`, entryId: `p-${key}`, name: key, key, typeKey: "place", description: "", deleted,
});
const box: Point[] = [[0, 10], [50, 10], [50, 35], [25, 35.2], [0, 35], [0, 10]];

test("MAP-16 old shapes land on the canvas with their names and links", () => {
  const shapes: Record<string, Point[][]> = { path: [box], rect: [box], line: [[[0, 10], [100, 60]]], circle: [] };
  const made = converted(SVG, { w: 2000, h: 1000 }, [entity("dread"), entity("ghost", true)], "none", ({ tag }) => shapes[tag]);
  expect(made?.elements).toMatchObject([
    { kind: "region", name: "Dread wood", terrain: "none", smooth: false, link: { entryId: "p-dread" }, points: [[0, 0], [1000, 0], [1000, 500], [500, 504], [0, 500]] },
    { kind: "region", name: "Harbor", link: { unresolvedKey: "ghost" } },
    { kind: "line", line: "path", points: [[0, 0], [2000, 1000]], link: null },
  ]);
  expect(new Set(made?.elements.map((e) => e.id)).size).toBe(3);
  expect(made && told(made)).toBe(
    "This map is from the old version. Its 3 shapes are dotted outlines over your picture. Your first change saves it this way, and the old files stay. The colours of 1 shape weren't kept. 1 link has no page any more. Choose a new one in Properties.",
  );
});

test("MAP-16 an SVG that can't be read is not converted", () => {
  expect(converted("<svg><path", { w: 1, h: 1 }, [], "none")).toBeNull();
});

test("MAP-16 islands of one shape stay, its holes don't", () => {
  const ring = (x: number, y: number, r: number) =>
    Array.from({ length: 40 }, (_, i): Point => [x + r * Math.cos(i / 6.4), y + r * Math.sin(i / 6.4)]);
  const parts = pieces([...ring(500, 500, 100), ...ring(500, 500, 40), ...ring(900, 500, 30)], 16);
  expect(parts.map((part) => Math.round(part[0][0]))).toEqual([600, 930]);
});

test("MAP-16 the canvas is 2000 long and keeps the picture's shape", () => {
  expect(canvasFor({ w: 1920, h: 946 })).toEqual({ w: 2000, h: 985 });
  expect(canvasFor({ w: 500, h: 1000 })).toEqual({ w: 1000, h: 2000 });
});

test("MAP-17 shapes from another canvas are stretched onto this one", () => {
  const shapes = [region("r", [[0, 0], [100, 0], [100, 50]]), marker("m", 50, 25)];
  expect(stretched(shapes, { w: 100, h: 50 }, { w: 200, h: 200 })).toMatchObject([{ points: [[0, 0], [200, 0], [200, 200]] }, { x: 100, y: 100 }]);
});
