import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import * as api from "./api/campaign";
import { createEntry, getEntry, listEntries, popOut, saveEntry } from "./api/entries";
import { linkRegion } from "./api/images";
import { searchEntries } from "./api/search";
import { DEFAULT_SETTINGS } from "./state/settings";

const entry = (id: string, title: string, more: Partial<EntrySummary> = {}): EntrySummary => ({
  id, title, type: "note", deleted: false, updatedAt: "2026-12-20T10:00:00Z", status: null, sessionNumber: null, sessionDate: null, mood: null, isEntity: false, ...more,
});
const session = (n: number) => entry(`s${n}`, `Night ${n}`, { type: "session", sessionNumber: n, sessionDate: `2026-12-0${n}`, mood: 4 });
const theory = (id: string, title: string, status: string | null) => entry(id, title, { type: "theory", status });

const data = vi.hoisted(() => ({ entries: [] as unknown[], entities: [] as unknown[], texts: {} as Record<string, string> }));

vi.mock("./editor/Editor", () => ({ default: () => <textarea aria-label="Text" /> }));
vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(async () => undefined),
  closeCampaign: vi.fn(async () => undefined),
  revealCampaignFolder: vi.fn(async () => undefined),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  imageUrl: (id: string) => `image:${id}`,
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(async () => [{ id: "m1", name: "Vale", imageId: "i1", overlay: true }]),
  getOverlay: vi.fn(async () => ({
    text: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect data-name="North" data-entity="mill" width="4" height="4"/><rect data-name="South" width="4" height="4"/></svg>',
    version: "1",
  })),
  linkRegion: vi.fn(async () => null),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => data.entries),
  getEntry: vi.fn(async (id: string) => ({
    entry: (data.entries as EntrySummary[]).find((e) => e.id === id),
    reflection: { mood: null, standout: "", nextTime: "", notes: "" },
    entity: (data.entities as EntitySummary[]).find((e) => e.entryId === id) ?? null,
    text: data.texts[id] ?? "",
    revision: 1,
  })),
  createEntry: vi.fn(() => new Promise(() => undefined)),
  saveEntry: vi.fn(async () => ({ revision: 2 })),
  popOut: vi.fn(async () => null),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
}));
vi.mock("./api/search", () => ({ searchEntries: vi.fn(async () => []) }));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => data.entities),
  listEntityTypes: vi.fn(async () => [{ key: "place", name: "Place" }]),
  listMentions: vi.fn(async (id: string) => {
    const { key } = (data.entities as EntitySummary[]).find((e) => e.entryId === id) as EntitySummary;
    return (data.entries as EntrySummary[]).filter((e) => !e.deleted && data.texts[e.id]?.toLowerCase().includes(`[[${key}]]`));
  }),
  onEntitiesChanged: () => () => undefined,
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.mocked(api.getSettings).mockImplementation(async () => ({ ...DEFAULT_SETTINGS, theme: "threads" }));
  const names = ["Mill", "Key", "Tobin", "Guild", "Mirel", "River", "Reeve", "Ledger"];
  data.entities = names.map((name, n) => ({ id: `e${n}`, entryId: `x${n}`, name, key: name.toLowerCase(), typeKey: "place", description: "", deleted: name === "Reeve" }));
  data.entries = [
    theory("t1", "What turns the wheel?", "open"),
    session(8),
    theory("t2", "Who sent us?", "uncertain"),
    theory("t3", "Settled", "supported"),
    theory("t4", "Is Mirel in it?", null),
    theory("t5", "One too many", "open"),
    ...[1, 2, 3, 4, 5, 6, 7].map(session),
    ...names.map((name, n) => entry(`x${n}`, name, { isEntity: true, deleted: name === "Reeve" })),
  ];
  data.texts = { t1: "The [[mill]] and the [[key]].", t2: "[[tobin]] had the [[key]].", t4: "[[mirel]], [[reeve]], [[key]].", s8: "# Mark of the [[guild]]\nSecond line." };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openHome() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("navigation", { name: "Pages" });
}
const names = (list: string) => within(screen.getByRole("list", { name: list })).queryAllByRole("button").map((b) => b.querySelector(".at-title")?.textContent);

test("HOME-01 Loose Threads pins the three theories edited last that are not settled, with their first lines", async () => {
  await openHome();
  expect(await screen.findByRole("heading", { name: "Three things you have not figured out" })).toBeTruthy();
  expect(names("Open theories")).toEqual(["What turns the wheel?", "Who sent us?", "Is Mirel in it?"]);
  expect(await screen.findByText("The Mill and the Key.")).toBeTruthy();
  expect(screen.getAllByText("You marked this uncertain.").length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: /Who sent us/ }));
  expect(await screen.findByDisplayValue("Who sent us?")).toBeTruthy();
});

test("REF-01 each name a pinned theory links is one card, tied to every theory that links it", async () => {
  await openHome();
  await waitFor(() => expect(names("Names in these theories").sort()).toEqual(["Key", "Mill", "Mirel", "Tobin"]));
  const ties = [...document.querySelectorAll<HTMLElement>("[data-tie]")].map((end) => `${end.closest<HTMLElement>("[data-row]")?.dataset.row} ${end.dataset.tie}`);
  expect(ties.sort()).toEqual(["t1 x0", "t1 x1", "t2 x1", "t2 x2", "t4 x1", "t4 x4"]);
  const strings = document.querySelector(".threads-strings");
  expect(strings?.getAttribute("aria-hidden")).toBe("true");
  expect(strings?.querySelector("path")?.getAttribute("d")?.match(/M/g)?.length).toBe(6);
  fireEvent.click(within(screen.getByRole("list", { name: "Names in these theories" })).getByRole("button", { name: /Tobin/ }));
  expect(await screen.findByRole("button", { name: "All Entities" })).toBeTruthy();
});

test("REF-01 at most six names are pinned, and every theory keeps its first one", async () => {
  data.texts = { t1: "[[mill]] [[key]] [[tobin]] [[guild]] [[mirel]] [[river]]", t2: "[[ledger]]" };
  await openHome();
  await waitFor(() => expect(names("Names in these theories").length).toBe(6));
  expect(names("Names in these theories")).toContain("Ledger");
});

test("HOME-01 the bar quotes the newest session and goes on with it, and the rest of Home stays", async () => {
  await openHome();
  const bar = within(await screen.findByRole("contentinfo"));
  expect(await bar.findByText("Last time, session 8: “Mark of the Guild”")).toBeTruthy();
  expect(names("Continue")).toEqual(["What turns the wheel?"]);
  expect(names("Sessions")).toEqual([8, 7, 6, 5, 4, 3].map((n) => `Night ${n}`));
  expect(screen.getByText("C:/G")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Campaign Folder" }));
  await waitFor(() => expect(api.revealCampaignFolder).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("button", { name: "New Session" }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("session", "Session 9"));
  cleanup();
  await openHome();
  fireEvent.click(await screen.findByRole("button", { name: "Keep Writing" }));
  expect(await screen.findByDisplayValue("Night 8")).toBeTruthy();
});

test("HOME-01 Continue is left out when the newest session was edited last", async () => {
  data.entries = [session(8), theory("t1", "What turns the wheel?", "open")];
  await openHome();
  expect(await screen.findByRole("heading", { name: "One thing you have not figured out" })).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Continue" })).toBeNull();
});

test("HOME-01 Continue is there before the first session, and a campaign without open theories says so", async () => {
  data.entries = [entry("n1", "Shopping"), theory("t3", "Settled", "supported")];
  await openHome();
  expect(await screen.findByRole("heading", { name: "Nothing left to figure out" })).toBeTruthy();
  expect(names("Continue")).toEqual(["Shopping"]);
  expect(screen.queryByRole("list", { name: "Sessions" })).toBeNull();
});

test("HOME-01 THEME-05 an empty campaign and a failed read each say so, and Close Campaign still works", async () => {
  data.entries = [];
  await openHome();
  expect(await screen.findByText(/Press Ctrl\+N/)).toBeTruthy();
  expect(document.querySelector("main .at-paige")).toBeTruthy();
  expect(await within(screen.getByRole("contentinfo")).findByRole("button", { name: "New Session" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close Campaign" }));
  expect(await screen.findByRole("heading", { name: "Campaigns" })).toBeTruthy();
  cleanup();
  vi.mocked(listEntries).mockRejectedValueOnce({ code: "IO", message: "The disk is gone." });
  await openHome();
  expect(await screen.findByText("The disk is gone.")).toBeTruthy();
  expect(screen.queryByText(/Press Ctrl\+N/)).toBeNull();
});

const button = (name: string | RegExp) => screen.findByRole("button", { name });
const panel = () => within(screen.getByRole("complementary", { name: "Selected entity" }));
const strings = () => document.querySelector(".threads-strings path")?.getAttribute("d")?.match(/M/g)?.length ?? 0;
const tags = () => screen.queryAllByRole("button", { name: /^Why / }).map((b) => b.getAttribute("aria-label"));

async function openEntities(width = 1280) {
  vi.stubGlobal("innerWidth", width);
  await openHome();
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name: "Entities" }));
  await screen.findByRole("list", { name: "Entities" });
  await button(/^PlaceKey/);
}

test("ENT-06 REF-02 a click in Loose Threads selects a card, ties it to its neighbours and shows it beside the board", async () => {
  await openEntities();
  expect(strings()).toBe(0);
  fireEvent.click(await button(/^PlaceKey/));
  expect((await button(/^PlaceKey/)).getAttribute("aria-pressed")).toBe("true");
  await waitFor(() => expect(tags()).toEqual([
    "Why Key and Mill are tied: 1 entry", "Why Key and Mirel are tied: 1 entry", "Why Key and Tobin are tied: 1 entry",
  ]));
  expect(strings()).toBe(3);
  panel().getByRole("heading", { name: "Key" });
  expect(await panel().findByRole("button", { name: /Who sent us/ })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  fireEvent.click(await button("Open Page"));
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
  fireEvent.click(await button("Back"));
  await waitFor(async () => expect((await button(/^PlaceKey/)).getAttribute("aria-pressed")).toBe("true"));
});

test("REF-02 an entry that can't be read is named, and the strings from the others stay", async () => {
  const read = vi.mocked(getEntry).getMockImplementation() as typeof getEntry;
  vi.mocked(getEntry).mockImplementation(async (id) => (id === "t2" ? Promise.reject({ code: "IO", message: "The file t2.md is missing." }) : read(id)));
  await openEntities();
  fireEvent.click(await button(/^PlaceKey/));
  await waitFor(() => expect(tags()).toEqual(["Why Key and Mill are tied: 1 entry", "Why Key and Mirel are tied: 1 entry"]));
  expect(screen.getByText("The file t2.md is missing.")).toBeTruthy();
  vi.mocked(getEntry).mockImplementation(read);
});

test("ENT-06 a card in Loose Threads opens with a double-click or Enter, and with one click in a small window", async () => {
  await openEntities();
  fireEvent.doubleClick(await button(/^PlaceKey/));
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
  fireEvent.click(await button("All Entities"));
  fireEvent.keyDown(await button(/^PlaceKey/), { key: "Enter" });
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
  cleanup();
  await openEntities(600);
  fireEvent.click(await button(/^PlaceKey/));
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
});

test("ENT-06 ENT-07 Loose Threads filters its board by type and name, and a selected card that is filtered out ties nothing", async () => {
  await openEntities();
  const types = within(screen.getByRole("group", { name: "Filter by type" }));
  expect(types.getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Place", "Edit Types"]);
  fireEvent.click(await button(/^PlaceKey/));
  await waitFor(() => expect(tags().length).toBe(3));
  fireEvent.change(screen.getByRole("searchbox", { name: "Filter by name" }), { target: { value: "mi" } });
  expect(names("Entities")).toEqual(["Mill", "Mirel"]);
  expect([tags().length, strings()]).toEqual([0, 0]);
  const bar = within(screen.getByRole("contentinfo"));
  fireEvent.change(screen.getByRole("searchbox", { name: "Filter by name" }), { target: { value: "ree" } });
  expect(names("Entities")).toEqual([]);
  fireEvent.click(bar.getByRole("checkbox", { name: "Include deleted entities" }));
  expect(names("Entities")).toEqual(["Reeve"]);
  fireEvent.click(bar.getByRole("button", { name: "New Entity" }));
  expect(await screen.findByRole("heading", { name: "New Entity" })).toBeTruthy();
});

test("REF-02 pressing a string's label shows the writing that ties the two, and Escape or Back to All returns to it", async () => {
  data.texts.s8 = "We slept. The [[key]] opened the [[mill]]!";
  await openEntities();
  fireEvent.click(await button(/^PlaceKey/));
  fireEvent.click(await button("Why Key and Mill are tied: 2 entries"));
  const why = within(await screen.findByRole("region", { name: "Why Key and Mill are tied" }));
  expect(why.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["What turns the wheel?", "Night 8"]);
  expect(why.getByText(/opened the/).textContent).toBe("The Key opened the Mill!");
  expect([...document.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Mill", "Key", "Key", "Mill"]);
  expect(why.queryByText(/We slept/)).toBeNull();
  expect(screen.queryByRole("list", { name: "Entities" })).toBeNull();
  expect(strings()).toBe(1);
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(document.activeElement).toBe(await button("Why Key and Mill are tied: 2 entries"));
  fireEvent.click(await button("Why Key and Mill are tied: 2 entries"));
  fireEvent.click(await button("Back to All"));
  fireEvent.click(await button("Why Key and Mill are tied: 2 entries"));
  fireEvent.click(await button("Open Entry Night 8"));
  expect(await screen.findByDisplayValue("Night 8")).toBeTruthy();
  fireEvent.click(await button("Back"));
  expect(await screen.findByRole("region", { name: "Why Key and Mill are tied" })).toBeTruthy();
});

test("ENT-08 REF-02 an entity's page in Loose Threads keeps every field and shows the cards it is tied to", async () => {
  await openEntities();
  fireEvent.doubleClick(await button(/^PlaceKey/));
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
  for (const field of ["Entity type", "Visual description", "Lookup key", "Text"]) expect(screen.getByLabelText(field)).toBeTruthy();
  for (const action of ["All Entities", "Add Pictures…", "Delete Entity", "Focus Mode", "Pop Out"]) expect(await button(action)).toBeTruthy();
  expect(await screen.findByRole("button", { name: /Who sent us/ })).toBeTruthy();
  const tied = await screen.findByRole("list", { name: "Tied to" });
  await waitFor(() => expect(within(tied).getAllByRole("button").map((b) => b.textContent)).toEqual(["MillPlace · 1 entry", "MirelPlace · 1 entry", "TobinPlace · 1 entry"]));
  fireEvent.click(within(tied).getByRole("button", { name: /Tobin/ }));
  expect(await screen.findByDisplayValue("Tobin")).toBeTruthy();
});

async function openNote(name: RegExp) {
  await openHome();
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name: "Journal" }));
  fireEvent.click(await within(await screen.findByRole("region", { name: "Entries" })).findByRole("button", { name }));
}

test("REF-01 the Journal in Loose Threads shows a card for each name in the note, in the order they are written", async () => {
  await openNote(/Who sent us/);
  await waitFor(() => expect(names("In this note")).toEqual(["Tobin", "Key"]));
  fireEvent.click(within(screen.getByRole("list", { name: "In this note" })).getByRole("button", { name: /Tobin/ }));
  expect(await screen.findByRole("button", { name: "All Entities" })).toBeTruthy();
  cleanup();
  await openNote(/Night 7/);
  expect(await screen.findByText(/Type \[\[ to link/)).toBeTruthy();
});

test("REF-02 under the cards is the open theory that shares the most of them, and nothing when none does", async () => {
  data.texts.s7 = "The [[mill]], [[tobin]] and the [[key]].";
  data.texts.t5 = "[[mill]], [[tobin]], [[key]]";
  data.texts.t3 = data.texts.t5;
  await openNote(/Night 7/);
  const theory = within(await screen.findByRole("region", { name: "Related theory" }));
  await waitFor(() => theory.getByRole("button", { name: "One too many" }));
  fireEvent.click(theory.getByRole("button", { name: "One too many" }));
  expect(await screen.findByDisplayValue("One too many")).toBeTruthy();
  cleanup();
  data.texts = { s7: "Only the [[ledger]]." };
  await openNote(/Night 7/);
  await waitFor(() => expect(names("In this note")).toEqual(["Ledger"]));
  expect(screen.queryByRole("region", { name: "Related theory" })).toBeNull();
});

test("SESS-03 FOCUS-01 POP-01 the bar under a session sets the mood, leads to its reflection and holds the note's buttons", async () => {
  await openNote(/Night 7/);
  await screen.findByDisplayValue("Night 7");
  const bar = within(screen.getByRole("contentinfo"));
  expect(screen.getAllByRole("group", { name: "Mood" }).length).toBe(1);
  fireEvent.click(bar.getByRole("button", { name: /Great/ }));
  expect(bar.getByRole("button", { name: /Great/ }).getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(bar.getByRole("button", { name: "Reflection" }));
  expect(document.activeElement).toBe(screen.getByLabelText("What stood out"));
  for (const field of ["What would improve next time", "Private notes"]) expect(screen.getByLabelText(field)).toBeTruthy();
  fireEvent.click(bar.getByRole("button", { name: "Pop Out" }));
  await waitFor(() => expect(popOut).toHaveBeenCalledWith("s7"));
  expect(vi.mocked(saveEntry).mock.calls[0][1].reflection?.mood).toBe(5);
  fireEvent.click(bar.getByRole("button", { name: "New Note" }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("note", "New Note"));
  fireEvent.click(bar.getByRole("button", { name: "Focus Mode" }));
  expect(await screen.findByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
});

test("SESS-03 a note that is not a session has no mood or reflection in its bar", async () => {
  await openNote(/Who sent us/);
  await screen.findByDisplayValue("Who sent us?");
  expect(screen.queryByRole("group", { name: "Mood" })).toBeNull();
  expect(within(screen.getByRole("contentinfo")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Focus Mode", "Pop Out", "New Note"]);
});

const openTab = async (page: string) => {
  await openHome();
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name: page }));
};

test("SESS-02 SESS-07 the calendar in Loose Threads ties each session to the next one, and never across one that is hidden", async () => {
  data.entries = [1, 2, 3, 4, 5].map((n) => ({ ...session(n), mood: n === 3 ? 2 : 4 }));
  await openTab("Sessions");
  const calendar = within(await screen.findByRole("region", { name: "Calendar" }));
  await waitFor(() => expect(calendar.getAllByRole("button", { name: /Night/ }).length).toBe(5));
  expect(strings()).toBe(4);
  fireEvent.click(within(screen.getByRole("group", { name: "Only show" })).getByRole("button", { name: /Good/ }));
  expect(calendar.getAllByRole("button", { name: /Night/ }).length).toBe(4);
  expect(strings()).toBe(2);
  expect(screen.getAllByRole("button", { name: "New Session" }).length).toBe(1);
  expect(within(screen.getByRole("region", { name: "Sessions" })).getAllByRole("button", { name: /Night/ }).length).toBe(4);
  fireEvent.click(calendar.getByRole("button", { name: /Night 5/ }));
  expect(await screen.findByDisplayValue("Night 5")).toBeTruthy();
});

test("MAP-03 REF-02 a linked region in Loose Threads is tied to its entity's card, and an unlinked one can still be linked", async () => {
  await import("./pages/Map");
  await openTab("Map");
  fireEvent.load(await screen.findByRole("img", { name: "Map of Vale" }));
  const side = within(await screen.findByRole("complementary", { name: "Linked entity" }));
  expect(side.getByText(/Click a region/)).toBeTruthy();
  fireEvent.wheel(screen.getByRole("group", { name: "Vale" }), { deltaY: -400 });
  expect(screen.getByText("200%")).toBeTruthy();
  fireEvent.click(await button("North"));
  expect(strings()).toBe(1);
  expect(await side.findByRole("button", { name: /What turns the wheel/ })).toBeTruthy();
  const bar = within(screen.getByRole("contentinfo"));
  for (const control of ["Zoom In", "Zoom Out", "Reset View"]) expect(bar.getByRole("button", { name: control })).toBeTruthy();
  fireEvent.click(await button("South"));
  expect(strings()).toBe(0);
  fireEvent.change(bar.getByRole("combobox", { name: "Entity" }), { target: { value: "key" } });
  await waitFor(() => expect(linkRegion).toHaveBeenCalledWith("m1", expect.any(Number), "key", "1"));
  for (const control of ["Import Maps…", "Edit Map"]) expect(await button(control)).toBeTruthy();
  fireEvent.click(await button("North"));
  fireEvent.click(side.getByRole("button", { name: "Open Page" }));
  expect(await screen.findByDisplayValue("Mill")).toBeTruthy();
});

test("SRCH-01 Search in Loose Threads also shows the cards whose names hold every word", async () => {
  data.entities = [...(data.entities as EntitySummary[]), { ...(data.entities[0] as EntitySummary), id: "e9", entryId: "x9", name: "The Old Mill Road", key: "road" }];
  await openHome();
  fireEvent.click(await button("Search"));
  const field = await screen.findByRole("searchbox");
  expect(screen.queryByRole("list", { name: "Cards that match" })).toBeNull();
  fireEvent.change(field, { target: { value: "mil" } });
  await waitFor(() => expect(names("Cards that match")).toEqual(["Mill", "The Old Mill Road"]));
  fireEvent.change(field, { target: { value: "MILL ro" } });
  expect(names("Cards that match")).toEqual(["The Old Mill Road"]);
  fireEvent.change(field, { target: { value: "reeve" } });
  expect(screen.queryByRole("list", { name: "Cards that match" })).toBeNull();
  await waitFor(() => expect(searchEntries).toHaveBeenCalledWith("reeve", null));
  fireEvent.change(field, { target: { value: "key" } });
  fireEvent.click(within(await screen.findByRole("list", { name: "Cards that match" })).getByRole("button", { name: /Key/ }));
  expect(await screen.findByDisplayValue("Key")).toBeTruthy();
});
