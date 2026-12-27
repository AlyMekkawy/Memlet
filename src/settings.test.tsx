import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Settings } from "./api/bindings/Settings";
import * as ai from "./api/ai";
import type { Part } from "./api/bindings/Part";
import * as api from "./api/campaign";
import { listEntities } from "./api/entities";
import { createEntry, listEntries, onReconcileFinished } from "./api/entries";
import { onto } from "./state/settings";
import inkblot from "./styles/inkblot.css?raw";
import stub from "./styles/stub.css?raw";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ id: "c1", path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  pickFolder: vi.fn(),
  revealRecordings: vi.fn(async () => null),
  listRecordings: vi.fn(),
  appVersion: vi.fn(async () => "0.1.0"),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listMaps: vi.fn(async () => []),
  imageUrl: (id: string) => id,
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  createEntry: vi.fn(() => new Promise(() => undefined)),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: vi.fn(() => () => undefined),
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
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  settings = {
    recent: [],
    defaultFolder: "C:/Games",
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

test("TRN-09 AI is off until it is turned on, and can be turned off again", async () => {
  await openSettings();
  const ai = screen.getByLabelText<HTMLInputElement>("Use AI features");
  expect(ai.checked).toBe(false);
  fireEvent.click(ai);
  await waitFor(() => expect(settings.ai).toBe(true));
  expect(m.updateSettings).toHaveBeenLastCalledWith({ ai: true });
  expect(ai.checked).toBe(true);
  fireEvent.click(ai);
  await waitFor(() => expect(settings.ai).toBe(false));
  expect(ai.checked).toBe(false);
});

const part = (kind: Part["kind"], more: Partial<Part> = {}): Part => ({
  kind,
  size: 1_624_555_275,
  ready: false,
  getting: null,
  problem: null,
  ...more,
});
const parts = (nvidia: boolean, ...list: Part[]) => ({ parts: list, nvidia, folder: "C:/Memlet/ai" });

test("TRN-21 a missing part is downloaded only after its button with the size is pressed", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper"), part("speakers", { ready: true }), part("cuda"), part("names")));
  await openSettings();
  const row = await screen.findByRole("listitem", { name: "Speech model" });
  const other = screen.getByRole("listitem", { name: "Voice model" });
  expect(within(other).getByText("Ready")).toBeTruthy();
  expect(within(other).queryByRole("button")).toBeNull();
  expect(screen.getByText("Models are kept in C:/Memlet/ai")).toBeTruthy();
  expect(ai.downloadParts).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole("button", { name: "Download (1.6 GB)" }));
  await waitFor(() => expect(ai.downloadParts).toHaveBeenCalledWith(["whisper"]));
  fireEvent.click(screen.getByRole("button", { name: "Show Models Folder" }));
  await waitFor(() => expect(ai.revealModels).toHaveBeenCalled());
});

test("TRN-21 a running download shows how far it is and can be stopped, and a failed one says why", async () => {
  settings.ai = true;
  const lost = { code: "IO" as const, message: "The download was interrupted.", detail: null };
  vi.mocked(ai.listParts).mockResolvedValue(
    parts(false, part("whisper", { getting: { done: 800_000_000, total: 1_600_000_000 } }), part("speakers", { size: 78_000_000, problem: lost })),
  );
  await openSettings();
  const row = await screen.findByRole("listitem", { name: "Speech model" });
  expect(within(row).getByText("0.8 of 1.6 GB")).toBeTruthy();
  expect(within(row).getByRole<HTMLProgressElement>("progressbar").value).toBe(0.5);
  fireEvent.click(within(row).getByRole("button", { name: "Stop" }));
  await waitFor(() => expect(ai.stopDownload).toHaveBeenCalled());
  const other = screen.getByRole("listitem", { name: "Voice model" });
  expect(within(other).getByRole("alert").textContent).toBe("The download was interrupted.");
  expect(within(other).getByRole<HTMLButtonElement>("button", { name: "Download (78 MB)" }).disabled).toBe(true);
});

test("TRN-27 the text model for the notes can be chosen from the ones in Ollama, and a missing one is named", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper"), part("notes")));
  const models = [{ name: "qwen2.5:7b", size: 4_683_087_332 }, { name: "small:4b", size: 3_300_000_000 }];
  vi.mocked(ai.listModels).mockResolvedValue(models);
  await openSettings();
  const model = await screen.findByLabelText<HTMLSelectElement>("Text model");
  const names = () => [...model.options].map((option) => option.textContent);
  await waitFor(() => expect(names()).toEqual(["Automatic", "qwen2.5:7b (4.7 GB)", "small:4b (3.3 GB)"]));
  expect(model.value).toBe("");
  fireEvent.change(model, { target: { value: "small:4b" } });
  await waitFor(() => expect(settings.model).toBe("small:4b"));
  cleanup();
  settings.model = "gone:7b";
  await openSettings();
  expect(await screen.findByRole("option", { name: "gone:7b (not found)" })).toBeTruthy();
  cleanup();
  settings.model = "";
  vi.mocked(ai.jobNeeds).mockResolvedValueOnce(["notes"]);
  vi.mocked(ai.listModels).mockClear();
  await openSettings();
  await screen.findByLabelText("Speech engine");
  expect(screen.queryByLabelText("Text model")).toBeNull();
  expect(ai.listModels).not.toHaveBeenCalled();
});

test("TRN-18 TRN-20 without an NVIDIA card Best names is greyed out and says why", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper"), part("names")));
  await openSettings();
  const engine = await screen.findByLabelText<HTMLSelectElement>("Speech engine");
  expect(engine.value).toBe("builtin");
  expect(within(engine).getByRole<HTMLOptionElement>("option", { name: "Best names" }).disabled).toBe(true);
  expect(screen.getByText("Best names can't be used on this computer because it has no detected NVIDIA card.")).toBeTruthy();
  expect(screen.queryByRole("listitem", { name: "Best names engine" })).toBeNull();
  const backend = screen.getByLabelText<HTMLSelectElement>("Graphics backend");
  expect(within(backend).getByRole<HTMLOptionElement>("option", { name: "CUDA" }).disabled).toBe(true);
  fireEvent.change(backend, { target: { value: "cpu" } });
  await waitFor(() => expect(settings.backend).toBe("cpu"));
});

test("TRN-19 TRN-20 with an NVIDIA card the missing files are offered with their size, and Best names opens up once they are there", async () => {
  settings.ai = true;
  settings.backend = "cuda";
  const missing = [part("cuda", { size: 735_571_214 }), part("names", { size: 3_084_000_000 })];
  vi.mocked(ai.listParts).mockResolvedValue(parts(true, part("whisper", { ready: true }), ...missing));
  await openSettings();
  expect(await screen.findByText(/CUDA files must be downloaded before/)).toBeTruthy();
  expect(screen.getByText(/Best names needs its own engine first/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download (736 MB)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Download (3.1 GB)" })).toBeTruthy();
  cleanup();

  vi.mocked(ai.listParts).mockResolvedValue(parts(true, part("whisper", { ready: true }), part("cuda", { ready: true }), part("names", { ready: true })));
  await openSettings();
  fireEvent.change(await screen.findByLabelText("Speech engine"), { target: { value: "names" } });
  await waitFor(() => expect(settings.engine).toBe("names"));
  expect(screen.getByLabelText<HTMLSelectElement>("Graphics backend").disabled).toBe(true);
});

test("TRN-08 the full instructions show only with Advanced on, can be edited, and the default comes back", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper")));
  await openSettings();
  const advanced = await screen.findByLabelText<HTMLInputElement>(/^Advanced/);
  expect(advanced.checked).toBe(false);
  expect(screen.queryByLabelText("Full instructions")).toBeNull();
  fireEvent.click(advanced);
  const text = await screen.findByLabelText<HTMLTextAreaElement>("Full instructions");
  expect(text.value).toBe("Write a recap.");
  const restore = screen.getByRole<HTMLButtonElement>("button", { name: "Restore Default" });
  expect(restore.disabled).toBe(true);
  fireEvent.change(text, { target: { value: "Only the fights." } });
  fireEvent.blur(text);
  await waitFor(() => expect(settings.instructions).toEqual({ recap: "Only the fights." }));
  fireEvent.change(screen.getByLabelText("Instructions of"), { target: { value: "1" } });
  expect(text.value).toBe("Ten lines.");
  fireEvent.change(screen.getByLabelText("Instructions of"), { target: { value: "0" } });
  expect(text.value).toBe("Only the fights.");
  fireEvent.click(restore);
  expect(text.value).toBe("Only the fights.");
  fireEvent.click(screen.getByRole("button", { name: "Keep Mine" }));
  fireEvent.click(screen.getByRole("button", { name: "Restore Default" }));
  fireEvent.click(screen.getByRole("button", { name: "Replace My Text" }));
  await waitFor(() => expect(text.value).toBe("Write a recap."));
  fireEvent.change(text, { target: { value: " " } });
  expect(screen.getByText("Left empty, this goes back to the default text.")).toBeTruthy();
  fireEvent.change(text, { target: { value: "a".repeat(3900) } });
  expect(screen.getByText("3,900 of 4,000 characters")).toBeTruthy();
});

test("TRN-21 what a job needs comes first, and what only some cards need comes with the engine", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(true, part("whisper", { ready: true }), part("notes"), part("cuda"), part("names")));
  vi.mocked(ai.jobNeeds).mockResolvedValueOnce(["notes"]);
  await openSettings();
  await within(await screen.findByRole("listitem", { name: "Notes model" })).findByRole("button");
  const order = [...document.querySelectorAll('h4, li[aria-label], select, [type="checkbox"]')].map((el) => el.getAttribute("aria-label") ?? el.textContent);
  const at = (name: string) => order.findIndex((each) => each?.startsWith(name));
  expect(at("Notes model")).toBeLessThan(at("Speech model"));
  expect(at("Speech model")).toBeLessThan(at("Instructions"));
  expect(at("Instructions")).toBeLessThan(at("How recordings are read"));
  expect(at("How recordings are read")).toBeLessThan(at("CUDA files"));
});

test("TRN-15 the notes model is not offered when Ollama already has a text model", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper"), part("notes")));
  await openSettings();
  const row = await screen.findByRole("listitem", { name: "Notes model" });
  expect(await within(row).findByText(/uses a text model from your Ollama/)).toBeTruthy();
  expect(within(row).queryByRole("button")).toBeNull();
  cleanup();
  vi.mocked(ai.jobNeeds).mockResolvedValueOnce(["whisper", "notes"]);
  await openSettings();
  const other = await screen.findByRole("listitem", { name: "Notes model" });
  expect(await within(other).findByRole("button", { name: /^Download/ })).toBeTruthy();
});

test("TRN-15 a failed look for a text model on this computer is said, not hidden", async () => {
  settings.ai = true;
  vi.mocked(ai.listParts).mockResolvedValue(parts(false, part("whisper"), part("notes")));
  vi.mocked(ai.jobNeeds).mockRejectedValueOnce({ code: "IO", message: "Ollama did not answer.", detail: null });
  await openSettings();
  expect(await screen.findByText("Ollama did not answer.")).toBeTruthy();
});

test("TRN-09 while AI is off nothing asks for models", async () => {
  await openSettings();
  expect(screen.queryByText(/Models are kept in/)).toBeNull();
  expect(ai.listParts).not.toHaveBeenCalled();
});

test("TRN-02 the recordings folder of this campaign can be chosen and shown, also while AI is off", async () => {
  settings.recordings = { other: "C:/Other" };
  await openSettings();
  expect(settings.ai).toBe(false);
  expect(await screen.findByText("Session recordings for this campaign: none")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Show Recordings Folder" })).toBeNull();

  m.updateSettings.mockClear();
  m.pickFolder.mockResolvedValueOnce(null);
  fireEvent.click(screen.getByRole("button", { name: "Set Recordings Folder…" }));
  await waitFor(() => expect(m.pickFolder).toHaveBeenCalledWith(undefined));
  expect(m.updateSettings).not.toHaveBeenCalled();
  m.pickFolder.mockResolvedValueOnce("D:/Audio");
  fireEvent.click(screen.getByRole("button", { name: "Set Recordings Folder…" }));
  expect(await screen.findByText("Session recordings for this campaign: D:/Audio")).toBeTruthy();
  expect(m.updateSettings).toHaveBeenLastCalledWith({ recordings: { c1: "D:/Audio" } });

  m.revealRecordings.mockRejectedValueOnce({ code: "IO", message: "It isn't there.", detail: null });
  fireEvent.click(screen.getByRole("button", { name: "Show Recordings Folder" }));
  expect((await screen.findByRole("alert")).textContent).toBe("It isn't there.");
  fireEvent.click(screen.getByRole("button", { name: "Show Recordings Folder" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(m.revealRecordings).toHaveBeenCalledTimes(2);
});

test("TRN-03 the recordings are listed with their tracks, and read again when Memlet comes back to the front", async () => {
  settings.recordings = { c1: "D:/Audio" };
  m.listRecordings.mockResolvedValueOnce([
    { name: "Session 2.mkv", tracks: 2, seconds: null },
    { name: "Session 1.mp3", tracks: 1, seconds: null },
    { name: "Holiday.mp4", tracks: 0, seconds: null },
    { name: "Broken.mp4", tracks: null, seconds: null },
  ]);
  const heard = new Set<() => void>();
  vi.mocked(onReconcileFinished).mockImplementation((run) => {
    const told = () => run({ changed: 0, missing: [], unlisted: [], error: null });
    heard.add(told);
    return () => void heard.delete(told);
  });
  await openSettings();
  const others = heard.size;
  expect(m.listRecordings).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "View Recordings" }));
  const row = async (name: string) => (await screen.findByRole("listitem", { name })).textContent;
  expect(await row("Session 2.mkv")).toBe("Session 2.mkvTrack 1 · Track 2");
  expect(await row("Session 1.mp3")).toBe("Session 1.mp3");
  expect(await row("Holiday.mp4")).toBe("Holiday.mp4No sound in this file.");
  expect(await row("Broken.mp4")).toContain("can't read this file");

  const comeBack = () => act(async () => heard.forEach((told) => told()));
  m.listRecordings.mockRejectedValueOnce({ code: "IO", message: "It isn't there.", detail: null });
  await comeBack();
  expect((await screen.findByRole("alert")).textContent).toBe("It isn't there.");
  expect(screen.queryByRole("listitem", { name: "Session 2.mkv" })).toBeNull();
  m.listRecordings.mockResolvedValueOnce([]);
  await comeBack();
  expect(await screen.findByText("This folder has no MP3, M4A, OGG, MKV or MP4 files.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Hide Recordings" }));
  expect(heard.size).toBe(others);
  await comeBack();
  expect(m.listRecordings).toHaveBeenCalledTimes(3);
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
  expect([...theme.options].map((option) => option.textContent)).toEqual(["Living Book", "Inkblot", "Stub", "Loose Threads"]);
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

test("SET-01 EDIT-06 Stub is picked like the others, is saved, and brings its own font", async () => {
  await openSettings();
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "stub" } });
  expect(document.documentElement.dataset.theme).toBe("stub");
  await waitFor(() => expect(settings.theme).toBe("stub"));
  expect(screen.getByLabelText<HTMLSelectElement>("Font").options[0].textContent).toBe("Theme default");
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

test("NAV-01 NAV-07 Inkblot's dock goes to every page, marks it and makes a note, and the header names the campaign", async () => {
  settings = { ...settings, theme: "inkblot", shortcuts: { Map: "Ctrl+G" } };
  await openSettings();
  const dock = within(screen.getByRole("navigation", { name: "Pages" }));
  expect(dock.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual([
    "Home", "Journal", "Entities", "New Note", "Map", "Sessions", "Settings",
  ]);
  for (const page of ["Home", "Journal", "Entities", "Map", "Sessions", "Settings"]) {
    fireEvent.click(dock.getByRole("button", { name: page }));
    await waitFor(() => expect(dock.getByRole("button", { name: page, current: "page" })).toBeTruthy());
    expect(document.querySelectorAll('nav [aria-current="page"]').length).toBe(1);
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("heading", { name: "Strahd" })).toBeTruthy();
    expect(header.getByText(page)).toBeTruthy();
  }
  expect(dock.getByRole("button", { name: "Map" }).title).toBe("Ctrl+G");
  expect(dock.getByRole("button", { name: "New Note" }).title).toBe("Ctrl+N");
  expect(screen.getAllByRole("button", { name: "New Note" }).length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  await screen.findByRole("heading", { name: "Import" });
  expect(dock.getByRole("button", { name: "Settings", current: "page" })).toBeTruthy();
  fireEvent.click(dock.getByRole("button", { name: "New Note" }));
  await waitFor(() => expect(createEntry).toHaveBeenCalledWith("note", "New Note"));
});

test("NAV-01 NAV-07 Stub's rail goes to every page and marks it, and the header names the campaign", async () => {
  settings = { ...settings, theme: "stub", shortcuts: { Map: "Ctrl+G" } };
  await openSettings();
  const rail = within(screen.getByRole("navigation", { name: "Pages" }));
  const pages = ["Home", "Journal", "Entities", "Map", "Sessions", "Search", "Settings"];
  expect(rail.getAllByRole("button").map((button) => button.textContent)).toEqual(pages);
  const header = within(screen.getByRole("banner"));
  for (const page of pages) {
    fireEvent.click(rail.getByRole("button", { name: page }));
    await waitFor(() => expect(rail.getByRole("button", { name: page, current: "page" })).toBeTruthy());
    expect(document.querySelectorAll('nav [aria-current="page"]').length).toBe(1);
    expect(header.getByRole("heading", { name: "Strahd" })).toBeTruthy();
    expect(header.getByText(page)).toBeTruthy();
    expect(header.queryByRole("button", { name: "Search" })).toBeNull();
    expect(screen.getByRole("button", { name: "New Note" })).toBeTruthy();
  }
  expect(rail.getByRole("button", { name: "Map" }).title).toBe("Ctrl+G");
  expect(document.querySelector("header .at-paige")).toBeTruthy();
  expect(document.querySelector(".app-tabs, .app-dock, .app-drip")).toBeNull();
  for (const tool of ["Import", "Recovery"]) {
    fireEvent.click(await screen.findByRole("button", { name: tool }));
    await screen.findByRole("heading", { name: tool });
    expect(rail.getByRole("button", { name: "Settings", current: "page" })).toBeTruthy();
    fireEvent.click(rail.getByRole("button", { name: "Settings" }));
  }
});

test("SET-01 EDIT-06 Loose Threads is picked like the others, is saved, and brings its own font", async () => {
  await openSettings();
  fireEvent.change(screen.getByLabelText("Theme"), { target: { value: "threads" } });
  expect(document.documentElement.dataset.theme).toBe("threads");
  await waitFor(() => expect(settings.theme).toBe("threads"));
  expect(screen.getByLabelText<HTMLSelectElement>("Font").options[0].textContent).toBe("Theme default");
});

test("NAV-01 NAV-07 Loose Threads goes to every page from its top row, names the campaign once, and keeps Search and New Note", async () => {
  settings = { ...settings, theme: "threads", shortcuts: { Map: "Ctrl+G" } };
  await openSettings();
  const header = within(screen.getByRole("banner"));
  const nav = within(header.getByRole("navigation", { name: "Pages" }));
  const pages = ["Home", "Journal", "Entities", "Map", "Sessions", "Settings"];
  expect(nav.getAllByRole("button").map((button) => button.textContent)).toEqual(pages);
  for (const page of pages) {
    fireEvent.click(nav.getByRole("button", { name: page }));
    await waitFor(() => expect(nav.getByRole("button", { name: page, current: "page" })).toBeTruthy());
    expect(document.querySelectorAll('nav [aria-current="page"]').length).toBe(1);
    expect(header.getByRole("heading", { name: "Strahd" })).toBeTruthy();
    expect(header.getAllByText(page).length).toBe(1);
    expect(header.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(header.getByRole("button", { name: "New Note" })).toBeTruthy();
  }
  expect(nav.getByRole("button", { name: "Map" }).title).toBe("Ctrl+G");
  expect(document.querySelector(".app-tabs, .app-dock, .app-drip, .stub-rail, header .at-paige")).toBeNull();
  for (const tool of ["Import", "Recovery"]) {
    fireEvent.click(await screen.findByRole("button", { name: tool }));
    await screen.findByRole("heading", { name: tool });
    expect(nav.getByRole("button", { name: "Settings", current: "page" })).toBeTruthy();
    fireEvent.click(nav.getByRole("button", { name: "Settings" }));
  }
});

test("HOME-02 ENT-01 Loose Threads has a bottom bar only where the page has more to offer than New Note", async () => {
  settings = { ...settings, theme: "threads" };
  await openSettings();
  const nav = within(screen.getByRole("navigation", { name: "Pages" }));
  const go = async (page: string) => {
    fireEvent.click(nav.getByRole("button", { name: page }));
    await waitFor(() => expect(nav.getByRole("button", { name: page, current: "page" })).toBeTruthy());
  };
  const bar = () => screen.getByRole("contentinfo").childElementCount;
  for (const page of ["Settings", "Map"]) {
    await go(page);
    expect(bar()).toBe(0);
  }
  press("KeyK");
  await screen.findByRole("searchbox");
  expect(bar()).toBe(0);
  for (const [page, action] of [
    ["Home", "New Session"],
    ["Sessions", "New Session"],
    ["Entities", "New Entity"],
  ]) {
    await go(page);
    expect(await within(screen.getByRole("contentinfo")).findByRole("button", { name: action })).toBeTruthy();
  }
  fireEvent.click(within(screen.getByRole("contentinfo")).getByRole("button", { name: "New Entity" }));
  expect(await screen.findByRole("heading", { name: "New Entity" })).toBeTruthy();
  expect(bar()).toBe(0);
});

test("SET-01 every icon Inkblot redraws is still an icon of the app", () => {
  const code = Object.values(import.meta.glob<string>(["./**/*.tsx", "./**/*.ts", "!./**/*.test.*"], { query: "?raw", import: "default", eager: true })).join();
  const redrawn = [...inkblot.matchAll(/\[d\$?="([^"]+)"\]/g)].map(([, path]) => path);
  expect(redrawn.length).toBeGreaterThan(10);
  expect(redrawn.filter((path) => !code.includes(path))).toEqual([]);
});

test("SET-01 THEME-05 Stub redraws icons the app still has, and has a ghost for every mood", () => {
  const code = Object.values(import.meta.glob<string>(["./**/*.tsx", "!./**/*.test.*"], { query: "?raw", import: "default", eager: true })).join();
  const redrawn = [...stub.matchAll(/\[d\$?="([^"]+)"\]/g)].map(([, path]) => path);
  expect(redrawn.length).toBeGreaterThan(10);
  expect(redrawn.filter((path) => !code.includes(path))).toEqual([]);
  const ghosts = Object.keys(import.meta.glob("./mascots/Stub/*.svg")).map((file) => /ghost-(\w+)/.exec(file)?.[1]);
  expect(ghosts).toEqual(["asleep", "happy", "idle", "searching", "worried"]);
  for (const mood of ghosts) expect(stub).toContain(`ghost-${mood}.svg`);
});

test("NAV-01 every page in Stub's rail has its own icon", async () => {
  settings = { ...settings, theme: "stub" };
  await openSettings();
  const paths = [...document.querySelectorAll(".stub-rail path")].map((path) => path.getAttribute("d"));
  expect(new Set(paths).size).toBe(7);
});

test("SET-01 the book keeps its tabs, its name and its New Note button", async () => {
  await openSettings();
  const header = within(screen.getByRole("banner"));
  expect(header.getByRole("heading", { name: "Memlet" })).toBeTruthy();
  expect(header.getByText("Strahd · Settings")).toBeTruthy();
  expect(header.getByRole("button", { name: "New Note" })).toBeTruthy();
  expect(document.querySelector(".app-tabs")).toBeTruthy();
  expect(document.querySelector(".app-dock")).toBeNull();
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
