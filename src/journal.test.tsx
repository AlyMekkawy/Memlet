import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as ai from "./api/ai";
import App from "./App";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { EntryPatch } from "./api/bindings/EntryPatch";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { EntryType } from "./api/bindings/EntryType";
import type { Settings } from "./api/bindings/Settings";
import type { SettingsPatch } from "./api/bindings/SettingsPatch";
import * as campaignApi from "./api/campaign";
import * as api from "./api/entries";
import * as versionsApi from "./api/versions";
import EntryPage from "./components/EntryPage";
import { flushAll, saveThenClose } from "./state/autosave";
import { localDay, today } from "./state/dates";

vi.mock("./state/dates", async (importOriginal) => {
  const real = await importOriginal<typeof import("./state/dates")>();
  return { ...real, localDay: vi.fn(real.localDay) };
});
vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({
    path: "C:/G",
    name: "Strahd",
    recentsError: null,
  })),
  closeCampaign: vi.fn(async () => null),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  appVersion: vi.fn(async () => "0.1.0"),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listAvatars: vi.fn(async () => []),
  imageUrl: (id: string) => `asset/${id}`,
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(),
  getEntry: vi.fn(),
  createEntry: vi.fn(),
  saveEntry: vi.fn(),
  convertEntry: vi.fn(),
  deleteEntry: vi.fn(),
  restoreEntry: vi.fn(),
  closeWindow: vi.fn(async () => null),
  closeHeard: vi.fn(async () => null),
  onEntryChanged: vi.fn(),
  onReconcileFinished: vi.fn(() => () => undefined),
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
  closeRefused: vi.fn(async () => null),
}));

vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []), getVersion: vi.fn(), saveVersion: vi.fn(), deleteVersion: vi.fn(),
  getTiming: vi.fn(async () => ({ recording: null, seconds: 0, lines: [], faces: {} })),
  setFaces: vi.fn(async () => null),
  getSound: vi.fn(),
}));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => []),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));

const m = vi.mocked(api);
const c = vi.mocked(campaignApi);
const v = vi.mocked(versionsApi);

const rect = {
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  toJSON: () => ({}),
};
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

let store: Map<string, EntryFull>;
let settings: Settings;
let listeners: Set<(change: { id: string; revision: number }) => void>;

function add(id: string, type: EntryType, part: Partial<EntrySummary> = {}, text = "") {
  store.set(id, {
    entry: {
      id,
      title: id,
      type,
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: type === "theory" ? "open" : null,
      sessionNumber: null,
      sessionDate: null,
      mood: null,
      isEntity: false,
      ...part,
    },
    reflection: {
      mood: part.mood ?? null,
      standout: "",
      nextTime: "",
      notes: "",
    },
    entity: null,
    text,
    revision: 0,
  });
}

function change(id: string, update: (full: EntryFull) => EntryFull) {
  const full = store.get(id);
  if (!full) throw new Error(id);
  const next = { ...update(full), revision: full.revision + 1 };
  store.set(id, next);
  listeners.forEach((run) => run({ id, revision: next.revision }));
  return next.revision;
}

const patched = (full: EntryFull, { title, text, status, session, reflection }: EntryPatch): EntryFull => ({
  ...full,
  text: text ?? full.text,
  reflection: reflection ?? full.reflection,
  entry: {
    ...full.entry,
    title: title?.trim() ?? full.entry.title,
    status: status ?? full.entry.status,
    sessionNumber: session ? session.number : full.entry.sessionNumber,
    sessionDate: session ? session.date : full.entry.sessionDate,
    mood: reflection ? reflection.mood : full.entry.mood,
  },
});

const saved = async (id: string, patch: EntryPatch) => {
  await Promise.resolve();
  return { revision: change(id, (full) => patched(full, patch)), changed: true, conflictCopy: null };
};

beforeEach(() => {
  store = new Map();
  listeners = new Set();
  settings = {
    recent: [],
    defaultFolder: null,
    reflections: true,
    zoom: 100,
    collapsedGroups: [],
    editor: {
      text: null,
      background: null,
      accent: null,
      font: null,
      size: null,
    },
    shortcuts: {},
    theme: "book",
    ai: false,
    recordings: {},
    engine: "builtin",
    backend: "auto",
    advanced: false,
    instructions: {}, people: [], timeline: true, model: "",
  };
  c.getSettings.mockImplementation(async () => settings);
  c.updateSettings.mockImplementation(async (patch: SettingsPatch) => (settings = { ...settings, ...patch }));
  m.onEntryChanged.mockImplementation((run) => {
    listeners.add(run);
    return () => void listeners.delete(run);
  });
  m.listEntries.mockImplementation(async () =>
    [...store.values()].map((f) => f.entry).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  );
  m.getEntry.mockImplementation(async (id) => {
    const full = store.get(id);
    if (!full) throw { message: "This entry's text file is missing." };
    return full;
  });
  m.saveEntry.mockReset();
  m.saveEntry.mockImplementation(saved);
  m.createEntry.mockReset();
  m.createEntry.mockImplementation(async (type, title) => {
    add("new", type, { title: title.trim() });
    return store.get("new") as EntryFull;
  });
  m.convertEntry.mockImplementation(async (id, type) => {
    change(id, (f) => ({ ...f, entry: { ...f.entry, type } }));
    return null;
  });
  const setDeleted = (deleted: boolean) => async (id: string) => {
    change(id, (f) => ({ ...f, entry: { ...f.entry, deleted } }));
    return null;
  };
  m.deleteEntry.mockImplementation(setDeleted(true));
  m.restoreEntry.mockImplementation(setDeleted(false));
  m.closeWindow.mockClear();
});

afterEach(cleanup);

async function openApp(page?: string) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("navigation", { name: "Pages" });
  if (page) await tab(page);
}

async function tab(name: string) {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Pages" })).getByRole("button", { name }));
  await waitFor(() => expect(screen.getByRole("button", { name, current: "page" })).toBeTruthy());
}

const leaf = (name: string) => within(screen.getByRole("region", { name }));
const titles = (name: string) =>
  leaf(name)
    .queryAllByRole("listitem")
    .map((row) => row.querySelector(".at-title")?.textContent);

async function openEntry(title: string) {
  await openApp("Journal");
  fireEvent.click(
    await leaf("Entries").findByRole("button", {
      name: new RegExp(`^${title}\\b`),
    }),
  );
  await editors();
}

async function editors(count = 1) {
  return waitFor(() => {
    const found = [...document.querySelectorAll<HTMLElement>(".cm-content")].map((el) => EditorView.findFromDOM(el));
    expect(found).toHaveLength(count);
    expect(screen.getAllByLabelText("Title").length).toBe(count);
    return found as EditorView[];
  });
}

const typeText = (view: EditorView, insert: string) =>
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert } }));

const title = () => screen.getByLabelText<HTMLInputElement>("Title");
const ctrlN = () => fireEvent.keyDown(document.body, { key: "n", code: "KeyN", ctrlKey: true });

test("ENTRY-01 NAV-06 New Note and Ctrl+N open a blank note with the cursor in it", async () => {
  await openApp("Entities");
  fireEvent.click(screen.getByRole("button", { name: "New Note" }));
  const [view] = await editors();
  expect(m.createEntry).toHaveBeenCalledExactlyOnceWith("note", "New Note");
  await waitFor(() => expect(document.activeElement).toBe(view.contentDOM));
  typeText(view, "x");
  ctrlN();
  await waitFor(() => expect(m.createEntry).toHaveBeenCalledTimes(2));
});

test("ENTRY-01 an unused blank note is used again instead of making another", async () => {
  await openApp();
  ctrlN();
  await editors();
  await tab("Home");
  ctrlN();
  await editors();
  expect(m.createEntry).toHaveBeenCalledTimes(1);
  act(() => void change("new", (full) => ({ ...full, entry: { ...full.entry, deleted: true } })));
  ctrlN();
  await waitFor(() => expect(m.createEntry).toHaveBeenCalledTimes(2));
});

test("ENTRY-02 the first line is the title until you type one or leave the note", async () => {
  await openApp();
  ctrlN();
  const [view] = await editors();
  typeText(view, "\n# **The** [[harbor]] burns\nAt dusk.");
  expect(title().value).toBe("The harbor burns");
  await act(flushAll);
  expect(store.get("new")?.entry.title).toBe("The harbor burns");
  typeText(view, "");
  expect(title().value).toBe("New Note");
  typeText(view, `- [ ] ${"long ".repeat(40)}`);
  expect(title().value.length).toBeLessThanOrEqual(80);
  fireEvent.change(title(), { target: { value: "Mine" } });
  typeText(view, "Something else");
  expect(title().value).toBe("Mine");
});

test("ENTRY-02 the first line stops being the title once you left the note", async () => {
  await openApp();
  ctrlN();
  typeText((await editors())[0], "Harbor");
  await tab("Home");
  await tab("Journal");
  typeText((await editors())[0], "Market");
  expect(title().value).toBe("Harbor");
});

test("ENTRY-01 a note that can't be made says why and leaves you where you were", async () => {
  await openApp();
  m.createEntry.mockRejectedValueOnce({ message: "The disk is full." });
  ctrlN();
  expect((await screen.findByRole("alert")).textContent).toBe("The disk is full.");
  expect(screen.getByRole("button", { name: "Home", current: "page" })).toBeTruthy();
});

test("ENTRY-08 New Session is numbered, dated today and ready to type, from Home and Sessions", async () => {
  add("Old", "note", { sessionNumber: 7 });
  add("Gone", "session", { sessionNumber: 4, deleted: true });
  await openApp();
  for (const [page, name] of [["Home", "Session 8"], ["Sessions", "Session 9"]]) {
    await tab(page);
    m.createEntry.mockImplementationOnce(async (type, wanted) => {
      add(wanted, type, { sessionNumber: Number(wanted.slice(8)) });
      return store.get(wanted) as EntryFull;
    });
    fireEvent.click(screen.getByRole("button", { name: "New Session" }));
    await screen.findByDisplayValue(name);
    const [view] = await editors();
    await waitFor(() => expect(document.activeElement).toBe(view.contentDOM));
    expect(screen.getByLabelText<HTMLInputElement>("Session number").value).toBe(name.slice(8));
    expect(screen.getByLabelText<HTMLInputElement>("Date").value).toBe(today());
  }
});

test("ENTRY-08 the first session is number 0", async () => {
  await openApp();
  fireEvent.click(screen.getByRole("button", { name: "New Session" }));
  await editors();
  expect(m.createEntry).toHaveBeenCalledWith("session", "Session 0");
});

test("ENTRY-03 ENTRY-05 ENTRY-06 changing type shows that type's details and keeps the text", async () => {
  add("A", "note", {}, "body");
  await openEntry("A");
  expect(screen.queryByLabelText("Status")).toBeNull();
  fireEvent.change(screen.getByLabelText("Entry type"), {
    target: { value: "theory" },
  });
  fireEvent.change(await screen.findByLabelText("Status"), {
    target: { value: "disproved" },
  });
  await act(flushAll);
  expect(store.get("A")?.entry.status).toBe("disproved");
  fireEvent.change(screen.getByLabelText("Entry type"), {
    target: { value: "session" },
  });
  expect(await screen.findByLabelText("Session number")).toBeTruthy();
  expect(screen.getByLabelText("Date")).toBeTruthy();
  expect((await editors())[0].state.doc.toString()).toBe("body");
});

test("ENTRY-07 a bad number or blank title is explained and never blocks the text", async () => {
  add("S", "session", { sessionNumber: 4, sessionDate: "2026-12-02" });
  await openEntry("S");
  for (const bad of ["-1", "1.5", "four"]) {
    fireEvent.change(screen.getByLabelText("Session number"), {
      target: { value: bad },
    });
    expect(screen.getByRole("alert").textContent).toContain("whole number");
  }
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: " " } });
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  typeText((await editors())[0], "still saved");
  await act(flushAll);
  expect(store.get("S")).toMatchObject({
    text: "still saved",
    entry: { title: "S", sessionNumber: 4 },
  });
  fireEvent.change(screen.getByLabelText("Date"), {
    target: { value: "2026-12-09" },
  });
  await act(flushAll);
  expect(store.get("S")?.entry).toMatchObject({
    sessionNumber: 4,
    sessionDate: "2026-12-09",
  });
});

test("ENTRY-07 a number too big to store is explained and never blocks the text", async () => {
  add("S", "session", { sessionNumber: 4 });
  await openEntry("S");
  fireEvent.change(screen.getByLabelText("Session number"), { target: { value: "9".repeat(20) } });
  expect(screen.getByRole("alert").textContent).toContain("too big");
  typeText((await editors())[0], "still saved");
  await act(flushAll);
  expect(m.saveEntry.mock.lastCall?.[1]).toEqual({ text: "still saved" });
});

test("ENTRY-09 a title that ends up blank goes back to what it was", async () => {
  add("Harbor", "note");
  await openEntry("Harbor");
  const title = screen.getByLabelText("Title");
  for (const value of ["Har", "H"]) fireEvent.change(title, { target: { value } });
  await act(flushAll);
  fireEvent.change(title, { target: { value: "" } });
  await act(flushAll);
  expect(store.get("Harbor")?.entry.title).toBe("Harbor");

  fireEvent.change(title, { target: { value: "Castle" } });
  fireEvent.blur(title);
  fireEvent.focus(title);
  for (const value of ["C", ""]) fireEvent.change(title, { target: { value } });
  await act(flushAll);
  expect(store.get("Harbor")?.entry.title).toBe("Castle");
});

test("ENTRY-09 ENTRY-10 leaving the field, changing page or switching entry saves at once", async () => {
  add("A", "note");
  add("B", "note");
  await openEntry("A");
  const [view] = await editors();
  typeText(view, "one");
  expect(screen.getByRole("status").textContent).toBe("Saving…");
  fireEvent.blur(view.contentDOM);
  await waitFor(() => expect(store.get("A")?.text).toBe("one"));
  expect(screen.getByRole("status").textContent).toBe("Saved");

  typeText(view, "two");
  fireEvent.click(leaf("Entries").getByRole("button", { name: /B/ }));
  await waitFor(() => expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("B"));
  expect(store.get("A")?.text).toBe("two");

  typeText((await editors())[0], "three");
  await tab("Sessions");
  expect(store.get("B")?.text).toBe("three");
});

test("a failed save keeps you on the page with the text and the reason, and the window open", async () => {
  add("A", "note");
  await openEntry("A");
  const [view] = await editors();
  m.saveEntry.mockRejectedValue({ message: "The disk is full." });
  typeText(view, "precious");
  fireEvent.click(screen.getByRole("button", { name: "Home" }));
  const stays = "Not saved, so this page stays open. The disk is full.";
  const status = () => within(screen.getByRole("banner")).getByRole("status").textContent;
  await waitFor(() => expect(status()).toBe(stays));
  expect(screen.queryByRole("alert")).toBeNull();
  ctrlN();
  await act(async () => undefined);
  expect(m.createEntry).not.toHaveBeenCalled();
  expect(status()).toBe(stays);
  await act(saveThenClose);
  expect(m.closeWindow).not.toHaveBeenCalled();
  expect((await editors())[0].state.doc.toString()).toBe("precious");
  m.saveEntry.mockImplementation(saved);
  await act(saveThenClose);
  expect(store.get("A")?.text).toBe("precious");
  expect(m.closeWindow).toHaveBeenCalledOnce();
});

test("ENTRY-09 closing without saving is offered only after closing failed, until a save works", async () => {
  add("A", "note");
  await openEntry("A");
  const offer = () => screen.queryByRole("button", { name: "Close Without Saving" });
  m.saveEntry.mockRejectedValueOnce({ message: "no" }).mockRejectedValueOnce({ message: "no" });
  typeText((await editors())[0], "precious");
  await act(() => flushAll().catch(() => undefined));
  expect(offer()).toBeNull();
  await act(saveThenClose);
  expect(offer()).toBeTruthy();
  await act(flushAll);
  expect(offer()).toBeNull();

  m.saveEntry.mockRejectedValueOnce({ message: "no" });
  typeText((await editors())[0], "more");
  await act(saveThenClose);
  expect(m.closeWindow).not.toHaveBeenCalled();
  fireEvent.click(offer() as HTMLElement);
  await waitFor(() => expect(m.closeWindow).toHaveBeenCalledOnce());
});

test("two editors on one entry end up with the same text", async () => {
  add("A", "note", {}, "start");
  const page = (
    <EntryPage
      id="A"
      settings={settings}
      known={{ entities: [], types: [], ready: true, error: "" }} layout="page" onOpenEntry={() => undefined}
      onOpenEntity={() => undefined}
    />
  );
  render(
    <>
      {page}
      {page}
    </>,
  );
  const [left, right] = await editors(2);
  typeText(left, "from the left");
  await act(flushAll);
  await waitFor(() => expect(right.state.doc.toString()).toBe("from the left"));
  typeText(right, "from the right");
  await act(flushAll);
  await waitFor(() => expect(left.state.doc.toString()).toBe("from the right"));
  expect(store.get("A")?.text).toBe("from the right");
});

test("ENTRY-09 an outside edit that arrives during another change is shown, not overwritten", async () => {
  add("A", "note", {}, "old");
  await openEntry("A");
  m.saveEntry.mockImplementationOnce(async (id) => ({
    revision: store.get(id)?.revision ?? 0,
    changed: false,
    conflictCopy: null,
  }));
  const title = screen.getByLabelText("Title");
  fireEvent.change(title, { target: { value: "Ax" } });
  fireEvent.change(title, { target: { value: "A" } });
  act(() => void change("A", (full) => ({ ...full, text: "from Notepad" })));
  await act(flushAll);
  const [view] = await editors();
  await waitFor(() => expect(view.state.doc.toString()).toBe("from Notepad"));
});

test("ENTRY-03 the new type shows even while the text file is missing", async () => {
  add("A", "note");
  await openEntry("A");
  m.getEntry.mockRejectedValue({ message: "This entry's text file is missing." });
  fireEvent.change(screen.getByLabelText("Entry type"), { target: { value: "theory" } });
  expect(await screen.findByLabelText("Status")).toBeTruthy();
});

test("a conflict names the file that was kept", async () => {
  add("A", "note");
  await openEntry("A");
  m.saveEntry.mockResolvedValueOnce({
    revision: 1,
    changed: true,
    conflictCopy: "A.conflict-x.md",
  });
  typeText((await editors())[0], "mine");
  await act(flushAll);
  expect(screen.getByRole("alert").textContent).toContain("A.conflict-x.md");
});

test("an entry whose file is missing shows the reason and no editor", async () => {
  add("A", "note");
  await openApp("Journal");
  const row = await leaf("Entries").findByRole("button", { name: /^A/ });
  store.delete("A");
  fireEvent.click(row);
  expect((await screen.findByRole("alert")).textContent).toBe("This entry's text file is missing.");
  expect(document.querySelector(".cm-content")).toBeNull();
});

test("an entry's error goes away once it works again, a conflict message stays", async () => {
  add("A", "note");
  await openEntry("A");
  const alerts = () => screen.queryAllByRole("alert").map((el) => el.textContent);
  m.getEntry.mockRejectedValueOnce({ message: "The file is locked." });
  act(() => void change("A", (full) => full));
  await waitFor(() => expect(alerts()).toEqual(["The file is locked."]));
  act(() => void change("A", (full) => full));
  await waitFor(() => expect(alerts()).toEqual([]));

  m.deleteEntry.mockRejectedValueOnce({ message: "The disk is busy." });
  const remove = () => {
    fireEvent.click(screen.getByRole("button", { name: "Delete Entry" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  };
  remove();
  await waitFor(() => expect(alerts()).toEqual(["The disk is busy."]));
  m.saveEntry.mockImplementationOnce(async (id, patch) => ({
    revision: change(id, (full) => patched(full, patch)),
    changed: true,
    conflictCopy: "A.conflict-x.md",
  }));
  typeText((await editors())[0], "mine");
  remove();
  await screen.findByRole("button", { name: "Restore Entry" });
  expect(alerts()).toEqual([expect.stringContaining("A.conflict-x.md")]);
});

test("ENTRY-11 ENTRY-12 deleting asks in the page, saves first, hides, and can be undone", async () => {
  add("A", "note");
  await openEntry("A");
  typeText((await editors())[0], "last words");
  fireEvent.click(screen.getByRole("button", { name: "Delete Entry" }));
  expect(m.deleteEntry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(titles("Entries")).toEqual([]));
  expect(store.get("A")).toMatchObject({
    text: "last words",
    entry: { deleted: true },
  });
  fireEvent.click(screen.getByLabelText("Include deleted entries"));
  expect(leaf("Entries").getByRole("listitem").textContent).toContain("Deleted");
  fireEvent.click(await screen.findByRole("button", { name: "Restore Entry" }));
  await waitFor(() => expect(store.get("A")?.entry.deleted).toBe(false));
});

test("ENTRY-13 ENTRY-14 groups have counts, newest edit first, and stay collapsed", async () => {
  add("old", "note", { updatedAt: "2026-11-01T10:00:00.000Z" });
  add("new", "note", { updatedAt: "2026-12-01T10:00:00.000Z" });
  add("T", "theory");
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toEqual(["T", "new", "old"]));
  fireEvent.click(leaf("Entries").getByRole("button", { name: "Notes 2" }));
  await waitFor(() => expect(titles("Entries")).toEqual(["T"]));
  expect(settings.collapsedGroups).toEqual(["note"]);
  await tab("Home");
  await tab("Journal");
  await waitFor(() => expect(titles("Entries")).toEqual(["T"]));
});

test("ENTRY-14 two quick folds are both kept, and a failed one is undone", async () => {
  add("N", "note");
  add("T", "theory");
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toEqual(["T", "N"]));
  const fold = (name: string) => fireEvent.click(leaf("Entries").getByRole("button", { name }));
  fold("Notes 1");
  fold("Theories 1");
  await waitFor(() => expect(settings.collapsedGroups).toEqual(["note", "theory"]));
  expect(titles("Entries")).toEqual([]);
  c.updateSettings.mockRejectedValueOnce({ message: "Settings are locked." });
  fold("Notes 1");
  expect((await screen.findByRole("alert")).textContent).toBe("Settings are locked.");
  await waitFor(() => expect(titles("Entries")).toEqual([]));
});

test("ENTRY-13 many outside changes reload the list twice at most", async () => {
  add("A", "note");
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toEqual(["A"]));
  m.listEntries.mockClear();
  add("B", "note");
  act(() => {
    for (let n = 0; n < 200; n++) listeners.forEach((run) => run({ id: `x${n}`, revision: 1 }));
  });
  await waitFor(() => expect(titles("Entries")).toHaveLength(2));
  await act(async () => undefined);
  expect(m.listEntries.mock.calls.length).toBeLessThanOrEqual(2);
});

test("ENTRY-13 a saved entry and a filter draw no other row again", async () => {
  for (const id of ["A", "B", "C"]) add(id, "note");
  m.listEntries.mockImplementation(async () => structuredClone([...store.values()].map((f) => f.entry)));
  await openEntry("A");
  vi.mocked(localDay).mockClear();
  act(() => void change("B", (full) => ({ ...full, entry: { ...full.entry, title: "Better" } })));
  await waitFor(() => expect(titles("Entries")).toEqual(["A", "Better", "C"]));
  await act(async () => undefined);
  expect(localDay).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "b" } });
  expect(titles("Entries")).toEqual(["Better"]);
  expect(localDay).toHaveBeenCalledTimes(1);
});

test("SYS-05 nothing keeps running once you stop, on any page", async () => {
  add("Harbor", "note", {}, "The bell rang.");
  add("Ledger", "session", { sessionDate: "2026-12-01" });
  const settle = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const press = async (name: string | RegExp) => {
    fireEvent.click(screen.getAllByRole("button", { name })[0]);
    await settle(1000);
  };
  const quiet = async (where: string) => {
    for (const ms of [1000, 1000, 10 * 60_000, 1000, 1000]) await settle(ms);
    expect(vi.getTimerCount(), where).toBe(0);
  };
  await import("./editor/Editor");
  vi.useFakeTimers();
  try {
    render(<App />);
    await settle(1000);
    await quiet("Welcome");
    await press(/Strahd/);
    for (const page of ["Home", "Entities", "Sessions", "Settings", "Search", "Journal"]) {
      await press(page);
      await quiet(page);
    }
    await press(/^Harbor/);
    m.saveEntry.mockClear();
    const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
    typeText(view, "It rang twice.");
    await settle(1000);
    expect(m.saveEntry).toHaveBeenCalledTimes(1);
    await quiet("after typing");
    await press("Focus Mode");
    await press("Entries");
    await quiet("focus mode");
    await press("Leave Focus Mode");
    await press("Back");
    await quiet("after Back");
    expect(m.saveEntry).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

test("ENTRY-15 the list filters by title and type", async () => {
  add("Harbor", "note");
  add("Harbor fight", "session");
  add("Moon", "note");
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toHaveLength(3));
  fireEvent.change(screen.getByLabelText("Filter by title"), {
    target: { value: "HARBOR" },
  });
  expect(titles("Entries")).toEqual(["Harbor fight", "Harbor"]);
  fireEvent.change(screen.getByLabelText("Filter by type"), {
    target: { value: "note" },
  });
  expect(titles("Entries")).toEqual(["Harbor"]);
});

function addSessions() {
  add("One", "session", {
    sessionNumber: 1,
    sessionDate: "2026-11-30",
    mood: 2,
  });
  add("Two", "session", {
    sessionNumber: 2,
    sessionDate: "2026-12-02",
    mood: 4,
  });
  add("Three", "session", { sessionNumber: 3, sessionDate: "2026-12-02" });
  add("Undated", "session", { sessionNumber: 9 });
  add("Gone", "session", { sessionDate: "2026-12-05", deleted: true });
  add("Note", "note");
}

test("HOME-01 HOME-02 Home lists six sessions by play date and offers New Note", async () => {
  addSessions();
  for (let n = 0; n < 4; n++) add(`Old ${n}`, "session", { sessionDate: `2026-01-0${n + 1}` });
  await openApp();
  const shown = () =>
    within(screen.getByRole("list", { name: "Recent Sessions" }))
      .queryAllByRole("listitem")
      .map((row) => row.querySelector(".at-title")?.textContent);
  await waitFor(() => expect(shown()).toEqual(["Three", "Two", "One", "Old 3", "Old 2", "Old 1"]));
  expect(screen.getByRole("button", { name: "New Note" })).toBeTruthy();
  fireEvent.click(screen.getAllByRole("button", { name: /Two/ })[0]);
  await editors();
  expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Two");
});

test("SESS-01 SESS-02 DATE-01 sessions are sorted and sit on their day; a click opens the Journal", async () => {
  addSessions();
  await openApp("Sessions");
  await waitFor(() => expect(titles("Sessions")).toEqual(["Three", "Two", "One", "Undated"]));
  expect(leaf("Calendar").getByRole("heading").textContent).toBe("December 2026");
  const day = (date: string) => document.querySelector(`[data-date="${date}"]`)?.textContent;
  expect(day("2026-12-02")).toBe("2ThreeTwo");
  fireEvent.click(screen.getByRole("button", { name: "Previous Month" }));
  expect(day("2026-11-30")).toBe("30One");
  fireEvent.click(leaf("Calendar").getByRole("button", { name: /One/ }));
  await editors();
  expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy();
});

test("SESS-03 SESS-04 SESS-05 mood and notes save apart from the text; the same face clears", async () => {
  add("S", "session", {}, "body");
  await openEntry("S");
  const faces = within(await screen.findByRole("group", { name: "Mood" }));
  expect(faces.getAllByRole("button").map((face) => face.title)).toEqual(["Awful", "Bad", "Okay", "Good", "Great"]);
  expect(faces.queryByText("Good")).toBeNull();
  fireEvent.click(faces.getByRole("button", { name: "Good, mood 4 of 5" }));
  expect(faces.getByText("Good")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("What stood out"), {
    target: { value: "the storm" },
  });
  fireEvent.change(screen.getByLabelText("What would improve next time"), {
    target: { value: "snacks" },
  });
  fireEvent.change(screen.getByLabelText("Private notes"), {
    target: { value: "shh" },
  });
  await act(flushAll);
  expect(store.get("S")).toMatchObject({
    text: "body",
    reflection: {
      mood: 4,
      standout: "the storm",
      nextTime: "snacks",
      notes: "shh",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Good, mood 4 of 5" }));
  await act(flushAll);
  expect(store.get("S")?.reflection.mood).toBeNull();
});

test("SESS-06 SESS-07 SESS-08 faces show and filter, and vanish without losing data when off", async () => {
  addSessions();
  await openApp("Sessions");
  await waitFor(() => expect(titles("Sessions")).toHaveLength(4));
  expect(screen.getAllByRole("img", { name: "Good, mood 4 of 5" })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "Good, mood 4 of 5" }));
  expect(titles("Sessions")).toEqual(["Two"]);
  expect(screen.queryByLabelText("Show reflections")).toBeNull();
  await tab("Settings");
  fireEvent.click(await screen.findByLabelText("Show reflections"));
  await tab("Sessions");
  await waitFor(() => expect(titles("Sessions")).toHaveLength(4));
  expect(screen.queryAllByRole("img")).toEqual([]);
  fireEvent.click(leaf("Sessions").getByRole("button", { name: /Two/ }));
  await editors();
  expect(screen.queryByLabelText("What stood out")).toBeNull();
  expect(store.get("Two")?.reflection.mood).toBe(4);
});

test("EDIT-06 appearance applies to the editor, is remembered and resets", async () => {
  add("A", "note");
  await openEntry("A");
  expect(screen.queryByRole("button", { name: "Editor Appearance" })).toBeNull();
  await tab("Settings");
  await screen.findByLabelText("Font");
  fireEvent.change(screen.getByLabelText("Font"), {
    target: { value: "consolas" },
  });
  fireEvent.change(screen.getByLabelText("Size"), { target: { value: "28" } });
  const accent = "#".padEnd(7, "1");
  fireEvent.change(screen.getByLabelText("Accent"), {
    target: { value: accent },
  });
  await waitFor(() =>
    expect(settings.editor).toMatchObject({
      font: "consolas",
      size: 28,
      accent,
    }),
  );
  const style = () => document.querySelector(".at-editor")?.parentElement?.getAttribute("style") ?? "";
  await tab("Journal");
  await editors();
  expect(style()).toContain("--editor-font: var(--font-editor-consolas)");
  expect(style()).toContain("--editor-size: 28px");
  await tab("Settings");
  fireEvent.click(await screen.findByRole("button", { name: "Reset Appearance" }));
  await tab("Journal");
  await editors();
  expect(style()).toBe("");
});

test("NAV-09 a conflict message can be dismissed", async () => {
  add("A", "note");
  await openEntry("A");
  m.saveEntry.mockResolvedValueOnce({ revision: 1, changed: true, conflictCopy: "A.conflict-1.md" });
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "B" } });
  await flushAll();
  await screen.findByText(/A\.conflict-1\.md/);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(/A\.conflict-1\.md/)).toBeNull();
});

const inText = () => waitFor(() => expect(document.activeElement?.className).toContain("cm-content"));

test("ENTRY-01 a row opened with the keyboard puts the cursor in the text, a click leaves it on the row", async () => {
  add("One", "note", {}, "first");
  add("Two", "note", {}, "second");
  await openApp("Journal");
  const row = (name: string) => leaf("Entries").findByRole("button", { name: new RegExp(`^${name}`) });
  const one = await row("One");
  one.focus();
  fireEvent.click(one, { detail: 1 });
  await editors();
  await screen.findByDisplayValue("One");
  expect(document.activeElement).toBe(one);
  fireEvent.click(await row("Two"), { detail: 0 });
  await screen.findByDisplayValue("Two");
  await inText();
  fireEvent.click(await row("Two"), { detail: 1 });
  (await row("Two")).focus();
  fireEvent.click(await row("Two"), { detail: 0 });
  await inText();
});

test("ENTRY-01 an entry opened with the mouse from Home keeps the keyboard on its page, not nowhere", async () => {
  add("One", "session", {}, "first");
  await openApp();
  fireEvent.click((await screen.findAllByRole("button", { name: /^One/ }))[1], { detail: 1 });
  await editors();
  expect(document.activeElement).toBe(screen.getByRole("region", { name: "Entry" }));
});

test("ENTRY-11 deleting keeps the keyboard on the choice, and Escape means Keep", async () => {
  add("One", "note", {}, "first");
  await openEntry("One");
  const button = (name: string) => screen.getByRole("button", { name });
  const press = (name: string) => {
    button(name).focus();
    fireEvent.click(button(name));
  };
  press("Delete Entry");
  expect(document.activeElement).toBe(button("Keep"));
  fireEvent.keyDown(button("Keep"), { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  expect(document.activeElement).toBe(button("Delete Entry"));
  expect(m.deleteEntry).not.toHaveBeenCalledWith("One");
  press("Delete Entry");
  press("Delete");
  await waitFor(() => expect(document.activeElement).toBe(button("Restore Entry")));
  press("Restore Entry");
  await waitFor(() => expect(document.activeElement).toBe(button("Delete Entry")));
});

const scroller = (name: string) => screen.getByRole("region", { name });

test("NAV-05 Back returns to the same place in the list, the entry and its text", async () => {
  add("One", "note", {}, "first line");
  add("Two", "note", {}, "second line");
  await openEntry("One");
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "o" } });
  const [view] = await editors();
  act(() => {
    view.focus();
    view.dispatch({ selection: { anchor: 5 } });
  });
  scroller("Entries").scrollTop = 600;
  scroller("Entry").scrollTop = 300;
  await tab("Home");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  const [again] = await editors();
  expect(screen.getByLabelText<HTMLInputElement>("Filter by title").value).toBe("o");
  expect([scroller("Entries").scrollTop, scroller("Entry").scrollTop]).toEqual([600, 300]);
  await waitFor(() => expect(document.activeElement).toBe(again.contentDOM));
  expect(again.state.selection.main.head).toBe(5);
  fireEvent.click(await leaf("Entries").findByRole("button", { name: /^Two/ }), { detail: 1 });
  await screen.findByDisplayValue("Two");
  expect([scroller("Entries").scrollTop, scroller("Entry").scrollTop]).toEqual([600, 0]);
});

test("NAV-05 Back returns to the month and mood you were looking at", async () => {
  add("One", "session", { sessionDate: "2026-05-04", mood: 2 });
  await openApp("Sessions");
  await screen.findByText("May 2026");
  fireEvent.click(screen.getByRole("button", { name: "Next Month" }));
  fireEvent.click(leaf("Sessions").getByRole("button", { name: /2/, pressed: false }));
  await tab("Home");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(await screen.findByText("June 2026")).toBeTruthy();
  expect(leaf("Sessions").getByRole("button", { name: /2/, pressed: true })).toBeTruthy();
});

test("EDIT-01 Ctrl+F finds words in the open entry from anywhere on the page", async () => {
  add("One", "note", {}, "a dragon");
  await openEntry("One");
  const ctrlF = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "f", code: "KeyF", ctrlKey: true });
  screen.getByLabelText("Filter by title").focus();
  expect(ctrlF()).toBe(false);
  expect(document.activeElement).toBe(screen.getByLabelText("Find in this entry"));
  await tab("Home");
  expect(ctrlF()).toBe(true);
});

const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;

test("ENTRY-13 only the five latest sessions show until All Sessions, by play date and not by last edit", async () => {
  for (let n = 1; n <= 8; n++) {
    add(`S${n}`, "session", { sessionDate: day(n), updatedAt: `2026-12-0${9 - n}T10:00:00.000Z` });
  }
  add("Note", "note", { updatedAt: "2026-12-20T10:00:00.000Z" });
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toEqual(["S8", "S7", "S6", "S5", "S4", "Note"]));
  expect(leaf("Entries").getByRole("button", { name: "Sessions 8" })).toBeTruthy();
  fireEvent.click(leaf("Entries").getByRole("button", { name: "All Sessions" }));
  expect(titles("Entries")).toHaveLength(9);
  expect(leaf("Entries").queryByRole("button", { name: "All Sessions" })).toBeNull();
  await tab("Home");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(titles("Entries")).toHaveLength(9));
});

test("ENTRY-13 ENTRY-15 a filter looks through every session, and an older open one stays listed", async () => {
  for (let n = 1; n <= 8; n++) add(`S${n}`, "session", { sessionDate: day(n) });
  await openApp("Journal");
  await waitFor(() => expect(titles("Entries")).toHaveLength(6));
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "s2" } });
  expect(titles("Entries")).toEqual(["S2"]);
  fireEvent.click(leaf("Entries").getByRole("button", { name: /^S2/ }));
  await screen.findByDisplayValue("S2");
  fireEvent.change(screen.getByLabelText("Filter by title"), { target: { value: "" } });
  expect(titles("Entries")).toEqual(["S8", "S7", "S6", "S5", "S4", "S2"]);
  fireEvent.change(screen.getByLabelText("Filter by type"), { target: { value: "session" } });
  expect(titles("Entries")).toHaveLength(8);
});

test("ENTRY-13 the Journal opens on the entry you edited last, and Back leaves the Journal at once", async () => {
  add("Old", "note", { updatedAt: "2026-11-01T10:00:00.000Z" });
  add("Latest", "theory", { updatedAt: "2026-12-05T10:00:00.000Z" });
  add("Gone", "note", { updatedAt: "2026-12-09T10:00:00.000Z", deleted: true });
  add("Someone", "note", { updatedAt: "2026-12-10T10:00:00.000Z", isEntity: true });
  await openApp("Journal");
  expect(await screen.findByDisplayValue("Latest")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Focus Mode" }));
  fireEvent.click(await screen.findByRole("button", { name: "Leave Focus Mode" }));
  await screen.findByDisplayValue("Latest");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Home", current: "page" })).toBeTruthy());
});

test("ENTRY-13 the arrow keys go through the list", async () => {
  add("A", "note", { updatedAt: "2026-12-05T10:00:00.000Z" });
  add("B", "note");
  await openApp("Journal");
  await screen.findByDisplayValue("A");
  const arrow = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });
  const row = (name: RegExp) => leaf("Entries").getByRole("button", { name });
  screen.getByLabelText("Filter by title").focus();
  arrow("ArrowDown");
  expect(document.activeElement).toBe(row(/^Notes/));
  arrow("ArrowDown");
  arrow("ArrowDown");
  expect(document.activeElement).toBe(row(/^B/));
  arrow("ArrowDown");
  expect(document.activeElement).toBe(row(/^B/));
  arrow("ArrowUp");
  expect(document.activeElement).toBe(row(/^A/));
});

test("ENTRY-13 every date in a list looks the same", async () => {
  add("S", "session", { sessionDate: "2026-12-01" });
  add("N", "note", { updatedAt: "2026-12-01T12:00:00.000Z" });
  await openApp("Journal");
  const sub = async (name: RegExp) => (await leaf("Entries").findByRole("button", { name })).querySelector(".at-sub")?.textContent;
  expect(`Edited ${await sub(/^S /)}`).toBe(await sub(/^N /));
});

test("HOME-01 Continue opens what you edited last, in the text only by keyboard, and the folder comes last", async () => {
  add("S", "session", { sessionDate: "2026-12-01" });
  add("Idea", "theory", { updatedAt: "2026-12-10T10:00:00.000Z" });
  add("Gone", "note", { updatedAt: "2026-12-11T10:00:00.000Z", deleted: true });
  await openApp();
  const row = await within(await screen.findByRole("list", { name: "Continue" })).findByRole("button", { name: /^Idea/ });
  const later = (el: HTMLElement) => row.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING;
  expect(later(screen.getByText("C:/G"))).toBeTruthy();
  expect(later(screen.getByRole("button", { name: "Close Campaign" }))).toBeTruthy();
  fireEvent.click(row, { detail: 1 });
  await screen.findByDisplayValue("Idea");
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  expect(document.activeElement?.className).not.toContain("cm-content");
  await tab("Home");
  fireEvent.click(await within(await screen.findByRole("list", { name: "Continue" })).findByRole("button"));
  await inText();
});

test("HOME-01 ENTRY-13 an empty campaign says how to start and how to link", async () => {
  await openApp();
  const help = /Press Ctrl\+N .*Type \[\[ .*person or a place/;
  expect(await screen.findByText(help)).toBeTruthy();
  expect(screen.queryByRole("list", { name: "Continue" })).toBeNull();
  await tab("Journal");
  expect(await screen.findByText(help)).toBeTruthy();
  cleanup();
  add("Note", "note");
  await openApp();
  expect(await screen.findByText("No sessions yet. New Session starts one.")).toBeTruthy();
});

test("ENTRY-03 a long title wraps, never holds a line break, and Enter goes on to the text", async () => {
  add("A", "note");
  await openEntry("A");
  const title = screen.getByLabelText<HTMLTextAreaElement>("Title");
  expect(title.tagName).toBe("TEXTAREA");
  expect(screen.getByRole("heading", { level: 2, name: /A/ }).contains(title)).toBe(true);
  fireEvent.change(title, { target: { value: "What the ledger says\r\nabout the ships\n" } });
  expect(title.value).toBe("What the ledger says about the ships ");
  title.focus();
  expect(fireEvent.keyDown(title, { key: "Enter" })).toBe(false);
  await inText();
});

test("ENTRY-13 a row clicked the moment the list appears stays open", async () => {
  add("Old", "note", { updatedAt: "2026-11-01T10:00:00.000Z" });
  add("Latest", "note", { updatedAt: "2026-12-05T10:00:00.000Z" });
  const watch = new MutationObserver(() => {
    const row = [...document.querySelectorAll<HTMLElement>('[aria-label="Entries"] .at-row')].find((r) => r.textContent?.startsWith("Old"));
    if (!row) return;
    watch.disconnect();
    row.click();
  });
  await openApp();
  watch.observe(document.body, { childList: true, subtree: true });
  await tab("Journal");
  expect(await screen.findByDisplayValue("Old")).toBeTruthy();
  await act(async () => new Promise((done) => setTimeout(done, 50)));
  expect(screen.queryByDisplayValue("Latest")).toBeNull();
});

const NIGHT = "2026-12-24T20:00:00.000Z";
const NEXT = "2026-12-25T21:30:00.000Z";

function addVersions(texts: Record<string, string>, list: [string, "transcript" | "notes", string][]) {
  const revisions = new Map<string, number>();
  const put = (id: string, text: string) => {
    texts[id] = text;
    revisions.set(id, (revisions.get(id) ?? 0) + 1);
    const revision = revisions.get(id) as number;
    listeners.forEach((run) => run({ id, revision }));
    return revision;
  };
  v.listVersions.mockImplementation(async () => list.map(([id, kind, made]) => ({ id, kind, made })));
  v.getVersion.mockImplementation(async (id) => ({ text: texts[id], revision: revisions.get(id) ?? 0 }));
  v.saveVersion.mockImplementation(async (id, text) => ({ revision: put(id, text as string), changed: true, conflictCopy: null }));
  return put;
}

const shownText = () => {
  const content = document.querySelector<HTMLElement>(".at-writing:not([hidden]) .cm-content");
  return content ? EditorView.findFromDOM(content) : null;
};
const showsText = (text: string) => waitFor(() => expect(shownText()?.state.doc.toString()).toBe(text));
const versionTab = (name: string) => screen.getByRole("tab", { name });

test("VER-01 an entry with no generated content has no tabs", async () => {
  v.listVersions.mockResolvedValue([]);
  add("Ruins", "note", {}, "mine");
  await openEntry("Ruins");
  await waitFor(() => expect(v.listVersions).toHaveBeenCalledWith("Ruins"));
  expect(screen.queryByRole("tab")).toBeNull();
  expect(document.querySelectorAll(".at-writing")).toHaveLength(1);
});

test("VER-01 TRN-05 each version has its own tab and is saved on its own, also while AI is off", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: "**Me:** heard", n1: "draft" }, [["n1", "notes", NIGHT], ["t1", "transcript", NIGHT]]);
  expect(settings.ai).toBe(false);
  await openEntry("Ruins");
  expect((await screen.findAllByRole("tab")).map((each) => each.textContent)).toEqual(["Your Notes", "Raw Transcript", "AI Notes"]);
  expect(versionTab("Your Notes").getAttribute("aria-selected")).toBe("true");
  typeText(shownText() as EditorView, "mine, longer");

  fireEvent.click(versionTab("AI Notes"));
  await showsText("draft");
  expect(versionTab("AI Notes").getAttribute("aria-selected")).toBe("true");
  expect(m.saveEntry).toHaveBeenCalledExactlyOnceWith("Ruins", { text: "mine, longer" }, 0);
  typeText(shownText() as EditorView, "checked");
  fireEvent.click(versionTab("Raw Transcript"));
  await showsText("**Me:** heard");
  expect(v.saveVersion).toHaveBeenCalledExactlyOnceWith("n1", "checked", 0);
  fireEvent.click(versionTab("Your Notes"));
  await showsText("mine, longer");
  fireEvent.click(versionTab("AI Notes"));
  await showsText("checked");
  expect(m.saveEntry).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("combobox", { name: "Result" })).toBeNull();
});

test("VER-01 a kind that was never made says so, and older results can be picked", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ n1: "old notes", n2: "new notes" }, [["n2", "notes", NEXT], ["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  await screen.findAllByRole("tab");
  fireEvent.click(versionTab("Raw Transcript"));
  expect(await screen.findByText(/^There is no transcript yet\./)).toBeTruthy();
  expect(versionTab("Raw Transcript").getAttribute("aria-selected")).toBe("true");
  expect(shownText()).toBeNull();
  fireEvent.click(versionTab("AI Notes"));
  await showsText("new notes");
  const pick = screen.getByRole<HTMLSelectElement>("combobox", { name: "Result" });
  expect(pick.options).toHaveLength(2);
  fireEvent.change(pick, { target: { value: "n1" } });
  await showsText("old notes");
  expect(versionTab("AI Notes").getAttribute("aria-selected")).toBe("true");
});

test("VER-01 the arrow keys go through the tabs, and the open one names its text", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN, n1: "draft" }, [["t1", "transcript", NIGHT], ["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  const own = await screen.findByRole("tab", { name: "Your Notes" });
  expect(screen.getAllByRole("tab").map((each) => each.tabIndex)).toEqual([0, -1, -1]);
  own.focus();
  fireEvent.keyDown(own, { key: "ArrowLeft" });
  await showsText("draft");
  expect(document.activeElement).toBe(versionTab("AI Notes"));
  fireEvent.keyDown(versionTab("AI Notes"), { key: "Home" });
  await showsText("mine");
  fireEvent.keyDown(own, { key: "ArrowRight" });
  await showsText(SPOKEN);
  const panel = screen.getByRole("tabpanel", { name: "Raw Transcript" });
  expect(versionTab("Raw Transcript").getAttribute("aria-controls")).toBe(panel.id);
  expect(panel.querySelector(".cm-content")).toBeTruthy();
});

test("VER-01 the marker of the open version can be dragged, and goes to the nearest name when let go", async () => {
  add("Ruins", "session", {}, "mine");
  addVersions({ t1: SPOKEN, n1: "draft" }, [["t1", "transcript", NIGHT], ["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  await screen.findByRole("tab", { name: "Your Notes" });
  const row = screen.getByRole("tablist", { name: "Versions" });
  const mark = row.querySelector<HTMLElement>(".at-tabs-mark")!;
  expect(mark.getAttribute("aria-hidden")).toBe("true");
  const held = new Set<number>();
  Object.assign(mark, { setPointerCapture: (n: number) => held.add(n), hasPointerCapture: (n: number) => held.has(n) });
  row.getBoundingClientRect = () => new DOMRect(10, 0, 300, 40);
  screen.getAllByRole("tab").forEach((tab, i) => (tab.getBoundingClientRect = () => new DOMRect(10 + i * 100, 0, 100, 40)));
  const send = (kind: "pointerMove" | "pointerDown" | "pointerUp" | "pointerCancel", x: number) => fireEvent[kind](mark, { clientX: x, pointerId: 1 });
  send("pointerMove", 200);
  send("pointerUp", 245);
  expect(versionTab("Your Notes").getAttribute("aria-selected")).toBe("true");
  await waitFor(() => expect(mark.style.getPropertyValue("--x")).toBe(""));
  expect(mark.style.getPropertyValue("--x")).toBe("");
  send("pointerDown", 60);
  send("pointerMove", 245);
  expect(mark.style.getPropertyValue("--x")).toBe("235px");
  expect(versionTab("Your Notes").getAttribute("aria-selected")).toBe("true");
  send("pointerUp", 245);
  expect(mark.style.getPropertyValue("--x")).toBe("");
  await showsText("draft");
  send("pointerDown", 245);
  send("pointerMove", 60);
  send("pointerCancel", 60);
  expect(mark.style.getPropertyValue("--x")).toBe("");
  expect(versionTab("AI Notes").getAttribute("aria-selected")).toBe("true");
});

test("VER-01 what belongs to your own notes is hidden while another version is open", async () => {
  add("Ruins", "session", {}, "mine");
  addVersions({ n1: "draft" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  await screen.findByRole("button", { name: "Delete Entry" });
  expect(screen.getByText("Reflection")).toBeTruthy();
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("draft");
  expect(screen.queryByText("Reflection")).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete Entry" })).toBeNull();
  fireEvent.click(versionTab("Your Notes"));
  await waitFor(() => expect(screen.getByText("Reflection")).toBeTruthy());
});

test("VER-01 TRN-05 AI notes are added to the end of your own only when you press the button", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ n1: "a draft\nof two lines" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("a draft\nof two lines");
  fireEvent.click(screen.getByRole("button", { name: "Copy to Your Notes" }));
  await waitFor(() => expect(screen.getByText(/^These notes were added at the end of Your Notes\./)).toBeTruthy());
  await act(flushAll);
  expect(m.saveEntry).toHaveBeenLastCalledWith("Ruins", { text: "mine\n\na draft\nof two lines" }, 0);
  shownText()?.dispatch({ selection: { anchor: 2, head: 7 } });
  fireEvent.click(screen.getByRole("button", { name: "Copy to Your Notes" }));
  fireEvent.click(screen.getByRole("button", { name: "Show Your Notes" }));
  await showsText("mine\n\na draft\nof two lines\n\ndraft");
  expect(v.saveVersion).not.toHaveBeenCalled();
});

test("VER-01 a version changed outside is shown again, and a conflict names the kept copy", async () => {
  add("Ruins", "note", {}, "mine");
  const put = addVersions({ n1: "draft" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("draft");
  act(() => void put("n1", "changed outside"));
  await showsText("changed outside");
  v.saveVersion.mockResolvedValueOnce({ revision: 2, changed: true, conflictCopy: "n1.conflict-x.md" });
  typeText(shownText() as EditorView, "typed");
  await act(flushAll);
  expect(screen.getByText(/kept in the entries folder as n1\.conflict-x\.md/)).toBeTruthy();
});

test("VER-01 SYS-02 a tab with text that could not be saved stays open", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ n1: "draft" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("draft");
  v.saveVersion.mockRejectedValueOnce({ message: "The disk is full." });
  typeText(shownText() as EditorView, "typed");
  fireEvent.click(versionTab("Your Notes"));
  await waitFor(() => expect(screen.getByText(/this page stays open\. The disk is full\./)).toBeTruthy());
  expect(versionTab("AI Notes").getAttribute("aria-selected")).toBe("true");
  expect(shownText()?.state.doc.toString()).toBe("typed");
  await act(flushAll);
});

test("VER-01 EDIT-05 Ctrl+F searches the version you are looking at", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ n1: "a dragon" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("a dragon");
  fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
  const find = screen.getByLabelText("Find in this entry");
  expect(find.closest(".at-writing")?.hasAttribute("hidden")).toBe(false);
  fireEvent.input(find, { target: { value: "dragon" } });
  expect(screen.getByText("1 of 1")).toBeTruthy();
});

test("VER-01 OD-09 Ctrl+F also counts the other versions and goes to them", async () => {
  add("Ruins", "note", {}, "the dragon sleeps");
  addVersions({ n1: "dragons, a dragon", n2: "nothing", t1: "a dragon spoke" }, [
    ["n2", "notes", NEXT],
    ["n1", "notes", NIGHT],
    ["t1", "transcript", NIGHT],
  ]);
  await openEntry("Ruins");
  await screen.findAllByRole("tab");
  typeText(shownText() as EditorView, "a dragon and a dragon");
  fireEvent.keyDown(document.body, { key: "f", ctrlKey: true });
  fireEvent.input(screen.getByLabelText("Find in this entry"), { target: { value: "dragon" } });
  expect(await screen.findByRole("button", { name: /^Raw Transcript, .*\(1\)$/ })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Your Notes \(/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^AI Notes, .*\(2\)$/ }));
  await showsText("dragons, a dragon");
  await waitFor(() => expect(document.querySelector(".at-writing:not([hidden]) .at-mark-now")?.textContent).toBe("dragon"));
  expect(document.querySelector(".at-writing:not([hidden]) .md-find [role=status]")?.textContent).toBe("1 of 2");
  fireEvent.click(await screen.findByRole("button", { name: "Your Notes (2)" }));
  await showsText("a dragon and a dragon");
  expect(document.querySelector(".at-writing:not([hidden]) .at-mark-now")?.textContent).toBe("dragon");
});

test("TRN-04 TRN-09 an entry offers transcription only while AI is on, and not when it is deleted", async () => {
  add("Ruins", "note", {}, "mine");
  await openEntry("Ruins");
  expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull();
  cleanup();
  settings.ai = true;
  await openEntry("Ruins");
  expect(await screen.findByRole("button", { name: "Transcribe" })).toBeTruthy();
  act(() => void change("Ruins", (f) => ({ ...f, entry: { ...f.entry, deleted: true } })));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Transcribe" })).toBeNull());
});

const SPOKEN = "[0:00:01] **Speaker 1:** I open it.\n\n[0:00:05] **Me:** Speaker 1 dies.\n\n[0:00:09] **Speaker 2:** No.\n\n[0:00:12] **Speaker 1:** Ow.\n";

async function nameThem(names: Record<string, string>) {
  fireEvent.click(screen.getByRole("button", { name: "Options" }));
  fireEvent.click(screen.getByRole("button", { name: "Names and Avatars" }));
  for (const [who, value] of Object.entries(names)) {
    fireEvent.change(await screen.findByLabelText(`New name for ${who}`), { target: { value } });
  }
  fireEvent.submit(screen.getByRole("form", { name: "Speakers" }));
}

test("TRN-13 speakers get new names with one save, after what was typed is saved", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN }, [["t1", "transcript", NIGHT]]);
  c.getSettings.mockImplementation(async () => ({ ...settings, people: ["Noor"] }));
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "Raw Transcript" }));
  await showsText(SPOKEN);
  fireEvent.click(screen.getByRole("button", { name: "Options" }));
  expect(screen.getByText(/labels can be wrong/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Options" }));
  typeText(shownText() as EditorView, SPOKEN.replace("Ow", "Ouch"));
  await nameThem({ "Speaker 1": " Speaker 2*: ", "Speaker 2": "Dana" });
  const swapped = SPOKEN.replace("Ow", "Ouch").split("**Speaker 2:**").join("**Dana:**").split("**Speaker 1:**").join("**Speaker 2:**");
  await showsText(swapped);
  expect(swapped).toContain("Speaker 1 dies.");
  expect(v.saveVersion.mock.lastCall?.slice(0, 2)).toEqual(["t1", swapped]);
  expect(c.updateSettings).toHaveBeenLastCalledWith({ people: ["Speaker 2", "Dana"] });
  expect(screen.queryByRole("form", { name: "Speakers" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Options" }));
});

test("TRN-13 each speaker is told apart by how much and what they say, and can be found in the text", async () => {
  add("Ruins", "note", {}, "mine");
  const long = "We should ask the harbour master about the missing ledger.";
  addVersions({ t1: `${SPOKEN}\n[0:01:20] **Speaker 1:** ${long}\n` }, [["t1", "transcript", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "Raw Transcript" }));
  fireEvent.click(await screen.findByRole("button", { name: "Options" }));
  fireEvent.click(screen.getByRole("button", { name: "Names and Avatars" }));
  const one = (await screen.findByLabelText("New name for Speaker 1")).closest("li") as HTMLElement;
  expect(one.textContent).toContain("3 lines");
  expect(one.textContent).toContain(long);
  fireEvent.click(within(one).getByRole("button", { name: "Find Speaker 1 at 0:01:20" }));
  await waitFor(() => expect(document.querySelector(".at-writing:not([hidden]) .at-mark-now")?.textContent).toBe("[0:01:20]"));
});

test("TRN-13 two speakers are joined only after a second yes", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN }, [["t1", "transcript", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "Raw Transcript" }));
  await showsText(SPOKEN);
  await nameThem({ "Speaker 2": "Speaker 1" });
  expect(await screen.findByText("Speaker 1 and Speaker 2 become one speaker. This can't be undone.")).toBeTruthy();
  expect(v.saveVersion).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep Apart" }));
  expect(screen.queryByText(/become one speaker/)).toBeNull();
  fireEvent.submit(screen.getByRole("form", { name: "Speakers" }));
  fireEvent.click(screen.getByRole("button", { name: "Join and Save" }));
  await showsText(SPOKEN.replace("**Speaker 2:**", "**Speaker 1:**"));
});

test("TRN-13 TRN-15 after naming, the AI notes that still use the old names are pointed out", async () => {
  settings.ai = true;
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN, n1: "Speaker 1 opened it. Speaker 2 said no." }, [["t1", "transcript", NIGHT], ["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await screen.findByRole("button", { name: "Write New AI Notes" });
  expect(screen.queryByText(/still say/)).toBeNull();
  fireEvent.click(versionTab("Raw Transcript"));
  await showsText(SPOKEN);
  await nameThem({ "Speaker 1": "Dana" });
  expect(await screen.findByText(/^The AI notes still say Speaker 1\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open AI Notes" }));
  expect(await screen.findByText("These notes still say Speaker 1. You have named that speaker since.")).toBeTruthy();
});

test("TRN-15 AI notes are shown as a draft, and new ones are written from the saved transcript", async () => {
  settings.ai = true;
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN, n1: "notes" }, [["t1", "transcript", NIGHT], ["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "Raw Transcript" }));
  await showsText(SPOKEN);
  expect(screen.queryByRole("button", { name: "Write New AI Notes" })).toBeNull();
  typeText(shownText() as EditorView, "typed");
  fireEvent.click(versionTab("AI Notes"));
  expect(await screen.findByText(/^AI draft/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Write New AI Notes" }));
  fireEvent.change(await screen.findByLabelText("AI notes"), { target: { value: "short" } });
  fireEvent.click(screen.getByRole("button", { name: "Start Writing" }));
  await waitFor(() => expect(ai.startNotes).toHaveBeenCalledExactlyOnceWith("t1", "short"));
  expect(v.saveVersion).toHaveBeenLastCalledWith("t1", "typed", 0);
  await waitFor(() => expect(screen.queryByLabelText("AI notes")).toBeNull());
});

test("TRN-15 notes that were never written can be started from their own tab, but not while another job runs", async () => {
  settings.ai = true;
  add("Ruins", "note", {}, "mine");
  addVersions({ t1: SPOKEN }, [["t1", "transcript", NIGHT]]);
  const running = { id: "j", entry: "x", title: "Zoo", recording: "", step: "notes" as const, done: 0, using: null, part: null };
  vi.mocked(ai.listJobs).mockResolvedValue({ running, ended: null, unfinished: [], asked: null });
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  expect(await screen.findByText(/^There are no AI notes yet\./)).toBeTruthy();
  expect(await screen.findByText("You can start when the running job is done.")).toBeTruthy();
  const start = screen.getByRole<HTMLButtonElement>("button", { name: "Start Writing" });
  expect(start.disabled).toBe(true);
  vi.mocked(ai.listJobs).mockResolvedValue({ running: null, ended: null, unfinished: [], asked: null });
  await act(async () => vi.mocked(ai.onJobsChanged).mock.calls.forEach(([run]) => run()));
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(ai.startNotes).toHaveBeenLastCalledWith("t1", "recap"));
});

test("TRN-04 Open on a finished job shows the text it made, also in the entry that is already open", async () => {
  settings.ai = true;
  const [old, script, notes] = ["Ruins-job_1.notes", "Ruins-job_2.transcript", "Ruins-job_2.notes"];
  add("Ruins", "note", {}, "mine");
  add("Zoo", "note", { updatedAt: "2026-12-09T10:00:00.000Z" }, "animals");
  const list: [string, "transcript" | "notes", string][] = [[notes, "notes", NEXT], [script, "transcript", NEXT], [old, "notes", NIGHT]];
  addVersions({ [old]: "old", [script]: SPOKEN, [notes]: "fresh" }, list);
  const ended = { id: "2", entry: "Ruins", title: "Ruins", problem: null };
  vi.mocked(ai.listJobs).mockResolvedValue({ running: null, ended, unfinished: [], asked: null });
  await openEntry("Ruins");
  await screen.findAllByRole("tab");
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await showsText("fresh");
  cleanup();

  addVersions({ [old]: "old", [script]: SPOKEN }, list.slice(1));
  await openEntry("Zoo");
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await showsText(SPOKEN);
  vi.mocked(ai.listJobs).mockResolvedValue({ running: null, ended: null, unfinished: [], asked: null });
});

test("VER-01 the version you were reading is still open when you come back", async () => {
  add("Ruins", "note", {}, "a dragon");
  add("Zoo", "note", { updatedAt: "2026-12-09T10:00:00.000Z" }, "animals");
  addVersions({ n1: "draft" }, [["n1", "notes", NIGHT]]);
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("draft");
  const go = async (name: RegExp) => fireEvent.click(await leaf("Entries").findByRole("button", { name }));
  await go(/^Zoo/);
  await showsText("animals");
  await go(/^Ruins/);
  await showsText("draft");
});

test("VER-02 a transcript or set of AI notes is deleted after you confirm, also while AI is off", async () => {
  add("Ruins", "note", {}, "mine");
  const [script, old, fresh] = ["Ruins-job_1.transcript", "Ruins-job_1.notes", "Ruins-job_2.notes"];
  const list: [string, "transcript" | "notes", string][] = [[fresh, "notes", NEXT], [script, "transcript", NIGHT], [old, "notes", NIGHT]];
  addVersions({ [script]: SPOKEN, [old]: "old", [fresh]: "fresh" }, list);
  v.deleteVersion.mockImplementation(async (id) => {
    list.splice(list.findIndex(([each]) => each === id), 1);
    vi.mocked(api.onReconcileFinished).mock.calls.forEach(([run]) => run({ changed: 0, missing: [], unlisted: [], error: null }));
    return null;
  });
  expect(settings.ai).toBe(false);
  await openEntry("Ruins");
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  expect(screen.queryByRole("button", { name: "Delete These Notes" })).toBeNull();
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("fresh");
  press("Delete These Notes");
  const ask = screen.getByRole("group", { name: "Delete These Notes" });
  expect(ask.textContent).toContain("the file stays in the campaign's entries folder");
  expect(document.activeElement?.textContent).toBe("Keep");
  fireEvent.keyDown(ask, { key: "Escape" });
  expect(screen.queryByRole("group", { name: "Delete These Notes" })).toBeNull();
  expect(document.activeElement?.textContent).toBe("Delete These Notes");
  expect(v.deleteVersion).not.toHaveBeenCalled();

  typeText(shownText() as EditorView, "fresher");
  press("Delete These Notes");
  press("Delete");
  await showsText("old");
  expect(v.saveVersion).toHaveBeenCalledExactlyOnceWith(fresh, "fresher", 0);
  expect(v.deleteVersion).toHaveBeenCalledExactlyOnceWith(fresh);
  expect(document.activeElement).toBe(versionTab("AI Notes"));
  press("Delete These Notes");
  press("Delete");
  expect(await screen.findByText(/^There are no AI notes yet\./)).toBeTruthy();
  fireEvent.click(versionTab("Raw Transcript"));
  await showsText(SPOKEN);
  press("Options");
  press("Delete This Transcript");
  press("Delete");
  await showsText("mine");
  await waitFor(() => expect(screen.queryByRole("tab")).toBeNull());
  await waitFor(() => expect(document.activeElement?.className).toContain("cm-content"));
});

test("VER-02 a version that can't be deleted stays open and says why", async () => {
  add("Ruins", "note", {}, "mine");
  addVersions({ "Ruins-job_1.notes": "draft" }, [["Ruins-job_1.notes", "notes", NIGHT]]);
  v.deleteVersion.mockRejectedValue({ code: "IO", message: "The file is open in another program." });
  await openEntry("Ruins");
  fireEvent.click(await screen.findByRole("tab", { name: "AI Notes" }));
  await showsText("draft");
  fireEvent.click(screen.getByRole("button", { name: "Delete These Notes" }));
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("The file is open in another program.")).toBeTruthy();
  await showsText("draft");
});
