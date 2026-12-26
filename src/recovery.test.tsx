import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Findings } from "./api/bindings/Findings";
import * as api from "./api/recovery";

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
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  getEntry: vi.fn(() => new Promise(() => undefined)),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => []),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));
vi.mock("./api/recovery", () => ({ scanCampaign: vi.fn(), repair: vi.fn(), rebuildIndexes: vi.fn() }));

const m = vi.mocked(api);
const healthy: Findings = { missing: [], unlisted: [], links: [], images: [], overlays: [], damage: [], duplicates: [], maps: [] };
const entry = (title: string, isEntity = false, deleted = false) =>
  ({ id: `id-${title}`, title, type: "note", isEntity, deleted }) as EntrySummary;

beforeEach(() => {
  vi.clearAllMocks();
  m.scanCampaign.mockResolvedValue(healthy);
  m.repair.mockImplementation(async (_, ids) => ({ done: ids.length, failed: [] }));
});

afterEach(cleanup);

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const section = (name: string) => within(screen.getByRole("region", { name }));
const paige = () => /paige-(\w+)/.exec(document.querySelector<HTMLImageElement>(".at-paige")?.src ?? "")?.[1];

async function openRecovery(found: Partial<Findings> = {}) {
  m.scanCampaign.mockResolvedValueOnce({ ...healthy, ...found });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("button", { name: "Home", current: "page" });
  fireEvent.keyDown(document.body, { code: "KeyR", ctrlKey: true, shiftKey: true });
  await screen.findByRole("heading", { name: "Recovery" });
  await waitFor(() => expect(screen.queryByText("Scanning…")).toBeNull());
}

test("RECV-01 a healthy campaign is one plain sentence, and Scan Again looks again", async () => {
  await openRecovery();
  expect(screen.getByText("No problems found.")).toBeTruthy();
  expect(paige()).toBe("happy");
  expect(screen.queryAllByRole("region")).toEqual([]);
  m.scanCampaign.mockResolvedValueOnce({ ...healthy, damage: ["The campaign database is damaged."] });
  click("Scan Again");
  expect(await screen.findByText("The campaign database is damaged.")).toBeTruthy();
  expect(screen.queryByText("No problems found.")).toBeNull();
  expect(paige()).toBeUndefined();
});

test("RECV-01 each problem is shown by title, and an entry opens from it", async () => {
  await openRecovery({
    missing: [entry("Lost Page")],
    unlisted: [{ id: "0b6d6c1e", title: "The Docks" }],
    links: [
      { key: "bridge", name: "Bridge", entries: [entry("Diary")], pages: [] },
      { key: "twin", name: "Twin", entries: [entry("Diary")], pages: [entry("Twin", true), entry("Twin", true)] },
      { key: "tom", name: "Tom", entries: [entry("Diary")], pages: [entry("Old Tom", true, true)] },
    ],
    images: [
      { path: "assets/a.png", uses: ["Portrait of Elara"], entry: entry("Elara", true), outside: false },
      { path: "../b.png", uses: [], entry: null, outside: true },
    ],
    overlays: [{ path: "map/w.svg", uses: ["Map “World”"], entry: null, outside: false }],
    duplicates: [{ id: "abc", uses: ["Map “World”", "Map “World again”"], spare: 2 }],
  });
  expect(section("Missing Text Files").getByText("Lost Page")).toBeTruthy();
  expect(section("Unlisted Text Files").getByText("The Docks")).toBeTruthy();
  expect(section("Links Without an Entity").getByText("[[Bridge]]")).toBeTruthy();
  expect(section("Links Without an Entity").queryByText("[[Twin]]")).toBeNull();
  const unclear = section("Unclear Links");
  expect(unclear.getByText(/More than one entity is called Twin/)).toBeTruthy();
  expect(unclear.getByText(/was deleted/)).toBeTruthy();
  const images = section("Missing Images");
  expect(images.getByText("A picture nothing uses")).toBeTruthy();
  expect(images.getByText(/outside the campaign folder/)).toBeTruthy();
  expect(section("Missing Map Overlays").getByText("Map “World”")).toBeTruthy();
  expect(section("Duplicate Images").getByText("2 spare copies")).toBeTruthy();
  expect(document.body.textContent).not.toContain("0b6d6c1e");
  fireEvent.click(images.getByRole("button", { name: "Elara" }));
  await screen.findByRole("button", { name: "Entities", current: "page" });
});

test.each([
  ["missing", { missing: [entry("A"), entry("B")] }, "Create Empty Files", /lost text doesn't come back/, ["id-A", "id-B"], "2 empty text files created."],
  ["unlisted", { unlisted: [{ id: "x", title: "X" }] }, "Add as Notes", /text stays exactly as it is/, ["x"], "1 note added."],
  [
    "links",
    { links: [{ key: "tom", name: "Tom", entries: [entry("A")], pages: [] }, { key: "z", name: "Z", entries: [entry("A")], pages: [entry("Z"), entry("Z")] }] },
    "Create Entities",
    /type Other/,
    ["tom"],
    "1 entity created.",
  ],
  ["images", { duplicates: [{ id: "h", uses: [], spare: 1 }] }, "Merge Duplicates", /deleted for good/, ["h"], "1 spare file deleted."],
] as const)("Q21 %s: a repair runs only after it is confirmed in the page", async (kind, found, action, warning, ids, done) => {
  await openRecovery(found as unknown as Partial<Findings>);
  click(`${action}…`);
  expect(screen.getByText(warning)).toBeTruthy();
  expect(m.repair).not.toHaveBeenCalled();
  click("Cancel");
  expect(screen.queryByText(warning)).toBeNull();
  click(`${action}…`);
  click(kind === "images" ? "Delete Spare Files" : action);
  expect(await screen.findByText(done)).toBeTruthy();
  expect(m.repair).toHaveBeenCalledExactlyOnceWith(kind, ids);
  expect(await screen.findByText("No problems found.")).toBeTruthy();
  expect(m.scanCampaign).toHaveBeenCalledTimes(2);
});

test("Q21 what could not be repaired is named with its reason", async () => {
  await openRecovery({ missing: [entry("A"), entry("B")] });
  m.repair.mockResolvedValueOnce({ done: 1, failed: [{ id: "id-B", name: "B", message: "It is open elsewhere." }] });
  m.scanCampaign.mockResolvedValueOnce({ ...healthy, missing: [entry("B")] });
  click("Create Empty Files…");
  click("Create Empty Files");
  expect((await screen.findByRole("alert")).textContent).toBe("B: It is open elsewhere.");
  expect(screen.getByText("1 empty text file created.")).toBeTruthy();
  await waitFor(() => expect(section("Missing Text Files").queryByText("A")).toBeNull());
  click("Scan Again");
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("Q21 only one confirmation is open at a time", async () => {
  await openRecovery({ missing: [entry("A")], unlisted: [{ id: "x", title: "X" }] });
  click("Create Empty Files…");
  click("Add as Notes…");
  expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
});

test("RECV-02 rebuilding says how many entries were read", async () => {
  await openRecovery();
  m.rebuildIndexes.mockResolvedValueOnce({ done: 48, kept: 1 });
  click("Rebuild Search and Links");
  expect(
    await screen.findByText("Search and links rebuilt from 48 entries. 1 entry has no readable text file, so it kept what it had."),
  ).toBeTruthy();
  m.rebuildIndexes.mockRejectedValueOnce({ message: "The campaign database could not be read." });
  await waitFor(() => expect(m.scanCampaign).toHaveBeenCalledTimes(2));
  await screen.findByText("No problems found.");
  click("Rebuild Search and Links");
  expect((await screen.findByRole("alert")).textContent).toBe("The campaign database could not be read.");
});

test("RECV-01 a scan that fails says why and never claims that all is well", async () => {
  m.scanCampaign.mockRejectedValueOnce({ message: "A campaign file could not be read or written." });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("button", { name: "Home", current: "page" });
  fireEvent.keyDown(document.body, { code: "KeyR", ctrlKey: true, shiftKey: true });
  expect((await screen.findByRole("alert")).textContent).toBe("A campaign file could not be read or written.");
  expect(screen.queryByText("No problems found.")).toBeNull();
  expect(paige()).toBe("worried");
});

test("MAP-18 a removed map is offered back without being called a problem", async () => {
  await openRecovery({
    maps: [
      { id: "m1", names: ["Elara's Reach", "Harbor", "Dread Wood", "Port"], parts: 12 },
      { id: "m2", names: [], parts: 1 },
    ],
  });
  expect(screen.getByText("No problems found.")).toBeTruthy();
  const removed = section("Removed Maps");
  expect(removed.getByText("Elara's Reach, Harbor, Dread Wood and more")).toBeTruthy();
  expect(removed.getByText("12 shapes and places")).toBeTruthy();
  expect(removed.getByText("A map without names")).toBeTruthy();
  expect(removed.getByText("1 shape or place")).toBeTruthy();
  fireEvent.click(removed.getAllByRole("button", { name: "Bring Back" })[1]);
  expect(await screen.findByText("1 map is back on the Map page, as “Restored Map”.")).toBeTruthy();
  expect(m.repair).toHaveBeenCalledWith("maps", ["m2"]);
});
