import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Settings } from "./api/bindings/Settings";
import * as api from "./api/campaign";
import { listMentions } from "./api/entities";
import { createEntry, getEntry, listEntries, popOut, saveEntry } from "./api/entries";
import { initials } from "./state/entities";
import css from "./styles/stub.css?raw";

const entry = (id: string, title: string, more: Partial<EntrySummary> = {}): EntrySummary => ({
  id, title, type: "note", deleted: false, updatedAt: "2026-12-20T10:00:00Z", status: null, sessionNumber: null, sessionDate: null, mood: null, isEntity: false, ...more,
});
const session = (n: number) => entry(`s${n}`, `Night ${n}`, { type: "session", sessionNumber: n, sessionDate: `2026-12-0${n}`, mood: 4 });
const entity = (n: number, name: string): EntitySummary => ({
  id: `e${n}`, entryId: `x${n}`, name, key: name.toLowerCase(), typeKey: "character", description: "", deleted: false,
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
  popOut: vi.fn(async () => null),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => data.entities),
  listEntityTypes: vi.fn(async () => [{ key: "character", name: "Character" }, { key: "place", name: "Place" }]),
  listMentions: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));

const settings: Settings = {
  recent: [], defaultFolder: null, reflections: true, zoom: 100, collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null }, shortcuts: {}, theme: "stub", ai: false, recordings: {}, engine: "builtin", backend: "auto", advanced: false, instructions: {}, people: [], timeline: true, model: "",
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
afterEach(() => void vi.unstubAllGlobals());

async function start(more: Partial<Settings> = {}) {
  vi.mocked(api.getSettings).mockResolvedValue({ ...settings, ...more });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("navigation", { name: "Pages" });
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
async function page(name: string) {
  const rail = within(screen.getByRole("navigation", { name: "Pages" }));
  fireEvent.click(rail.getByRole("button", { name }));
  await waitFor(() => expect(rail.getByRole("button", { name, current: "page" })).toBeTruthy());
}

const rowsOf = (list: HTMLElement) => within(list).getAllByRole("button").map((b) => b.dataset.row);

test("HOME-01 HOME-02 Stub's Home shows the newest session, the earlier ones, entities and open theories", async () => {
  await start();
  await screen.findByRole("heading", { name: "Night 7" });
  expect((await screen.findByText(/Met Ana at the gate/)).textContent).toBe("Arrival\nMet Ana at the gate.");
  expect(rowsOf(screen.getByRole("list", { name: "Earlier Sessions" }))).toEqual(["s6", "s5", "s4"]);
  expect(rowsOf(await screen.findByRole("list", { name: "Recently Met" }))).toEqual(["x1", "x2"]);
  expect(rowsOf(screen.getByRole("list", { name: "Open Theories" }))).toEqual(["t1"]);
  const met = await screen.findByRole("list", { name: "In this session" });
  expect(rowsOf(met)).toEqual(["x1"]);
  expect(met.textContent).toBe("AAna");
  expect(within(met).getByRole("button", { name: "Ana" }).title).toBe("Ana, Character");
  expect(screen.queryByText(/^Continue/)).toBeNull();
  expect(screen.getByText("C:/G")).toBeTruthy();
  expect(screen.getAllByRole("img", { name: "Good, mood 4 of 5" }).length).toBe(4);
  fireEvent.click(await button("Open Folder"));
  expect(api.revealCampaignFolder).toHaveBeenCalled();
  fireEvent.click(await button("Close Campaign"));
  await waitFor(() => expect(api.closeCampaign).toHaveBeenCalled());
});

test("HOME-01 Stub offers to continue the entry edited last when it isn't the newest session", async () => {
  data.entries = [entry("n1", "Shopping"), ...(data.entries as EntrySummary[]).filter((e) => e.id !== "n1")];
  await start({ reflections: false });
  await screen.findByRole("heading", { name: "Night 7" });
  expect(screen.queryByRole("img", { name: /mood/ })).toBeNull();
  fireEvent.click(await button("Continue: Shopping"));
  await waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Title" }).value).toBe("Shopping"));
});

test("HOME-01 NAV-01 everything on Stub's Home leads where it says", async () => {
  await start();
  const title = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: /^(Title|Name)$/ });
  for (const [name, value] of [["Keep Writing", "Night 7"], ["The mayor lies", "The mayor lies"], [/Night 5/, "Night 5"]] as const) {
    fireEvent.click(await button(name));
    await waitFor(async () => expect((await title()).value).toBe(value));
    await page("Home");
  }
  for (const [name, heading] of [["See All", "Entities"], ["New Entity", "New Entity"], ["Calendar and Moods", "Sessions"]]) {
    fireEvent.click(await button(name));
    await screen.findByRole("heading", { name: heading });
    await page("Home");
  }
  fireEvent.click(within(await screen.findByRole("main")).getByRole("button", { name: "Search" }));
  await screen.findByRole("searchbox");
  await page("Home");
  fireEvent.click(await button("New Session"));
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("session", "Session 8"));
});

test("NAV-01 in Stub a new note is one button in the header, in the same place on every page", async () => {
  await start();
  for (const name of ["Home", "Journal", "Entities", "Map", "Sessions", "Search", "Settings"]) {
    await page(name);
    expect(screen.getAllByRole("button", { name: "New Note" }), name).toEqual([within(screen.getByRole("banner")).getByRole("button", { name: "New Note" })]);
  }
  await page("Home");
  fireEvent.click(await button("New Note"));
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("note", "New Note"));
});

test("HOME-01 an empty campaign in Stub says how to begin, and a failed read says so", async () => {
  data.entries = [];
  data.entities = [];
  await start();
  await screen.findByText(/^New Session starts one\./);
  await button("New Session");
  expect(screen.queryByRole("button", { name: "Keep Writing" })).toBeNull();
  cleanup();
  vi.mocked(listEntries).mockRejectedValueOnce({ message: "Unreadable." });
  await start();
  await screen.findByText("Unreadable.");
  expect(screen.queryByText(/New Session starts/)).toBeNull();
});

test("ENTRY-13 NAV-07 Stub's Journal keeps the list and every control, and has one bar for the note's own buttons", async () => {
  await start();
  await page("Journal");
  await screen.findByRole("textbox", { name: "Text" });
  const list = within(screen.getByRole("region", { name: "Entries" }));
  for (const name of ["Filter by title", "Filter by type"]) list.getByLabelText(name);
  list.getByRole("checkbox", { name: "Include deleted entries" });
  await list.findByRole("button", { name: "All Sessions" });
  expect(list.getByRole("button", { current: true }).dataset.row).toBe("s7");
  const note = within(screen.getByRole("region", { name: "Entry" }));
  for (const name of ["Entry type", "Session number", "Date", "Title"]) note.getByLabelText(name);
  note.getByRole("button", { name: "Delete Entry" });
  note.getByRole("button", { name: "Add Pictures…" });
  for (const name of ["New Note", "Focus Mode", "Pop Out"]) expect(screen.getAllByRole("button", { name }).length, name).toBe(1);
  fireEvent.click(await button("Pop Out"));
  await waitFor(() => expect(popOut).toHaveBeenCalledWith("s7"));
  fireEvent.click(await button("Focus Mode"));
  await button("Leave Focus Mode");
  expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
});

test("REF-01 In This Note follows the text in Stub and opens the entity", async () => {
  await start();
  await page("Journal");
  const panel = within(await screen.findByRole("complementary", { name: "In This Note" }));
  expect((await panel.findByRole("button", { name: "Ana" })).textContent).toBe("AAnaCharacter");
  expect(panel.queryByText(/linked/)).toBeNull();
  const write = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Text" }), { target: { value } });
  write("[[Bram]]");
  await waitFor(() => expect(rowsOf(panel.getByRole("list"))).toEqual(["x2"]));
  write("nobody");
  await panel.findByText("Type [[ to link a person or a place.");
  write("[[Bram]]");
  fireEvent.click(await panel.findByRole("button", { name: "Bram" }));
  await waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Name" }).value).toBe("Bram"));
});

test("SESS-08 the reflection card in Stub can be edited, is saved, and is only there for sessions", async () => {
  await start();
  await page("Journal");
  const card = within(await screen.findByRole("region", { name: "Reflection" }));
  const field = card.getByRole("textbox", { name: "What stood out" });
  fireEvent.change(field, { target: { value: "The bell." } });
  fireEvent.blur(field);
  await waitFor(() => expect(saveEntry).toHaveBeenCalledWith("s7", { reflection: expect.objectContaining({ standout: "The bell.", mood: 4 }) }, 1));
  fireEvent.click(await button(/The mayor lies/));
  await waitFor(() => expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Title" }).value).toBe("The mayor lies"));
  expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Reflection" })).toBeNull();
  cleanup();
  await start({ reflections: false });
  await page("Journal");
  await screen.findByRole("textbox", { name: "Text" });
  expect(screen.queryByRole("region", { name: "Reflection" })).toBeNull();
});

test("NAV-01 Stub's Journal still offers a new note when it is empty or an entry can't be read", async () => {
  await start();
  await screen.findByText(/Met Ana at the gate/);
  vi.mocked(getEntry).mockRejectedValueOnce({ message: "Unreadable." });
  await page("Journal");
  await screen.findByText("Unreadable.");
  await button("New Note");
  cleanup();
  data.entries = [];
  await start();
  await page("Journal");
  await screen.findByText(/Press Ctrl\+N/);
  expect(screen.getAllByRole("button", { name: "New Note" }).length).toBe(1);
});

const nameField = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Name" });

async function entities(width = 1280) {
  vi.stubGlobal("innerWidth", width);
  data.entities = [{ ...entity(1, "Ana"), description: "Tall, grey coat." }, entity(2, "Bram"), { ...entity(3, "Mill"), typeKey: "place" }];
  vi.mocked(listMentions).mockResolvedValue([session(7)]);
  await start();
  await page("Entities");
  await button(/Ana/);
}
const panel = () => within(screen.getByRole("complementary", { name: "Selected entity" }));

test("ENT-06 a click in Stub's Entities selects a card and shows it beside the list, without anything to edit", async () => {
  await entities();
  panel().getByText(/Double-click/);
  fireEvent.click(await button(/Bram/));
  expect((await button(/Bram/)).getAttribute("aria-pressed")).toBe("true");
  panel().getByRole("heading", { name: "Bram" });
  expect(panel().getByRole("img", { name: "Picture of Bram" }).getAttribute("src")).toBe("image:p1");
  fireEvent.click(await button(/Ana/));
  panel().getByRole("heading", { name: "Ana" });
  panel().getByText("Tall, grey coat.");
  expect(panel().getAllByText("Character").length).toBeGreaterThan(0);
  await panel().findByRole("button", { name: /Night 7/ });
  expect(listMentions).toHaveBeenLastCalledWith("x1");
  expect(panel().queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
});

test("ENT-06 NAV-05 a card in Stub opens with a double-click, with Enter or from the panel, and stays selected after Back", async () => {
  await entities();
  const back = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(async () => expect((await ana()).getAttribute("aria-pressed")).toBe("true"));
  };
  const ana = () => button(/^Ana/);
  fireEvent.click(await ana());
  fireEvent.doubleClick(await ana());
  expect((await nameField()).value).toBe("Ana");
  await back();
  fireEvent.keyDown(await ana(), { key: "Enter" });
  expect((await nameField()).value).toBe("Ana");
  await back();
  fireEvent.click(await button("Open Page"));
  expect((await nameField()).value).toBe("Ana");
  await back();
  fireEvent.click(await panel().findByRole("button", { name: /Night 7/ }));
  await screen.findByRole("region", { name: "Reflection" });
  await back();
  panel().getByRole("heading", { name: "Ana" });
});

test("ENT-06 FOCUS-01 the panel's Focus Mode opens that entity in focus mode", async () => {
  await entities();
  fireEvent.click(await button(/Bram/));
  fireEvent.click(await button("Focus Mode"));
  await button("Leave Focus Mode");
  expect((await nameField()).value).toBe("Bram");
  fireEvent.click(await button("Leave Focus Mode"));
  await waitFor(async () => expect((await button(/^Bram/)).getAttribute("aria-pressed")).toBe("true"));
  fireEvent.click(await button("Open Page"));
  await nameField();
  fireEvent.click(await button("Focus Mode"));
  fireEvent.click(await button("Leave Focus Mode"));
  await screen.findByRole("navigation", { name: "Pages" });
  expect((await nameField()).value).toBe("Bram");
});

test("ENTRY-13 an entity's page in Stub has the same bar as the Journal", async () => {
  await entities();
  fireEvent.doubleClick(await button(/^Ana/));
  await nameField();
  const text = screen.getByRole("region", { name: "Entity text" });
  for (const name of ["Focus Mode", "Pop Out"]) {
    const [only, ...more] = await screen.findAllByRole("button", { name });
    expect([only.textContent, more.length, text.contains(only)], name).toEqual([name, 0, false]);
  }
  screen.getByRole("region", { name: "Entity" });
});

test("ENT-06 an entity without a picture shows its initials in Stub", () => {
  for (const [name, letters] of [["Old Mill", "OM"], ["ana", "A"], ["Mary of the O'Brien", "MO"], ["🐉 Ashmaw 🐉", "A"], ["🐉", "🐉"], ["最後の 灯台", "最"], ["", ""]]) {
    expect(initials(name), name).toBe(letters);
  }
});

test("ENT-06 in a narrow window a click in Stub opens the page, as in the other themes", async () => {
  await entities(1000);
  for (const name of ["Ana", "Bram"]) {
    fireEvent.click(await button(new RegExp(name)));
    expect((await nameField()).value).toBe(name);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(async () => expect((await button(new RegExp(name))).getAttribute("aria-pressed")).toBe("true"));
  }
});

test("ENT-06 ENT-07 Stub filters entities by type with one button for each type, by name, and edits types", async () => {
  await entities();
  const cards = () => rowsOf(screen.getByRole("list", { name: "Entities" }));
  const types = within(screen.getByRole("group", { name: "Filter by type" }));
  expect(types.getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Character", "Place", "Edit Types"]);
  expect(types.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  expect(cards()).toEqual(["x1", "x2", "x3"]);
  fireEvent.click(types.getByRole("button", { name: "Place" }));
  expect(types.getByRole("button", { name: "Place" }).getAttribute("aria-pressed")).toBe("true");
  expect(cards()).toEqual(["x3"]);
  fireEvent.click(types.getByRole("button", { name: "All" }));
  fireEvent.change(screen.getByRole("searchbox", { name: "Filter by name" }), { target: { value: "br" } });
  expect(cards()).toEqual(["x2"]);
  fireEvent.click(types.getByRole("button", { name: "Edit Types" }));
  expect(types.getByRole("button", { name: "Edit Types" }).getAttribute("aria-expanded")).toBe("true");
  screen.getByRole("checkbox", { name: "Include deleted entities" });
  fireEvent.click(await button("New Entity"));
  await screen.findByRole("heading", { name: "New Entity" });
  expect(within(screen.getByRole("banner")).getByRole("button", { name: "New Note" })).toBeTruthy();
});

test("ENT-02: every entity type has a colour of its own, and none looks picked", () => {
  const kinds = [...css.matchAll(/^ {2}\[data-kind(?:=(\w+))?\]\{background:var\((--[\w-]+)\)\}/gm)];
  expect(kinds.map(([, kind]) => kind)).toEqual([undefined, "character", "place", "item", "faction", "other"]);
  const colours = [...kinds.map(([, , name]) => name), "--stub-sand"].map((name) => css.split(`${name}:`)[1]?.slice(0, 7));
  expect(new Set(colours).size).toBe(7);
});
