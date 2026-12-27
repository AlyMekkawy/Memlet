import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { SearchHit } from "./api/bindings/SearchHit";
import { getEntry, onEntryChanged } from "./api/entries";
import { getVersion, listVersions } from "./api/versions";
import { searchEntries } from "./api/search";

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
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(async () => []),
  listAvatars: vi.fn(async () => []),
  listMaps: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  getEntry: vi.fn(() => new Promise(() => undefined)),
  onEntryChanged: vi.fn(() => () => undefined),
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []), getVersion: vi.fn() }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => []),
  listEntityTypes: vi.fn(async () => []),
  onEntitiesChanged: () => () => undefined,
}));
vi.mock("./api/search", () => ({ searchEntries: vi.fn() }));

const ask = vi.mocked(searchEntries);

function hit(title: string, isEntity = false, excerpt = [{ text: "met a ", hit: false }, { text: "dragon", hit: true }]): SearchHit {
  return {
    entry: {
      id: `id-${title}`,
      title,
      type: "note",
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: null,
      sessionNumber: null,
      sessionDate: null,
      mood: null,
      isEntity,
    },
    title: [{ text: title, hit: false }],
    excerpt,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  ask.mockImplementation(async () => [hit("Harbour"), hit("Elara", true)]);
});

afterEach(cleanup);

const press = (code: string, mods: object = {}) => fireEvent.keyDown(document.body, { code, ctrlKey: true, ...mods });
const onPage = (name: string) => screen.findByRole("button", { name, current: "page" });
const field = () => screen.findByRole<HTMLInputElement>("searchbox", { name: "Search every entry" });
const results = () => within(screen.getByRole("list", { name: "Results" })).queryAllByRole("button");
const paige = () => /paige-(\w+)/.exec(document.querySelector<HTMLImageElement>(".at-paige")?.src ?? "")?.[1];

async function openSearch() {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await onPage("Home");
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  return field();
}

async function type(words: string) {
  fireEvent.change(await field(), { target: { value: words } });
}

test("SRCH-01 NAV-02 Search opens from the cover and with Ctrl+K, ready to type", async () => {
  const first = await openSearch();
  expect(document.activeElement).toBe(first);
  expect(paige()).toBe("searching");
  press("Digit1");
  await onPage("Home");
  press("KeyK");
  const again = await field();
  expect(document.activeElement).toBe(again);
  expect(ask).not.toHaveBeenCalled();
});

test("SRCH-02 results show the title, the type and the marked words", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  expect(ask).toHaveBeenCalledExactlyOnceWith("drag", null);
  expect(results()[0].textContent).toContain("Harbour");
  expect(results()[0].textContent).toContain("Note · Edited Dec 1, 2026");
  expect(results()[1].textContent).toContain("Entity");
  expect([...results()[0].querySelectorAll("mark")].map((mark) => mark.textContent)).toEqual(["dragon"]);
  expect(paige()).toBeUndefined();
});

test("SRCH-02 marked words are shown as text, never as HTML", async () => {
  ask.mockResolvedValue([hit("<img src=x>", false, [{ text: "<b>bold</b>", hit: true }])]);
  await openSearch();
  await type("b");
  await waitFor(() => expect(results()).toHaveLength(1));
  expect(results()[0].textContent).toContain("<b>bold</b>");
  expect(results()[0].querySelector("img, b")).toBeNull();
});

test("SRCH-01 only the words you stopped at are looked up, and a late older answer is ignored", async () => {
  const answers: ((hits: SearchHit[]) => void)[] = [];
  ask.mockImplementation(() => new Promise((done) => answers.push(done)));
  await openSearch();
  await type("d");
  await type("dr");
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
  expect(ask).toHaveBeenLastCalledWith("dr", null);
  await type("dragon");
  await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
  await act(async () => answers[1]([hit("New")]));
  await act(async () => answers[0]([hit("Old")]));
  expect(results().map((row) => row.textContent)).toEqual([expect.stringContaining("New")]);
});

test("SRCH-03 results can be limited to one type", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "entity" } });
  await waitFor(() => expect(ask).toHaveBeenLastCalledWith("drag", "entity"));
});

test("SRCH-04 NAV-05 a result opens on its page, and Back returns to the same words and type", async () => {
  await openSearch();
  await type("drag");
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "note" } });
  await waitFor(() => expect(results()).toHaveLength(2));
  fireEvent.click(results()[0]);
  await onPage("Journal");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect((await field()).value).toBe("drag");
  expect(screen.getByLabelText<HTMLSelectElement>("Type").value).toBe("note");
  await waitFor(() => expect(results()).toHaveLength(2));
  fireEvent.click(results()[1]);
  await onPage("Entities");
});

test("NAV-08 Search starts empty when you come from another page and keeps its words when you press Ctrl+K on it", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  results()[1].focus();
  press("KeyK");
  await waitFor(() => expect(document.activeElement?.tagName).toBe("INPUT"));
  expect((await field()).value).toBe("drag");
  press("KeyJ");
  await onPage("Journal");
  press("KeyK");
  expect((await field()).value).toBe("");
});

test("SRCH-04 the arrow keys move through the results and Enter opens the best one", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  const arrow = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });
  arrow("ArrowUp");
  expect(document.activeElement).toBe(await field());
  arrow("ArrowDown");
  expect(document.activeElement).toBe(results()[0]);
  arrow("ArrowDown");
  arrow("ArrowDown");
  expect(document.activeElement).toBe(results()[1]);
  arrow("ArrowUp");
  arrow("ArrowUp");
  expect(document.activeElement).toBe(await field());
  arrow("Enter");
  await onPage("Journal");
});

test("SRCH-04 Enter opens the best match for what is typed now, not for the older list", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  ask.mockResolvedValue([hit("Elara", true)]);
  await type("elara");
  fireEvent.keyDown(await field(), { key: "Enter" });
  await onPage("Entities");
});

test("SRCH-01 nothing found and a failed search say so", async () => {
  ask.mockResolvedValue([]);
  await openSearch();
  await type("zzz");
  expect(await screen.findByText("Nothing found.")).toBeTruthy();
  expect(paige()).toBe("idle");
  ask.mockRejectedValue({ message: "The campaign database could not be read." });
  await type("zzzz");
  expect((await screen.findByRole("alert")).textContent).toBe("The campaign database could not be read.");
  expect(paige()).toBe("worried");
  await type("");
  expect(paige()).toBe("searching");
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

test("SRCH-01 results follow entries that change while you look at them", async () => {
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  ask.mockResolvedValue([hit("Harbour")]);
  const calls = vi.mocked(onEntryChanged).mock.calls;
  act(() => calls[calls.length - 1][0]({ id: "id-Elara", revision: 2 }));
  await waitFor(() => expect(results()).toHaveLength(1));
});

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

test("SRCH-04 a result opens at the word you searched for, with the word marked", async () => {
  for (const detail of [0, 1]) {
    const { entry } = hit("Harbour");
    vi.mocked(getEntry).mockResolvedValueOnce({
      entry,
      reflection: { mood: null, standout: "", nextTime: "", notes: "" },
      entity: null,
      text: "At dusk we met a dragon.",
      revision: 1,
    } as EntryFull);
    await openSearch();
    await type("drag");
    await waitFor(() => expect(results()).toHaveLength(2));
    fireEvent.click(results()[0], { detail });
    await waitFor(() => expect(document.querySelector(".cm-content .at-mark")?.textContent).toBe("drag"));
    expect(screen.getByLabelText<HTMLInputElement>("Find in this entry").value).toBe("drag");
    expect(document.activeElement?.className.includes("cm-content")).toBe(detail === 0);
    cleanup();
  }
});

test("SRCH-04 VER-01 OD-09 a word that is only in the AI notes opens them at that word", async () => {
  vi.mocked(listVersions).mockResolvedValueOnce([{ id: "n1", kind: "notes", made: "2026-12-25T21:30:00.000Z" }]);
  vi.mocked(getVersion).mockResolvedValue({ text: "They fled the dragon.", revision: 0 });
  vi.mocked(getEntry).mockResolvedValueOnce({
    entry: hit("Harbour").entry,
    reflection: { mood: null, standout: "", nextTime: "", notes: "" },
    entity: null,
    text: "At dusk.",
    revision: 1,
  } as EntryFull);
  await openSearch();
  await type("drag");
  await waitFor(() => expect(results()).toHaveLength(2));
  fireEvent.click(results()[0]);
  await waitFor(() => expect(screen.getByRole("tab", { name: "AI Notes" }).getAttribute("aria-selected")).toBe("true"));
  await waitFor(() => expect(document.querySelector(".at-writing:not([hidden]) .at-mark")?.textContent).toBe("drag"));
});

test("SRCH-02 the number of results is announced, and 50 says there may be more", async () => {
  await openSearch();
  const said = () => within(screen.getByRole("main")).getByRole("status");
  const status = said();
  expect(status.textContent).toBe("");
  await type("drag");
  await waitFor(() => expect(status.textContent).toBe("2 results."));
  ask.mockResolvedValue(Array.from({ length: 50 }, (_, n) => hit(`Harbour ${n}`)));
  await type("harb");
  await waitFor(() => expect(status.textContent).toBe("Only the first 50 results are shown. Another word narrows them down."));
  ask.mockResolvedValue([hit("Harbour")]);
  await type("harbour");
  await waitFor(() => expect(status.textContent).toBe("1 result."));
  ask.mockResolvedValue([]);
  await type("x");
  await waitFor(() => expect(status.textContent).toBe("Nothing found."));
  expect(said()).toBe(status);
});
