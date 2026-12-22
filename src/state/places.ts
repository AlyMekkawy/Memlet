export const TABS = ["Home", "Journal", "Entities", "Sessions"] as const;

export const PAGES = [...TABS, "Settings"] as const;

export type Place = {
  page: (typeof PAGES)[number];
  entryId: string | null;
  entityId: string | null;
  creating: boolean;
};
type Trail = { now: Place; past: Place[] };

const MAX_PAST = 50;

export const START: Trail = {
  now: { page: "Home", entryId: null, entityId: null, creating: false },
  past: [],
};

const open = (p: Place) => (p.page === "Journal" ? p.entryId : p.page === "Entities" ? p.entityId : null);
const same = (a: Place, b: Place) => a.page === b.page && a.creating === b.creating && open(a) === open(b);

export function visit({ now, past }: Trail, next: Place): Trail {
  if (same(now, next)) return { now: next, past };
  if (!now.creating) return { now: next, past: [...past, now].slice(-MAX_PAST) };
  const last = past[past.length - 1];
  return { now: next, past: last && same(last, next) ? past.slice(0, -1) : past };
}

export const back = (trail: Trail): Trail => {
  const last = trail.past[trail.past.length - 1];
  return last ? { now: last, past: trail.past.slice(0, -1) } : trail;
};
