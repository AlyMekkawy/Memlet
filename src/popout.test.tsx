import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { Settings } from "./api/bindings/Settings";
import * as campaignApi from "./api/campaign";
import type { EntryFull } from "./api/bindings/EntryFull";
import * as entitiesApi from "./api/entities";
import * as api from "./api/entries";
import PopOut from "./pages/PopOut";
import { EntryBuffer, flushAll, saveThenClose } from "./state/autosave";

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
  closeCampaign: vi.fn(async () => null),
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
  createEntry: vi.fn(),
  onEntryChanged: vi.fn(),
  onReconcileFinished: vi.fn(() => () => undefined),
  closeHeard: vi.fn(async () => null),
  closeRefused: vi.fn(async () => null),
  closeWindow: vi.fn(async () => null),
  showEntry: vi.fn(async () => null),
  showPage: vi.fn(async () => null),
  keepOnTop: vi.fn(async () => undefined),
  nameWindow: vi.fn(async () => undefined),
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
  onCloseRequested: vi.fn(() => () => undefined),
  poppedOut: vi.fn(() => "n1"),
  closePopouts: vi.fn(async () => null),
  popOut: vi.fn(async () => null),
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
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () =>
    [...pages.values()].flatMap((p) => (p.entity ? [p.entity] : [])),
  );
});

afterEach(cleanup);

async function editor(text: string) {
  await waitFor(() => expect(document.querySelector(".cm-content")?.textContent).toContain(text));
  return EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
}

const type = (view: EditorView, text: string) => act(() => view.dispatch({ changes: { from: 0, insert: text } }));

async function openJournal() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Journal" }));
}

test("POP-01 the button saves the entry first and opens it in its own window", async () => {
  await openJournal();
  fireEvent.click(await screen.findByRole("button", { name: /Old Map/ }));
  type(await editor("torn"), "New. ");
  m.popOut.mockImplementationOnce(async () => {
    expect(pages.get("n1")?.text).toBe("New. A torn map.");
    return null;
  });
  fireEvent.click(screen.getByRole("button", { name: "Pop Out" }));
  await waitFor(() => expect(m.popOut).toHaveBeenCalledWith("n1"));
  m.popOut.mockRejectedValueOnce({ message: "The window could not be opened." });
  fireEvent.click(screen.getByRole("button", { name: "Pop Out" }));
  expect(await screen.findByText("The window could not be opened.")).toBeTruthy();
});

test("POP-01 the window shows the whole page, carries its title and can be unpinned", async () => {
  render(<PopOut id="s1" />);
  await editor("We met");
  expect(screen.getByLabelText("Session number")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Pop Out" })).toBeNull();
  await waitFor(() => expect(m.nameWindow).toHaveBeenLastCalledWith("The Village"));
  fireEvent.click(screen.getByRole("button", { name: "Keep on Top", pressed: true }));
  expect(await screen.findByRole("button", { name: "Keep on Top", pressed: false })).toBeTruthy();
  expect(m.keepOnTop).toHaveBeenLastCalledWith(false);
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "The Old Village" } });
  await act(() => flushAll());
  await waitFor(() => expect(m.nameWindow).toHaveBeenLastCalledWith("The Old Village"));
});

test("POP-03 the window follows changes made elsewhere, and its links open in the main window", async () => {
  render(<PopOut id="s1" />);
  const view = await editor("We met");
  await waitFor(() => expect(document.querySelector(".at-ref")).toBeTruthy());
  act(() => view.dispatch({ selection: { anchor: 10 } }));
  fireEvent.keyDown(view.contentDOM, { key: "Enter", code: "Enter", ctrlKey: true });
  expect(m.showEntry).toHaveBeenCalledWith("p1");
  pages.set("s1", { ...(pages.get("s1") as EntryFull), text: "Changed elsewhere.", revision: 5 });
  act(() => changed.forEach((run) => run({ id: "s1", revision: 5 })));
  await editor("Changed elsewhere.");
});

test("POP-04 a new editor look in another window arrives at once", async () => {
  render(<PopOut id="n1" />);
  await editor("torn");
  const arrive = vi.mocked(campaignApi.onSettingsChanged).mock.calls[0][0];
  const next = { ...((await campaignApi.getSettings()) as Settings), reflections: false };
  act(() => arrive({ ...next, editor: { ...next.editor, size: 24 } }));
  expect(document.querySelector<HTMLElement>(".at-editor")?.parentElement?.style.getPropertyValue("--editor-size")).toBe("24px");
});

test("SET-04 Ctrl+Plus works in a pop-out too", async () => {
  render(<PopOut id="n1" />);
  await editor("torn");
  fireEvent.keyDown(document.body, { key: "+", ctrlKey: true });
  await waitFor(() => expect(campaignApi.setZoom).toHaveBeenLastCalledWith(110));
  expect(campaignApi.updateSettings).toHaveBeenCalledWith({ zoom: 110 });
});

test("POP-03 a window that can't save says so, stays, and offers to close anyway", async () => {
  render(<PopOut id="n1" />);
  type(await editor("torn"), "New. ");
  m.saveEntry.mockRejectedValueOnce({ message: "The disk is full." });
  await act(() => saveThenClose());
  expect(screen.getByRole("status").textContent).toBe("Not saved. The disk is full.");
  expect(screen.getByRole("status").closest(".app-focus-bar")).toBeTruthy();
  expect(m.closeRefused).toHaveBeenCalledOnce();
  expect(m.closeWindow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close Without Saving" }));
  expect(m.closeWindow).toHaveBeenCalledOnce();
});

test("POP-03 a campaign stays open while one of its windows can't save", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  m.closePopouts.mockRejectedValueOnce({ message: "An entry couldn't be saved." });
  fireEvent.click(await screen.findByRole("button", { name: "Close Campaign" }));
  expect(await screen.findByText("An entry couldn't be saved.")).toBeTruthy();
  expect(campaignApi.closeCampaign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Close Campaign" }));
  await waitFor(() => expect(campaignApi.closeCampaign).toHaveBeenCalledOnce());
});

test("POP-03 an entry sent from another window opens in the main one", async () => {
  await openJournal();
  const show = vi.mocked(api.onShowEntry).mock.calls[0][0];
  act(() => show((pages.get("p1") as EntryFull).entry));
  await screen.findByRole("button", { name: "Entities", current: "page" });
  await editor("healer");
});

test("POP-03 Close Without Saving lets other windows save first, and asks again if one can't", async () => {
  await openJournal();
  fireEvent.click(await screen.findByRole("button", { name: /Old Map/ }));
  type(await editor("torn"), "New. ");
  m.saveEntry.mockRejectedValueOnce({ message: "The file is locked." });
  await act(() => saveThenClose(api.closePopouts));
  m.closePopouts.mockRejectedValueOnce({ message: "An entry in its own window couldn't be saved." });
  const anyway = () => screen.getByRole("button", { name: "Close Without Saving" });
  fireEvent.click(anyway());
  expect(await screen.findByText(/An entry in its own window couldn't be saved\..*again/)).toBeTruthy();
  expect(m.closeWindow).not.toHaveBeenCalled();
  fireEvent.click(anyway());
  await waitFor(() => expect(m.closeWindow).toHaveBeenCalledOnce());
  expect(m.closePopouts).toHaveBeenCalledOnce();
});

test("POP-03 text typed while a campaign's windows close is saved before the campaign closes", async () => {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  const buffer = new EntryBuffer("n1", { onConflict() {}, onStale() {}, onBlocked() {}, onSaved() {} });
  m.closePopouts.mockImplementationOnce(async () => {
    buffer.edit({ text: "Late." });
    return null;
  });
  vi.mocked(campaignApi.closeCampaign).mockImplementationOnce(async () => {
    expect(pages.get("n1")?.text).toBe("Late.");
    return null;
  });
  fireEvent.click(await screen.findByRole("button", { name: "Close Campaign" }));
  await waitFor(() => expect(campaignApi.closeCampaign).toHaveBeenCalledOnce());
  expect(pages.get("n1")?.text).toBe("Late.");
  buffer.close();
});

test("POP-04 the entry still opens when the settings can't be read", async () => {
  vi.mocked(campaignApi.getSettings).mockRejectedValueOnce({ message: "The settings file is locked." });
  render(<PopOut id="n1" />);
  await editor("torn");
  expect(screen.getByText("The settings file is locked.")).toBeTruthy();
});

test("ENT-10 POP-03 a window says why a new name wasn't saved", async () => {
  render(<PopOut id="p1" />);
  await editor("healer");
  m.saveEntry.mockRejectedValueOnce({ code: "RENAME_BLOCKED", message: "“Ledger” links here." });
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Queen" } });
  await act(() => flushAll().catch(() => undefined));
  expect(screen.getByRole("alert").textContent).toContain("Ledger");
});

test("POP-04 a pop-out uses the chosen theme", async () => {
  const chosen = { ...((await campaignApi.getSettings()) as Settings), theme: "inkblot" };
  vi.mocked(campaignApi.getSettings).mockResolvedValueOnce(chosen);
  render(<PopOut id="n1" />);
  await editor("torn");
  expect(document.documentElement.dataset.theme).toBe("inkblot");
});

const press = (target: Element, code: string, mods: object = {}) => fireEvent.keyDown(target, { code, ctrlKey: true, ...mods });

test("POP-01 NAV-02 NAV-06 a pop-out sends page shortcuts and Ctrl+N to the main window, and keeps its own text", async () => {
  vi.mocked(campaignApi.getSettings).mockResolvedValueOnce({
    ...((await campaignApi.getSettings()) as Settings),
    shortcuts: { Map: "Ctrl+G", Search: null },
  });
  render(<PopOut id="n1" />);
  const view = await editor("torn");
  type(view, "New. ");
  expect(press(view.contentDOM, "KeyG")).toBe(false);
  expect(m.showPage).toHaveBeenLastCalledWith("Map");
  expect(press(view.contentDOM, "KeyJ", { shiftKey: true })).toBe(false);
  expect(m.showPage).toHaveBeenLastCalledWith("Sessions");
  expect(press(view.contentDOM, "KeyN")).toBe(false);
  expect(m.showPage).toHaveBeenLastCalledWith("Ctrl+N");
  expect(m.showPage).toHaveBeenCalledTimes(3);
  expect(press(document.body, "KeyJ", { repeat: true })).toBe(false);
  press(document.body, "KeyM");
  press(document.body, "KeyK");
  fireEvent.keyDown(document.body, { key: "ArrowLeft", code: "ArrowLeft", altKey: true });
  const field = document.body.appendChild(document.createElement("input"));
  field.dataset.keys = "";
  expect(press(field, "KeyJ")).toBe(true);
  field.remove();
  expect(m.showPage).toHaveBeenCalledTimes(3);
  expect(view.state.doc.toString()).toBe("New. A torn map.");
  fireEvent.blur(view.contentDOM);
  await waitFor(() => expect(pages.get("n1")?.text).toBe("New. A torn map."));
});

test("POP-01 a pop-out says why the main window couldn't show a page", async () => {
  render(<PopOut id="n1" />);
  await editor("torn");
  m.showPage.mockRejectedValueOnce({ message: "The window is gone." });
  press(document.body, "KeyJ");
  expect((await screen.findByRole("alert")).textContent).toBe("The window is gone.");
});

const sent = (name: string) => act(async () => vi.mocked(api.onShowPage).mock.calls[0][0](name));

test("POP-01 NAV-06 a page or a new note asked for in a pop-out opens in the main window", async () => {
  await openJournal();
  await sent("Entities");
  await screen.findByRole("button", { name: "Entities", current: "page" });
  await sent("Search");
  expect(await screen.findByRole("searchbox")).toBeTruthy();
  await sent("Nowhere");
  expect(screen.getByRole("searchbox")).toBeTruthy();
  expect(m.createEntry).not.toHaveBeenCalled();
  m.createEntry.mockImplementationOnce(async () => {
    page("b1", "New Note", "note");
    return structuredClone(pages.get("b1") as EntryFull);
  });
  await sent("Ctrl+N");
  await screen.findByRole("button", { name: "Journal", current: "page" });
  expect(m.createEntry).toHaveBeenCalledWith("note", "New Note");
});

test("POP-01 a page asked for in a pop-out waits for a campaign and for unsaved text", async () => {
  render(<App />);
  await screen.findByRole("button", { name: /Strahd/ });
  await sent("Journal");
  await sent("Ctrl+N");
  expect(m.createEntry).not.toHaveBeenCalled();
  expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Strahd/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Journal" }));
  fireEvent.click(await screen.findByRole("button", { name: /Old Map/ }));
  type(await editor("torn"), "New. ");
  m.saveEntry.mockRejectedValue({ message: "The disk is full." });
  await sent("Entities");
  expect(screen.getByRole("button", { name: "Journal", current: "page" })).toBeTruthy();
  expect(await screen.findByText("Not saved, so this page stays open. The disk is full.")).toBeTruthy();
});

test("ENTRY-09 a right-click only opens a menu in a text field, so it can't offer Refresh", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  root.id = "root";
  await act(() => import("./main"));
  const view = await editor("torn");
  const opens = (target: Element) => fireEvent.contextMenu(target);
  expect(opens(view.contentDOM)).toBe(true);
  expect(opens(view.contentDOM.querySelector(".cm-line") as Element)).toBe(true);
  expect(opens(screen.getByLabelText("Title"))).toBe(true);
  expect(opens(screen.getByRole("button", { name: "Keep on Top" }))).toBe(false);
  expect(opens(screen.getByRole("main"))).toBe(false);
  document.getSelection()?.selectAllChildren(screen.getByRole("main"));
  expect(opens(screen.getByRole("main"))).toBe(false);
  root.remove();
});
