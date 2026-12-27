import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import { SLEEPY } from "./components/Paige";
import * as api from "./api/campaign";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(),
  getSettings: vi.fn(),
  openCampaign: vi.fn(),
  createCampaign: vi.fn(),
  closeCampaign: vi.fn(),
  revealCampaignFolder: vi.fn(),
  setDefaultFolder: vi.fn(),
  updateSettings: vi.fn(),
  pickFolder: vi.fn(),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));

vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
}));

const m = vi.mocked(api);
const strahd = { id: "c1", path: "C:/Games/Strahd", name: "Curse of Strahd", recentsError: null, upgraded: null };

const settings = {
  recent: [],
  defaultFolder: null,
  reflections: true,
  zoom: 100,
  collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null },
  shortcuts: {},
  theme: "book",
  ai: false,
  recordings: {},
  engine: "builtin",
  backend: "auto",
  advanced: false,
  instructions: {}, people: [], timeline: true, model: "",
};

beforeEach(() => {
  vi.resetAllMocks();
  m.recentCampaigns.mockResolvedValue([
    { path: "C:/Games/Strahd", name: "Curse of Strahd", missing: false },
    { path: "C:/Old/Gone", name: "Lost Mine", missing: true },
  ]);
  m.getSettings.mockResolvedValue(settings);
});

afterEach(cleanup);

test("the welcome screen has no page tabs or New Note button", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Memlet" })).toBeTruthy();
  expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Note" })).toBeNull();
});

test("CAMP-01 CAMP-10 welcome lists recent campaigns newest first and marks missing ones", async () => {
  render(<App />);
  const rows = await screen.findAllByRole("button", { name: /Curse of Strahd|Lost Mine/ });
  expect(rows.map((r) => r.textContent)).toEqual([
    "Curse of StrahdC:/Games/Strahd",
    "Lost MineFolder not found · C:/Old/Gone",
  ]);
});

test("CAMP-01 reopening a recent campaign shows it", async () => {
  m.openCampaign.mockResolvedValue(strahd);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  expect(await screen.findByRole("heading", { name: "Curse of Strahd" })).toBeTruthy();
  expect(m.openCampaign).toHaveBeenCalledWith("C:/Games/Strahd");
});

test("a refused open shows the plain-English message", async () => {
  m.openCampaign.mockRejectedValue({ code: "ALREADY_OPEN", message: "This campaign is already open in Memlet.", detail: null });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  expect((await screen.findByRole("status")).textContent).toBe("This campaign is already open in Memlet.");
});

test("CAMP-02 new campaign asks for a folder, then a name, then opens it", async () => {
  m.pickFolder.mockResolvedValue("C:/Games");
  m.createCampaign.mockResolvedValue(strahd);
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "New Campaign…" }));
  const field = await screen.findByLabelText(/Campaign name/);
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "Curse of Strahd" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(await screen.findByRole("heading", { name: "Curse of Strahd" })).toBeTruthy();
  expect(m.createCampaign).toHaveBeenCalledWith("C:/Games", "Curse of Strahd");
});

test("CAMP-02 CAMP-15 a second press while creating sends nothing", async () => {
  m.pickFolder.mockResolvedValue("C:/Games");
  let finish: (info: typeof strahd) => void = () => undefined;
  m.createCampaign.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "New Campaign…" }));
  const nameField = await screen.findByLabelText(/Campaign name/);
  fireEvent.change(nameField, { target: { value: "Curse of Strahd" } });
  fireEvent.submit(nameField);
  fireEvent.submit(nameField);
  fireEvent.click(screen.getByRole("button", { name: /Curse of Strahd/ }));
  finish(strahd);
  expect(await screen.findByRole("heading", { name: "Curse of Strahd" })).toBeTruthy();
  expect(m.createCampaign).toHaveBeenCalledTimes(1);
  expect(m.openCampaign).not.toHaveBeenCalled();
});

test("CAMP-10 an open campaign says when its recents could not be saved", async () => {
  m.openCampaign.mockResolvedValue({
    ...strahd,
    recentsError: { code: "IO", message: "Settings could not be saved.", detail: null },
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  expect((await within(screen.getByRole("main")).findByRole("status")).textContent).toBe("Settings could not be saved.");
});

test("CAMP-08 DATA-02 an upgrade is told in the top bar, with the backup's name", async () => {
  m.openCampaign.mockResolvedValue({ ...strahd, upgraded: "campaign.sqlite.bak-v2" });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "This campaign was upgraded from an older version. The old database is kept in its folder as campaign.sqlite.bak-v2.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("SYS-02 a library's own words are never shown", () => {
  const own = "Memlet didn't expect this problem. Try again. If it keeps happening, close Memlet and open it again.";
  expect(api.messageOf(new TypeError("x is undefined"))).toBe(own);
  expect(api.messageOf("window not found")).toBe(own);
  expect(api.messageOf({ code: "IO", message: "The disk is full.", detail: "os error 112" })).toBe("The disk is full.");
});

test("CAMP-10 the welcome screen says when the settings were damaged", async () => {
  m.recentCampaigns.mockRejectedValue({ code: "IO", message: "Memlet's settings were damaged.", detail: null });
  render(<App />);
  expect((await screen.findByRole("status")).textContent).toBe("Memlet's settings were damaged.");
  expect(screen.getByRole("button", { name: "Open Campaign…" })).toBeTruthy();
});

test("CAMP-14 the default folder is offered first and can be changed", async () => {
  m.getSettings.mockResolvedValue({ ...settings, defaultFolder: "C:/Games" });
  m.pickFolder.mockResolvedValue("C:/New");
  m.setDefaultFolder.mockResolvedValue({ ...settings, defaultFolder: "C:/New" });
  render(<App />);
  await screen.findByText("Default folder: C:/Games");
  fireEvent.click(screen.getByRole("button", { name: "Set Default Folder…" }));
  expect(await screen.findByText("Default folder: C:/New")).toBeTruthy();
  expect(m.pickFolder).toHaveBeenCalledWith("C:/Games");
  expect(m.setDefaultFolder).toHaveBeenCalledWith("C:/New");
});

test("CAMP-11 CAMP-12 an open campaign can show its folder and be closed", async () => {
  m.openCampaign.mockResolvedValue(strahd);
  m.revealCampaignFolder.mockResolvedValue(null);
  m.closeCampaign.mockResolvedValue(null);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Open Campaign Folder" }));
  expect(m.revealCampaignFolder).toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close Campaign" }));
  expect(await screen.findByRole("heading", { name: "Campaigns" })).toBeTruthy();
  expect(m.closeCampaign).toHaveBeenCalled();
});

test("CAMP-10 a campaign still opens when the settings can't be read, and says so", async () => {
  m.openCampaign.mockResolvedValue(strahd);
  render(<App />);
  const recent = await screen.findByRole("button", { name: /Curse of Strahd/ });
  m.getSettings.mockRejectedValue({ message: "Settings are locked." });
  fireEvent.click(recent);
  expect(await screen.findByRole("navigation", { name: "Pages" })).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("Settings are locked.");
});

test("SET-01 the Welcome page uses the chosen theme", async () => {
  m.getSettings.mockResolvedValue({ ...settings, theme: "inkblot" });
  render(<App />);
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe("inkblot"));
});

const paige = () => /paige-(\w+)\.svg/.exec(document.querySelector<HTMLImageElement>(".at-paige")?.src ?? "")?.[1];

test("THEME-04 Paige is worried when something fails and happy when it works", async () => {
  m.pickFolder.mockResolvedValue("C:/New");
  m.setDefaultFolder.mockRejectedValueOnce({ message: "Settings could not be saved." });
  m.setDefaultFolder.mockResolvedValue({ ...settings, defaultFolder: "C:/New" });
  render(<App />);
  await screen.findByRole("button", { name: /Curse of Strahd/ });
  expect(paige()).toBe("idle");
  fireEvent.click(screen.getByRole("button", { name: "Set Default Folder…" }));
  await screen.findByText("Settings could not be saved.");
  expect(paige()).toBe("worried");
  fireEvent.click(screen.getByRole("button", { name: "Set Default Folder…" }));
  await screen.findByText("Default folder: C:/New");
  expect(paige()).toBe("happy");
});

test("THEME-04 Paige falls asleep when nobody is there and wakes on the first move", async () => {
  vi.useFakeTimers();
  try {
    render(<App />);
    act(() => void vi.advanceTimersByTime(SLEEPY));
    expect(paige()).toBe("asleep");
    fireEvent.pointerMove(window);
    expect(paige()).toBe("idle");
  } finally {
    vi.useRealTimers();
  }
});

test("THEME-05 Paige is happy about a new campaign", async () => {
  m.openCampaign.mockResolvedValue(strahd);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Curse of Strahd/ }));
  await screen.findByText(/^Press Ctrl\+N/);
  expect(paige()).toBe("happy");
});
