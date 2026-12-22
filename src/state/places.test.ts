import { expect, test } from "vitest";
import { back, type Place, START, visit } from "./places";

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
  trail = visit(trail, at({ page: "Journal", entryId: "a", focus: true }));
  trail = visit(trail, at({ page: "Entities", entityId: "b", focus: true }));
  trail = back(trail);
  expect(trail.now).toMatchObject({ entryId: "a", focus: true });
  expect(back(trail).now).toMatchObject({ page: "Home", focus: false });
  expect(visit(trail, at({ page: "Journal", entryId: "a", creating: true, focus: true })).now.focus).toBe(false);
});
