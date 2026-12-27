import { expect, test } from "vitest";
import type { MapDocument } from "../api/bindings/MapDocument";
import { line, mapOf, marker, region, SAMPLE, square } from "./fixtures";
import { randomOf } from "./geometry";
import { PACKS } from "./pack";
import { renderMap } from "./render";

const pack = { ...PACKS.inked, textures: { mottle: "mottle.png", grain: "grain.png" } };
const draw = (map: MapDocument, zoom = 1) =>
  renderMap(map, pack, { zoom, nameOf: (e) => e.name, imageUrl: (id) => `asset/${id}` });

function drawn(map: MapDocument, zoom?: number) {
  const holder = document.createElement("div");
  holder.innerHTML = `<svg>${draw(map, zoom)}</svg>`;
  return holder;
}
const part = (holder: HTMLElement, id: string) => {
  const found = holder.querySelector(`[data-id="${id}"]`);
  if (!found) throw new Error(id);
  return found;
};
const land = region("land", square(100, 100, 800));

test("MAP-08 the sample map is drawn exactly as in the approved demo, apart from where names go", () => {
  const bare = (svg: string) => svg.replace(/<text [^>]*paint-order.*?<\/text>/g, "");
  const prints = [0.25, 0.67, 1.77].map((zoom) => randomOf(bare(draw(SAMPLE, zoom)))());
  expect(prints).toEqual([0.3382880862336606, 0.11909036431461573, 0.3636996441055089]);
});

test("MAP-08 the same map is always drawn the same and is never changed", () => {
  const before = JSON.stringify(SAMPLE);
  expect(draw(SAMPLE)).toBe(draw(structuredClone(SAMPLE)));
  expect(JSON.stringify(SAMPLE)).toBe(before);
});

test("MAP-08 moving one shape leaves the hand-drawn wobble of the others alone", () => {
  const other = region("b", square(1200, 100, 300));
  const moved = { ...other, points: square(1250, 140, 300) };
  expect(part(drawn(mapOf(land, moved)), "land").innerHTML).toBe(part(drawn(mapOf(land, other)), "land").innerHTML);
});

test("MAP-08 forest, mountain and desert stay inside the land and have no outline", () => {
  for (const terrain of ["forest", "mountain", "desert"] as const) {
    const patch = part(drawn(mapOf(land, region("p", square(600, 600, 600), { terrain }))), "p");
    expect([...patch.children].map((g) => g.getAttribute("clip-path"))).toEqual(["url(#landclip)", "url(#landclip)"]);
    expect(patch.querySelector(`[stroke="${pack.marker.ink}"][stroke-width="2.8"]`)).toBeNull();
  }
  expect(drawn(mapOf(land)).querySelectorAll("clipPath path")).toHaveLength(1);
});

test("MAP-08 blending hides only the line between touching land and keeps both shapes", () => {
  const two = (blend: boolean) => drawn(mapOf(land, region("b", square(800, 300, 500), { blend })));
  expect(part(two(true), "b").querySelector("path")?.hasAttribute("stroke")).toBe(false);
  expect(part(two(false), "b").querySelector("path")?.getAttribute("stroke")).toBe(pack.region.land.stroke);
  expect(part(two(true), "land")).toBeTruthy();
});

test("MAP-08 roads and rivers fade at both ends", () => {
  for (const kind of ["river", "road"] as const) {
    const strokes = [...part(drawn(mapOf(line("l", [[0, 0], [900, 0]], { line: kind }))), "l").querySelectorAll("path[stroke-linecap]")]
      .map((p) => ({ from: Number(/M(-?[\d.]+)/.exec(p.getAttribute("d") ?? "")?.[1]), seen: Number(p.getAttribute("stroke-opacity")) }))
      .sort((a, b) => a.from - b.from);
    const strongest = Math.max(...strokes.map((s) => s.seen));
    expect(strokes[0].seen).toBeLessThan(strongest / 3);
    expect(strokes[strokes.length - 1].seen).toBeLessThan(strongest / 3);
  }
});

test("MAP-08 names stay readable: hidden when tiny, bigger when zoomed out, never markup", () => {
  const named = mapOf(marker("m", 10, 10, { name: "<b>Inn & Co</b>" }));
  expect(drawn(named, 0.29).querySelector("[paint-order]")).toBeNull();
  expect(drawn(named, 1).querySelector("[paint-order]")?.textContent).toBe("<B>INN & CO</B>");
  expect(drawn(named, 1).querySelector("[paint-order]")?.getAttribute("font-size")).toBe("22");
  expect(drawn(named, 0.4).querySelector("[paint-order]")?.getAttribute("font-size")).toBe("32.5");
});

test("MAP-08 pictures lie under the drawing or take the place of an icon", () => {
  const map = { ...mapOf(land, marker("m", 5, 6, { image: { id: 'a"1', scale: 2 } })), background: { image: "back", opacity: 0.4 } };
  const holder = drawn(map);
  const [back, own] = [...holder.querySelectorAll("image")].filter((i) => i.getAttribute("href")?.startsWith("asset/"));
  expect([back.getAttribute("href"), back.getAttribute("opacity")]).toEqual(["asset/back", "0.4"]);
  expect(back.compareDocumentPosition(part(holder, "land")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect([own.getAttribute("href"), own.getAttribute("width")]).toEqual(['asset/a"1', String(46 * 2.6 * 2)]);
});

test("MAP-08 the style is only values and art, with no filters and no code", () => {
  const text = JSON.stringify(PACKS.inked);
  expect(text).not.toMatch(/<filter|filter=|<script|=>|function/);
  expect(draw(SAMPLE)).not.toContain("filter");
});

test("MAP-16 a shape without terrain is see-through, and still takes a click anywhere inside", () => {
  const look = part(drawn(mapOf(region("n", square(0, 0, 300), { terrain: "none" }))), "n").querySelector("[pointer-events]");
  expect(look?.getAttribute("fill")).toBe("none");
  expect(look?.getAttribute("pointer-events")).toBe("all");
});

test("MAP-08 the sea around land is left out while a picture lies underneath", () => {
  const ink = (image: string | null) => {
    const map = { ...mapOf(land), background: { image, opacity: 1 } };
    return drawn(map).querySelectorAll(`[stroke="${pack.sea}"]`).length;
  };
  expect(ink(null)).toBeGreaterThan(0);
  expect(ink("back")).toBe(0);
});

const names = (map: MapDocument) => [...drawn(map).querySelectorAll("[paint-order]")];

test("MAP-08 two names in the same spot are moved apart", () => {
  const [a, b] = names(mapOf(marker("a", 500, 500, { name: "Fort Dunmar" }), marker("b", 520, 502, { name: "Spine Keep" })));
  expect(Math.abs(Number(a.getAttribute("y")) - Number(b.getAttribute("y")))).toBeGreaterThanOrEqual(22);
  const [alone] = names(mapOf(marker("a", 500, 500, { name: "Fort Dunmar" })));
  expect(a.getAttribute("y")).toBe(alone.getAttribute("y"));
});

test("MAP-08 a long name is broken into at most three lines", () => {
  const [text] = names(mapOf(marker("a", 500, 500, { name: "The very old and nearly forgotten harbour of the seven drowned kings beyond the northern ice and the grey sea" })));
  const lines = [...text.querySelectorAll("tspan")].map((line) => line.textContent ?? "");
  expect(lines).toHaveLength(3);
  expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(25);
  expect(lines[2]).toMatch(/…$/);
});
