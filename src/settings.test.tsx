import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Settings } from "./api/bindings/Settings";
import * as api from "./api/campaign";
import { listEntities } from "./api/entities";
import { createEntry, listEntries } from "./api/entries";
import { onto } from "./state/settings";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  pickFolder: vi.fn(),
  appVersion: vi.fn(async () => "0.1.0"),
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
  createEntry: vi.fn(() => new Promise(() => undefined)),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
}));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => []),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));

const m = vi.mocked(api);
let settings: Settings;

beforeEach(() => {
  vi.clearAllMocks();
  settings = {
    recent: [],
    defaultFolder: "C:/Games",
    reflections: true,
    zoom: 100,
    collapsedGroups: [],
    editor: { text: null, background: null, accent: null, font: null, size: null },
    shortcuts: {},
    theme: "book",
  };
  m.getSettings.mockImplementation(async () => settings);
  m.updateSettings.mockImplementation(async (patch) => (settings = { ...settings, ...patch } as Settings));
});

afterEach(cleanup);

const press = (code: string, mods: object = {}, target: Element = document.body) =>
  fireEvent.keyDown(target, { code, ctrlKey: true, ...mods });
const onPage = (name: string) => screen.findByRole("button", { name, current: "page" });

async function openSettings() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Settings" });
}

test("SET-06 Settings shows the version", async () => {
  await openSettings();
  expect(await screen.findByText("Memlet 0.1.0")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Settings", current: "page" })).toBeTruthy();
});

test("CAMP-14 SESS-08 EDIT-06 the folder, reflections and appearance can be changed in one place", async () => {
  await openSettings();
  m.pickFolder.mockResolvedValueOnce(null);
  fireEvent.click(screen.getByRole("button", { name: "Set Default Folder…" }));
  await waitFor(() => expect(m.pickFolder).toHaveBeenCalledWith("C:/Games"));
  expect(m.updateSettings).not.toHaveBeenCalled();
  m.pickFolder.mockResolvedValueOnce("C:/New");
  fireEvent.click(screen.getByRole("button", { name: "Set Default Folder…" }));
  expect(await screen.findByText("Default folder: C:/New")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("Show reflections"));
  fireEvent.change(screen.getByLabelText("Size"), { target: { value: "20" } });
  await waitFor(() => expect(settings).toMatchObject({ defaultFolder: "C:/New", reflections: false, editor: { size: 20 } }));
});

test("NAV-02 NAV-06 shortcuts go to their page and Ctrl+N makes a note", async () => {
  await openSettings();
  for (const [code, mods, page] of [
    ["KeyJ", {}, "Journal"],
    ["Digit1", {}, "Home"],
    ["KeyJ", { shiftKey: true }, "Sessions"],
    ["Comma", {}, "Settings"],
    ["KeyM", {}, "Map"],
    ["KeyE", {}, "Entities"],
  ] as const) {
    press(code, mods);
    await onPage(page);
  }
  press("KeyN");
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("note", "New Note"));
  press("KeyK");
  expect(await screen.findByRole("searchbox")).toBeTruthy();
});

test("NAV-02 shortcuts wait until a campaign is open", async () => {
  render(<App />);
  await screen.findByRole("button", { name: /Strahd/ });
  expect(press("KeyJ")).toBe(true);
  expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
});

test("NAV-03 NAV-04 a shortcut can be changed, refused, cleared and reset", async () => {
  await openSettings();
  const field = screen.getByLabelText<HTMLInputElement>("Journal");
  press("KeyE", {}, field);
  expect(screen.getByRole("alert").textContent).toBe("Ctrl+E is already used by Entities.");
  expect(field.value).toBe("Ctrl+J");
  press("KeyG", {}, field);
  await waitFor(() => expect(settings.shortcuts).toEqual({ Journal: "Ctrl+G" }));
  expect(field.value).toBe("Ctrl+G");
  expect(screen.queryByRole("alert")).toBeNull();
  press("KeyG");
  await onPage("Journal");
  press("Comma");
  await onPage("Settings");
  fireEvent.click(screen.getByRole("button", { name: "Clear the Journal shortcut" }));
  await waitFor(() => expect(settings.shortcuts).toEqual({ Journal: null }));
  expect(press("KeyG")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Reset Shortcuts" }));
  await waitFor(() => expect(settings.shortcuts).toEqual({}));
  expect(screen.getByLabelText<HTMLInputElement>("Journal").value).toBe("Ctrl+J");
});

test("THEME-05 Paige waits once on every empty page, worried when it could not be read", async () => {
  await openSettings();
  const paige = () => [...document.querySelectorAll<HTMLImageElement>(".at-paige")].map((i) => /paige-(\w+)/.exec(i.src)?.[1]);
  expect(paige()).toEqual([]);
  for (const page of ["Journal", "Entities", "Sessions"]) {
    fireEvent.click(screen.getByRole("button", { name: page }));
    await onPage(page);
    await waitFor(() => expect(paige()).toEqual(["idle"]));
  }
  vi.mocked(listEntries).mockRejectedValueOnce({ message: "Unreadable." });
  fireEvent.click(screen.getByRole("button", { name: "Journal" }));
  await screen.findByText("Unreadable.");
  expect(paige()).toEqual(["worried"]);
});

test("THEME-05 Paige shows at once on an empty page, but never while its list is still being read", async () => {
  await openSettings();
  for (const [page, list] of [["Home", listEntries], ["Sessions", listEntries], ["Entities", listEntities]] as const) {
    let arrive: (list: []) => void = () => undefined;
    vi.mocked(list).mockImplementationOnce(() => new Promise<[]>((done) => (arrive = done)));
    fireEvent.click(screen.getByRole("button", { name: page }));
    await onPage(page);
    expect(document.querySelector(".at-paige"), page).toBeNull();
    expect(screen.queryByText(/^No /), page).toBeNull();
    arrive([]);
    await waitFor(() => expect(document.querySelector(".at-paige"), page).toBeTruthy());
  }
});

test("NAV-01 Import and Recovery open from Settings, and the tab that leads back is marked", async () => {
  await openSettings();
  const tabs = within(screen.getByRole("navigation", { name: "Pages" }));
  expect(tabs.getAllByRole("button").map((tab) => tab.textContent)).toEqual([
    "Home", "Journal", "Entities", "Map", "Sessions", "Settings",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByRole("heading", { name: "Import" });
  await onPage("Settings");
  fireEvent.click(tabs.getByRole("button", { name: "Settings" }));
  fireEvent.click(await screen.findByRole("button", { name: "Recovery" }));
  await screen.findByRole("heading", { name: "Recovery" });
});

test("SET-01 the theme is picked in Settings, applies at once and also when another window changes it", async () => {
  await openSettings();
  const theme = screen.getByLabelText<HTMLSelectElement>("Theme");
  expect([...theme.options].map((option) => option.textContent)).toEqual(["Living Book", "Inkblot"]);
  expect(document.documentElement.dataset.theme).toBe("book");
  fireEvent.change(theme, { target: { value: "inkblot" } });
  expect(document.documentElement.dataset.theme).toBe("inkblot");
  await waitFor(() => expect(settings.theme).toBe("inkblot"));
  act(() => m.onSettingsChanged.mock.lastCall?.[0]({ ...settings, theme: "book" }));
  expect(document.documentElement.dataset.theme).toBe("book");
});

test("EDIT-06 the first font keeps its name in the book, and is the theme's own font in Inkblot", async () => {
  await openSettings();
  const fonts = () => [...screen.getByLabelText<HTMLSelectElement>("Font").options].map((option) => option.textContent);
  expect(fonts()).toEqual(["Alegreya", "Atkinson Hyperlegible", "Georgia", "Consolas"]);
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "inkblot" } });
  expect(fonts()).toEqual(["Theme default", "Atkinson Hyperlegible", "Georgia", "Consolas"]);
});

test("EDIT-06 unset colours show the ones of the theme that was just picked", async () => {
  const grey = (n: number) => `#${String(n).repeat(6)}`;
  const sheet = document.head.appendChild(document.createElement("style"));
  sheet.textContent = `:root{--ink:${grey(1)}} :root[data-theme="inkblot"]{--ink:${grey(2)}}`;
  await openSettings();
  const text = screen.getByLabelText<HTMLInputElement>("Text");
  expect(text.value).toBe(grey(1));
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "inkblot" } });
  expect(text.value).toBe(grey(2));
  sheet.remove();
});

test("SET-04 the interface size is picked in Settings or with Ctrl and plus, minus and 0", async () => {
  await openSettings();
  expect(m.setZoom).toHaveBeenLastCalledWith(100);
  fireEvent.change(screen.getByLabelText("Interface size"), { target: { value: "125" } });
  await waitFor(() => expect(settings.zoom).toBe(125));
  expect(m.setZoom).toHaveBeenLastCalledWith(125);
  const zoomed = async (key: string, zoom: number) => {
    expect(fireEvent.keyDown(document.body, { key, ctrlKey: true })).toBe(false);
    await waitFor(() => expect(m.setZoom).toHaveBeenLastCalledWith(zoom));
  };
  await zoomed("+", 150);
  await zoomed("=", 150);
  await zoomed("-", 125);
  await zoomed("0", 100);
  await zoomed("-", 90);
  await zoomed("-", 90);
  expect(settings.zoom).toBe(90);
  const field = screen.getByLabelText<HTMLInputElement>("Journal");
  press("Digit0", { key: "0" }, field);
  expect(screen.getByRole("alert").textContent).toMatch(/^Ctrl\+0 already has a use/);
  expect(settings.zoom).toBe(90);
});

test("SET-04 the size is used before a campaign is open, and a size that isn't in the list is ignored", async () => {
  settings.zoom = 110;
  render(<App />);
  await waitFor(() => expect(m.setZoom).toHaveBeenCalledExactlyOnceWith(110));
  fireEvent.keyDown(document.body, { key: "+", ctrlKey: true });
  await waitFor(() => expect(m.setZoom).toHaveBeenLastCalledWith(125));
  cleanup();
  m.setZoom.mockClear();
  settings.zoom = 0;
  render(<App />);
  await screen.findByText("Default folder: C:/Games");
  expect(m.setZoom).not.toHaveBeenCalled();
});

test("NAV-03 SET-03 a change made after a failed read keeps what was saved before", async () => {
  settings = {
    ...settings,
    collapsedGroups: ["note"],
    editor: { ...settings.editor, font: "georgia" },
    shortcuts: { Map: "Ctrl+M", Search: null },
  };
  render(<App />);
  const recent = await screen.findByRole("button", { name: /Strahd/ });
  m.getSettings.mockRejectedValueOnce({ message: "The settings file is locked." });
  fireEvent.click(recent);
  fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
  press("KeyG", {}, await screen.findByRole("textbox", { name: "Journal" }));
  await waitFor(() => expect(settings.shortcuts).toEqual({ Map: "Ctrl+M", Search: null, Journal: "Ctrl+G" }));
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Map" }).value).toBe("Ctrl+M"));
  fireEvent.click(screen.getByRole("button", { name: "Clear the Journal shortcut" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset Shortcuts" }));
  await waitFor(() => expect(settings.shortcuts).toEqual({}));
  expect(settings.collapsedGroups).toEqual(["note"]);
});

test("ENTRY-14 EDIT-06 folded groups and the appearance are kept after a failed read too", () => {
  const editor = { ...settings.editor, font: "georgia" };
  const saved = { ...settings, collapsedGroups: ["note"], editor };
  expect(onto(saved, { collapsedGroups: ["session"] })).toEqual({ collapsedGroups: ["note", "session"] });
  expect(onto(saved, { editor: { ...settings.editor, size: 20 } })).toEqual({ editor: { ...editor, size: 20 } });
  expect(onto(saved, { zoom: 110 })).toEqual({ zoom: 110 });
});
