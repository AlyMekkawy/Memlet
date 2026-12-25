import { expect, test } from "vitest";
import { ALONE, back, type Place, put, START, visit } from "./places";

const at = (part: Partial<Place>): Place => ({ ...START.now, ...part });

test("NAV-05 a form or the same place twice leaves no step behind", () => {
  const entry = at({ page: "Journal", entryId: "a" });
  let trail = visit(START, entry);
  trail = visit(trail, at({ page: "Journal", entryId: "a", entityId: "x" }));
  expect(trail.past).toHaveLength(1);
  trail = visit(trail, at({ page: "Journal", entryId: "a", creating: true }));
  expect(back(trail).now.creating).toBe(false);
  const made = visit(trail, at({ page: "Journal", entryId: "new" }));
  expect(back(made).now.entryId).toBe("a");
  const typing = visit(made, at({ page: "Journal", entryId: "new", focus: ALONE }));
  expect(typing.now.fresh).toBe(false);
  const cancelled = visit(trail, entry);
  expect(back(cancelled).now.page).toBe("Home");
});

test("NAV-05 the last 50 places are kept, and Back at the start does nothing", () => {
  let trail = START;
  for (let n = 0; n < 60; n += 1) trail = visit(trail, at({ page: "Journal", entryId: `${n}` }));
  expect(trail.past).toHaveLength(50);
  for (let n = 0; n < 60; n += 1) trail = back(trail);
  expect(trail.now.entryId).toBe("9");
});

test("FOCUS-02 Back moves between entries inside focus mode and leaves it at any other page", () => {
  let trail = visit(START, at({ page: "Journal", entryId: "a" }));
  trail = visit(trail, at({ page: "Journal", entryId: "a", focus: ALONE }));
  trail = visit(trail, at({ page: "Entities", entityId: "b", focus: { left: "a", right: "c" } }));
  trail = back(trail);
  expect(trail.now).toMatchObject({ entryId: "a", focus: { left: null, right: "c" } });
  expect(back(trail).now).toMatchObject({ page: "Home", focus: null });
  expect(visit(trail, at({ page: "Journal", entryId: "a", creating: true, focus: ALONE })).now.focus).toBeNull();
});

test("FOCUS-04 FOCUS-05 each side holds one entry and no entry is open twice", () => {
  const main = at({ page: "Journal", entryId: "a", focus: ALONE });
  const left = put(main, "b", "left");
  expect(left.focus).toEqual({ left: "b", right: null });
  expect(put(left, "a", "right")).toBe(left);
  expect(put(left, "b", "right").focus).toEqual({ left: null, right: "b" });
  const both = put(left, "c", "right");
  expect(put(both, "c", "left").focus).toEqual({ left: "c", right: "b" });
  expect(put(both, "d", "left").focus).toEqual({ left: "d", right: "c" });
  expect(put(both, null, "left").focus).toEqual({ left: null, right: "c" });
  expect(visit(START, { ...both, entryId: "c" }).now.focus).toEqual({ left: "b", right: null });
});

test("NAV-05 ENT-06 the entity picked in Stub stays picked after its page was open", () => {
  const list = { now: at({ page: "Entities", kept: { chosen: "a" } }), past: [] };
  const opened = visit(list, { ...list.now, entityId: "a" });
  expect(opened.now.kept).toEqual({ chosen: "a", scroll: { page: 0, facts: 0 } });
  expect(back(opened).now.kept.chosen).toBe("a");
});

test("NAV-05 a page's filters stay while you move inside it, but not its place in the entry you left", () => {
  const kept = { query: "tom", scroll: { list: 600, page: 300 }, region: 2, writing: true };
  const first = { now: at({ page: "Journal", entryId: "a", kept }), past: [] };
  const second = visit(first, { ...first.now, entryId: "b" });
  expect(second.now.kept).toEqual({ query: "tom", scroll: { list: 600, page: 0, facts: 0 } });
  expect(back(second).now.kept).toEqual(kept);
  expect(visit(first, { ...first.now, focus: ALONE }).now.kept).toEqual(kept);
});
