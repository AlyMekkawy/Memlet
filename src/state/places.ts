import { type RefObject, useEffect, useLayoutEffect } from "react";
import type { PageKind } from "../api/bindings/PageKind";

export const TABS = ["Home", "Journal", "Entities", "Map", "Sessions"] as const;

export const TOOLS = ["Import", "Recovery", "Settings"] as const;
export const PAGES = [...TABS, "Search", ...TOOLS] as const;

export type Side = "left" | "right";
export type Panes = Record<Side, string | null>;
export const ALONE: Panes = { left: null, right: null };

export type Search = { words: string; kind: PageKind | null };
export const NO_WORDS: Search = { words: "", kind: null };

export type View = { x: number; y: number; z: number };
export type Kept = {
  query?: string;
  type?: string;
  deleted?: boolean;
  month?: string | null;
  mood?: number | null;
  view?: View;
  region?: number | null;
  scroll?: Record<string, number>;
  writing?: boolean;
};
export type Keeping = { kept: Kept; keep: RefObject<Kept> };

export type Place = {
  page: (typeof PAGES)[number];
  entryId: string | null;
  entityId: string | null;
  mapId: string | null;
  creating: boolean;
  fresh: boolean;
  focus: Panes | null;
  search: Search;
  kept: Kept;
};
type Trail = { now: Place; past: Place[] };
export type Landing = { write: boolean; back?: string | null };
export const cursors = new Map<string, { anchor: number; head: number }>();

const MAX_PAST = 50;

export const START: Trail = {
  now: { page: "Home", entryId: null, entityId: null, mapId: null, creating: false, fresh: false, focus: null, search: NO_WORDS, kept: {} },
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

function inside({ query, type, deleted, month, mood, scroll }: Kept): Kept {
  const kept = { query, type, deleted, month, mood, scroll: { ...scroll, page: 0, facts: 0 } };
  return Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined));
}

export function visit({ now, past }: Trail, wanted: Place): Trail {
  const next = settle(wanted);
  if (!same(now, next)) next.kept = now.page === next.page ? inside(next.kept) : {};
  if (same(now, next)) return { now: { ...next, fresh: next.fresh || now.fresh }, past };
  if (!now.creating) return { now: next, past: [...past, now].slice(-MAX_PAST) };
  const last = past[past.length - 1];
  return { now: next, past: last && same(last, next) ? past.slice(0, -1) : past };
}

export const back = (trail: Trail): Trail => {
  const last = trail.past[trail.past.length - 1];
  return last ? { now: settle({ ...last, fresh: false, focus: trail.now.focus }), past: trail.past.slice(0, -1) } : trail;
};

export function useKeep(keep: RefObject<Kept>, now: Kept) {
  useEffect(() => void (keep.current = now));
  useEffect(() => () => void (keep.current = {}), [keep]);
}

const PATIENCE = 2000;
const INPUTS = ["keydown", "pointerdown", "wheel"];
const PAGES_OF_ENTRIES = ".app-focus-main, .at-leaf-right";

export function scrolls(main: HTMLElement | null): Kept {
  const parts = [...(main?.parentElement?.querySelectorAll<HTMLElement>("[data-scroll]") ?? [])];
  const text = main?.querySelector(PAGES_OF_ENTRIES)?.querySelector(".cm-content");
  return {
    scroll: Object.fromEntries(parts.map((part) => [part.dataset.scroll, part.scrollTop])),
    writing: text !== null && text !== undefined && text === document.activeElement,
  };
}

export function useLanding(main: RefObject<HTMLElement | null>, place: Place, landing: Landing) {
  useLayoutEffect(() => {
    const page = main.current;
    if (!page) return;
    const find = (selector: string) => page.parentElement?.querySelector<HTMLElement>(selector);
    const region = (open(place) && find(PAGES_OF_ENTRIES)) || page;
    const idle = () => [document.body, page, region].includes(document.activeElement as HTMLElement);
    const wanted = Object.entries(place.kept.scroll ?? {});
    const until = performance.now() + PATIENCE;
    let frame = 0;

    const stop = () => {
      cancelAnimationFrame(frame);
      INPUTS.forEach((type) => window.removeEventListener(type, stop, true));
    };
    const land = () => {
      const short = wanted.filter(([name, top]) => {
        const part = find(`[data-scroll="${name}"]`);
        if (part) part.scrollTop = top;
        return (part?.scrollTop ?? 0) < top - 1;
      });
      const row = landing.back && idle() ? find(`[data-row="${landing.back}"]`) : null;
      row?.focus({ preventScroll: true });
      const waiting = short.length > 0 || (landing.back && !row && idle());
      if (waiting && performance.now() < until) frame = requestAnimationFrame(land);
      else stop();
    };

    if (idle()) region.focus({ preventScroll: true });
    INPUTS.forEach((type) => window.addEventListener(type, stop, true));
    land();
    return stop;
  }, [landing]);
}
