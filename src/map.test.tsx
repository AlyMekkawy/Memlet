import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { MapSummary } from "./api/bindings/MapSummary";
import * as entitiesApi from "./api/entities";
import * as entriesApi from "./api/entries";
import * as api from "./api/images";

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
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(),
  importMaps: vi.fn(),
  renameMap: vi.fn(),
  removeMap: vi.fn(),
  getOverlay: vi.fn(),
  setOverlay: vi.fn(),
  linkRegion: vi.fn(),
  onImagesChanged: vi.fn(),
  imageUrl: (id: string) => `http://atreya-asset.localhost/${id}`,
  pickImages: vi.fn(),
  pickSvg: vi.fn(),
}));

const m = vi.mocked(api);
const SVG = `<svg viewBox="0 0 1920 946"><path id="north-gate" d="M0 0h9"/><rect data-name="Harbor" width="9" height="9" data-entity="harbor"/><circle r="3" data-entity="ghost"/></svg>`;
let maps: MapSummary[];
let entities: EntitySummary[];
let overlay: string;
let watching: Set<() => void>;
let reconciled: Set<() => void>;

const tell = () => act(async () => watching.forEach((run) => run()));
const map = (id: string, name: string, withOverlay = true): MapSummary => ({
  id,
  name,
  imageId: `img-${id}`,
  overlay: withOverlay,
});
const entity = (name: string, deleted = false): EntitySummary => ({
  id: `n-${name}`,
  entryId: `p-${name}`,
  name,
  key: name.toLowerCase(),
  typeKey: "place",
  description: "",
  deleted,
});

beforeEach(() => {
  vi.clearAllMocks();
  maps = [map("a", "Surface"), map("b", "Sky", false)];
  entities = [entity("Harbor"), entity("Elara"), entity("Old", true)];
  overlay = SVG;
  watching = new Set();
  reconciled = new Set();
  m.listMaps.mockImplementation(async () => [...maps]);
  m.getOverlay.mockImplementation(async () => ({ text: overlay, version: `v${overlay.length}` }));
  m.onImagesChanged.mockImplementation((run) => {
    watching.add(run);
    return () => void watching.delete(run);
  });
  vi.mocked(entriesApi.onReconcileFinished).mockImplementation((run) => {
    const told = () => run({ changed: 0, missing: [], unlisted: [], error: null });
    reconciled.add(told);
    return () => void reconciled.delete(told);
  });
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () => entities);
});
afterEach(cleanup);

async function openMap() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Map" }));
  await screen.findByRole("heading", { name: "Map" });
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const canvas = () => screen.findByRole("group", { name: "Surface" });
const picture = async (name = "Surface") => {
  const img = (await screen.findByRole("img", { name: `Map of ${name}` })) as HTMLImageElement;
  Object.defineProperties(img, { naturalWidth: { value: 400 }, naturalHeight: { value: 200 } });
  fireEvent.load(img);
  return img;
};
const view = async () => {
  const { transform } = ((await canvas()).firstElementChild as HTMLElement).style;
  const [, x, y, z] = /translate\((-?[\d.]+)px(?:, (-?[\d.]+)px)?\) scale\((.+)\)/.exec(transform) ?? [];
  return [x, y ?? 0, z].map(Number);
};

test("MAP-01 the Map tab sits between Entities and Sessions and Ctrl+M opens it", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  const nav = await screen.findByRole("navigation", { name: "Pages" });
  const tabs = [...nav.querySelectorAll(".at-tab-main")].map((tab) => tab.textContent);
  expect(tabs).toEqual(["Home", "Journal", "Entities", "Map", "Sessions"]);
  fireEvent.keyDown(document.body, { key: "m", code: "KeyM", ctrlKey: true });
  expect(await screen.findByRole("heading", { name: "Map" })).toBeTruthy();
});

test("MAP-01 maps are picked from a list, and importing opens the first new one and names what failed", async () => {
  await openMap();
  const img = await picture();
  expect(img.getAttribute("src")).toBe("http://atreya-asset.localhost/img-a");
  fireEvent.change(screen.getByLabelText("Shown map"), { target: { value: "b" } });
  await picture("Sky");
  m.pickImages.mockResolvedValue(["C:/Deep.png", "C:/x.txt"]);
  m.importMaps.mockImplementation(async () => {
    maps.push(map("c", "Deep", false));
    watching.forEach((run) => run());
    return { maps: [map("c", "Deep", false)], refused: [{ name: "x.txt", reason: "It isn't a picture." }] };
  });
  press("Import Maps…");
  expect(await screen.findByRole("img", { name: "Map of Deep" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("“x.txt” wasn't added. It isn't a picture.");
  press("Back");
  expect(await screen.findByRole("img", { name: "Map of Sky" })).toBeTruthy();
});

test("MAP-01 THEME-05 without maps Paige waits, worried when they can't be read", async () => {
  maps = [];
  await openMap();
  expect(await screen.findByText("No maps here. Import a picture of one to start.")).toBeTruthy();
  expect(document.querySelectorAll(".at-paige")).toHaveLength(1);
  m.listMaps.mockRejectedValue({ code: "DATABASE", message: "The campaign database could not be read." });
  await tell();
  expect((await screen.findByRole("alert")).textContent).toBe("The campaign database could not be read.");
  expect(document.querySelector<HTMLImageElement>(".at-paige")?.src).toContain("worried");
});

test("MAP-05 a map is renamed in place, and a refused name says why", async () => {
  m.renameMap.mockRejectedValueOnce({ code: "VALIDATION", message: "Give the map a name." });
  await openMap();
  await canvas();
  press("Edit Map");
  press("Rename");
  const field = screen.getByLabelText("Map name") as HTMLInputElement;
  expect(field.value).toBe("Surface");
  fireEvent.change(field, { target: { value: "" } });
  press("Save Name");
  expect((await screen.findByRole("alert")).textContent).toBe("Give the map a name.");
  fireEvent.change(field, { target: { value: "The Top" } });
  fireEvent.submit(field);
  await waitFor(() => expect(screen.queryByLabelText("Map name")).toBeNull());
  expect(m.renameMap).toHaveBeenLastCalledWith("a", "The Top");
});

test("MAP-01 removing a map asks first and says the files stay", async () => {
  m.removeMap.mockImplementation(async () => {
    maps = maps.slice(1);
    watching.forEach((run) => run());
    return null;
  });
  await openMap();
  await canvas();
  press("Edit Map");
  press("Remove Map…");
  expect(m.removeMap).not.toHaveBeenCalled();
  expect(screen.getByText("Remove this map? Its files stay in the campaign folder.")).toBeTruthy();
  press("Keep");
  press("Remove Map…");
  press("Remove");
  expect(await screen.findByRole("img", { name: "Map of Sky" })).toBeTruthy();
  expect(m.removeMap).toHaveBeenCalledWith("a");
});

test("MAP-02 an SVG is added or replaced, and the replaced one is named", async () => {
  await openMap();
  await canvas();
  m.pickSvg.mockResolvedValueOnce(null);
  press("Edit Map");
  press("Replace SVG…");
  await waitFor(() => expect(m.pickSvg).toHaveBeenCalled());
  expect(m.setOverlay).not.toHaveBeenCalled();
  m.pickSvg.mockResolvedValue("C:/new.svg");
  m.setOverlay.mockResolvedValueOnce("a.replaced-1.svg");
  press("Replace SVG…");
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The SVG from before is kept in the map folder as a.replaced-1.svg.",
  );
  fireEvent.change(screen.getByLabelText("Shown map"), { target: { value: "b" } });
  m.setOverlay.mockRejectedValueOnce({ code: "VALIDATION", message: "This SVG is damaged." });
  await screen.findByRole("img", { name: "Map of Sky" });
  press("Edit Map");
  press("Add SVG…");
  expect((await screen.findByRole("alert")).textContent).toBe("This SVG is damaged.");
  expect(m.setOverlay).toHaveBeenLastCalledWith("b", "C:/new.svg");
});

test("MAP-02 BUG-25 a missing SVG or picture says so instead of showing nothing", async () => {
  m.getOverlay.mockRejectedValue({ code: "NOT_FOUND", message: "This map's SVG file is missing." });
  await openMap();
  expect((await screen.findByRole("alert")).textContent).toBe("This map's SVG file is missing.");
  fireEvent.error(await screen.findByRole("img", { name: "Map of Surface" }));
  expect(screen.getByText(/The picture of this map can't be shown/)).toBeTruthy();
  m.getOverlay.mockResolvedValue({ text: "<svg><g></svg>", version: "1" });
  await tell();
  expect(await screen.findByText(/This map's SVG can't be read/)).toBeTruthy();
});

test("MAP-02 BUG-21 the picture and its regions share one box, in the drawing's coordinates", async () => {
  await openMap();
  const img = await picture();
  await waitFor(() => expect(button("North gate")).toBeTruthy());
  const drawing = button("North gate").closest("svg") as SVGSVGElement;
  expect(drawing.getAttribute("viewBox")).toBe("0 0 1920 946");
  expect(drawing.getAttribute("preserveAspectRatio")).toBe("none");
  expect(drawing.parentElement).toBe(img.parentElement);
  expect(img.parentElement?.style.getPropertyValue("--ratio")).toBe("2");
  overlay = "<svg><path/></svg>";
  await tell();
  await waitFor(() => expect(button("Region 1").closest("svg")?.getAttribute("viewBox")).toBe("0 0 400 200"));
});

test("MAP-03 a region is highlighted and named by click or keyboard", async () => {
  await openMap();
  await picture();
  await waitFor(() => button("North gate"));
  press("North gate");
  expect(button("North gate").getAttribute("aria-pressed")).toBe("true");
  expect(within(screen.getByRole("main")).getByRole("status").textContent).toBe("North gate");
  for (const key of ["Enter", " "]) {
    fireEvent.keyDown(button("Harbor"), { key });
    expect(within(screen.getByRole("main")).getByRole("status").textContent).toBe("Harbor");
    expect(button("North gate").getAttribute("aria-pressed")).toBe("false");
    press("North gate");
  }
});

test("MAP-03 a region links to an entity, opens it, and says when its entity is gone", async () => {
  await openMap();
  await picture();
  await waitFor(() => button("Harbor"));
  press("North gate");
  const field = () => screen.getByLabelText<HTMLSelectElement>("Entity");
  expect([...field().options].map((o) => o.text)).toEqual(["Not linked", "Elara", "Harbor"]);
  m.linkRegion.mockImplementation(async () => {
    overlay = SVG.replace('id="north-gate"', 'id="north-gate" data-entity="elara"');
    watching.forEach((run) => run());
    return null;
  });
  fireEvent.change(field(), { target: { value: "elara" } });
  await waitFor(() => expect(field().value).toBe("elara"));
  expect(m.linkRegion).toHaveBeenCalledWith("a", 1, "elara", `v${SVG.length}`);
  m.linkRegion.mockRejectedValueOnce({ code: "IO", message: "This map's SVG file is read-only." });
  fireEvent.change(field(), { target: { value: "" } });
  expect((await screen.findByRole("alert")).textContent).toBe("This map's SVG file is read-only.");
  expect(m.linkRegion).toHaveBeenLastCalledWith("a", 1, null, `v${overlay.length}`);

  press("Region 3");
  expect(screen.getByText("No entity has the key “ghost”.")).toBeTruthy();
  expect(field().value).toBe("ghost");
  expect(screen.queryByRole("button", { name: /^Open / })).toBeNull();
  press("Harbor");
  press("Open Harbor");
  expect(await screen.findByText("Elara's page")).toBeTruthy();
  expect(entriesApi.getEntry).toHaveBeenCalledWith("p-Harbor");
});

test("MAP-03 regions follow a change made in another window or outside Memlet", async () => {
  await openMap();
  await picture();
  await waitFor(() => button("Harbor"));
  overlay = SVG.replace("Harbor", "Docks");
  await act(async () => reconciled.forEach((run) => run()));
  await waitFor(() => button("Docks"));
});

test("MAP-04 zoom goes from 0.5 to 5 times by button and key, and resets", async () => {
  await openMap();
  await picture();
  expect(await view()).toEqual([0, 0, 1]);
  for (let n = 0; n < 20; n += 1) press("Zoom In");
  expect(screen.getByText("500%")).toBeTruthy();
  for (let n = 0; n < 30; n += 1) press("Zoom Out");
  expect(screen.getByText("50%")).toBeTruthy();
  press("Reset View");
  const key = async (name: string) => fireEvent.keyDown(await canvas(), { key: name });
  await key("+");
  await key("ArrowRight");
  await key("ArrowDown");
  expect(await view()).toEqual([-40, -40, 1.25]);
  await key("-");
  expect((await view())[2]).toBe(1);
  await key("0");
  expect(await view()).toEqual([0, 0, 1]);
});

test("MAP-04 BUG-31 the wheel zooms towards the pointer and never scrolls the page", async () => {
  await openMap();
  await picture();
  const at = await canvas();
  at.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 200 }) as DOMRect;
  const wheel = (deltaY: number) => {
    const event = createEvent.wheel(at, { clientX: 400, clientY: 200, deltaY });
    fireEvent(at, event);
    return event.defaultPrevented;
  };
  expect(wheel(-400)).toBe(true);
  expect(await view()).toEqual([-100, -50, 2]);
  expect(wheel(-9000)).toBe(true);
  expect(await view()).toEqual([-400, -200, 5]);
  expect(wheel(-1)).toBe(true);
  expect(await view()).toEqual([-400, -200, 5]);
});

test("MAP-04 dragging pans, and letting go over a region doesn't pick it", async () => {
  await openMap();
  await picture();
  await waitFor(() => button("Harbor"));
  const at = await canvas();
  const region = button("Harbor");
  at.setPointerCapture = vi.fn();
  fireEvent.pointerDown(region, { clientX: 10, clientY: 10, button: 0, buttons: 1 });
  fireEvent.pointerMove(region, { clientX: 12, clientY: 11, buttons: 1 });
  expect(await view()).toEqual([0, 0, 1]);
  fireEvent.pointerMove(at, { clientX: 40, clientY: 30, buttons: 1 });
  expect(await view()).toEqual([30, 20, 1]);
  expect(at.setPointerCapture).toHaveBeenCalledTimes(1);
  fireEvent.pointerUp(at, { clientX: 40, clientY: 30 });
  fireEvent.click(region);
  expect(region.getAttribute("aria-pressed")).toBe("false");
  fireEvent.pointerMove(at, { clientX: 90, clientY: 90 });
  expect(await view()).toEqual([30, 20, 1]);
  fireEvent.pointerDown(region, { clientX: 10, clientY: 10, button: 0, buttons: 1 });
  fireEvent.pointerUp(region, { clientX: 10, clientY: 10 });
  fireEvent.click(region);
  expect(region.getAttribute("aria-pressed")).toBe("true");
});

test("MAP-04 turning to another map resets the view and the region", async () => {
  maps[1].overlay = true;
  await openMap();
  await picture();
  await waitFor(() => button("Harbor"));
  press("Harbor");
  press("Zoom In");
  fireEvent.change(screen.getByLabelText("Shown map"), { target: { value: "b" } });
  await picture("Sky");
  await waitFor(() => expect(button("Harbor").getAttribute("aria-pressed")).toBe("false"));
  expect(screen.getByText("100%")).toBeTruthy();
});

test("NAV-05 Back returns to the same part of the map and the same region", async () => {
  await openMap();
  await picture();
  await screen.findByRole("button", { name: "Harbor" });
  press("Harbor");
  fireEvent.keyDown(await canvas(), { key: "+" });
  fireEvent.keyDown(await canvas(), { key: "ArrowLeft" });
  const before = await view();
  press("Home");
  await screen.findByRole("button", { name: "Home", current: "page" });
  press("Back");
  await picture();
  expect(await view()).toEqual(before);
  expect((await screen.findByRole("button", { name: "Harbor" })).getAttribute("aria-pressed")).toBe("true");
});

test("MAP-05 renaming, the SVG and removing stay behind Edit Map", async () => {
  await openMap();
  await canvas();
  expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
  press("Edit Map");
  expect(button("Edit Map").getAttribute("aria-expanded")).toBe("true");
  for (const name of ["Rename", "Replace SVG…", "Remove Map…"]) expect(button(name)).toBeTruthy();
  press("Edit Map");
  expect(screen.queryByRole("button", { name: "Rename" })).toBeNull();
});

test("MAP-03 a double-click or a second Enter opens the region's entity", async () => {
  await openMap();
  await picture();
  await waitFor(() => button("Harbor"));
  fireEvent.doubleClick(button("North gate"));
  fireEvent.doubleClick(button("Region 3"));
  fireEvent.keyDown(button("Harbor"), { key: " " });
  fireEvent.keyDown(button("Harbor"), { key: " " });
  expect(button("Open Harbor")).toBeTruthy();
  fireEvent.keyDown(button("Harbor"), { key: "Enter" });
  expect(await screen.findByText("Elara's page")).toBeTruthy();
  expect(entriesApi.getEntry).toHaveBeenCalledWith("p-Harbor");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await picture();
  await waitFor(() => button("Harbor"));
  vi.mocked(entriesApi.getEntry).mockClear();
  fireEvent.doubleClick(button("Harbor"));
  await waitFor(() => expect(entriesApi.getEntry).toHaveBeenCalledWith("p-Harbor"));
});
