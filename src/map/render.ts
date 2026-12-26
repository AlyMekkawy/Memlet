import type { MapDocument } from "../api/bindings/MapDocument";
import type { MapElement } from "../api/bindings/MapElement";
import {
  type Box,
  beside,
  distance,
  fixed,
  joined,
  labelPoint,
  pathOf,
  type Point,
  scattered,
  wobbled,
} from "./geometry";
import type { Pack, RegionLook, Ribbon, Track } from "./pack";

export type RegionElement = Extract<MapElement, { kind: "region" }>;
export type LineElement = Extract<MapElement, { kind: "line" }>;
export type MarkerElement = Extract<MapElement, { kind: "marker" }>;
export type Look = {
  zoom: number;
  nameOf: (element: MapElement) => string;
  imageUrl: (id: string) => string;
};

const LABELS_FROM = 0.3;
const LONGEST_LINE = 25;
const MOST_LINES = 3;
const LEADING = 1.15;
const LETTER = 0.6;
const NUDGES = [0, 1, -1, 2, -2];

const NAMED: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const safe = (text: string) => text.replace(/[&<>"]/g, (c) => NAMED[c]);

export const markerSize = (pack: Pack, zoom: number) => Math.max(pack.marker.size, 19 / zoom);

const digits = (id: string, otherwise: number) => Number(id.replace(/\D/g, "")) || otherwise;

function chance(n: number) {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

function eased(t: number) {
  const at = Math.max(0, Math.min(1, t));
  return at * at * (3 - 2 * at);
}

type Worn = {
  color: string;
  width: number;
  opacity: number;
  on: number;
  off?: number;
  fadeIn: number;
  fadeOut: number;
  uneven?: number;
  seed: number;
  cap?: string;
};

function worn(points: Point[], look: Worn) {
  const { color, width, opacity, on, off = 0, fadeIn, fadeOut, uneven = 0, seed, cap = "round" } = look;
  const n = points.length;
  let out = "";
  for (let i = 0, part = 0; i < n - 1; i += on + off, part++) {
    const piece = points.slice(i, i + on + 1);
    const along = (i + piece.length / 2) / n;
    const seen =
      opacity * (eased(along / fadeIn) * eased((1 - along) / fadeOut)) * (1 - uneven * chance(seed + part));
    if (seen < 0.015) continue;
    out += `<path d="${fixed(piece)}" fill="none" stroke="${color}" stroke-opacity="${seen.toFixed(3)}" stroke-width="${width}" stroke-linecap="${cap}" stroke-linejoin="round"/>`;
  }
  return out;
}

const PAST_END = [9, 18, 27, 36];

function river(points: Point[], look: Ribbon, id: string) {
  const [a, b] = points.slice(-2);
  const length = distance(a, b) || 1;
  const line = [
    ...points,
    ...PAST_END.map((by): Point => [b[0] + ((b[0] - a[0]) / length) * by, b[1] + ((b[1] - a[1]) / length) * by]),
  ];
  const seed = digits(id, 3) * 7;
  const half = (t: number) => (look.from + (look.to - look.from) * t ** 0.8) / 2;
  const [left, right] = [beside(line, half), beside(line, (t) => -half(t))];
  const body = `${fixed([...left, ...[...right].reverse()])}Z`;
  const bank = (side: Point[], at: number) =>
    worn(side, {
      color: look.bank,
      width: look.bankWidth,
      opacity: 0.7,
      on: 6,
      off: 1,
      fadeIn: 0.2,
      fadeOut: 0.22,
      uneven: 0.55,
      seed: at,
    });
  const soak = [9, 5].map(
    (width, i) =>
      `<path d="${body}" fill="none" stroke="${look.fill}" stroke-opacity="${0.1 + i * 0.06}" stroke-width="${width}" stroke-linejoin="round"/>`,
  );
  const flow = worn(line, {
    color: look.flow,
    width: 1.1,
    opacity: 0.5,
    on: 3,
    off: 3,
    fadeIn: 0.25,
    fadeOut: 0.3,
    uneven: 0.5,
    seed: seed + 5,
  });
  return `${soak.join("")}<path d="${body}" fill="${look.fill}" stroke="${look.fill}" stroke-width="3" stroke-linejoin="round"/>${bank(left, seed)}${bank(right, seed + 99)}${flow}`;
}

function road(points: Point[], look: Track, id: string) {
  const seed = digits(id, 3) * 11;
  const stain = (width: number, opacity: number, fade: number) =>
    worn(points, { color: look.stain, width, opacity, on: 4, fadeIn: fade, fadeOut: fade, cap: "butt", seed });
  const rut = (by: number, at: number) =>
    worn(
      beside(points, () => by),
      { color: look.ink, width: 1.3, opacity: 0.75, on: 3, off: 1, fadeIn: 0.14, fadeOut: 0.14, uneven: 0.6, seed: at },
    );
  return (
    stain(look.width + 4, 0.1, 0.22) +
    stain(look.width, 0.17, 0.18) +
    rut(look.gap / 2, seed + 1) +
    rut(-look.gap / 2, seed + 2)
  );
}

function structure(id: string, icon: string, pack: Pack) {
  const { structures, ink, wall, stain } = pack.marker;
  const { stain: wide, houses, ticks, art } = structures[icon];
  const seed = digits(id, 7);
  let out = `<ellipse cy="8" rx="${wide}" ry="${wide * 0.38}" fill="${stain}"/>`;
  if (houses) {
    const [count, near, far] = houses;
    for (let i = 0; i < count; i++) {
      const turn = chance(seed * 3 + i) * 6.28;
      const away = near + (far - near) * chance(seed * 5 + i);
      const x = Number((Math.cos(turn) * away).toFixed(1));
      const y = Number((Math.sin(turn) * away * 0.5 + 7).toFixed(1));
      out += `<path d="M${x} ${y}V${y - 1.9}L${x + 1.3} ${y - 3.4}L${x + 2.6} ${y - 1.9}V${y}Z" fill="${wall}" fill-opacity=".8" stroke="${ink}"/>`;
    }
  }
  const [count, reach] = ticks;
  let grass = "";
  for (let i = 0; i < count; i++) {
    const turn = chance(seed + i) * 6.28;
    const away = reach * (0.6 + 0.4 * chance(seed + i * 3));
    const at = `M${(Math.cos(turn) * away).toFixed(1)} ${(Math.sin(turn) * away * 0.45 + 9).toFixed(1)}`;
    grass += `${at}l-.9-1.5${at}l.9-1.6`;
  }
  return `${out}${art}<path d="${grass}" stroke="${ink}" stroke-width=".8" stroke-opacity=".6" fill="none"/>`;
}

function marker(element: MarkerElement, pack: Pack, look: Look) {
  const size = markerSize(pack, look.zoom);
  const at = `<g transform="translate(${element.x} ${element.y})`;
  if (element.image) {
    const side = size * 2.6 * element.image.scale;
    return `${at}"><image href="${safe(look.imageUrl(element.image.id))}" x="${-side / 2}" y="${-side / 2}" width="${side}" height="${side}" preserveAspectRatio="xMidYMid meet"/></g>`;
  }
  if (element.icon in pack.marker.structures)
    return `${at} scale(${(size / 22) * 1.3})" stroke-width=".7" stroke-linejoin="round" stroke-linecap="round">${structure(element.id, element.icon, pack)}</g>`;
  return `${at}"><ellipse cy="${size * 0.7}" rx="${size * 0.7}" ry="${size * 0.2}" fill="${pack.marker.shadow}"/><g transform="scale(${size / 22})" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round">${pack.marker.icons[element.icon]}</g></g>`;
}

const isRegion = (element: MapElement): element is RegionElement => element.kind === "region";
const outlined = (look: RegionLook) => look.stroke !== "none" && !look.dash && !look.soft;
const dashes = (dash?: string) => (dash ? `stroke-dasharray="${dash}"` : "");

function region(element: RegionElement, d: string, look: RegionLook) {
  const opacity = look.opacity ?? 1;
  const fill = `fill="${look.fill}" fill-opacity="${opacity}"${look.fill === "none" ? ' pointer-events="all"' : ""}`;
  const marks =
    look.scatter &&
    scattered(element.points, element.id, look.scatter.every)
      .map(
        ([x, y]) =>
          `<g transform="translate(${x.toFixed(0)} ${y.toFixed(0)}) scale(${look.scatter?.scale})">${look.scatter?.art}</g>`,
      )
      .join("");
  const drawn = marks === undefined ? "" : `<g style="pointer-events:none">${marks}</g>`;
  if (look.soft) {
    const edge = [40, 26, 12].map(
      (width) =>
        `<path d="${d}" fill="none" stroke="${look.fill}" stroke-opacity="${opacity * 0.2}" stroke-width="${width}" stroke-linejoin="round"/>`,
    );
    return `<g clip-path="url(#landclip)">${edge.join("")}<path d="${d}" ${fill}/></g><g clip-path="url(#landclip)">${drawn}</g>`;
  }
  const line =
    element.blend && outlined(look)
      ? ""
      : ` stroke="${look.stroke}" stroke-opacity="1" stroke-width="${look.width}" ${dashes(look.dash)} stroke-linejoin="round"`;
  const over = look.over ? `<path d="${d}" fill="${look.over}" style="pointer-events:none"/>` : "";
  return `<path d="${d}" ${fill}${line}/>${over}${drawn}`;
}

function ripples(lands: RegionElement[], pack: Pack) {
  const rings = pack.ripple.map((ring, n) => {
    const one = (land: RegionElement) => {
      const d = joined(wobbled(land.points, land.smooth, true, `${land.id}r${n}`, pack.wobble * (1 + n * 0.5)), true);
      return {
        ink: `<path d="${d}" fill="none" stroke="${pack.rippleInk}" stroke-opacity="${ring.opacity}" stroke-width="${2 * ring.reach + ring.width}" stroke-dasharray="${ring.dash}" stroke-linecap="round" stroke-linejoin="round"/>`,
        cover: `<path d="${d}" fill="none" stroke="${pack.sea}" stroke-width="${2 * ring.reach - ring.width}" stroke-linejoin="round"/>`,
      };
    };
    const together = lands.filter((land) => land.blend).map(one);
    const alone = lands.filter((land) => !land.blend).map(one);
    return [
      ...together.map((r) => r.ink),
      ...together.map((r) => r.cover),
      ...alone.map((r) => r.ink + r.cover),
    ].join("");
  });
  return rings.join("");
}

function line(element: LineElement, pack: Pack, zoom: number) {
  const look = pack.line[element.line];
  const points = wobbled(element.points, element.smooth, false, element.id, pack.wobble * 0.8);
  const d = joined(points, false);
  const drawn =
    "ribbon" in look
      ? river(points, look.ribbon, element.id)
      : "track" in look
        ? road(points, look.track, element.id)
        : `<path d="${d}" fill="none" stroke="${look.stroke}" stroke-width="${look.width}" ${dashes(look.dash)} stroke-linecap="round" stroke-linejoin="round"/>`;
  return `${drawn}<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(16, 16 / zoom)}"/>`;
}

type Label = { x: number; y: number; size: number; style: string; lines: string[]; slant?: number };

function wrapped(name: string) {
  if (name.length <= LONGEST_LINE) return [name];
  const lines = [""];
  for (const word of name.split(/\s+/).flatMap((w) => w.match(/.{1,24}/gu) ?? [])) {
    const now = lines[lines.length - 1];
    if (!now) lines[lines.length - 1] = word;
    else if (now.length + word.length < LONGEST_LINE) lines[lines.length - 1] = `${now} ${word}`;
    else lines.push(word);
  }
  return lines.length > MOST_LINES ? [...lines.slice(0, MOST_LINES - 1), `${lines[MOST_LINES - 1]}…`] : lines;
}

function label(element: MapElement, name: string, pack: Pack, zoom: number): Label {
  const lines = wrapped(name.toUpperCase());
  const style = 'text-anchor="middle" font-weight="700"';
  if (element.kind === "region") {
    const [x, y] = labelPoint(element.points);
    return { x, y, size: Math.max(26, 14 / zoom), style, lines };
  }
  const size = Math.max(22, 13 / zoom);
  if (element.kind === "line") {
    const [x, y] = element.points[Math.floor(element.points.length / 3)];
    const { weight, slant } = pack.lineLabel;
    return { x: x + 14, y, size, style: `font-weight="${weight}"`, lines, slant };
  }
  const side = markerSize(pack, zoom);
  const below = element.image ? side * 1.3 * element.image.scale : side;
  return { x: element.x, y: element.y + below + 14, size, style, lines };
}

function boxAt({ x, y, size, lines, slant }: Label, down: number): Box {
  const width = Math.max(...lines.map((line) => line.length)) * (size * LETTER + 2);
  const left = slant === undefined ? x - width / 2 : x;
  return { x0: left, x1: left + width, y0: y + down - size, y1: y + down + (lines.length - 1) * size * LEADING + size * 0.2 };
}

function apart(labels: { of: MapElement; at: Label }[]) {
  const taken: Box[] = [];
  const free = (box: Box) => taken.every((t) => box.x1 < t.x0 || box.x0 > t.x1 || box.y1 < t.y0 || box.y0 > t.y1);
  const moved = new Map<Label, number>();
  for (const kind of ["marker", "line", "region"])
    for (const { of, at } of labels) {
      if (of.kind !== kind) continue;
      const height = at.size * LEADING * at.lines.length;
      const down = NUDGES.map((by) => by * height).find((by) => free(boxAt(at, by))) ?? 0;
      taken.push(boxAt(at, down));
      moved.set(at, down);
    }
  return moved;
}

function written({ x, y: at, size, style, lines, slant }: Label, down: number, pack: Pack) {
  const y = at + down;
  const place = slant === undefined ? `x="${x}" y="${y}"` : `transform="translate(${x} ${y}) skewX(${slant})"`;
  const left = slant === undefined ? x : 0;
  const text =
    lines.length === 1
      ? safe(lines[0])
      : lines.map((line, i) => `<tspan x="${left}" dy="${i ? size * LEADING : 0}">${safe(line)}</tspan>`).join("");
  return `<text ${place} font-family="${pack.labelFont}" font-size="${size}" fill="${pack.label}" stroke="${pack.halo}" stroke-opacity=".9" stroke-width="5" paint-order="stroke" style="pointer-events:none" letter-spacing="2" ${style}>${text}</text>`;
}

function border({ w, h }: MapDocument["canvas"], pack: Pack) {
  const { frame, compass } = pack;
  const cover = `width="${w}" height="${h}"`;
  const lines = frame.lines.map(
    ({ inset, width, opacity }) =>
      `<rect x="${inset}" y="${inset}" width="${w - 2 * inset}" height="${h - 2 * inset}" fill="none" stroke="${frame.ink}" stroke-width="${width}"${opacity ? ` stroke-opacity="${opacity}"` : ""}/>`,
  );
  const f = frame.width;
  return `<g style="pointer-events:none">${pack.above.map((fill) => `<rect ${cover} fill="${fill}"/>`).join("")}<path fill-rule="evenodd" d="M0 0H${w}V${h}H0Z M${f} ${f}H${w - f}V${h - f}H${f}Z" fill="${frame.fill}"/>${lines.join("")}<g transform="translate(${w - compass.inset} ${h - compass.inset})">${compass.art}</g></g>`;
}

export function renderMap(map: MapDocument, pack: Pack, look: Look) {
  const { canvas, background, elements } = map;
  const cover = `width="${canvas.w}" height="${canvas.h}"`;
  const regions = elements.filter(isRegion);
  const lands = regions.filter((r) => r.terrain === "land");
  const outlines = new Map(
    regions.map((r) => [
      r.id,
      pack.region[r.terrain].rough
        ? joined(wobbled(r.points, r.smooth, true, r.id, pack.wobble), true)
        : pathOf(r.points, r.smooth, true),
    ]),
  );
  const outline = (r: RegionElement) => outlines.get(r.id) ?? "";
  const defs = pack.defs.replace(/\{(\w+)\}/g, (_, name: string) => pack.textures[name]);
  const under = regions
    .filter((r) => r.blend && outlined(pack.region[r.terrain]))
    .map((r) => {
      const { stroke, width } = pack.region[r.terrain];
      return `<path d="${outline(r)}" fill="none" stroke="${stroke}" stroke-opacity="1" stroke-width="${width * 2}" stroke-linejoin="round"/>`;
    });
  const drawn = elements.map((e) => {
    const body =
      e.kind === "region"
        ? region(e, outline(e), pack.region[e.terrain])
        : e.kind === "line"
          ? line(e, pack, look.zoom)
          : marker(e, pack, look);
    return `<g data-id="${safe(e.id)}">${body}</g>`;
  });
  const labels = elements.flatMap((of) => {
    const name = look.zoom >= LABELS_FROM && look.nameOf(of);
    return name ? [{ of, at: label(of, name, pack, look.zoom) }] : [];
  });
  const moved = apart(labels);
  return [
    `<defs>${defs}</defs><rect ${cover} fill="${pack.sea}"/><rect ${cover} fill="${pack.below}" style="pointer-events:none"/>`,
    background.image &&
      `<image href="${safe(look.imageUrl(background.image))}" ${cover} preserveAspectRatio="none" opacity="${background.opacity}" style="pointer-events:none"/>`,
    `<clipPath id="landclip">${lands.map((land) => `<path d="${outline(land)}"/>`).join("")}</clipPath>`,
    !(background.image && background.opacity) && `<g style="pointer-events:none">${ripples(lands, pack)}</g>`,
    `<g style="pointer-events:none">${under.join("")}</g>`,
    ...drawn,
    ...labels.map(({ at }) => written(at, moved.get(at) ?? 0, pack)),
    border(canvas, pack),
  ]
    .filter(Boolean)
    .join("");
}
