import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { MapDocument } from "../api/bindings/MapDocument";
import type { MapElement } from "../api/bindings/MapElement";
import type { Terrain } from "../api/bindings/Terrain";
import { type Region, readOverlay } from "../state/regions";
import { boxOf, distance, inside, type Point, simplified } from "./geometry";

export type Size = { w: number; h: number };
export type Converted = { elements: MapElement[]; styled: number; lost: number };
type Outline = (region: Region) => Point[][];

const LONG_SIDE = 2000;
const NAMESPACE = "http://www.w3.org/2000/svg";
const SAMPLES = 400;
const WITHIN = 1.5;
export const LONGEST_NAME = 120;

export const canvasFor = ({ w, h }: Size): Size => {
  const by = LONG_SIDE / Math.max(w, h);
  return { w: Math.round(w * by), h: Math.round(h * by) };
};

export const blankMap = (canvas: Size = { w: 2000, h: 1500 }, image: string | null = null): MapDocument => ({
  canvas,
  style: "inked",
  background: { image, opacity: 1 },
  elements: [],
});

export function sizeOf(url: string) {
  return new Promise<Size | null>((done) => {
    const image = new Image();
    image.onload = () => done({ w: image.naturalWidth || 1, h: image.naturalHeight || 1 });
    image.onerror = () => done(null);
    image.src = url;
  });
}

export function pieces(points: Point[], step: number): Point[][] {
  const parts: Point[][] = [];
  points.forEach((p, i) => {
    if (i === 0 || distance(points[i - 1], p) > step * 1.5) parts.push([]);
    parts[parts.length - 1].push(p);
  });
  const area = (part: Point[]) => {
    const { x0, y0, x1, y1 } = boxOf(part);
    return (x1 - x0) * (y1 - y0);
  };
  const [largest, ...rest] = parts.filter((part) => part.length >= 3).sort((a, b) => area(b) - area(a));
  return largest ? [largest, ...rest.filter((part) => !inside(part[0], largest))] : [];
}

export const outlineOf: Outline = ({ tag, shape, transform }) => {
  const holder = document.createElementNS(NAMESPACE, "svg");
  const drawn = document.createElementNS(NAMESPACE, tag) as SVGGeometryElement;
  for (const [name, value] of Object.entries(shape)) drawn.setAttribute(name, value);
  if (transform) drawn.setAttribute("transform", transform);
  holder.setAttribute("class", "map-measure");
  holder.append(drawn);
  document.body.append(holder);
  try {
    const length = drawn.getTotalLength();
    const step = length / SAMPLES;
    const matrix = drawn.transform.baseVal.consolidate()?.matrix;
    const placed = (points: Point[]) =>
      points.map(([x, y]): Point => {
        const at = matrix ? new DOMPoint(x, y).matrixTransform(matrix) : { x, y };
        return [at.x, at.y];
      });
    const along = Array.from({ length: SAMPLES + 1 }, (_, i): Point => {
      const { x, y } = drawn.getPointAtLength(i * step);
      return [x, y];
    });
    if (tag === "line") return [placed([along[0], along[SAMPLES]])];
    return pieces(along, step).map(placed);
  } catch {
    return [];
  } finally {
    holder.remove();
  }
};

export function shapeSize(text: string): Size | null {
  const [, , w, h] = readOverlay(text)?.viewBox?.split(" ").map(Number) ?? [];
  return w > 0 && h > 0 ? canvasFor({ w, h }) : null;
}

export function stretched(elements: MapElement[], from: Size, to: Size): MapElement[] {
  const place = ([x, y]: Point): Point => [Number(((x / from.w) * to.w).toFixed(1)), Number(((y / from.h) * to.h).toFixed(1))];
  return elements.map((e) => {
    if (e.kind !== "marker") return { ...e, points: e.points.map(place) };
    const [x, y] = place([e.x, e.y]);
    return { ...e, x, y };
  });
}

export function converted(
  text: string,
  canvas: Size,
  entities: EntitySummary[],
  terrain: Terrain,
  outline: Outline = outlineOf,
): Converted | null {
  const overlay = readOverlay(text);
  if (!overlay) return null;
  const [x0, y0, width, height] = (overlay.viewBox ?? `0 0 ${canvas.w} ${canvas.h}`).split(" ").map(Number);
  const round = (n: number) => Number(n.toFixed(1));
  const fit = ([x, y]: Point): Point => [round(((x - x0) / width) * canvas.w), round(((y - y0) / height) * canvas.h)];
  const keys = new Map(entities.filter((e) => !e.deleted).map((e) => [e.key, e.entryId]));
  const elements: MapElement[] = [];
  let [styled, lost] = [0, 0];
  for (const region of overlay.regions) {
    const entryId = region.entity === null ? undefined : keys.get(region.entity);
    const link = region.entity === null ? null : entryId ? { entryId } : { unresolvedKey: region.entity };
    const before = elements.length;
    for (const part of outline(region)) {
      const placed = part.map(fit);
      const closed = placed.length > 2 && distance(placed[0], placed[placed.length - 1]) < WITHIN;
      const points = simplified(closed ? placed.slice(0, -1) : placed, WITHIN);
      const base = { id: `e${elements.length + 1}`, name: region.name.slice(0, LONGEST_NAME), smooth: false, link, points };
      if (points.length >= 3) elements.push({ kind: "region", terrain, blend: true, ...base });
      else if (points.length === 2) elements.push({ kind: "line", line: "path", ...base });
    }
    if (elements.length === before) continue;
    if (region.styled) styled++;
    if (link && "unresolvedKey" in link) lost++;
  }
  return { elements, styled, lost };
}

export function told({ elements, styled, lost }: Converted) {
  const shapes = elements.length === 1 ? "Its shape is a dotted outline" : `Its ${elements.length} shapes are dotted outlines`;
  const colours = styled ? ` The colours of ${styled === 1 ? "1 shape" : `${styled} shapes`} weren't kept.` : "";
  const links = lost ? ` ${lost === 1 ? "1 link has" : `${lost} links have`} no page any more. Choose a new one in Properties.` : "";
  return `This map is from the old version. ${shapes} over your picture. Your first change saves it this way, and the old files stay.${colours}${links}`;
}
