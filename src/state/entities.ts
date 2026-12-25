import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntityType } from "../api/bindings/EntityType";
import { listEntities, listEntityTypes, onEntitiesChanged } from "../api/entities";
import { onEntryChanged } from "../api/entries";
import { useReloading } from "./entries";

type Loaded = { entities: EntitySummary[]; types: EntityType[] };
export type Entities = Loaded & { ready: boolean; error: string };

const EMPTY: Loaded = { entities: [], types: [] };

const load = async () => {
  const [entities, types] = await Promise.all([listEntities(), listEntityTypes()]);
  return { entities, types };
};

export const watch = (run: () => void) => {
  const stops = [onEntryChanged(run), onEntitiesChanged(run)];
  return () => stops.forEach((stop) => stop());
};

export function useEntities(): Entities {
  const { value, error } = useReloading(load, EMPTY, watch);
  return { ...value, ready: value !== EMPTY, error };
}

export function initials(name: string) {
  const letters = name.split(/\s+/).flatMap((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? []);
  const [first = [...name.trim()][0] ?? ""] = letters;
  const last = letters.length > 1 && first.toLowerCase() !== first.toUpperCase() ? letters[letters.length - 1] : "";
  return (first + last).toUpperCase();
}

export function suggestKey(name: string, entities: EntitySummary[]) {
  const base = name
    .replace(/[[\]\r\n]/g, "")
    .trim()
    .toLowerCase();
  const taken = new Set(entities.filter((e) => !e.deleted).flatMap((e) => [e.key, e.name.trim().toLowerCase()]));
  let key = base;
  for (let n = 2; base !== "" && taken.has(key); n += 1) key = `${base} ${n}`;
  return key;
}

export function nameTaken(key: string, entities: EntitySummary[], self?: string) {
  const wanted = key.trim().toLowerCase();
  const other = entities.find((e) => !e.deleted && e.id !== self && e.name.trim().toLowerCase() === wanted);
  return other ? `Links that use the name “${other.name.trim()}” will open this one instead.` : "";
}
