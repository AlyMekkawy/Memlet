export type Point = [number, number];
export type Box = { x0: number; y0: number; x1: number; y1: number };

export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function inside(at: Point, shape: Point[]) {
  let within = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [xi, yi] = shape[i];
    const [xj, yj] = shape[j];
    if (yi > at[1] !== yj > at[1] && at[0] < ((xj - xi) * (at[1] - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

export function nearestOn(p: Point, a: Point, b: Point) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = dx * dx + dy * dy;
  const along = length ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length : 0;
  const t = Math.max(0, Math.min(1, along));
  const point: Point = [a[0] + t * dx, a[1] + t * dy];
  return { point, away: distance(p, point) };
}

const awayFromEdge = (p: Point, shape: Point[]) =>
  shape.reduce((least, a, i) => Math.min(least, nearestOn(p, a, shape[(i + 1) % shape.length]).away), Infinity);

export function boxOf(points: Point[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of points) {
    box.x0 = Math.min(box.x0, x);
    box.y0 = Math.min(box.y0, y);
    box.x1 = Math.max(box.x1, x);
    box.y1 = Math.max(box.y1, y);
  }
  return box;
}

export function simplified(points: Point[], within: number): Point[] {
  const keep = new Set([0, points.length - 1]);
  const split = (from: number, to: number) => {
    let worst = 0;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const { away } = nearestOn(points[i], points[from], points[to]);
      if (away > worst) [worst, at] = [away, i];
    }
    if (worst <= within) return;
    keep.add(at);
    split(from, at);
    split(at, to);
  };
  split(0, points.length - 1);
  return points.filter((_, i) => keep.has(i));
}

export function labelPoint(shape: Point[]): Point {
  const { x0, y0, x1, y1 } = boxOf(shape);
  const middle: Point = [(x0 + x1) / 2, (y0 + y1) / 2];
  if (inside(middle, shape)) return middle;
  let best = shape[0];
  let room = -1;
  for (let i = 0; i < 24; i++)
    for (let j = 0; j < 24; j++) {
      const at: Point = [x0 + ((i + 0.5) / 24) * (x1 - x0), y0 + ((j + 0.5) / 24) * (y1 - y0)];
      if (!inside(at, shape)) continue;
      const away = awayFromEdge(at, shape);
      if (away > room) [room, best] = [away, at];
    }
  return best;
}

const short = (n: number) => Number(n.toFixed(1));

type Curve = [Point, Point, Point, Point];

function curves(points: Point[], smooth: boolean, closed: boolean): Curve[] {
  const n = points.length;
  const at = (i: number) => (closed ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  return Array.from({ length: closed ? n : n - 1 }, (_, i) => {
    const [before, from, to, after] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    if (!smooth || n < 3) return [from, from, to, to];
    return [
      from,
      [from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6],
      [to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6],
      to,
    ];
  });
}

export function pathOf(points: Point[], smooth: boolean, closed: boolean) {
  if (points.length === 0) return "";
  const pair = (p: Point) => `${short(p[0])} ${short(p[1])}`;
  const end = closed ? "Z" : "";
  if (!smooth || points.length < 3) return `M${points.map(pair).join("L")}${end}`;
  const bends = curves(points, smooth, closed).map(([, a, b, to]) => `C${pair(a)} ${pair(b)} ${pair(to)}`);
  return `M${pair(points[0])}${bends.join("")}${end}`;
}

export function randomOf(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEP = 8;

function sampled(points: Point[], smooth: boolean, closed: boolean): Point[] {
  const out: Point[] = [];
  for (const [a, b, c, d] of curves(points, smooth, closed)) {
    const steps = Math.max(2, Math.ceil(distance(a, d) / STEP));
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      const u = 1 - t;
      const mix = (axis: 0 | 1) =>
        u * u * u * a[axis] + 3 * u * u * t * b[axis] + 3 * u * t * t * c[axis] + t * t * t * d[axis];
      out.push([mix(0), mix(1)]);
    }
  }
  if (!closed) out.push(points[points.length - 1]);
  return out;
}

function noise(knots: number[], x: number, closed: boolean) {
  const n = knots.length;
  const i = Math.floor(x);
  const f = x - i;
  const w = f * f * (3 - 2 * f);
  const at = (k: number) => knots[closed ? k % n : Math.min(k, n - 1)];
  return at(i) * (1 - w) + at(i + 1) * w;
}

export function wobbled(points: Point[], smooth: boolean, closed: boolean, seed: string, amount: number): Point[] {
  const line = sampled(points, smooth, closed);
  const n = line.length;
  const random = randomOf(seed);
  const knots = (every: number) => {
    const count = Math.max(3, Math.round(n / every));
    return { count, values: Array.from({ length: count + 1 }, () => random() * 2 - 1) };
  };
  const slow = knots(5);
  const quick = knots(1.6);
  return line.map((p, i) => {
    const next = closed ? line[(i + 1) % n] : line[Math.min(i + 1, n - 1)];
    const last = closed ? line[(i - 1 + n) % n] : line[Math.max(i - 1, 0)];
    const [tx, ty] = [next[0] - last[0], next[1] - last[1]];
    const length = Math.hypot(tx, ty) || 1;
    const by =
      amount *
      (noise(slow.values, (i * slow.count) / n, closed) + 0.35 * noise(quick.values, (i * quick.count) / n, closed));
    return [short(p[0] - (ty / length) * by), short(p[1] + (tx / length) * by)];
  });
}

export const joined = (points: Point[], closed: boolean) =>
  points.map((p, i) => `${i ? "L" : "M"}${p[0]} ${p[1]}`).join("") + (closed ? "Z" : "");

export const fixed = (points: Point[]) =>
  points.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join("");

export function beside(points: Point[], by: (along: number) => number): Point[] {
  const end = points.length - 1;
  return points.map((p, i) => {
    const [next, last] = [points[Math.min(end, i + 1)], points[Math.max(0, i - 1)]];
    const [tx, ty] = [next[0] - last[0], next[1] - last[1]];
    const length = Math.hypot(tx, ty) || 1;
    const w = by(i / end);
    return [p[0] - (ty / length) * w, p[1] + (tx / length) * w];
  });
}

const MOST = 600;

export function scattered(shape: Point[], seed: string, every: number): Point[] {
  const { x0, y0, x1, y1 } = boxOf(shape);
  const random = randomOf(seed);
  const out: Point[] = [];
  for (let y = y0; y <= y1 && out.length < MOST; y += every)
    for (let x = x0; x <= x1; x += every) {
      const p: Point = [x + (random() - 0.5) * every * 0.7, y + (random() - 0.5) * every * 0.7];
      if (inside(p, shape) && awayFromEdge(p, shape) >= every * 0.45) out.push(p);
    }
  return out.sort((a, b) => a[1] - b[1]);
}
