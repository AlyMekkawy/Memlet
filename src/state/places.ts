import type { PageKind } from "../api/bindings/PageKind";

export const TABS = ["Home", "Journal", "Entities", "Map", "Sessions"] as const;

export const TOOLS = ["Import", "Recovery", "Settings"] as const;
export const PAGES = [...TABS, "Search", ...TOOLS] as const;

export type Side = "left" | "right";
export type Panes = Record<Side, string | null>;
export const ALONE: Panes = { left: null, right: null };

export type Search = { words: string; kind: PageKind | null };
export const NO_WORDS: Search = { words: "", kind: null };

export type Place = {
  page: (typeof PAGES)[number];
  entryId: string | null;
  entityId: string | null;
  mapId: string | null;
  creating: boolean;
  fresh: boolean;
  focus: Panes | null;
  search: Search;
};
type Trail = { now: Place; past: Place[] };
export type Landing = { write: boolean };
export const cursors = new Map<string, { anchor: number; head: number }>();

const MAX_PAST = 50;

export const START: Trail = {
  now: { page: "Home", entryId: null, entityId: null, mapId: null, creating: false, fresh: false, focus: null, search: NO_WORDS },
  past: [],
};

export const open = (p: Place) => (p.page === "Journal" ? p.entryId : p.page === "Entities" ? p.entityId : null);
const same = (a: Place, b: Place) =>
  a.page === b.page && a.creating === b.creating && open(a) === open(b) && (a.page !== "Map" || a.mapId === b.mapId);

function settle(p: Place): Place {
  const id = open(p);
  if (!p.focus || !id || p.creating) return { ...p, focus: null };
  const { left, right } = p.focus;
  return { ...p, focus: { left: left === id ? null : left, right: right === id ? null : right } };
}

export function put(p: Place, id: string | null, side: Side): Place {
  if (!p.focus || id === open(p) || p.focus[side] === id) return p;
  const { left, right } = p.focus;
  if (id && [left, right].includes(id)) return { ...p, focus: { left: right, right: left } };
  return { ...p, focus: { ...p.focus, [side]: id } };
}

export function visit({ now, past }: Trail, wanted: Place): Trail {
  const next = settle(wanted);
  if (same(now, next)) return { now: { ...next, fresh: next.fresh || now.fresh }, past };
  if (!now.creating) return { now: next, past: [...past, now].slice(-MAX_PAST) };
  const last = past[past.length - 1];
  return { now: next, past: last && same(last, next) ? past.slice(0, -1) : past };
}

export const back = (trail: Trail): Trail => {
  const last = trail.past[trail.past.length - 1];
  return last ? { now: settle({ ...last, fresh: false, focus: trail.now.focus }), past: trail.past.slice(0, -1) } : trail;
};
