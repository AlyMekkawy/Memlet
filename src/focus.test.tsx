import { startCompletion } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { ReconcileFinished } from "./api/bindings/ReconcileFinished";
import * as entitiesApi from "./api/entities";
import * as api from "./api/entries";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  recentCampaigns: vi.fn(async () => [{ path: "C:/G", name: "Strahd", missing: false }]),
  openCampaign: vi.fn(async () => ({ path: "C:/G", name: "Strahd", recentsError: null })),
  getSettings: vi.fn(async () => ({
    recent: [],
    defaultFolder: null,
    reflections: true,
    collapsedGroups: [],
    editor: { text: null, background: null, accent: null, font: null, size: null },
    shortcuts: {},
  })),
  updateSettings: vi.fn(async () => ({})),
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(),
  getEntry: vi.fn(),
  saveEntry: vi.fn(),
  onEntryChanged: vi.fn(),
  onReconcileFinished: vi.fn(),
}));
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
  m.onReconcileFinished.mockImplementation((run) => {
    reconciled = run;
    return () => undefined;
  });
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () =>
    [...pages.values()].flatMap((p) => (p.entity ? [p.entity] : [])),
  );
});

afterEach(cleanup);

const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

async function textIn(scope: HTMLElement, text: string) {
  await waitFor(() => expect(scope.querySelector(".cm-content")?.textContent).toContain(text));
  return EditorView.findFromDOM(scope.querySelector(".cm-editor") as HTMLElement) as EditorView;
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
  const view = await textIn(middle(), "We met");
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

test("FOCUS-02 text that can't be saved keeps focus mode open", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle(), "torn");
  m.saveEntry.mockRejectedValue({ code: "IO", message: "The disk is full." });
  act(() => view.dispatch({ changes: { from: 0, insert: "New. " } }));
  click("Leave Focus Mode");
  expect(await screen.findByText(/The disk is full/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
});

test("FOCUS-03 the list can be searched, and picking an entry replaces the main one", async () => {
  await focusOn(/Old Map/);
  await textIn(middle(), "torn");
  click("Entries");
  const list = within(screen.getByRole("region", { name: "Entries" }));
  expect(await list.findAllByRole("listitem")).toHaveLength(3);
  fireEvent.change(list.getByLabelText("Filter by title"), { target: { value: "vill" } });
  expect(list.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(list.getByRole("button", { name: /The Village/ }));
  await textIn(middle(), "We met");
  fireEvent.click(list.getByRole("button", { name: /The Village/ }));
  expect(document.activeElement).toBe(middle().querySelector(".cm-content"));
  escape();
  expect(screen.queryByRole("region", { name: "Entries" })).toBeNull();
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
  fireEvent.keyDown(document.body, { key: "ArrowLeft", code: "ArrowLeft", altKey: true });
  await textIn(middle(), "torn");
  expect(screen.getByRole("button", { name: "Leave Focus Mode" })).toBeTruthy();
  escape();
  await screen.findByRole("navigation", { name: "Pages" });
});

test("FOCUS-02 Escape closes the link suggestions before anything else", async () => {
  await focusOn(/Old Map/);
  const view = await textIn(middle(), "torn");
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
  expect(screen.queryByRole("button", { name: "New Entry" })).toBeNull();
  click("Dismiss");
  fireEvent.keyDown(document.body, { code: "KeyJ", ctrlKey: true });
  await screen.findByRole("navigation", { name: "Pages" });
  expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy();
});
