import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Settings } from "./api/bindings/Settings";
import * as api from "./api/campaign";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  pickFolder: vi.fn(),
  appVersion: vi.fn(async () => "0.1.0"),
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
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
  };
  m.getSettings.mockImplementation(async () => settings);
  m.updateSettings.mockImplementation(async (patch) => (settings = { ...settings, ...patch } as Settings));
});

afterEach(cleanup);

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
