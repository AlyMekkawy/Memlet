import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntityType } from "../api/bindings/EntityType";
import { listEntities, listEntityTypes, onEntitiesChanged } from "../api/entities";
import { onEntryChanged } from "../api/entries";
import { useReloading } from "./entries";

export type Entities = { entities: EntitySummary[]; types: EntityType[] };

const EMPTY: Entities = { entities: [], types: [] };

const load = async () => {
  const [entities, types] = await Promise.all([listEntities(), listEntityTypes()]);
  return { entities, types };
};

const watch = (run: () => void) => {
  const stops = [onEntryChanged(run), onEntitiesChanged(run)];
  return () => stops.forEach((stop) => stop());
};

export function useEntities() {
  const { value, error } = useReloading(load, EMPTY, watch);
  return { ...value, error };
}

export function suggestKey(name: string, entities: EntitySummary[]) {
  const base = name
    .replace(/[[\]\r\n]/g, "")
    .trim()
    .toLowerCase();
  const taken = new Set(entities.filter((e) => !e.deleted).map((e) => e.key));
  let key = base;
  for (let n = 2; base !== "" && taken.has(key); n += 1) key = `${base} ${n}`;
  return key;
}
