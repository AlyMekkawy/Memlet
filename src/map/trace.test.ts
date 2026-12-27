import { expect, test, vi } from "vitest";
import { boxOf, inside } from "./geometry";
import { outlineOfCells, type Pixels, traced } from "./trace";
import type { RegionElement } from "./render";

const COLORS = {
  sea: [169, 196, 204],
  land: [217, 198, 143],
  forest: [138, 160, 90],
  mountain: [154, 143, 134],
  desert: [232, 200, 117],
  lake: [127, 166, 182],
};
type Name = keyof typeof COLORS;

function picture(width: number, height: number, at: (x: number, y: number) => Name): Pixels {
  const data: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.push(...COLORS[at(x, y)].map((v, i) => v + (((x * 7 + y * 13 + i) % 5) - 2)), 255);
  return { width, height, data };
}
const within = (x: number, y: number, cx: number, cy: number, r: number) => Math.hypot(x - cx, y - cy) < r;
const island = picture(200, 150, (x, y) => {
  if (within(x, y, 60, 60, 14)) return "forest";
  if (within(x, y, 110, 50, 14)) return "mountain";
  if (within(x, y, 110, 95, 14)) return "desert";
  if (within(x, y, 70, 100, 12)) return "lake";
  return within(x, y, 90, 75, 62) || within(x, y, 180, 20, 6) ? "land" : "sea";
});
const trace = async (detail: number, progress = vi.fn<(n: number) => void>()) =>
  (await traced(island, detail, { w: 2000, h: 1500 }, progress)) as RegionElement[];

test("MAP-17 a picture becomes land with its woods, mountains, desert and lake inside it", async () => {
  const progress = vi.fn<(n: number) => void>();
  const regions = await trace(8, progress);
  const kinds = regions.map((r) => r.terrain);
  expect(kinds[0]).toBe("land");
  for (const terrain of ["forest", "mountain", "desert", "water"] as const) {
    const patch = regions.find((r) => r.terrain === terrain);
    expect(patch, terrain).toBeDefined();
    expect(patch?.points.every((p) => inside(p, regions[0].points))).toBe(true);
  }
  const { x0, x1, y0, y1 } = boxOf(regions[0].points);
  for (const [got, wanted] of [[x0, 280], [x1, 1520], [y0, 130], [y1, 1370]]) expect(Math.abs(got - wanted)).toBeLessThan(40);
  expect(progress.mock.calls.map(([n]) => n)).toEqual([...progress.mock.calls.map(([n]) => n)].sort((a, b) => a - b));
  expect(progress).toHaveBeenLastCalledWith(100);
});

test("MAP-17 more detail gives more regions and more points", async () => {
  const [few, many] = [await trace(2), await trace(8)];
  expect(new Set((await trace(6)).map((r) => r.terrain))).toEqual(new Set(["land", "forest", "mountain", "water"]));
  expect(few.length).toBeLessThan(many.length);
  expect(few[0].points.length).toBeLessThan(many[0].points.length);
  expect(many.filter((r) => r.terrain === "land")).toHaveLength(2);
  expect(few.map((r) => r.terrain)).toEqual(["land", "water"]);
});

test("MAP-17 a picture of one colour gives nothing and doesn't hang", async () => {
  expect(await traced(picture(40, 30, () => "sea"), 5, { w: 2000, h: 1500 }, () => undefined)).toEqual([]);
});

test("MAP-17 an outline goes around the outside once", () => {
  const cells = [1, 5, 6, 7, 11];
  expect(outlineOfCells(cells, 5)).toHaveLength(12);
  expect(boxOf(outlineOfCells(cells, 5))).toEqual({ x0: 0, y0: 0, x1: 3, y1: 3 });
});
