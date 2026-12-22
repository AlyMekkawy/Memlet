import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntityType } from "./api/bindings/EntityType";
import type { EntryFull } from "./api/bindings/EntryFull";
import * as api from "./api/entities";
import * as entriesApi from "./api/entries";
import { suggestKey } from "./state/entities";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(async () => ({
    recent: [],
    defaultFolder: null,
    reflections: true,
    collapsedGroups: [],
    editor: { text: null, background: null, accent: null, font: null, size: null },
  })),
  updateSettings: vi.fn(async () => ({})),
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(),
  getEntry: vi.fn(),
  saveEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
  onEntryChanged: vi.fn(),
  onReconcileFinished: () => () => undefined,
}));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  createEntity: vi.fn(),
  listEntityTypes: vi.fn(),
  saveEntityType: vi.fn(),
  deleteEntityType: vi.fn(),
  onEntitiesChanged: vi.fn(),
}));

const m = vi.mocked(api);
const e = vi.mocked(entriesApi);

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

let entities: EntitySummary[];
let types: EntityType[];
let pages: Map<string, EntryFull>;
let typesChanged: Set<() => void>;
let entryChanged: Set<(change: { id: string; revision: number }) => void>;

const tell = (id: string) => {
  const page = pages.get(id);
  entryChanged.forEach((run) => run({ id, revision: page?.revision ?? 1 }));
};

function page(id: string, title: string, isEntity: boolean, text = ""): EntryFull {
  const full: EntryFull = {
    entry: {
      id,
      title,
      type: "note",
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: null,
      sessionNumber: null,
      sessionDate: null,
      mood: null,
      isEntity,
    },
    reflection: { mood: null, standout: "", nextTime: "", notes: "" },
    text,
    revision: 1,
  };
  pages.set(id, full);
  return full;
}

function entity(name: string, typeKey: string, part: Partial<EntitySummary> = {}) {
  const key = name.toLowerCase();
  const made = { id: `n-${key}`, entryId: `p-${key}`, name, key, typeKey, description: "", deleted: false, ...part };
  entities.push(made);
  page(made.entryId, name, true).entry.deleted = made.deleted;
  return made;
}

beforeEach(() => {
  vi.clearAllMocks();
  entities = [];
  pages = new Map();
  typesChanged = new Set();
  entryChanged = new Set();
  types = [
    { key: "character", name: "Character", builtIn: true },
    { key: "place", name: "Place", builtIn: true },
    { key: "other", name: "Other", builtIn: true },
  ];
  m.listEntities.mockImplementation(async () => [...entities]);
  m.listEntityTypes.mockImplementation(async () => [...types]);
  m.onEntitiesChanged.mockImplementation((run) => {
    typesChanged.add(run);
    return () => void typesChanged.delete(run);
  });
  m.createEntity.mockImplementation(async (name, key, typeKey) => {
    const made = entity(name.trim(), typeKey, { key });
    tell(made.entryId);
    return pages.get(made.entryId) as EntryFull;
  });
  m.saveEntityType.mockImplementation(async (name, key) => {
    if (key) types = types.map((t) => (t.key === key ? { ...t, name } : t));
    else types.push({ key: name.toLowerCase(), name, builtIn: false });
    typesChanged.forEach((run) => run());
    return null;
  });
  m.deleteEntityType.mockImplementation(async (key) => {
    types = types.filter((t) => t.key !== key);
    typesChanged.forEach((run) => run());
    return null;
  });
  e.onEntryChanged.mockImplementation((run) => {
    entryChanged.add(run);
    return () => void entryChanged.delete(run);
  });
  e.listEntries.mockImplementation(async () => [...pages.values()].map((p) => p.entry));
  e.getEntry.mockImplementation(async (id) => pages.get(id) as EntryFull);
});

afterEach(cleanup);

async function openTab(name = "Entities") {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  const tabs = within(await screen.findByRole("navigation", { name: "Pages" }));
  fireEvent.click(tabs.getByRole("button", { name }));
  await screen.findByRole("heading", { name });
}

const cards = () => within(screen.getByRole("list", { name: "Entities" })).queryAllByRole("button");
const texts = () => cards().map((card) => [...card.children].map((part) => part.textContent));

test("ENT-06 cards show type, name and description, from A to Z", async () => {
  entity("Harbor", "place", { description: "smells of tar" });
  entity("elara Moon", "character", { description: "silver hair" });
  entity("Borin", "character");
  await openTab();
  await waitFor(() => expect(cards()).toHaveLength(3));
  expect(texts()).toEqual([
    ["Character", "Borin"],
    ["Character", "elara Moon", "silver hair"],
    ["Place", "Harbor", "smells of tar"],
  ]);
});

test("ENT-06 cards are filtered by name and type, and deleted ones only show when asked", async () => {
  entity("Harbor", "place");
  entity("Elara", "character");
  entity("Old Tom", "character", { deleted: true });
  await openTab();
  await waitFor(() => expect(cards()).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "character" } });
  expect(cards()).toHaveLength(1);
  fireEvent.click(screen.getByLabelText("Include deleted entities"));
  expect(texts()).toEqual([["Character", "Elara"], ["Character · Deleted", "Old Tom"]]);
  fireEvent.change(screen.getByLabelText("Filter by name"), { target: { value: " TOM " } });
  expect(cards()).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Filter by name"), { target: { value: "zzz" } });
  expect(screen.getByText("No entities here.")).toBeTruthy();
});

test("ENT-01 a new entity suggests its key from the name until you change it", async () => {
  entity("Tom", "other");
  await openTab();
  fireEvent.click(screen.getByRole("button", { name: "New Entity" }));
  const name = await screen.findByLabelText("Name");
  const key = screen.getByLabelText<HTMLInputElement>("Lookup key");
  fireEvent.change(name, { target: { value: "Tom" } });
  expect(key.value).toBe("tom 2");
  fireEvent.change(name, { target: { value: " Elara Moon " } });
  expect(key.value).toBe("elara moon");
  fireEvent.change(key, { target: { value: "elara" } });
  fireEvent.change(name, { target: { value: "Elara Sun" } });
  expect(key.value).toBe("elara");
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "place" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Entity" }));
  expect(await screen.findByDisplayValue("Elara Sun")).toBeTruthy();
  expect(m.createEntity).toHaveBeenCalledExactlyOnceWith("Elara Sun", "elara", "place");
});

test("ENT-03 a refused key keeps the form open and says why", async () => {
  await openTab();
  fireEvent.click(screen.getByRole("button", { name: "New Entity" }));
  m.createEntity.mockRejectedValueOnce({ message: "The lookup key “tom” already belongs to Tom." });
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Tom" } });
  fireEvent.click(screen.getByRole("button", { name: "Create Entity" }));
  expect((await screen.findByRole("alert")).textContent).toContain("already belongs to Tom");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("heading", { name: "Entities" })).toBeTruthy();
});

test("the gold button follows the page you are on", async () => {
  await openTab();
  expect(screen.queryByRole("button", { name: "New Entry" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Journal" }));
  expect(await screen.findByRole("button", { name: "New Entry" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "New Entity" })).toBeNull();
});

test("entity pages stay out of the Journal", async () => {
  entity("Elara", "character");
  page("n1", "Harbor notes", false);
  await openTab("Journal");
  expect(await screen.findByRole("button", { name: /Harbor notes/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Elara/ })).toBeNull();
});

test("ENT-11 your own types can be added, renamed and deleted beside the filter", async () => {
  await openTab();
  fireEvent.click(screen.getByRole("button", { name: "Edit Types" }));
  const added = screen.getByLabelText<HTMLInputElement>("New type");
  fireEvent.change(added, { target: { value: "Ship" } });
  fireEvent.click(screen.getByRole("button", { name: "Add Type" }));
  const name = await screen.findByLabelText("Rename Ship");
  expect(added.value).toBe("");
  expect(screen.queryByLabelText("Rename Character")).toBeNull();

  fireEvent.change(name, { target: { value: "Sky Ship" } });
  fireEvent.blur(name);
  expect(await screen.findByLabelText("Rename Sky Ship")).toBeTruthy();
  expect(m.saveEntityType).toHaveBeenLastCalledWith("Sky Ship", "ship");
  expect(within(screen.getByLabelText("Filter by type")).getByRole("option", { name: "Sky Ship" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Delete Sky Ship" }));
  await waitFor(() => expect(screen.queryByLabelText("Rename Sky Ship")).toBeNull());
});

test("ENT-11 ENT-12 a refused type change says why and puts the name back", async () => {
  types.push({ key: "ship", name: "Ship", builtIn: false });
  await openTab();
  fireEvent.click(screen.getByRole("button", { name: "Edit Types" }));
  const name = await screen.findByLabelText<HTMLInputElement>("Rename Ship");
  m.saveEntityType.mockRejectedValueOnce({ message: "There is already a type with this name." });
  fireEvent.change(name, { target: { value: "Place" } });
  fireEvent.blur(name);
  expect((await screen.findByRole("alert")).textContent).toBe("There is already a type with this name.");
  expect(name.value).toBe("Ship");
  m.deleteEntityType.mockRejectedValueOnce({ message: "1 entity uses this type." });
  fireEvent.click(screen.getByRole("button", { name: "Delete Ship" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("1 entity uses this type."));
});

test("ENT-01 key suggestions skip taken keys and characters a link can't hold", () => {
  const taken = (key: string, deleted = false) => ({ key, deleted }) as EntitySummary;
  expect(suggestKey(" [The] Harbor ", [])).toBe("the harbor");
  expect(suggestKey("Tom", [taken("tom"), taken("tom 2")])).toBe("tom 3");
  expect(suggestKey("Tom", [taken("tom", true)])).toBe("tom");
  expect(suggestKey("Элара", [])).toBe("элара");
  expect(suggestKey("  ", [taken("")])).toBe("");
});
