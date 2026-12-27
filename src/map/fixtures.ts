import type { MapDocument } from "../api/bindings/MapDocument";
import type { MapElement } from "../api/bindings/MapElement";
import type { Point } from "./geometry";

type Region = Extract<MapElement, { kind: "region" }>;
type Line = Extract<MapElement, { kind: "line" }>;
type Marker = Extract<MapElement, { kind: "marker" }>;

export const region = (id: string, points: Point[], more: Partial<Region> = {}): Region => ({
  kind: "region",
  id,
  name: "",
  terrain: "land",
  smooth: false,
  blend: true,
  link: null,
  points,
  ...more,
});
export const line = (id: string, points: Point[], more: Partial<Line> = {}): Line => ({
  kind: "line",
  id,
  name: "",
  line: "road",
  smooth: false,
  link: null,
  points,
  ...more,
});
export const marker = (id: string, x: number, y: number, more: Partial<Marker> = {}): Marker => ({
  kind: "marker",
  id,
  name: "",
  icon: "landmark",
  x,
  y,
  image: null,
  link: null,
  ...more,
});
export const mapOf = (...elements: MapElement[]): MapDocument => ({
  canvas: { w: 2000, h: 1500 },
  style: "inked",
  background: { image: null, opacity: 1 },
  elements,
});
export const square = (x: number, y: number, side: number): Point[] => [
  [x, y],
  [x + side, y],
  [x + side, y + side],
  [x, y + side],
];

export const SAMPLE = mapOf(
  region(
    "r1",
    [[260, 420], [430, 250], [720, 210], [1000, 260], [1230, 200], [1500, 300], [1640, 520], [1560, 800], [1380, 960], [1250, 1210], [960, 1280], [700, 1180], [540, 980], [330, 880], [220, 640]],
    { name: "Elara's Reach", smooth: true },
  ),
  region("r2", [[420, 560], [560, 470], [760, 500], [840, 640], [760, 800], [580, 840], [450, 740]], {
    name: "Dread Wood",
    terrain: "forest",
    smooth: true,
    link: { entryId: "p-dread" },
  }),
  region("r3", [[1020, 330], [1180, 290], [1330, 360], [1380, 470], [1250, 540], [1090, 500]], {
    name: "Spine Mountains",
    terrain: "mountain",
  }),
  region("r4", [[1070, 810], [1180, 750], [1300, 790], [1320, 900], [1200, 960], [1090, 920]], {
    name: "Lake Orrin",
    terrain: "water",
    smooth: true,
    link: { entryId: "p-orrin" },
  }),
  region("r5", [[1260, 980], [1420, 930], [1520, 1040], [1440, 1150], [1300, 1130]], {
    name: "Sandfall",
    terrain: "desert",
    smooth: true,
  }),
  line("l1", [[1180, 430], [1120, 540], [1070, 640], [1040, 740], [1000, 860], [960, 980], [930, 1100], [940, 1260]], {
    name: "Silver River",
    line: "river",
    smooth: true,
  }),
  line("l2", [[600, 780], [760, 900], [900, 980], [1060, 1040], [1240, 1060], [1400, 1000]], {
    name: "Old Road",
    smooth: true,
  }),
  marker("m1", 620, 930, { name: "Elara", icon: "city", link: { entryId: "p-elara" } }),
  marker("m2", 945, 1275, { name: "Port Veyra", icon: "port", link: { entryId: "p-veyra" } }),
  marker("m3", 850, 760, { name: "Sunken Vault", icon: "dungeon" }),
  marker("m4", 1400, 340, { name: "Fort Dunmar", icon: "fort", link: { entryId: "p-dunmar" } }),
);
