import { useCallback, useMemo } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntryFull } from "../api/bindings/EntryFull";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Piece } from "../api/bindings/Piece";
import { messageOf } from "../api/campaign";
import { listMentions } from "../api/entities";
import { getEntry } from "../api/entries";
import { findLinks, linked, matcher } from "../editor/references";
import { watch } from "./entities";
import { unmarked, useReloading } from "./entries";

export type Tie = { entity: EntitySummary; pages: EntryFull[] };

const NONE: EntryFull[] = [];
const START = { pages: NONE, unread: "" };

export const countOf = ({ pages }: Tie) => `${pages.length} ${pages.length === 1 ? "entry" : "entries"}`;

export function tiesOf(self: EntitySummary, pages: EntryFull[], entities: EntitySummary[]): Tie[] {
  const found = new Map<string, Tie>();
  for (const page of self.deleted ? NONE : pages) {
    const { id, deleted } = page.entry;
    const names = linked(page.text, entities);
    if (deleted || (id !== self.entryId && !names.some((e) => e.id === self.id))) continue;
    const owner = entities.find((e) => e.entryId === id && !e.deleted);
    for (const entity of new Set(owner ? [...names, owner] : names)) {
      if (entity.id === self.id) continue;
      const tie = found.get(entity.id) ?? { entity, pages: [] };
      tie.pages.push(page);
      found.set(entity.id, tie);
    }
  }
  return [...found.values()].sort((a, b) => b.pages.length - a.pages.length || a.entity.name.localeCompare(b.entity.name));
}

export function useTies(self: EntitySummary | undefined, entities: EntitySummary[]) {
  const id = self?.entryId;
  const read = useCallback(async () => {
    if (!id) return START;
    const mentions = await listMentions(id);
    const read = await Promise.allSettled([...new Set([id, ...mentions.map((e) => e.id)])].map(getEntry));
    const failed = read.find((page) => page.status === "rejected");
    return { pages: read.flatMap((page) => (page.status === "fulfilled" ? [page.value] : [])), unread: failed ? messageOf(failed.reason) : "" };
  }, [id]);
  const { value, error } = useReloading(read, START, watch);
  const { pages, unread } = value;
  const ties = useMemo(() => (self ? tiesOf(self, pages, entities) : []), [self, pages, entities]);
  return { ties, error: error || unread };
}

export function quotes(text: string, wanted: EntitySummary[], entities: EntitySummary[]): Piece[][] {
  const match = matcher(entities);
  return text.split("\n").flatMap((line) => {
    const row = unmarked(line).trim();
    const links = findLinks(row).map(({ from, to }) => ({ from: from - 2, to: to + 2, raw: row.slice(from, to), entity: match(row.slice(from, to)).entity }));
    const ends = [...row.matchAll(/[.!?]["”’)]*(?=\s)/g)]
      .map((end) => end.index + end[0].length)
      .filter((at) => !links.some(({ from, to }) => from < at && at < to));
    return [...ends, row.length].flatMap((end, n) => {
      const inside = links.filter(({ from, to }) => from >= (ends[n - 1] ?? 0) && to <= end);
      if (!inside.some(({ entity }) => entity && wanted.includes(entity))) return [];
      const said: Piece[] = [];
      let at = ends[n - 1] ?? 0;
      while (row[at] === " ") at += 1;
      for (const { from, to, raw, entity } of inside) {
        said.push({ text: row.slice(at, from), hit: false }, { text: entity?.name ?? raw, hit: entity !== undefined && wanted.includes(entity) });
        at = to;
      }
      return [[...said, { text: row.slice(at, end), hit: false }].filter((piece) => piece.text !== "")];
    });
  });
}

export function firstLinks(text: string, entities: EntitySummary[]) {
  const match = matcher(entities);
  const found = new Map<string, number>();
  for (const { from, to } of findLinks(text)) {
    const id = match(text.slice(from, to)).entity?.entryId;
    if (id && !found.has(id)) found.set(id, from);
  }
  return found;
}

export function mostShared(mentions: EntrySummary[][], self: string): EntrySummary | undefined {
  const counts = new Map<string, { entry: EntrySummary; count: number }>();
  for (const entry of mentions.flat()) {
    if (entry.id === self || entry.type !== "theory" || (entry.status ?? "open") !== "open") continue;
    counts.set(entry.id, { entry, count: (counts.get(entry.id)?.count ?? 0) + 1 });
  }
  const [most] = [...counts.values()].sort((a, b) => b.count - a.count || b.entry.updatedAt.localeCompare(a.entry.updatedAt));
  return most?.entry;
}
