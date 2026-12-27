import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { MapDocument } from "./api/bindings/MapDocument";
import type { MapSummary } from "./api/bindings/MapSummary";
import type { SavedMap } from "./api/bindings/SavedMap";
import * as entitiesApi from "./api/entities";
import * as entriesApi from "./api/entries";
import * as api from "./api/images";
import { line, marker, region } from "./map/fixtures";
import * as trace from "./map/trace";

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
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  getEntry: vi.fn(async () => {
    throw { code: "NOT_FOUND", message: "Elara's page" };
  }),
  onEntryChanged: vi.fn(() => () => undefined),
  onReconcileFinished: vi.fn(),
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
}));
vi.mock("./map/trace", async (importOriginal) => ({ ...(await importOriginal<typeof trace>()), traced: vi.fn() }));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(),
  renameMap: vi.fn(),
  removeMap: vi.fn(),
  getOverlay: vi.fn(),
  getMapDocument: vi.fn(),
  setMapDocument: vi.fn(),
  createMap: vi.fn(),
  addMapPicture: vi.fn(),
  pickPicture: vi.fn(),
  pickMapFile: vi.fn(),
  readMapFile: vi.fn(),
  onImagesChanged: vi.fn(),
  imageUrl: (id: string) => `http://atreya-asset.localhost/${id}`,
}));

configure({ asyncUtilTimeout: 4000 });
const m = vi.mocked(api);
const SQUARE: [number, number][] = [
  [200, 200],
  [600, 200],
  [600, 600],
  [200, 600],
];
const drawing = (): MapDocument => ({
  canvas: { w: 2000, h: 1500 },
  style: "inked",
  background: { image: null, opacity: 1 },
  elements: [
    region("r", SQUARE, { name: "Vale" }),
    line("l", [
      [700, 200],
      [900, 400],
    ]),
    marker("k", 800, 500, { link: { entryId: "p-Harbor" } }),
  ],
});
let maps: MapSummary[];
let entities: EntitySummary[];
let saved: Record<string, SavedMap>;
let watching: Set<() => void>;
let loads: boolean;

const map = (id: string, name: string, overlay = false): MapSummary => ({ id, name, imageId: `img-${id}`, overlay });
const entity = (name: string): EntitySummary => ({
  id: `n-${name}`,
  entryId: `p-${name}`,
  name,
  key: name.toLowerCase(),
  typeKey: "place",
  description: "",
  deleted: false,
});
const entry = (name: string): EntrySummary => ({
  id: `p-${name}`,
  title: name,
  type: "note",
  deleted: false,
  updatedAt: "2026-12-20T10:00:00Z",
  status: null,
  sessionNumber: null,
  sessionDate: null,
  mood: null,
  isEntity: true,
});
const tell = () => act(async () => watching.forEach((run) => run()));

class Picture {
  naturalWidth = 1000;
  naturalHeight = 500;
  onload = () => undefined;
  onerror = () => undefined;
  private at = "";
  get src() {
    return this.at;
  }
  set src(to: string) {
    this.at = to;
    queueMicrotask(() => (loads ? this.onload() : this.onerror()));
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  loads = true;
  maps = [map("a", "Surface"), map("b", "Sky")];
  entities = [entity("Harbor"), entity("Elara")];
  saved = { a: { document: drawing(), version: "v0" }, b: { document: { ...drawing(), elements: [] }, version: "v0" } };
  watching = new Set();
  let count = 0;
  m.listMaps.mockImplementation(async () => [...maps]);
  m.getMapDocument.mockImplementation(async (id) => saved[id] ?? null);
  m.setMapDocument.mockImplementation(async (id, document) => {
    saved[id] = { document, version: `v${++count}` };
    return saved[id].version;
  });
  m.createMap.mockImplementation(async (name, document) => {
    const made = map("n", name);
    maps = [...maps, made];
    saved.n = { document, version: "made" };
    void Promise.resolve().then(tell);
    return { map: made, version: "made" };
  });
  m.onImagesChanged.mockImplementation((run) => {
    watching.add(run);
    return () => void watching.delete(run);
  });
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () => entities);
  vi.mocked(entriesApi.listEntries).mockImplementation(async () => ["Harbor", "Elara"].map(entry));
  vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1000, 750));
  vi.stubGlobal("Image", Picture);
  Element.prototype.setPointerCapture = () => undefined;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const real = (on: Element) => {
  document.body.addEventListener("click", () => flushSync(() => undefined), { once: true });
  fireEvent.click(on);
};
const press = (name: string | RegExp) => real(button(name));
const sheet = () => screen.findByRole("application");
const key = (name: string, more = {}) => fireEvent.keyDown(document.body, { key: name, ...more });
const drawn = (id: string) => document.querySelector(`.map-sheet [data-id="${id}"]`) as Element;
const last = () => m.setMapDocument.mock.calls[m.setMapDocument.mock.calls.length - 1];
async function openMap() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Map" }));
  return sheet();
}
async function world() {
  const at = (await sheet()).querySelector("g") as SVGGElement;
  const [, x, y, z] = /translate\((\S+) (\S+)\) scale\((\S+)\)/.exec(at.getAttribute("transform") ?? "") ?? [];
  return { x: Number(x) - 300, y: Number(y) - 300, z: Number(z) };
}
async function at(x: number, y: number) {
  const now = await world();
  return { clientX: now.x + x * now.z, clientY: now.y + y * now.z };
}
async function click(x: number, y: number, on?: string, more = {}) {
  const [svg, place] = [await sheet(), await at(x, y)];
  const under = on ? drawn(on) : svg;
  fireEvent.pointerDown(under, { button: 0, ...place, ...more });
  fireEvent.pointerUp(under, { button: 0, ...place, ...more });
}
function repaints(svg: Element) {
  const seen = { count: 0 };
  const watch = new MutationObserver(() => seen.count++);
  watch.observe(svg.querySelector("g > g") as Element, { childList: true, subtree: true });
  return seen;
}

test("MAP-01 the Map tab sits between Entities and Sessions and Ctrl+M opens it", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  const nav = await screen.findByRole("navigation", { name: "Pages" });
  const tabs = [...nav.querySelectorAll(".at-tab-main")].map((tab) => tab.textContent);
  expect(tabs).toEqual(["Home", "Journal", "Entities", "Map", "Sessions"]);
  fireEvent.keyDown(document.body, { key: "m", code: "KeyM", ctrlKey: true });
  expect(await sheet()).toBeTruthy();
});

test("MAP-09 right-drag pans without repainting the map, and letting go doesn't open the menu", async () => {
  const svg = await openMap();
  await waitFor(() => expect(svg.textContent).toContain("HARBOR"));
  const seen = repaints(svg);
  const before = await world();
  fireEvent.pointerDown(svg, { button: 2, clientX: 500, clientY: 300 });
  for (let i = 1; i <= 40; i++) fireEvent.pointerMove(svg, { clientX: 500 + i * 10, clientY: 300 - i * 2 });
  expect(svg.style.transform).toMatch(/^translate\(/);
  fireEvent.pointerUp(svg, { button: 2, clientX: 900, clientY: 220 });
  expect(await world()).toEqual({ ...before, x: before.x + 400, y: before.y - 80 });
  expect(svg.style.transform).toBe("");
  expect(seen.count).toBe(0);
  expect(screen.queryByRole("menu")).toBeNull();
  expect(m.setMapDocument).not.toHaveBeenCalled();
});

test("MAP-09 the wheel zooms towards the pointer and the map is redrawn once, after the zoom settles", async () => {
  const svg = await openMap();
  await waitFor(() => expect(svg.textContent).toContain("HARBOR"));
  const seen = repaints(svg);
  const before = await world();
  for (let i = 0; i < 4; i++) expect(fireEvent.wheel(svg, { deltaY: 100, clientX: 300, clientY: 200 })).toBe(false);
  const after = await world();
  expect(after.z).toBeCloseTo(before.z / 1.15 ** 4);
  expect((300 - after.x) / after.z).toBeCloseTo((300 - before.x) / before.z);
  expect(seen.count).toBe(0);
  await waitFor(() => expect(seen.count).toBe(1));
  for (let i = 0; i < 40; i++) press("Zoom out");
  expect((await world()).z).toBe(0.2);
  press("Zoom to fit");
  expect(await world()).toEqual(before);
});

test("NAV-05 Back returns to the same part of the map", async () => {
  const svg = await openMap();
  fireEvent.wheel(svg, { deltaY: -100, clientX: 300, clientY: 200 });
  const before = await world();
  await new Promise((done) => setTimeout(done, 200));
  press("Home");
  await screen.findByRole("button", { name: "Home", current: "page" });
  press("Back");
  expect(await world()).toEqual(before);
});

test("MAP-10 MAP-11 a drawn region is saved by itself, once, and Undo is saved too", async () => {
  await openMap();
  key("p");
  for (const [x, y] of [[1000, 200], [1300, 200], [1300, 500]]) await click(x, y);
  expect(m.setMapDocument).not.toHaveBeenCalled();
  key("Enter");
  expect(screen.getByText("Saving…")).toBeTruthy();
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(1));
  expect(last()[0]).toBe("a");
  expect(last()[1].elements[3]).toMatchObject({ kind: "region", terrain: "land", points: [[1000, 200], [1300, 200], [1300, 500]] });
  expect(last()[2]).toBe("v0");
  expect(await screen.findByText(/^Saved \d/)).toBeTruthy();
  key("z", { ctrlKey: true });
  press("Home");
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(2));
  expect(last()[1].elements).toHaveLength(3);
  expect(last()[2]).toBe("v1");
});

test("MAP-11 a map that can't be saved says why and tries again", async () => {
  await openMap();
  m.setMapDocument.mockRejectedValueOnce({ code: "IO", message: "The disk is full." });
  await click(400, 400, "r");
  key("Delete");
  expect(await screen.findByText("The disk is full.")).toBeTruthy();
  expect(screen.getByText("Not saved")).toBeTruthy();
  press("Try again");
  await waitFor(() => expect(screen.queryByText("The disk is full.")).toBeNull());
  expect(last()[1].elements).toHaveLength(2);
});

test("MAP-12 keys choose tools and open the panels, but not while typing", async () => {
  const svg = await openMap();
  for (const [name, label] of [["p", "Pen tool"], ["f", "Freehand tool"], ["m", "Marker tool"], ["v", "Select tool"]]) {
    key(name);
    expect(button(label).getAttribute("aria-pressed")).toBe("true");
  }
  await click(400, 400, "r");
  key("e");
  key("r");
  const elements = await screen.findByRole("listbox");
  await within(elements).findByRole("option", { name: /Harbor/ });
  expect(within(elements).getAllByRole("option").map((row) => row.textContent)).toEqual([
    "● HarborLandmark marker, linked",
    "∿ (unnamed)Road",
    "■ ValeLand region",
  ]);
  const name = screen.getByLabelText("Name");
  fireEvent.change(name, { target: { value: "Green Vale" } });
  fireEvent.keyDown(name, { key: "p" });
  fireEvent.keyDown(name, { key: "Delete" });
  expect(button("Select tool").getAttribute("aria-pressed")).toBe("true");
  expect(svg.textContent).toContain("GREEN VALE");
  fireEvent.change(screen.getByLabelText("Terrain"), { target: { value: "forest" } });
  key("e");
  expect(button("ELEMENTS (E)").getAttribute("aria-expanded")).toBe("false");
  await waitFor(() => expect(last()?.[1].elements[0]).toMatchObject({ name: "Green Vale", terrain: "forest" }));
});

test("MAP-12 a right-click opens the menu of what is under the pointer", async () => {
  await openMap();
  await click(1200, 900, undefined, { button: 2 });
  expect(within(screen.getByRole("menu")).getByRole<HTMLButtonElement>("menuitem", { name: /^Paste here/ }).disabled).toBe(true);
  key("Escape");
  expect(screen.queryByRole("menu")).toBeNull();
  await click(400, 400, "r", { button: 2 });
  const names = screen.getAllByRole("menuitem").map((item) => item.firstChild?.textContent);
  expect(names).toEqual([
    "Select", "Properties…", "Choose link…", "Stop blending into touching shapes", "Copy", "Cut", "Duplicate",
    "Bring forward", "Send backward", "Bring to front", "Send to back", "Delete",
  ]);
  real(screen.getByRole("menuitem", { name: /^Stop blending/ }));
  await waitFor(() => expect(last()?.[1].elements[0]).toMatchObject({ blend: false }));
});

test("MAP-13 a place links to an entity from the picker, and Ctrl+click opens it", async () => {
  await openMap();
  await click(400, 400, "r");
  key("r");
  press("Choose link…");
  const picker = within(screen.getByRole("dialog", { name: "Choose a link" }));
  fireEvent.change(picker.getByRole("searchbox"), { target: { value: "ela" } });
  fireEvent.click(await picker.findByRole("button", { name: /^Elara/ }));
  await click(400, 400, "r", { ctrlKey: true });
  expect(await screen.findByText("Elara's page")).toBeTruthy();
  expect(entriesApi.getEntry).toHaveBeenCalledWith("p-Elara");
  await waitFor(() => expect(last()?.[1].elements[0].link).toEqual({ entryId: "p-Elara" }));
});

test("MAP-14 a marker takes a picture of the user's, and the picture is copied in first", async () => {
  await openMap();
  m.pickPicture.mockResolvedValue("C:/P/tower.png");
  m.addMapPicture.mockResolvedValue("copy");
  await click(800, 500, "k");
  key("r");
  press("Use a picture…");
  await waitFor(() => expect(m.addMapPicture).toHaveBeenCalledWith("C:/P/tower.png"));
  await waitFor(() => expect(last()?.[1].elements[2]).toMatchObject({ image: { id: "copy", scale: 1 } }));
  expect(drawn("k").innerHTML).toContain("http://atreya-asset.localhost/copy");
});

test("MAP-15 MAP-05 the name lists the maps, turns to another and renames, and a refused name says why", async () => {
  await openMap();
  press("Surface");
  const list = within(screen.getByRole("group", { name: "Maps" }));
  expect(list.getAllByRole("button").map((item) => item.textContent)).toEqual(["Surface", "Sky"]);
  real(list.getByRole("button", { name: "Sky" }));
  expect(await screen.findByRole("button", { name: "Sky" })).toBeTruthy();
  press("Sky");
  press("Rename…");
  m.renameMap.mockRejectedValueOnce({ code: "VALIDATION", message: "Another map has this name." });
  fireEvent.change(screen.getByLabelText("Map name"), { target: { value: "Heaven" } });
  press("Save name");
  expect(await screen.findByText("Another map has this name.")).toBeTruthy();
  m.renameMap.mockImplementationOnce(async (id, name) => {
    maps = maps.map((one) => (one.id === id ? { ...one, name } : one));
    return null;
  });
  press("Save name");
  await waitFor(() => expect(m.renameMap).toHaveBeenLastCalledWith("b", "Heaven"));
  await tell();
  expect(button("Heaven")).toBeTruthy();
});

test("MAP-15 MAP-01 removing a map asks first, says the files stay, and shows the next one", async () => {
  await openMap();
  await click(400, 400, "r");
  key("Delete");
  press("Surface");
  press("Remove…");
  expect(screen.getByText("Remove this map? Recovery, on the Settings page, can bring back what you drew.")).toBeTruthy();
  expect(m.removeMap).not.toHaveBeenCalled();
  m.removeMap.mockImplementation(async (id) => {
    expect(last()[1].elements).toHaveLength(2);
    maps = maps.filter((one) => one.id !== id);
    m.setMapDocument.mockRejectedValue({ code: "NOT_FOUND", message: "This map is gone." });
    return null;
  });
  press("Remove");
  expect(await screen.findByRole("button", { name: "Sky" })).toBeTruthy();
  expect(m.setMapDocument).toHaveBeenCalledTimes(1);
});

test("MAP-15 without maps the page is a blank map that joins the list with its first shape", async () => {
  maps = [];
  const svg = await openMap();
  expect(screen.getByText("Nothing saved yet")).toBeTruthy();
  expect(m.createMap).not.toHaveBeenCalled();
  key("m");
  await click(500, 500);
  await waitFor(() => expect(m.createMap).toHaveBeenCalledTimes(1));
  expect(m.createMap.mock.calls[0][1].elements).toMatchObject([{ kind: "marker", x: 500, y: 500 }]);
  await screen.findByText(/^Saved \d/);
  expect(await sheet()).toBe(svg);
  key("Escape");
  key("a", { ctrlKey: true });
  key("Delete");
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledWith("n", expect.anything(), "made"));
  expect(m.createMap).toHaveBeenCalledTimes(1);
});

test("MAP-16 an old map opens over its picture and nothing is saved until it is changed", async () => {
  maps = [map("a", "Surface", true)];
  delete saved.a;
  m.getOverlay.mockResolvedValue({ text: '<svg viewBox="0 0 10 5"><rect id="keep" width="4" height="4"/></svg>', version: "o" });
  await openMap();
  expect(screen.getByText(/^This map is from the old version\./)).toBeTruthy();
  expect(screen.getByText("Nothing saved yet")).toBeTruthy();
  press("Home");
  await screen.findByRole("button", { name: "Home", current: "page" });
  expect(m.setMapDocument).not.toHaveBeenCalled();
  press("Back");
  await sheet();
  press("Marker tool");
  await click(500, 500);
  expect(screen.queryByText(/^This map is from the old version/)).toBeNull();
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(1));
  expect(last()[1]).toMatchObject({ canvas: { w: 2000, h: 1000 }, background: { image: "img-a", opacity: 1 } });
  expect(last()[2]).toBeNull();
});

test("MAP-16 BUG-25 a missing picture or a broken map says so instead of showing nothing", async () => {
  loads = false;
  delete saved.a;
  await openMap();
  expect(screen.getByText(/^The picture of this map can't be shown/)).toBeTruthy();
  m.getMapDocument.mockRejectedValue({ code: "CORRUPT", message: "This map can't be read." });
  press("Surface");
  press("Sky");
  expect(await screen.findByText("This map can't be read.")).toBeTruthy();
  expect(button("Surface")).toBeTruthy();
});

test("MAP-17 a picture is copied into the campaign only when it is added to the map", async () => {
  await openMap();
  m.pickMapFile.mockResolvedValue("C:/P/World.png");
  m.readMapFile.mockResolvedValue({ url: "data:image/png;base64,AA==" });
  m.addMapPicture.mockResolvedValue("copy");
  press("Map menu");
  real(screen.getByRole("menuitem", { name: "Import a picture or SVG…" }));
  expect(button("Add to map").hasAttribute("disabled")).toBe(true);
  press("Choose File…");
  expect(await screen.findByText("World.png (1000×500)")).toBeTruthy();
  expect(m.addMapPicture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("radio", { name: /^On “Surface”/ }));
  press("Add to map");
  await waitFor(() => expect(m.addMapPicture).toHaveBeenCalledWith("C:/P/World.png"));
  await waitFor(() => expect(last()?.[1]).toMatchObject({ canvas: { w: 2000, h: 1000 }, background: { image: "copy", opacity: 1 } }));
  expect(last()[1].elements).toHaveLength(3);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("MAP-17 an SVG without shapes is refused with a reason", async () => {
  await openMap();
  m.pickMapFile.mockResolvedValue("C:/P/empty.svg");
  m.readMapFile.mockResolvedValue({ svg: "<svg/>" });
  press("Map menu");
  real(screen.getByRole("menuitem", { name: "Import a picture or SVG…" }));
  press("Choose File…");
  expect(await screen.findByText("This SVG has no shapes that can be drawn.")).toBeTruthy();
  expect(button("Add to map").hasAttribute("disabled")).toBe(true);
});

const focused = () => document.activeElement as HTMLElement;
const tapped = (name: string, more = {}) => fireEvent.keyDown(focused(), { key: name, ...more });

test("MAP-12 arrow keys move through the open menu and never the map behind it", async () => {
  await openMap();
  await click(800, 300, "l", { button: 2 });
  expect(focused().textContent).toMatch(/^Select/);
  tapped("ArrowDown");
  expect(focused().textContent).toMatch(/^Properties…/);
  tapped("End");
  expect(focused().textContent).toMatch(/^Delete/);
  tapped("ArrowDown");
  expect(focused().textContent).toMatch(/^Select/);
  tapped("p");
  expect(button("Select tool").getAttribute("aria-pressed")).toBe("true");
  tapped("Escape");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(focused()).toBe(await sheet());
  expect(document.querySelectorAll("[data-corner]")).toHaveLength(2);
  expect(screen.getByText("Saved")).toBeTruthy();
});

test("MAP-12 the map and name menus take the keyboard and give it back", async () => {
  await openMap();
  button("Map menu").focus();
  press("Map menu");
  expect(focused().textContent).toBe("Import a picture or SVG…");
  tapped("ArrowDown");
  expect(focused().textContent).toBe("New blank map");
  tapped("Tab");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(focused()).toBe(button("Map menu"));
  button("Surface").focus();
  press("Surface");
  press("Rename…");
  expect(focused()).toBe(screen.getByLabelText("Map name"));
  tapped("Escape");
  expect(focused()).toBe(button("Surface"));
});

test("MAP-13 a new marker's search has the keyboard at once, and Escape closes it from anywhere", async () => {
  const svg = await openMap();
  key("m");
  await click(1200, 700);
  expect(focused()).toBe(screen.getByRole("searchbox", { name: "Search entities and entries" }));
  expect(fireEvent.mouseDown(svg)).toBe(false);
  expect(button("Select tool").getAttribute("aria-pressed")).toBe("true");
  const outside = screen.getByRole("button", { name: "Home" });
  outside.focus();
  tapped("Escape");
  expect(screen.queryByRole("dialog", { name: "Choose a link" })).toBeNull();
});

test("MAP-12 the list walks with arrow keys, and Delete removes the row that has the focus", async () => {
  await openMap();
  key("e");
  const list = await screen.findByRole("listbox");
  const rows = () => within(list).getAllByRole("option");
  expect(rows().filter((row) => row.tabIndex === 0)).toHaveLength(1);
  rows()[0].focus();
  tapped("ArrowDown");
  expect(focused()).toBe(rows()[1]);
  expect(rows()[1].getAttribute("aria-selected")).toBe("true");
  rows()[2].focus();
  tapped("Delete");
  expect(rows().map((row) => row.textContent)).toEqual([expect.stringContaining("Harbor"), expect.stringContaining("Road")]);
  expect(focused()).toBe(rows()[1]);
});

test("MAP-09 MAP-12 the keyboard zooms, pans, places a marker and opens the menu", async () => {
  const svg = await openMap();
  const before = await world();
  svg.focus();
  tapped("+");
  expect((await world()).z).toBeCloseTo(before.z * 1.25);
  tapped("0");
  expect(await world()).toEqual(before);
  tapped("ArrowRight");
  expect(await world()).toEqual({ ...before, x: before.x - 60 });
  await click(400, 400, "r");
  tapped("F10", { shiftKey: true });
  expect(screen.getAllByRole("menuitem")[0].textContent).toMatch(/^Select/);
  tapped("Escape");
  tapped("m");
  tapped("Enter");
  expect(screen.getByRole("dialog", { name: "Choose a link" })).toBeTruthy();
});

test("MAP-12 opening Properties from the menu never scrolls the page sideways", async () => {
  await openMap();
  const focus = vi.spyOn(HTMLInputElement.prototype, "focus");
  await click(400, 400, "r", { button: 2 });
  real(screen.getByRole("menuitem", { name: /^Properties/ }));
  await waitFor(() => expect(focus).toHaveBeenCalledWith({ preventScroll: true }));
  expect(focused()).toBe(screen.getByLabelText("Name"));
});

async function drag(on: string, by: [number, number], more = {}) {
  const from = await at(400, 400);
  const to = { clientX: from.clientX + by[0], clientY: from.clientY + by[1] };
  fireEvent.pointerDown(drawn(on), { button: 0, ...from, ...more });
  for (const part of [0.5, 1])
    fireEvent.pointerMove(await sheet(), { buttons: 1, clientX: from.clientX + by[0] * part, clientY: from.clientY + by[1] * part, ...more });
  fireEvent.pointerUp(await sheet(), { button: 0, ...to, ...more });
}

test("MAP-11 dragging a shape that isn't selected moves the view, and only a selected one moves on the map", async () => {
  await openMap();
  const before = await world();
  await drag("r", [80, -40]);
  expect(await world()).toEqual({ ...before, x: before.x + 80, y: before.y - 40 });
  expect(document.querySelector("[data-corner]")).toBeNull();
  await click(400, 400, "r");
  expect(document.querySelectorAll("[data-corner]")).toHaveLength(4);
  await drag("r", [80, 0]);
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(1));
  expect(last()[1].elements[0]).not.toMatchObject({ points: SQUARE });
});

test("MAP-11 Undo still works after leaving the map and coming back", async () => {
  await openMap();
  await click(400, 400, "r");
  key("Delete");
  press("Home");
  await screen.findByRole("button", { name: "Home", current: "page" });
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(1));
  press("Back");
  await sheet();
  expect(drawn("r")).toBeNull();
  press("Undo");
  expect(drawn("r")).toBeTruthy();
  await waitFor(() => expect(last()[1].elements).toHaveLength(3));
});

test("MAP-11 history is dropped when the saved map is no longer the one it belongs to", async () => {
  await openMap();
  await click(400, 400, "r");
  key("Delete");
  press("Home");
  await waitFor(() => expect(m.setMapDocument).toHaveBeenCalledTimes(1));
  saved.a = { document: { ...drawing(), elements: [] }, version: "other" };
  press("Back");
  await sheet();
  expect(button("Undo").hasAttribute("disabled")).toBe(true);
});

test("MAP-11 deleting says what is gone and offers to undo it", async () => {
  await openMap();
  await click(400, 400, "r");
  key("Delete");
  expect(screen.getByText("Vale deleted.")).toBeTruthy();
  real(within(document.querySelector(".map-toast") as HTMLElement).getByRole("button", { name: "Undo" }));
  expect(drawn("r")).toBeTruthy();
  expect(screen.queryByText("Vale deleted.")).toBeNull();
  key("a", { ctrlKey: true });
  key("Delete");
  expect(screen.getByText("3 elements deleted.")).toBeTruthy();
});

test("MAP-13 a linked place can be opened from its menu, from Properties and with Enter", async () => {
  await openMap();
  await waitFor(() => expect(drawn("k").parentElement?.textContent).toContain("HARBOR"));
  await click(800, 500, "k", { button: 2 });
  expect(focused().textContent).toBe("Open HarborEnter");
  tapped("Escape");
  await click(800, 500, "k");
  expect(within(document.querySelector("#map-properties") as HTMLElement).getByText("Open Harbor")).toBeTruthy();
  tapped("Enter");
  expect(await screen.findByText("Elara's page")).toBeTruthy();
  expect(entriesApi.getEntry).toHaveBeenCalledWith("p-Harbor");
});

test("MAP-13 a link whose page is gone says so in the tip and offers nothing to open", async () => {
  saved.a.document.elements[2] = marker("k", 800, 500, { link: { entryId: "p-Gone" } });
  await openMap();
  const place = await at(800, 500);
  fireEvent.pointerMove(drawn("k"), { buttons: 0, ...place });
  expect(screen.getByText(/Unnamed marker.*Link not found/)).toBeTruthy();
  await click(800, 500, "k", { button: 2 });
  expect(focused().textContent).toMatch(/^Select/);
});

test("MAP-13 Enter picks the first result, and a name without a page can simply be used", async () => {
  await openMap();
  key("m");
  await click(1200, 700);
  const words = () => screen.getByRole("searchbox", { name: "Search entities and entries" });
  await screen.findByRole("button", { name: /^Elara/ });
  fireEvent.change(words(), { target: { value: "ela" } });
  tapped("Enter");
  await waitFor(() => expect(last()?.[1].elements[3]).toMatchObject({ link: { entryId: "p-Elara" } }));
  press("Marker tool");
  await click(1300, 900);
  fireEvent.change(words(), { target: { value: "Old Mill " } });
  expect(button("Name it “Old Mill”")).toBeTruthy();
  tapped("Enter");
  expect(screen.queryByRole("dialog", { name: "Choose a link" })).toBeNull();
  await waitFor(() => expect(last()?.[1].elements[4]).toMatchObject({ name: "Old Mill", link: null }));
});

const stageSize = (width: number, height: number) =>
  vi.spyOn(HTMLDivElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, height));

test("MAP-09 a new window size keeps the zoom and what is in the middle", async () => {
  await openMap();
  press("Zoom in");
  const before = await world();
  stageSize(800, 550);
  fireEvent(window, new Event("resize"));
  expect(await world()).toEqual({ ...before, x: before.x - 100, y: before.y - 100 });
});

test("MAP-12 choosing something in the list brings it into view, and the list can be filtered", async () => {
  await openMap();
  key("e");
  const list = within(await screen.findByRole("complementary", { name: "Elements" }));
  await list.findByRole("option", { name: /Harbor/ });
  const seen = await world();
  fireEvent.click(list.getByRole("option", { name: /Harbor/ }));
  expect(await world()).toEqual(seen);
  for (let i = 0; i < 20; i++) tapped("ArrowRight");
  await click(1900, 1400);
  for (let i = 0; i < 20; i++) key("ArrowRight");
  const away = await world();
  fireEvent.click(list.getByRole("option", { name: /Vale/ }));
  const now = await world();
  expect(now.z).toBe(away.z);
  expect(now.x + 400 * now.z).toBeGreaterThan(306);
  expect(now.x + 400 * now.z).toBeLessThan(1000);
  fireEvent.change(list.getByRole("searchbox", { name: "Filter elements" }), { target: { value: "marker" } });
  expect(list.getAllByRole("option").map((row) => row.textContent)).toEqual([expect.stringContaining("Harbor")]);
  expect(list.getByText("(1 of 3)")).toBeTruthy();
  fireEvent.change(list.getByRole("searchbox", { name: "Filter elements" }), { target: { value: "zzz" } });
  expect(list.getByText("Nothing matches.")).toBeTruthy();
});

test("MAP-12 in a narrow window only one panel is open, and a panel behind the link search takes no keys", async () => {
  await openMap();
  const open = (name: string) => button(name).getAttribute("aria-expanded");
  key("e");
  key("r");
  expect([open("ELEMENTS (E)"), open("PROPERTIES (R)")]).toEqual(["true", "true"]);
  await click(400, 400, "r");
  press("Choose link…");
  expect(document.querySelector("#map-properties")?.hasAttribute("inert")).toBe(true);
  tapped("Escape");
  expect(document.querySelector("#map-properties")?.hasAttribute("inert")).toBe(false);
  key("r");
  stageSize(700, 550);
  key("r");
  expect([open("ELEMENTS (E)"), open("PROPERTIES (R)")]).toEqual(["false", "true"]);
  key("e");
  expect([open("ELEMENTS (E)"), open("PROPERTIES (R)")]).toEqual(["true", "false"]);
});

test("MAP-10 what a drawn shape will be is chosen before drawing it", async () => {
  await openMap();
  expect(screen.queryByLabelText("Draws")).toBeNull();
  key("p");
  const draws = () => screen.getByLabelText<HTMLSelectElement>("Draws");
  expect(draws().value).toBe("land");
  fireEvent.change(draws(), { target: { value: "forest" } });
  for (const [x, y] of [[1000, 200], [1300, 200], [1300, 500]]) await click(x, y);
  tapped("Enter");
  press("Draw as line");
  expect(draws().value).toBe("road");
  for (const [x, y] of [[1000, 700], [1300, 700]]) await click(x, y);
  tapped("Enter");
  key("f");
  expect(draws().value).toBe("river");
  fireEvent.change(draws(), { target: { value: "border" } });
  key("p");
  expect(draws().value).toBe("border");
  await waitFor(() => expect(last()?.[1].elements.slice(3)).toMatchObject([{ kind: "region", terrain: "forest" }, { kind: "line", line: "road" }]));
});

test("MAP-15 an empty map says how to begin, until something is on it", async () => {
  maps = [];
  await openMap();
  const start = () => screen.queryByRole("group", { name: "Start this map" });
  press("Import a picture…");
  expect(screen.getByRole("dialog")).toBeTruthy();
  press("Cancel");
  press("Draw land");
  expect(button("Pen tool").getAttribute("aria-pressed")).toBe("true");
  expect(focused()).toBe(await sheet());
  expect(start()).toBeNull();
  tapped("Escape");
  expect(start()).toBeTruthy();
  press("Marker tool");
  await click(500, 500);
  expect(start()).toBeNull();
});

test("MAP-15 every new map gets its own name", async () => {
  maps = [map("a", "New Map"), map("b", "new map 2")];
  await openMap();
  press("Map menu");
  real(screen.getByRole("menuitem", { name: "New blank map" }));
  expect(await screen.findByRole("button", { name: "New Map 3" })).toBeTruthy();
  press("Marker tool");
  await click(500, 500);
  await waitFor(() => expect(m.createMap).toHaveBeenCalledWith("New Map 3", expect.anything()));
});

test("MAP-12 Properties of the map can import a picture, and Help names every way to move, draw and open", async () => {
  await openMap();
  key("r");
  press("Import…");
  expect(screen.getByRole("dialog")).toBeTruthy();
  press("Cancel");
  press("Help");
  const help = document.querySelector(".map-help")?.textContent ?? "";
  for (const word of ["Space", "Alt", "Shift", "corner", "Double-click", "Shift+F10", "Enter", "Ctrl+Z", "wheel"]) expect(help).toContain(word);
});

async function choose(path: string, file: Awaited<ReturnType<typeof api.readMapFile>>) {
  m.pickMapFile.mockResolvedValue(path);
  m.readMapFile.mockResolvedValue(file);
  m.addMapPicture.mockResolvedValue("copy");
  press("Map menu");
  real(screen.getByRole("menuitem", { name: "Import a picture or SVG…" }));
  press("Choose File…");
  await waitFor(() => expect(screen.getByRole("dialog").textContent).toContain(path.split("/").pop()));
}
const PNG = { url: "data:image/png;base64,AA==" };

test("MAP-17 an import goes on a new map named after its file unless the user picks the open one", async () => {
  maps.push(map("c", "world"));
  await openMap();
  await choose("C:/P/World.png", PNG);
  expect(screen.getByRole<HTMLInputElement>("radio", { name: /^On a new map/ }).checked).toBe(true);
  press("Add to map");
  await waitFor(() => expect(m.createMap).toHaveBeenCalledWith("World 2", expect.objectContaining({ canvas: { w: 2000, h: 1000 }, background: { image: "copy", opacity: 1 }, elements: [] })));
  expect(await screen.findByRole("button", { name: "World 2" })).toBeTruthy();
  expect(m.setMapDocument).not.toHaveBeenCalled();
});

test("MAP-17 an empty map takes the import without asking where", async () => {
  maps = [];
  await openMap();
  await choose("C:/P/World.png", PNG);
  expect(screen.queryByRole("radio", { name: /^On/ })).toBeNull();
  press("Add to map");
  await waitFor(() => expect(m.createMap).toHaveBeenCalledWith("New Map", expect.objectContaining({ background: { image: "copy", opacity: 1 } })));
});

test("MAP-17 a traced drawing is shown before it is accepted, and says what it replaces", async () => {
  const pen = { drawImage: () => undefined, getImageData: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as unknown as GPUCanvasContext);
  vi.mocked(trace.traced).mockResolvedValue([region("t1", SQUARE), region("t2", SQUARE, { terrain: "water" })]);
  await openMap();
  await choose("C:/P/World.png", PNG);
  fireEvent.click(screen.getByRole("radio", { name: /^Convert to drawing/ }));
  fireEvent.click(screen.getByRole("radio", { name: /^On “Surface”.*Everything on it is replaced/ }));
  press("Trace picture");
  expect(await screen.findByText("2 regions found.")).toBeTruthy();
  expect(screen.getByRole("dialog").querySelectorAll(".map-preview path")).toHaveLength(2);
  press("Accept drawing");
  await waitFor(() => expect(last()?.[1].elements.map((e) => e.id)).toEqual(["t1", "t2"]));
  expect(screen.getByText("The map was replaced by 2 traced regions.")).toBeTruthy();
  real(within(document.querySelector(".map-toast") as HTMLElement).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(last()[1].elements).toHaveLength(3));
});

test("MAP-17 the shapes of an SVG are shown before they are added, in their own proportions on a new map", async () => {
  Object.assign(SVGElement.prototype, {
    getTotalLength: () => 40,
    getPointAtLength: (at: number) => ({ x: at < 20 ? Math.min(at, 10) : Math.max(30 - at, 0), y: at < 10 ? 0 : at < 20 ? at - 10 : at < 30 ? 10 : 40 - at }),
    transform: { baseVal: { consolidate: () => null } },
  });
  await openMap();
  await choose("C:/P/isle.svg", { svg: '<svg viewBox="0 0 10 20"><rect width="10" height="10"/></svg>' });
  expect(screen.getByRole("dialog").querySelectorAll(".map-preview path")).toHaveLength(1);
  press("Add to map");
  await waitFor(() => expect(m.createMap).toHaveBeenCalledWith("isle", expect.objectContaining({ canvas: { w: 1000, h: 2000 } })));
  expect(m.createMap.mock.calls[0][1].elements).toMatchObject([{ kind: "region", terrain: "land" }]);
});
