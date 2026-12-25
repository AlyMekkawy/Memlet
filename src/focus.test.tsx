import { startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { ReconcileFinished } from "./api/bindings/ReconcileFinished";
import { getSettings } from "./api/campaign";
import * as entitiesApi from "./api/entities";
import * as api from "./api/entries";
import { localDay } from "./state/dates";
import { DEFAULT_SETTINGS } from "./state/settings";

vi.mock("./state/dates", async (importOriginal) => {
  const real = await importOriginal<typeof import("./state/dates")>();
  return { ...real, localDay: vi.fn(real.localDay) };
});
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
  updateSettings: vi.fn(async () => ({})),
  setZoom: vi.fn(async () => undefined),
  onSettingsChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(),
  getEntry: vi.fn(),
  saveEntry: vi.fn(),
  onEntryChanged: vi.fn(),
  onReconcileFinished: vi.fn(),
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  createEntry: vi.fn(),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
  poppedOut: vi.fn(() => null),
  onCloseRequested: vi.fn(() => () => undefined),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  listEntityTypes: vi.fn(async () => []),
  listMentions: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));

const m = vi.mocked(api);
let pages: Map<string, EntryFull>;
let changed: Set<(change: { id: string; revision: number }) => void>;
let reconciled: (result: ReconcileFinished) => void;

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

function page(id: string, title: string, type: "note" | "session", text = "", isEntity = false) {
  pages.set(id, {
    entry: {
      id,
      title,
      type,
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: null,
      sessionNumber: null,
      sessionDate: null,
      mood: null,
      isEntity,
    },
    reflection: { mood: null, standout: "", nextTime: "", notes: "" },
    entity: isEntity
      ? { id: `n-${id}`, entryId: id, name: title, key: title.toLowerCase(), typeKey: "other", description: "", deleted: false }
      : null,
    text,
    revision: 1,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  pages = new Map();
  changed = new Set();
  page("s1", "The Village", "session", "We met [[elara]].");
  page("n1", "Old Map", "note", "A torn map.");
  page("p1", "Elara", "note", "A healer.", true);
  m.listEntries.mockImplementation(async () => [...pages.values()].map((p) => p.entry));
  m.getEntry.mockImplementation(async (id) => structuredClone(pages.get(id) as EntryFull));
  m.saveEntry.mockImplementation(async (id, patch) => {
    const now = pages.get(id) as EntryFull;
    const next = { ...now, text: patch.text ?? now.text, revision: now.revision + 1 };
    next.entry = { ...now.entry, title: patch.title ?? now.entry.title };
    pages.set(id, next);
    changed.forEach((run) => run({ id, revision: next.revision }));
    return { revision: next.revision, changed: true, conflictCopy: null };
  });
  m.onEntryChanged.mockImplementation((run) => {
    changed.add(run);
    return () => void changed.delete(run);
  });
  reconciled = () => undefined;
  m.onReconcileFinished.mockImplementation((run) => {
    const others = reconciled;
    reconciled = (result) => {
      others(result);
      run(result);
    };
    return () => undefined;
  });
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () =>
    [...pages.values()].flatMap((p) => (p.entity ? [p.entity] : [])),
  );
});

afterEach(cleanup);

const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function textIn(at: HTMLElement | (() => HTMLElement), text: string) {
  const find = () => (typeof at === "function" ? at() : at);
  await waitFor(() => expect(find().querySelector(".cm-content")?.textContent).toContain(text));
  return EditorView.findFromDOM(find().querySelector(".cm-editor") as HTMLElement) as EditorView;
}

const middle = () => screen.getByRole("region", { name: "Entry" });

async function focusOn(title: RegExp) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Journal" }));
  fireEvent.click(await screen.findByRole("button", { name: title }));
  fireEvent.click(await screen.findByRole("button", { name: "Focus Mode" }));
  await screen.findByRole("button", { name: "Leave Focus Mode" });
}

test("FOCUS-01 FOCUS-02 only the title and text stay, and Escape saves and goes back", async () => {
  await focusOn(/The Village/);
  const view = await textIn(middle, "We met");
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("The Village");
  expect(screen.queryByRole("banner")).toBeNull();
  expect(screen.queryByRole("navigation")).toBeNull();
  for (const gone of ["Entry type", "Session number", "Date"]) expect(screen.queryByLabelText(gone)).toBeNull();
  for (const gone of ["Reflection", "Delete Entry"]) expect(screen.queryByText(gone)).toBeNull();
  act(() => view.dispatch({ changes: { from: 0, insert: "New. " }, selection: { anchor: 0, head: 3 } }));
  escape();
  await screen.findByRole("navigation", { name: "Pages" });
  expect(pages.get("s1")?.text).toBe("New. We met [[elara]].");
  expect(await screen.findByLabelText("Entry type")).toBeTruthy();
});

test("FOCUS-01 Loose Threads hides its top row in focus mode", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const threads = { ...DEFAULT_SETTINGS, theme: "threads" };
  vi.mocked(getSettings).mockResolvedValueOnce(threads).mockResolvedValueOnce(threads);
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Journal" }));
  fireEvent.click(await screen.findByRole("button", { name: /Old Map/ }));
  await screen.findByDisplayValue("Old Map");
  click("Focus Mode");
  await screen.findByRole("button", { name: "Leave Focus Mode" });
  await textIn(middle, "torn");
  for (const gone of ["banner", "navigation", "contentinfo"]) expect(screen.queryByRole(gone)).toBeNull();
  escape();
  expect(await screen.findByRole("navigation", { name: "Pages" })).toBeTruthy();
});

test("FOCUS-02 text that can't be saved keeps focus mode open", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle, "torn");
  m.saveEntry.mockRejectedValue({ code: "IO", message: "The disk is full." });
  act(() => view.dispatch({ changes: { from: 0, insert: "New. " } }));
  click("Leave Focus Mode");
  expect(await screen.findByText("Not saved, so this page stays open. The disk is full.")).toBeTruthy();
  expect(screen.getByRole("status").closest(".app-focus-bar")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
});

test("FOCUS-03 the list can be searched, and picking an entry replaces the main one", async () => {
  await focusOn(/Old Map/);
  await textIn(middle, "torn");
  click("Entries");
  const list = within(screen.getByRole("region", { name: "Entries" }));
  expect(await list.findAllByRole("listitem")).toHaveLength(3);
  expect(list.getByRole("button", { name: /^The Village/ }).textContent).toMatch(/Session · /);
  expect(list.getByRole("button", { name: /^Elara/ }).textContent).toMatch(/Entity · Edited /);
  fireEvent.change(list.getByLabelText("Filter by title"), { target: { value: "vill" } });
  expect(list.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(list.getByRole("button", { name: /^The Village/ }));
  await textIn(middle, "We met");
  fireEvent.click(list.getByRole("button", { name: /^The Village/ }));
  expect(document.activeElement).toBe(middle().querySelector(".cm-content"));
  escape();
  expect(screen.queryByRole("region", { name: "Entries" })).toBeNull();
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "ArrowLeft", code: "ArrowLeft", altKey: true });
  await textIn(middle, "torn");
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
  escape();
  await screen.findByRole("navigation", { name: "Pages" });
});

test("FOCUS-03 a saved entry draws no other row in the list again", async () => {
  page("n2", "Ledger", "note");
  m.listEntries.mockImplementation(async () => structuredClone([...pages.values()].map((p) => p.entry)));
  await focusOn(/Old Map/);
  click("Entries");
  const list = within(screen.getByRole("region", { name: "Entries" }));
  expect(await list.findAllByRole("listitem")).toHaveLength(4);
  vi.mocked(localDay).mockClear();
  const now = pages.get("n2") as EntryFull;
  pages.set("n2", { ...now, entry: { ...now.entry, title: "Burned Ledger" }, revision: 2 });
  act(() => changed.forEach((run) => run({ id: "n2", revision: 2 })));
  expect(await list.findByRole("button", { name: "Open Burned Ledger on the left" })).toBeTruthy();
  await act(async () => undefined);
  expect(localDay).toHaveBeenCalledTimes(1);
});

test("FOCUS-02 Escape closes the link suggestions before anything else", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle, "torn");
  act(() => {
    view.focus();
    view.dispatch({ changes: { from: 0, insert: "[[el" }, selection: { anchor: 4 } });
    startCompletion(view);
  });
  await waitFor(() => expect(document.querySelector(".cm-tooltip-autocomplete")).toBeTruthy());
  act(() => void escape());
  await waitFor(() => expect(document.querySelector(".cm-tooltip-autocomplete")).toBeNull());
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
});

test("FOCUS-01 a message about your files still shows, and a page shortcut leaves focus mode", async () => {
  await focusOn(/Old Map/);
  act(() => reconciled({ error: { code: "IO", message: "A file could not be read." } } as ReconcileFinished));
  expect((await screen.findByRole("alert")).textContent).toBe("A file could not be read.");
  expect(screen.queryByRole("button", { name: "New Note" })).toBeNull();
  expect(screen.getByRole("button", { name: "Open Recovery" })).toBeTruthy();
  click("Dismiss");
  expect(screen.queryByRole("button", { name: "Open Recovery" })).toBeNull();
  fireEvent.keyDown(document.body, { code: "KeyJ", ctrlKey: true });
  await screen.findByRole("navigation", { name: "Pages" });
  expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy();
});

test("FOCUS-02 the cursor stays at its place going into focus mode and out of it", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle, "torn");
  await waitFor(() => expect(document.activeElement).toBe(view.contentDOM));
  act(() => view.dispatch({ selection: { anchor: 6 } }));
  escape();
  await screen.findByRole("navigation", { name: "Pages" });
  const back = await textIn(middle, "torn");
  await waitFor(() => expect(document.activeElement).toBe(back.contentDOM));
  expect(back.state.selection.main.head).toBe(6);
});

test("FOCUS-02 Escape on the entry list puts the cursor back in the text", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle, "torn");
  click("Entries");
  expect(document.activeElement).toBe(screen.getByLabelText("Filter by title"));
  escape();
  expect(document.activeElement).toBe(view.contentDOM);
});

test("FOCUS-05 Escape while a pane asks about deleting keeps the entry and focus mode", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
  screen.getByRole("button", { name: "Delete Entry" }).focus();
  click("Delete Entry");
  escape();
  expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
  expect(screen.getByRole("region", { name: "Entries" })).toBeTruthy();
});

test("ENTRY-01 Ctrl+N in focus mode opens the blank note there", async () => {
  await focusOn(/Old Map/);
  m.createEntry.mockImplementation(async (_type, title) => {
    page("new", title, "note");
    return pages.get("new") as EntryFull;
  });
  fireEvent.keyDown(document.body, { key: "n", code: "KeyN", ctrlKey: true });
  await screen.findByDisplayValue("New Note");
  await waitFor(() => expect(document.activeElement).toBe(middle().querySelector(".cm-content")));
  type(await textIn(middle, ""), "The well");
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("The well");
  click("Leave Focus Mode");
  await screen.findByRole("navigation", { name: "Pages" });
  type(await textIn(middle, "The well"), "Look: ");
  expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("Look: The well");
});

const pane = (name: string) => screen.getByRole("region", { name });
const type = (view: EditorView, text: string) =>
  act(() => view.dispatch({ changes: { from: 0, insert: text } }));

test("FOCUS-04 FOCUS-05 an entry opens beside the main one, whole, and closing it right after typing keeps the text", async () => {
  await focusOn(/Old Map/);
  await textIn(middle, "torn");
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the right" }));
  const view = await textIn(await screen.findByRole("region", { name: "Right pane" }), "We met");
  expect(within(pane("Right pane")).getByLabelText("Session number")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open Elara on the left" }));
  await textIn(await screen.findByRole("region", { name: "Left pane" }), "healer");
  expect(within(pane("Left pane")).getByLabelText("Entity type")).toBeTruthy();
  type(view, "New. ");
  fireEvent.click(within(pane("Right pane")).getByRole("button", { name: "Close Pane" }));
  await waitFor(() => expect(screen.queryByRole("region", { name: "Right pane" })).toBeNull());
  expect(pages.get("s1")?.text).toBe("New. We met [[elara]].");
  expect(pane("Left pane")).toBeTruthy();
});

test("FOCUS-05 a pane that can't save stays, and leaving focus mode saves every pane", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  const view = await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
  type(view, "One. ");
  m.saveEntry.mockRejectedValueOnce({ code: "IO", message: "The disk is full." });
  fireEvent.click(screen.getByRole("button", { name: "Open Elara on the left" }));
  expect(await screen.findByText(/The disk is full/)).toBeTruthy();
  expect(pane("Left pane").textContent).toContain("One. We met");
  type(view, "Two. ");
  click("Leave Focus Mode");
  await screen.findByRole("navigation", { name: "Pages" });
  expect(pages.get("s1")?.text).toBe("Two. One. We met [[elara]].");
});

test("FOCUS-04 FOCUS-05 entries and panes can be dragged to a side", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
  const row = (await screen.findByRole("button", { name: /^The Village/ })).closest("li") as HTMLElement;
  expect(row.draggable).toBe(true);
  fireEvent.dragStart(row, { dataTransfer });
  const right = await screen.findByText("Open on the right");
  expect(fireEvent.dragOver(right)).toBe(false);
  fireEvent.drop(right);
  expect(screen.queryByText("Open on the right")).toBeNull();
  const view = await textIn(await screen.findByRole("region", { name: "Right pane" }), "We met");
  fireEvent.dragStart(within(pane("Right pane")).getByRole("button", { name: "Move Left" }), { dataTransfer });
  fireEvent.drop(await screen.findByText("Open on the left"));
  await screen.findByRole("region", { name: "Left pane" });
  expect(await textIn(pane("Left pane"), "We met")).toBe(view);
  fireEvent.dragStart(row, { dataTransfer });
  await screen.findByText("Open on the left");
  fireEvent.dragEnd(row);
  expect(screen.queryByText("Open on the left")).toBeNull();
});

test("FOCUS-04 an open entry gets the cursor, and a link in a pane replaces the main entry", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  const view = await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
  fireEvent.click(screen.getByRole("button", { name: /^The Village/ }));
  expect(document.activeElement).toBe(view.contentDOM);
  await textIn(middle, "torn");
  act(() => view.dispatch({ selection: { anchor: 10 } }));
  fireEvent.keyDown(view.contentDOM, { key: "Enter", code: "Enter", ctrlKey: true });
  await textIn(middle, "healer");
  expect(pane("Left pane")).toBeTruthy();
});

test("FOCUS-05 a pane shows what was changed somewhere else", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
  pages.set("s1", { ...(pages.get("s1") as EntryFull), text: "Changed elsewhere.", revision: 5 });
  act(() => changed.forEach((run) => run({ id: "s1", revision: 5 })));
  await textIn(pane("Left pane"), "Changed elsewhere.");
});

test("FOCUS-04 the side panes are still there the next time you enter focus mode", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  await screen.findByRole("region", { name: "Left pane" });
  escape();
  escape();
  await screen.findByRole("navigation", { name: "Pages" });
  fireEvent.click(await screen.findByRole("button", { name: "Focus Mode" }));
  await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
});

test("EDIT-01 FOCUS-02 Ctrl+F searches the pane you are in, and Escape closes only the find field", async () => {
  await focusOn(/Old Map/);
  click("Entries");
  fireEvent.click(await screen.findByRole("button", { name: "Open The Village on the left" }));
  const view = await textIn(await screen.findByRole("region", { name: "Left pane" }), "We met");
  const main = await textIn(middle, "torn");
  escape();
  for (const [at, name] of [[view, "Left pane"], [main, "Entry"]] as const) {
    at.focus();
    fireEvent.keyDown(at.contentDOM, { key: "f", code: "KeyF", ctrlKey: true });
    expect(within(pane(name)).getByLabelText("Find in this entry")).toBe(document.activeElement);
    escape();
    expect(screen.queryByLabelText("Find in this entry")).toBeNull();
    fireEvent.keyDown(at.contentDOM, { key: "f", code: "KeyF", ctrlKey: true });
    at.focus();
    escape();
    expect(screen.queryByLabelText("Find in this entry")).toBeNull();
  }
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
});

test("FOCUS-04 a file or web link dropped on the app never replaces it, but text fields still take a link", async () => {
  document.body.innerHTML = `<div id="root"></div><p>page</p><input name="title"><input name="keys" readonly><input type="date"><div contenteditable="true"><b>text</b></div>`;
  await act(async () => void (await import("./main")));
  const drop = (selector: string, types: string[], type = "drop") => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types, dropEffect: "copy" } });
    document.querySelector(selector)?.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const link = ["text/uri-list", "text/html"];
  for (const refused of ["p", "[name=keys]", "[type=date]"]) {
    expect(drop(refused, link), refused).toBe(true);
    expect(drop(refused, link, "dragover"), refused).toBe(true);
  }
  for (const taken of ["[name=title]", "b"]) {
    expect(drop(taken, link), taken).toBe(false);
    expect(drop(taken, ["Files", ...link]), taken).toBe(true);
  }
  expect(drop("p", ["application/x-memlet-entry"])).toBe(false);
});
