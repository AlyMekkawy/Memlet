import type { MapElement } from "../api/bindings/MapElement";
import type { Terrain } from "../api/bindings/Terrain";
import { distance, type Point, simplified } from "./geometry";

export type Pixels = { width: number; height: number; data: ArrayLike<number> };
type Color = [number, number, number];
type Patch = { group: number; cells: number[]; edge: boolean };

export const [LEAST_DETAIL, MOST_DETAIL] = [2, 8];
export const TRACE_SIDE = 360;
const LOOSENESS = [16, 12, 8, 5, 3.5, 2.5, 1.8];
const SMALLEST = [0.012, 0.01, 0.008, 0.005, 0.003, 0.002, 0.001];
const GROUPS = 8;
const FROM: Partial<Record<Terrain, number>> = { forest: 4, mountain: 6, desert: 8 };
const ROUNDS = 8;
const SMOOTHING = 2;
const MOST = 200;

const pause = () => new Promise<void>((done) => setTimeout(done));

const apart = (a: Color, b: Color) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function nearest(color: Color, centers: Color[]) {
  let best = 0;
  for (let i = 1; i < centers.length; i++) if (apart(color, centers[i]) < apart(color, centers[best])) best = i;
  return best;
}

function terrainOf([r, g, b]: Color): Terrain {
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  const spread = most - least;
  const light = (most + least) / 510;
  const strength = spread === 0 ? 0 : spread / 255 / (1 - Math.abs(2 * light - 1));
  if (strength < 0.14) return light > 0.3 && light < 0.8 ? "mountain" : "land";
  const turn = most === r ? (g - b) / spread : most === g ? 2 + (b - r) / spread : 4 + (r - g) / spread;
  const hue = (turn * 60 + 360) % 360;
  if (hue >= 165 && hue < 265) return "water";
  if (hue >= 68 && hue < 165) return "forest";
  return hue >= 38 && strength > 0.6 && light > 0.55 ? "desert" : "land";
}

function grouped({ width, height, data }: Pixels, count: number) {
  const colors = Array.from({ length: width * height }, (_, i): Color => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  const sample = colors.filter((_, i) => i % 7 === 0);
  const centers: Color[] = [sample[0]];
  while (centers.length < count) {
    const away = sample.map((c) => Math.min(...centers.map((center) => apart(c, center))));
    const farthest = away.reduce((best, value, i) => (value > away[best] ? i : best), 0);
    if (away[farthest] < 300) break;
    centers.push(sample[farthest]);
  }
  for (let round = 0; round < ROUNDS; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const c of sample) {
      const sum = sums[nearest(c, centers)];
      c.forEach((value, axis) => (sum[axis] += value));
      sum[3]++;
    }
    sums.forEach(([r, g, b, n], i) => n && (centers[i] = [r / n, g / n, b / n]));
  }
  return { centers, groups: colors.map((c) => nearest(c, centers)) };
}

function calmed(groups: number[], width: number, height: number, count: number) {
  return groups.map((own, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    const votes = new Array<number>(count).fill(0);
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++)
        if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) votes[groups[i + dy * width + dx]]++;
    return votes.reduce((best, n, group) => (n > votes[best] ? group : best), own);
  });
}

function patches(groups: number[], width: number, height: number): Patch[] {
  const seen = new Uint8Array(groups.length);
  const found: Patch[] = [];
  groups.forEach((group, start) => {
    if (seen[start]) return;
    const patch: Patch = { group, cells: [start], edge: false };
    seen[start] = 1;
    for (let n = 0; n < patch.cells.length; n++) {
      const at = patch.cells[n];
      const [x, y] = [at % width, Math.floor(at / width)];
      patch.edge ||= x === 0 || y === 0 || x === width - 1 || y === height - 1;
      for (const next of [x > 0 && at - 1, x < width - 1 && at + 1, y > 0 && at - width, y < height - 1 && at + width])
        if (next !== false && !seen[next] && groups[next] === group) {
          seen[next] = 1;
          patch.cells.push(next);
        }
    }
    found.push(patch);
  });
  return found;
}

export function outlineOfCells(cells: number[], width: number): Point[] {
  const wide = width + 2;
  const filled = new Set(cells.map((at) => at + Math.floor(at / width) * 2 + wide + 1));
  const has = (x: number, y: number) => filled.has(y * wide + x);
  const start = [...filled].reduce((least, at) => Math.min(least, at));
  let [x, y] = [start % wide, Math.floor(start / wide)];
  const [startX, startY] = [x, y];
  let [dx, dy] = [1, 0];
  const out: Point[] = [];
  do {
    out.push([x - 1, y - 1]);
    x += dx;
    y += dy;
    const right = has(dx > 0 || dy < 0 ? x : x - 1, dx > 0 || dy > 0 ? y : y - 1);
    const left = has(dx > 0 || dy > 0 ? x : x - 1, dx > 0 || dy < 0 ? y - 1 : y);
    if (left) [dx, dy] = [dy, -dx];
    else if (!right) [dx, dy] = [-dy, dx];
  } while (x !== startX || y !== startY || dx !== 1 || dy !== 0);
  return out;
}

export async function traced(
  pixels: Pixels,
  detail: number,
  canvas: { w: number; h: number },
  onProgress: (percent: number) => void,
): Promise<MapElement[]> {
  const { width, height } = pixels;
  const level = detail - LEAST_DETAIL;
  const step = async (percent: number) => {
    onProgress(percent);
    await pause();
  };
  await step(5);
  const { centers, groups: rough } = grouped(pixels, GROUPS);
  await step(45);
  let groups = rough;
  for (let i = 0; i < SMOOTHING; i++) {
    groups = calmed(groups, width, height, centers.length);
    await step(60 + i * 10);
  }
  const border = new Array<number>(centers.length).fill(0);
  groups.forEach((group, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) border[group]++;
  });
  const kinds = centers.map(terrainOf);
  const outer = border.indexOf(Math.max(...border));
  const least = SMALLEST[level] * groups.length;
  const isSea = (patch: Patch) => patch.edge && (patch.group === outer || kinds[patch.group] === "water");
  const all = patches(groups, width, height);
  const sea = new Uint8Array(groups.length);
  for (const patch of all) if (isSea(patch)) for (const at of patch.cells) sea[at] = 1;
  await step(80);
  const lands = patches(Array.from(sea), width, height).filter((p) => p.group === 0);
  const inner = all.filter((p) => !isSea(p) && p.group !== outer && kinds[p.group] !== "land" && detail >= (FROM[kinds[p.group]] ?? 0));
  const lakes = all.filter((p) => !p.edge && p.group === outer);
  const found = [
    ...lands.map((p) => ({ terrain: "land" as Terrain, cells: p.cells })),
    ...inner.map((p) => ({ terrain: kinds[p.group], cells: p.cells })),
    ...lakes.map((p) => ({ terrain: "water" as Terrain, cells: p.cells })),
  ]
    .filter((p) => p.cells.length >= least)
    .sort((a, b) => b.cells.length - a.cells.length)
    .slice(0, MOST);
  await step(90);
  const scale = [canvas.w / width, canvas.h / height];
  const elements: MapElement[] = [];
  for (const { terrain, cells } of found) {
    const edge = outlineOfCells(cells, width).map(([x, y]): Point => [x * scale[0], y * scale[1]]);
    const far = edge.reduce((best, p, i) => (distance(p, edge[0]) > distance(edge[best], edge[0]) ? i : best), 0);
    const looseness = LOOSENESS[level] + scale[0] * 0.75;
    const points = [
      ...simplified(edge.slice(0, far + 1), looseness).slice(0, -1),
      ...simplified([...edge.slice(far), edge[0]], looseness).slice(0, -1),
    ].map(([x, y]): Point => [Number(x.toFixed(1)), Number(y.toFixed(1))]);
    if (points.length < 3) continue;
    const id = `e${elements.length + 1}`;
    elements.push({ kind: "region", id, name: "", terrain, smooth: false, blend: true, link: null, points });
  }
  onProgress(100);
  return elements;
}
