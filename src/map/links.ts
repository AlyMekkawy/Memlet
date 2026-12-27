import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntityType } from "../api/bindings/EntityType";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { MapElement } from "../api/bindings/MapElement";
import { kindOf } from "../components/EntryRow";

export type Target = { entry: EntrySummary; name: string; kind: string; key: string };

export function targetsOf(entries: EntrySummary[], entities: EntitySummary[], types: EntityType[]): Target[] {
  const owners = new Map(entities.map((e) => [e.entryId, e]));
  const names = new Map(types.map((t) => [t.key, t.name]));
  return entries
    .filter((entry) => !entry.deleted)
    .map((entry) => {
      const entity = owners.get(entry.id);
      if (!entity) return { entry, name: entry.title, kind: kindOf(entry), key: "" };
      return { entry, name: entity.name, kind: names.get(entity.typeKey) ?? entity.typeKey, key: entity.key };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function matching(targets: Target[], words: string) {
  const wanted = words.trim().toLowerCase();
  const rank = ({ name, key, kind }: Target) => {
    const texts = [name.toLowerCase(), key];
    if (texts.some((text) => text.startsWith(wanted))) return 0;
    return [...texts, kind.toLowerCase()].some((text) => text.includes(wanted)) ? 1 : 2;
  };
  return targets.filter((t) => rank(t) < 2).sort((a, b) => rank(a) - rank(b));
}

export function targetOf(targets: Target[], { link }: MapElement) {
  return link && "entryId" in link ? targets.find((t) => t.entry.id === link.entryId) : undefined;
}

export const nameIn = (targets: Target[]) => (e: MapElement) => e.name || (targetOf(targets, e)?.name ?? "");
