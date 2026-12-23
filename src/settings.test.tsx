import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Settings } from "./api/bindings/Settings";
import * as api from "./api/campaign";
import { listEntities } from "./api/entities";
import { listEntries } from "./api/entries";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  pickFolder: vi.fn(),
  appVersion: vi.fn(async () => "0.1.0"),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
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
    collapsedGroups: [],
    editor: { text: null, background: null, accent: null, font: null, size: null },
    shortcuts: {},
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

test("NAV-02 NAV-06 shortcuts go to their page and Ctrl+N does what the gold button does", async () => {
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
  expect(await screen.findByRole("heading", { name: "New Entity" })).toBeTruthy();
  press("Digit1");
  await onPage("Home");
  press("KeyN");
  expect(await screen.findByRole("button", { name: "Create Entry" })).toBeTruthy();
  press("KeyK");
  expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy();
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
