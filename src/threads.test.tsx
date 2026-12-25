import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import * as api from "./api/campaign";
import { createEntry, listEntries } from "./api/entries";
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
  listPortraits: vi.fn(async () => []),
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
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
}));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => data.entities),
  listEntityTypes: vi.fn(async () => [{ key: "place", name: "Place" }]),
  listMentions: vi.fn(async () => []),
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
  data.texts = { t1: "The [[mill]] and the [[key]].", t2: "[[tobin]] had the [[key]].", t4: "[[mirel]], [[reeve]], [[key]].", s8: "# Guild mark\nSecond line." };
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
const names = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("button").map((b) => b.querySelector(".at-title")?.textContent);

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
  expect(await bar.findByText("Last time, session 8: “Guild mark”")).toBeTruthy();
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
