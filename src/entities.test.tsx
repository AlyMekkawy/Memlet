import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntityType } from "./api/bindings/EntityType";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { ReconcileFinished } from "./api/bindings/ReconcileFinished";
import type { EntrySummary } from "./api/bindings/EntrySummary";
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
    zoom: 100,
    collapsedGroups: [],
    editor: { text: null, background: null, accent: null, font: null, size: null },
    shortcuts: {},
    theme: "book",
  })),
  updateSettings: vi.fn(async () => ({})),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(),
  getEntry: vi.fn(),
  saveEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
  onEntryChanged: vi.fn(),
  onReconcileFinished: vi.fn(),
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  createEntity: vi.fn(),
  listEntityTypes: vi.fn(),
  saveEntityType: vi.fn(),
  deleteEntityType: vi.fn(),
  keyUsers: vi.fn(),
  renameKey: vi.fn(),
  listMentions: vi.fn(),
  onEntitiesChanged: vi.fn(),
}));

const m = vi.mocked(api);
const e = vi.mocked(entriesApi);

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

let entities: EntitySummary[];
let types: EntityType[];
let mentions: EntrySummary[];
let pages: Map<string, EntryFull>;
let typesChanged: Set<() => void>;
let reconciled: Set<(result: ReconcileFinished) => void>;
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
    entity: null,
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
  const full = page(made.entryId, name, true);
  full.entry.deleted = made.deleted;
  full.entity = made;
  return made;
}

function update(id: string, part: Partial<EntitySummary>) {
  const full = pages.get(id) as EntryFull;
  const known = Object.fromEntries(Object.entries(part).filter(([, value]) => value !== undefined));
  const next = { ...(full.entity as EntitySummary), ...known };
  entities = entities.map((n) => (n.entryId === id ? next : n));
  pages.set(id, { ...full, entity: next, revision: full.revision + 1 });
  tell(id);
}

beforeEach(() => {
  vi.clearAllMocks();
  entities = [];
  pages = new Map();
  typesChanged = new Set();
  reconciled = new Set();
  e.onReconcileFinished.mockImplementation((run) => {
    reconciled.add(run);
    return () => void reconciled.delete(run);
  });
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
  mentions = [];
  m.listMentions.mockImplementation(async () => [...mentions]);
  m.keyUsers.mockImplementation(async () => [...mentions]);
  m.renameKey.mockImplementation(async (entryId, key) => {
    update(entryId, { key: key.trim().toLowerCase() });
    return [...mentions];
  });
  e.saveEntry.mockImplementation(async (id, patch) => {
    await Promise.resolve();
    const full = pages.get(id) as EntryFull;
    if (patch.title) full.entry = { ...full.entry, title: patch.title };
    if (patch.text !== undefined) full.text = patch.text;
    update(id, {
      name: patch.title ?? full.entity?.name,
      typeKey: patch.entity?.typeKey ?? full.entity?.typeKey,
      description: patch.entity?.description ?? full.entity?.description,
    });
    return { revision: (pages.get(id) as EntryFull).revision, changed: true, conflictCopy: null };
  });
  const setDeleted = (deleted: boolean) => async (id: string) => {
    const full = pages.get(id) as EntryFull;
    full.entry = { ...full.entry, deleted };
    update(id, { deleted });
    return null;
  };
  e.deleteEntry.mockImplementation(setDeleted(true));
  e.restoreEntry.mockImplementation(setDeleted(false));
  e.onEntryChanged.mockImplementation((run) => {
    entryChanged.add(run);
    return () => void entryChanged.delete(run);
  });
  e.listEntries.mockImplementation(async () => [...pages.values()].map((p) => p.entry));
  e.getEntry.mockImplementation(async (id) => structuredClone(pages.get(id) as EntryFull));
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

test("NAV-06 the gold button makes a note on every page, and New Entity is on Entities", async () => {
  await openTab();
  expect(screen.getByRole("button", { name: "New Note" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "New Entity" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Journal" }));
  expect(await screen.findByRole("button", { name: "New Note" })).toBeTruthy();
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
  const taken = (key: string, deleted = false, name = key) => ({ key, name, deleted }) as EntitySummary;
  expect(suggestKey("Elara Moon", [taken("elara", false, " elara MOON ")])).toBe("elara moon 2");
  expect(suggestKey(" [The] Harbor ", [])).toBe("the harbor");
  expect(suggestKey("Tom", [taken("tom"), taken("tom 2")])).toBe("tom 3");
  expect(suggestKey("Tom", [taken("tom", true)])).toBe("tom");
  expect(suggestKey("Элара", [])).toBe("элара");
  expect(suggestKey("  ", [taken("")])).toBe("");
});

async function openCard(name: string) {
  await openTab();
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }));
  await screen.findByRole("region", { name: "Entity" });
}

test("ENT-08 REF-02 an entity's page shows its facts and mentions beside its text", async () => {
  entity("Elara", "character", { description: "silver hair" });
  page("p-elara", "Elara", true, "Owes money.").entity = entities[0];
  mentions = [page("s4", "Session 4", false).entry, page("p-tom", "Tom", true).entry];
  await openCard("Elara");
  const facts = within(screen.getByRole("region", { name: "Entity" }));
  expect(facts.getByLabelText<HTMLSelectElement>("Entity type").value).toBe("character");
  expect(facts.getByLabelText<HTMLInputElement>("Lookup key").value).toBe("elara");
  expect(facts.getByLabelText<HTMLTextAreaElement>("Visual description").value).toBe("silver hair");
  expect(await screen.findByText("Owes money.")).toBeTruthy();
  expect(screen.queryByLabelText("Entry type")).toBeNull();
  const order = [
    facts.getByRole("region", { name: "Pictures" }),
    facts.getByLabelText("Visual description"),
    facts.getByRole("heading", { level: 2, name: /Mentioned In/ }),
    facts.getByLabelText("Lookup key"),
  ];
  order.slice(1).forEach((part, n) =>
    expect(order[n].compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(),
  );

  fireEvent.click(await facts.findByRole("button", { name: /Session 4/ }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy());
  expect(await screen.findByDisplayValue("Session 4")).toBeTruthy();
});

test("REF-02 a mention inside another entity opens that entity", async () => {
  entity("Elara", "character");
  entity("Tom", "character");
  mentions = [(pages.get("p-tom") as EntryFull).entry];
  await openCard("Elara");
  fireEvent.click(await within(screen.getByRole("region", { name: "Entity" })).findByRole("button", { name: /Tom/ }));
  expect(await screen.findByDisplayValue("Tom")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "All Entities" }));
  expect(await screen.findByRole("heading", { name: "Entities" })).toBeTruthy();
});

test("ENT-08 ENT-09 type and description save by themselves", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  fireEvent.change(screen.getByLabelText("Entity type"), { target: { value: "place" } });
  await waitFor(() => expect(e.saveEntry).toHaveBeenLastCalledWith("p-elara", { entity: { typeKey: "place", description: "" } }, 1));
  const description = screen.getByLabelText("Visual description");
  fireEvent.change(description, { target: { value: "tall" } });
  await waitFor(
    () =>
      expect(e.saveEntry).toHaveBeenLastCalledWith(
        "p-elara",
        { entity: { typeKey: "place", description: "tall" } },
        expect.any(Number),
      ),
    { timeout: 2000 },
  );
});

test("ENT-10 a new name is saved on leaving the field, not while typing", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const name = await screen.findByLabelText("Name");
  fireEvent.change(name, { target: { value: "Quee" } });
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(e.saveEntry).not.toHaveBeenCalled();
  fireEvent.change(name, { target: { value: "Queen" } });
  fireEvent.blur(name);
  await waitFor(() => expect(e.saveEntry).toHaveBeenCalledExactlyOnceWith("p-elara", { title: "Queen" }, 1));
});

test("ENT-10 a blocked rename puts the old name back and names the entry", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  e.saveEntry.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "“Ledger” links here." });
  fireEvent.change(name, { target: { value: "Queen" } });
  fireEvent.blur(name);
  await waitFor(() => expect(name.value).toBe("Elara"));
  expect(screen.getByRole("alert").textContent).toContain("Ledger");
  expect(screen.getByRole("status").textContent).toBe("");
});

test("REF-05 a key change lists the entries first and only runs when confirmed", async () => {
  entity("Elara", "character");
  mentions = [page("s4", "Session 4", false).entry];
  await openCard("Elara");
  const key = screen.getByLabelText<HTMLInputElement>("Lookup key");
  expect(screen.queryByRole("button", { name: "Change Key…" })).toBeNull();
  fireEvent.change(key, { target: { value: "moon" } });
  fireEvent.click(screen.getByRole("button", { name: "Change Key…" }));
  const preview = within(await screen.findByRole("group", { name: "Change the lookup key" }));
  expect(preview.getByText("Session 4")).toBeTruthy();
  fireEvent.click(preview.getByRole("button", { name: "Cancel" }));
  expect(m.renameKey).not.toHaveBeenCalled();
  expect(key.value).toBe("elara");

  fireEvent.change(key, { target: { value: "moon" } });
  fireEvent.submit(key);
  fireEvent.click(await screen.findByRole("button", { name: "Change Key" }));
  await waitFor(() => expect(m.renameKey).toHaveBeenCalledExactlyOnceWith("p-elara", "moon"));
  await waitFor(() => expect(screen.queryByRole("group", { name: "Change the lookup key" })).toBeNull());
  expect(key.value).toBe("moon");
});

test("REF-05 an unused key changes straight away, and a taken one says so", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const key = screen.getByLabelText<HTMLInputElement>("Lookup key");
  m.keyUsers.mockRejectedValueOnce({ message: "The lookup key “tom” already belongs to Tom." });
  fireEvent.change(key, { target: { value: "tom" } });
  fireEvent.submit(key);
  expect((await screen.findByRole("alert")).textContent).toContain("belongs to Tom");
  fireEvent.change(key, { target: { value: "moon" } });
  fireEvent.submit(key);
  await waitFor(() => expect(m.renameKey).toHaveBeenCalledWith("p-elara", "moon"));
});

test("ENT-05 restoring asks for a new key when the old one is taken", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  await screen.findByLabelText("Name");
  fireEvent.click(screen.getByRole("button", { name: "Delete Entity" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  e.restoreEntry.mockRejectedValueOnce({ code: "KEY_TAKEN", message: "The lookup key “elara” already belongs to X." });
  entities.push({ ...entities[0], id: "x", entryId: "x", deleted: false });
  fireEvent.click(await screen.findByRole("button", { name: "Restore Entity" }));
  const field = await screen.findByLabelText<HTMLInputElement>("New lookup key");
  expect(field.value).toBe("elara 2");
  fireEvent.click(screen.getByRole("button", { name: "Restore Entity" }));
  await waitFor(() => expect(e.restoreEntry).toHaveBeenLastCalledWith("p-elara", "elara 2"));
  await waitFor(() => expect(screen.queryByLabelText("New lookup key")).toBeNull());
});

async function openText(text: string) {
  page("n1", "Harbor notes", false, text);
  await openTab("Journal");
  fireEvent.click(await screen.findByRole("button", { name: /Harbor notes/ }), { detail: 1 });
  await waitFor(() => expect(document.querySelector(".cm-content")).toBeTruthy());
}

const link = (name: string) =>
  waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>(".at-ref")].find((el) => el.textContent === name);
    expect(found).toBeTruthy();
    return found as HTMLElement;
  });

test("REF-07 Ctrl+click on a link opens the entity on the Entities page", async () => {
  entity("Elara Moon", "character", { key: "elara" });
  await openText("met [[elara]]");
  fireEvent.mouseDown(await link("Elara Moon"), { ctrlKey: true, button: 0 });
  expect(await screen.findByRole("region", { name: "Entity" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Entities", current: "page" })).toBeTruthy();
});

test("REF-08 Ctrl+click on an unknown link creates it as Other and opens it", async () => {
  await openText("met [[ Old Tom ]]");
  const unknown = await link(" Old Tom ");
  fireEvent.mouseDown(unknown, { ctrlKey: true, button: 0 });
  fireEvent.mouseDown(unknown, { ctrlKey: true, button: 0 });
  expect(await screen.findByDisplayValue("Old Tom")).toBeTruthy();
  expect(m.createEntity).toHaveBeenCalledExactlyOnceWith("Old Tom", "old tom", "other");
});

test("REF-08 when an entity can't be created you stay on the page and see why", async () => {
  await openText("[[Tom]]");
  m.createEntity.mockRejectedValueOnce({ message: "The disk is full." });
  fireEvent.mouseDown(await link("Tom"), { ctrlKey: true, button: 0 });
  expect((await screen.findByRole("alert")).textContent).toBe("The disk is full.");
  expect(screen.getByDisplayValue("Harbor notes")).toBeTruthy();
});

test("REF-04 an open entry's link comes alive when its entity appears", async () => {
  await openText("[[tom]]");
  expect((await link("tom")).className).toContain("at-ref-new");
  const made = entity("Tom", "other");
  tell(made.entryId);
  expect((await link("Tom")).className).toBe("at-ref");
});

test("ENT-10 a blocked rename is still explained after you move to another page", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  e.saveEntry.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "“Ledger” links here." });
  fireEvent.change(name, { target: { value: "Queen" } });
  fireEvent.blur(name);
  await waitFor(() => expect(name.value).toBe("Elara"));
  fireEvent.click(screen.getByRole("button", { name: "Home" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Home", current: "page" })).toBeTruthy());
  expect(screen.getByRole("alert").textContent).toBe("The new name wasn't saved. “Ledger” links here.");
});

const editor = () => EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
const type = (text: string) => editor().dispatch({ changes: { from: editor().state.doc.length, insert: text } });

test("ENTRY-08 changing a fact keeps what was typed since the page opened", async () => {
  entity("Elara", "character");
  e.onEntryChanged.mockImplementation(() => () => undefined);
  await openCard("Elara");
  await waitFor(() => expect(document.querySelector(".cm-content")).toBeTruthy());
  type("She rules");
  await waitFor(() => expect(pages.get("p-elara")?.text).toBe("She rules"), { timeout: 2000 });
  fireEvent.change(screen.getByLabelText("Visual description"), { target: { value: "t" } });
  expect(editor().state.doc.toString()).toBe("She rules");
  type("!");
  await waitFor(() => expect(pages.get("p-elara")?.text).toBe("She rules!"), { timeout: 2000 });
});

test("ENT-10 a blocked rename goes back to the last saved name, not the first one", async () => {
  entity("Elara", "character");
  e.onEntryChanged.mockImplementation(() => () => undefined);
  await openCard("Elara");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  fireEvent.change(name, { target: { value: "Queen" } });
  fireEvent.blur(name);
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"));
  e.saveEntry.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "“Ledger” links here." });
  fireEvent.change(name, { target: { value: "Empress" } });
  fireEvent.blur(name);
  await waitFor(() => expect(name.value).toBe("Queen"));
});

test("ENT-10 a change from elsewhere shows up without saving or losing a half-typed name", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  await waitFor(() => expect(document.querySelector(".cm-content")).toBeTruthy());
  fireEvent.change(name, { target: { value: "Q" } });
  const full = pages.get("p-elara") as EntryFull;
  pages.set("p-elara", { ...full, text: "from Notepad", revision: 5 });
  tell("p-elara");
  await waitFor(() => expect(editor().state.doc.toString()).toBe("from Notepad"));
  expect(e.saveEntry).not.toHaveBeenCalled();
  expect(name.value).toBe("Q");
});

test("ENT-03 a key that is another entity's name says whose links it takes, and still works", async () => {
  entity("Elara Moon", "character", { key: "elara" });
  entity("Gone", "character", { key: "g", deleted: true });
  await openTab();
  fireEvent.click(screen.getByRole("button", { name: "New Entity" }));
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Moon" } });
  const key = screen.getByLabelText("Lookup key");
  fireEvent.change(key, { target: { value: "gone" } });
  expect(screen.queryByText(/will open this one/)).toBeNull();
  fireEvent.change(key, { target: { value: " Elara Moon" } });
  expect(screen.getByText("Links that use the name “Elara Moon” will open this one instead.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Create Entity" }));
  await waitFor(() => expect(m.createEntity).toHaveBeenCalledWith("Moon", " Elara Moon", "character"));
});

test("ENT-03 changing a key to another entity's name warns too, but not for your own name", async () => {
  entity("Elara Moon", "character", { key: "elara" });
  entity("Tom", "character", { key: "t" });
  await openCard("Tom");
  const key = screen.getByLabelText("Lookup key");
  fireEvent.change(key, { target: { value: "tom" } });
  expect(screen.queryByText(/will open this one/)).toBeNull();
  fireEvent.change(key, { target: { value: "elara moon" } });
  expect(screen.getByText("Links that use the name “Elara Moon” will open this one instead.")).toBeTruthy();
});

test("ENT-06 the Entities tab leads back to the cards from an entity, even a broken one", async () => {
  entity("Elara", "character");
  e.getEntry.mockRejectedValue({ message: "This entry's text file is missing." });
  await openTab();
  fireEvent.click(await screen.findByRole("button", { name: /Elara/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("missing");
  fireEvent.click(screen.getByRole("button", { name: "Entities" }));
  expect(await screen.findByRole("heading", { name: "Entities" })).toBeTruthy();
});

test("ENT-08 an entity that was made a session opens as an entity from Home and Sessions", async () => {
  for (const tab of ["Home", "Sessions"]) {
    entity("Elara", "character");
    (pages.get("p-elara") as EntryFull).entry.type = "session";
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    await screen.findByRole("button", { name: tab, current: "page" });
    fireEvent.click((await screen.findAllByRole("button", { name: /Elara/ })).pop() as HTMLElement);
    expect(await screen.findByRole("region", { name: "Entity" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Entities", current: "page" })).toBeTruthy();
    cleanup();
  }
});

test("REF-07 links stay unmarked until the entities are known, and a failure to load them is shown", async () => {
  entity("Elara Moon", "character", { key: "elara" });
  m.listEntities.mockRejectedValue({ message: "The database is busy." });
  await openText("[[Elara Moon]]");
  await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("The database is busy."));
  expect(document.querySelector(".at-ref")).toBeNull();
  m.listEntities.mockImplementation(async () => [...entities]);
  tell("p-elara");
  expect((await link("Elara Moon")).className).toBe("at-ref");
  expect(screen.queryByRole("alert")).toBeNull();
});

const back = () => screen.getByRole<HTMLButtonElement>("button", { name: "Back" });
const onPage = (name: string) => screen.findByRole("button", { name, current: "page" });

test("NAV-05 Back and Alt+Left return to the page, entity and entry you came from", async () => {
  entity("Elara", "character");
  mentions = [page("s4", "Session 4", false).entry];
  await openTab();
  fireEvent.click(await screen.findByRole("button", { name: /Elara/ }));
  fireEvent.click(await within(await screen.findByRole("region", { name: "Entity" })).findByRole("button", { name: /Session 4/ }));
  await screen.findByDisplayValue("Session 4");
  fireEvent.click(back());
  expect(await screen.findByDisplayValue("Elara")).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "ArrowLeft", code: "ArrowLeft", altKey: true });
  expect(await screen.findByRole("list", { name: "Entities" })).toBeTruthy();
  fireEvent.click(back());
  await onPage("Home");
  expect(back().disabled).toBe(true);
});

test("NAV-05 going Back saves first, and stays when that fails", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  await screen.findByLabelText("Name");
  e.saveEntry.mockRejectedValueOnce({ message: "The disk is full." });
  fireEvent.change(screen.getByLabelText("Visual description"), { target: { value: "tall" } });
  fireEvent.click(back());
  await waitFor(() => expect(screen.getByRole("status").textContent).toContain("disk is full"));
  expect(screen.getByRole("region", { name: "Entity" })).toBeTruthy();
  fireEvent.click(back());
  expect(await screen.findByRole("list", { name: "Entities" })).toBeTruthy();
  expect(pages.get("p-elara")?.entity?.description).toBe("tall");
});

test("NAV-07 the top of the window names the campaign and the page", async () => {
  await openTab("Journal");
  expect(screen.getByRole("banner").textContent).toContain("Strahd · Journal");
});

test("NAV-08 changing page clears the filters", async () => {
  await openTab("Journal");
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "x" } });
  fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "theory" } });
  fireEvent.click(screen.getByRole("button", { name: "Home" }));
  await onPage("Home");
  fireEvent.click(screen.getByRole("button", { name: "Journal" }));
  expect((await screen.findByLabelText<HTMLInputElement>("Filter by title")).value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("Filter by type").value).toBe("");
});

test("NAV-09 a message stays until you dismiss it, and coming back to the window doesn't hide it", async () => {
  entity("Elara", "character");
  await openCard("Elara");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  e.saveEntry.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "“Ledger” links here." });
  fireEvent.change(name, { target: { value: "Queen" } });
  fireEvent.blur(name);
  const header = within(screen.getByRole("banner"));
  expect((await header.findByRole("alert")).textContent).toContain("Ledger");
  act(() => reconciled.forEach((run) => run({ changed: 0, missing: [], unlisted: [], error: null })));
  expect(header.getByRole("alert").textContent).toContain("Ledger");
  fireEvent.click(header.getByRole("button", { name: "Dismiss" }));
  expect(header.queryByRole("alert")).toBeNull();
});

test("NAV-05 Back and All Entities return to the same cards, and Back to the card you opened", async () => {
  entity("Elara", "character");
  entity("Harbor", "place");
  await openTab();
  fireEvent.change(await screen.findByLabelText("Filter by name"), { target: { value: "ela" } });
  const main = screen.getByRole("main");
  for (const leave of ["Back", "All Entities"]) {
    main.scrollTop = 600;
    fireEvent.click(await screen.findByRole("button", { name: /Elara/ }), { detail: 1 });
    await screen.findByRole("region", { name: "Entity" });
    main.scrollTop = 0;
    fireEvent.click(screen.getByRole("button", { name: leave }));
    await screen.findByRole("list", { name: "Entities" });
    expect(cards()).toHaveLength(1);
    expect(main.scrollTop).toBe(600);
    if (leave === "Back") expect(document.activeElement).toBe(cards()[0]);
  }
});
