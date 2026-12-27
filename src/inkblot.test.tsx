import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Settings } from "./api/bindings/Settings";
import * as api from "./api/campaign";
import { deleteEntry } from "./api/entries";
import { linked } from "./editor/references";
import { preview } from "./state/entries";

const entry = (id: string, title: string, more: Partial<EntrySummary> = {}): EntrySummary => ({
  id, title, type: "note", deleted: false, updatedAt: "2026-12-20T10:00:00Z", status: null, sessionNumber: null, sessionDate: null, mood: null, isEntity: false, ...more,
});
const session = (n: number) => entry(`s${n}`, `Night ${n}`, { type: "session", sessionNumber: n, sessionDate: `2026-12-0${n}`, mood: 4 });
const entity = (n: number, name: string): EntitySummary => ({
  id: `e${n}`, entryId: `x${n}`, name, key: name.toLowerCase(), typeKey: "npc", description: "", deleted: false,
});

const data = vi.hoisted(() => ({ entries: [] as unknown[], entities: [] as unknown[], text: "" }));

vi.mock("./editor/Editor", () => ({
  default: ({ onChange }: { onChange: (text: string) => void }) => <textarea aria-label="Text" onChange={(e) => onChange(e.currentTarget.value)} />,
}));
vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(async () => undefined),
  closeCampaign: vi.fn(async () => undefined),
  revealCampaignFolder: vi.fn(async () => undefined),
  appVersion: vi.fn(async () => "0.1.0"),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  imageUrl: (id: string) => `image:${id}`,
  listPortraits: vi.fn(async () => [{ id: "p1", entryId: "x2", primary: true }]),
  listMaps: vi.fn(async () => [{ id: "m1", name: "Vale", imageId: "i", overlay: false }]),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => data.entries),
  getEntry: vi.fn(async (id: string) => ({
    entry: (data.entries as EntrySummary[]).find((e) => e.id === id),
    reflection: { mood: 4, standout: "", nextTime: "", notes: "" },
    entity: (data.entities as EntitySummary[]).find((e) => e.entryId === id) ?? null,
    text: data.text,
    revision: 1,
  })),
  createEntry: vi.fn(() => new Promise(() => undefined)),
  saveEntry: vi.fn(async () => ({ revision: 2 })),
  deleteEntry: vi.fn(async () => undefined),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => data.entities),
  listEntityTypes: vi.fn(async () => [{ key: "npc", name: "Character" }]),
  listMentions: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));

const settings: Settings = {
  recent: [], defaultFolder: null, reflections: true, zoom: 100, collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null }, shortcuts: {}, theme: "inkblot", ai: false, recordings: {}, engine: "builtin", backend: "auto", advanced: false, instructions: {}, people: [], timeline: true, model: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  data.text = "# Arrival\n\n**Met** [[Ana]] at the gate.\nThird line.";
  data.entities = [entity(1, "Ana"), entity(2, "Bram")];
  data.entries = [
    session(7),
    entry("t1", "The mayor lies", { type: "theory", status: "open" }),
    entry("t2", "Wolves talk", { type: "theory", status: "disproved" }),
    entry("n1", "Shopping"),
    entry("gone", "Old scrap", { deleted: true }),
    entry("x1", "Ana", { isEntity: true }),
    entry("x2", "Bram", { isEntity: true }),
    ...[1, 2, 3, 4, 5, 6].map(session),
  ];
  vi.mocked(api.getSettings).mockResolvedValue(settings);
});
afterEach(cleanup);

async function start(theme = "inkblot") {
  vi.mocked(api.getSettings).mockResolvedValue({ ...settings, theme });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("navigation", { name: "Pages" });
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const page = async (name: string) => fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name }));

test("HOME-01 HOME-02 Inkblot's Home shows the last entry, the latest sessions, entities and counts", async () => {
  await start();
  await button("Keep Writing");
  expect((await screen.findByText(/Met Ana at the gate/)).textContent).toBe("Arrival\nMet Ana at the gate.");
  const numbers = within(screen.getByRole("list", { name: "Latest sessions by number" })).getAllByRole("button");
  expect(numbers.map((b) => parseInt(b.textContent ?? ""))).toEqual([3, 4, 5, 6, 7, NaN]);
  expect(within(screen.getByRole("list", { name: "Newest sessions" })).getAllByRole("button").map((b) => b.dataset.row)).toEqual(["s7", "s6", "s5"]);
  expect(within(screen.getByRole("list", { name: "Recent entities" })).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Ana", "Bram", "All Entities"]);
  await button("Open Theories 1");
  await button("Loose Notes 1");
  await button("Maps 1");
  fireEvent.click(await button("Open Campaign Folder"));
  expect(api.revealCampaignFolder).toHaveBeenCalled();
  fireEvent.click(await button("Close Campaign"));
  await waitFor(() => expect(api.closeCampaign).toHaveBeenCalled());
});

test("HOME-01 NAV-08 Open Theories lists only open theories until that is switched off", async () => {
  await start();
  fireEvent.click(await button("Open Theories 1"));
  const list = within(await screen.findByRole("region", { name: "Entries" }));
  await list.findByRole("button", { name: /The mayor lies/ });
  expect(list.queryByRole("button", { name: /Wolves talk/ })).toBeNull();
  expect(list.queryByRole("button", { name: /Shopping/ })).toBeNull();
  fireEvent.click(list.getByRole("checkbox", { name: "Only open theories" }));
  await list.findByRole("button", { name: /Wolves talk/ });
});

test("ENTRY-13 the Journal's strip holds the recent entries, moves with the arrow keys and opens the full list", async () => {
  await start();
  await page("Journal");
  const strip = within(await screen.findByRole("list", { name: "Recent entries" }));
  await waitFor(() => expect(strip.getByRole("button", { current: true }).dataset.row).toBe("s7"));
  const cards = strip.getAllByRole("button");
  expect(cards.map((b) => b.dataset.row)).not.toContain("gone");
  expect(cards.map((b) => b.dataset.row)).not.toContain("x1");
  cards[0].focus();
  fireEvent.keyDown(cards[0], { key: "ArrowRight" });
  expect(document.activeElement).toBe(cards[1]);
  fireEvent.keyDown(cards[1], { key: "ArrowLeft" });
  expect(document.activeElement).toBe(cards[0]);
  expect(screen.queryByRole("region", { name: "Entries" })).toBeNull();
  fireEvent.click(await button("All Entries"));
  const list = within(await screen.findByRole("region", { name: "Entries" }));
  list.getByRole("searchbox", { name: "Filter by title" });
  list.getByRole("checkbox", { name: "Include deleted entries" });
  fireEvent.click(cards[1]);
  await waitFor(() => expect(strip.getByRole("button", { current: true }).dataset.row).toBe("t1"));
  expect(screen.getByRole("region", { name: "Entries" })).toBeTruthy();
});

test("ENTRY-11 in Inkblot deleting is an icon with a name, and still asks first", async () => {
  await start();
  await page("Journal");
  const remove = await button("Delete Entry");
  expect(remove.textContent).toBe("");
  expect(remove.title).toBe("Delete Entry");
  expect(remove.querySelector("svg")).toBeTruthy();
  fireEvent.click(remove);
  expect(deleteEntry).not.toHaveBeenCalled();
  expect((await button("Keep")).textContent).toBe("Keep");
  fireEvent.click(await button("Delete"));
  await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith("s7"));
});

test("SET-01 no page of Inkblot has an underlined text button, and the book keeps all of them", async () => {
  await start();
  for (const name of ["Journal", "Entities", "Map", "Settings", "Home"]) {
    await page(name);
    await waitFor(() => expect(document.querySelector(".at-action")).toBeTruthy());
    expect(document.querySelectorAll(".at-textlink").length, name).toBe(0);
  }
  cleanup();
  await start("book");
  expect((await button("New Session")).className).toBe("at-textlink");
  expect((await button("New Session")).title).toBe("");
  expect(document.querySelector(".at-action")).toBeNull();
});

test("ENT-08 Inkblot's entity page shows the portrait or a letter, other entities and every control", async () => {
  await start();
  fireEvent.click(await button("Ana"));
  await screen.findByRole("textbox", { name: "Name" });
  expect(document.querySelector(".ink-portrait")?.textContent).toBe("A");
  for (const name of ["All Entities", "New Entity", "Focus Mode", "Pop Out", "Delete Entity", "Add Pictures…"]) await button(name);
  screen.getByRole("combobox", { name: "Entity type" });
  screen.getByRole("textbox", { name: "Visual description" });
  screen.getByRole("textbox", { name: "Lookup key" });
  screen.getByRole("heading", { name: /Mentioned In/ });
  fireEvent.click(await button("Bram"));
  expect((await screen.findByRole("img", { name: "Picture of Bram" })).getAttribute("src")).toBe("image:p1");
  fireEvent.click(await button("New Entity"));
  await screen.findByRole("heading", { name: "New Entity" });
});

test("REF-01 In This Note follows the text and opens the entity", async () => {
  await start();
  await page("Journal");
  const panel = within(await screen.findByRole("complementary", { name: "In This Note" }));
  await panel.findByRole("button", { name: /Ana/ });
  panel.getByText("One name linked.");
  fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value: "[[ana]] and [[Bram]] and [[Bram]] and [[Nobody]]" } });
  await panel.findByText("2 names linked.");
  fireEvent.click(panel.getByRole("button", { name: /Bram/ }));
  await screen.findByRole("textbox", { name: "Name" });
});

test("REF-01 linked names are found once, in order, without unknown or deleted ones", () => {
  const known = [entity(1, "Ana"), entity(2, "Bram"), { ...entity(3, "Cole"), deleted: true }];
  expect(linked("[[Bram]] ![[Ana]] [[ana]] [[BRAM]] [[Cole]] [[x]]", known).map((e) => e.name)).toEqual(["Bram", "Ana"]);
});

test("HOME-01 the preview is the first two lines with words, without Markdown", () => {
  expect(preview("\n---\n- [ ] ==one==\n\n> two\nthree")).toBe("one\ntwo");
  expect(preview("")).toBe("");
});
