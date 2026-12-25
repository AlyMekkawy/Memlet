import { expect, test } from "vitest";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntryFull } from "../api/bindings/EntryFull";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { firstLinks, mostShared, quotes, tiesOf } from "./ties";

const entity = (n: number, name: string, deleted = false): EntitySummary => ({
  id: `e${n}`, entryId: `x${n}`, name, key: name.toLowerCase(), typeKey: "place", description: "", deleted,
});
const [mill, key, tobin, reeve] = [entity(0, "Mill"), entity(1, "Key"), entity(2, "Tobin"), entity(3, "Reeve", true)];
const all = [mill, key, tobin, reeve];

const summary = (id: string, more: Partial<EntrySummary> = {}): EntrySummary => ({
  id, title: id, type: "note", deleted: false, updatedAt: "2026-12-20T10:00:00Z", status: null, sessionNumber: null, sessionDate: null, mood: null, isEntity: id.startsWith("x"), ...more,
});
const page = (id: string, text: string, more: Partial<EntrySummary> = {}): EntryFull => ({
  entry: summary(id, more), text, entity: null, revision: 1, reflection: { mood: null, standout: "", nextTime: "", notes: "" },
});
const ties = (...pages: EntryFull[]) => tiesOf(mill, pages, all).map((t) => [t.entity.name, t.pages.map((p) => p.entry.id)]);

test("REF-02 entities are tied by the entries that link both, counted once an entry, most first", () => {
  expect(ties(page("n1", "[[mill]] and [[tobin]], [[tobin]]"), page("n2", "[[Tobin]], [[key]], [[mill]]"))).toEqual([["Tobin", ["n1", "n2"]], ["Key", ["n2"]]]);
});

test("REF-02 no shared entry is no tie", () => {
  expect(ties()).toEqual([]);
  expect(ties(page("n1", "Only the [[mill]]."), page("n2", "[[key]] and [[tobin]]"))).toEqual([]);
});

test("REF-02 a page of one entity that links the other ties them, either way round", () => {
  expect(ties(page("x0", "Opened by the [[key]]."))).toEqual([["Key", ["x0"]]]);
  expect(ties(page("x2", "Rows to the [[mill]] with a [[key]]."))).toEqual([["Key", ["x2"]], ["Tobin", ["x2"]]]);
});

test("REF-02 a deleted entity or entry ties nothing, and an entity is never tied to itself", () => {
  expect(ties(page("n1", "[[mill]] [[reeve]]"), page("x3", "[[mill]]", { deleted: true }), page("n2", "[[mill]] [[key]]", { deleted: true }))).toEqual([]);
  expect(ties(page("x0", "The [[mill]] itself."))).toEqual([]);
  expect(tiesOf(reeve, [page("x3", "[[key]]")], all)).toEqual([]);
});

const told = (text: string) => quotes(text, [mill, key], all).map((said) => said.map((p) => (p.hit ? `<${p.text}>` : p.text)).join(""));

test("REF-02 only the sentences that name one of the two are quoted, with their names marked", () => {
  expect(told("# At the [[mill]]\n\nWe were tired. The [[key]] fits the [[mill]]! Why?\n- **[[Tobin]]** has the [[key]]")).toEqual([
    "At the <Mill>", "The <Key> fits the <Mill>!", "Tobin has the <Key>",
  ]);
  expect(told("Nothing about [[tobin]].")).toEqual([]);
});

test("REF-02 a full stop inside a link does not end the sentence", () => {
  const saint = entity(9, "St. Mary");
  expect(quotes("Past [[st. mary]] we ran. Then slept.", [saint], [saint])).toEqual([[{ text: "Past ", hit: false }, { text: "St. Mary", hit: true }, { text: " we ran.", hit: false }]]);
});

test("REF-01 the first link to each entity is found by its place in the text", () => {
  const text = "A [[key]], a [[mill]], the [[key]], [[reeve]].";
  expect([...firstLinks(text, all)]).toEqual([["x1", text.indexOf("key")], ["x0", text.indexOf("mill")]]);
});

test("REF-02 the related theory is the open one that shares the most names, the last edited first", () => {
  const theory = (id: string, status: string | null, updatedAt = "2026-12-01T10:00:00Z") => summary(id, { type: "theory", status, updatedAt });
  const [a, b, done, self] = [theory("a", "open"), theory("b", null, "2026-12-02T10:00:00Z"), theory("done", "disproved"), theory("self", "open")];
  expect(mostShared([[done, self, summary("n1")], [done, self]], "self")).toBeUndefined();
  expect(mostShared([[a, b, self]], "self")?.id).toBe("b");
  expect(mostShared([[a, b, done], [a, done]], "self")?.id).toBe("a");
});
