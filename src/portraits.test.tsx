import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EntityType } from "./api/bindings/EntityType";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { Portrait } from "./api/bindings/Portrait";
import * as entitiesApi from "./api/entities";
import * as entriesApi from "./api/entries";
import * as api from "./api/images";
import EntryPage from "./components/EntryPage";
import Entities from "./pages/Entities";
import { DEFAULT_SETTINGS } from "./state/settings";

vi.mock("./editor/Editor", () => ({ default: () => null }));
vi.mock("./api/entries", () => ({
  getEntry: vi.fn(),
  onEntryChanged: vi.fn(() => () => undefined),
  onReconcileFinished: vi.fn(() => () => undefined),
}));
vi.mock("./api/versions", () => ({ listVersions: vi.fn(async () => []) }));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(),
  listEntityTypes: vi.fn(async () => []),
  listMentions: vi.fn(async () => []),
  onEntitiesChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/images", () => ({
  listPortraits: vi.fn(),
  addPortraits: vi.fn(),
  removePortrait: vi.fn(),
  setPrimaryPortrait: vi.fn(),
  movePortrait: vi.fn(),
  onImagesChanged: vi.fn(),
  imageUrl: (id: string) => `http://atreya-asset.localhost/${id}`,
  pickImages: vi.fn(),
}));

const m = vi.mocked(api);
const types: EntityType[] = [{ key: "character", name: "Character", builtIn: true }];
const elara = { id: "n", entryId: "elara", name: "Elara", key: "elara", typeKey: "character", description: "", deleted: false };
const known = { entities: [elara], types, ready: true, error: "" };
let portraits: Portrait[];
let watching: Set<() => void>;

const change = (next: Portrait[]) => {
  portraits = next;
  watching.forEach((run) => run());
  return null;
};
const pictures = (entryId: string, ...ids: string[]): Portrait[] =>
  ids.map((id, n) => ({ id, entryId, primary: n === 0 }));

function full(id: string, entity: boolean): EntryFull {
  return {
    entry: {
      id,
      title: entity ? "Elara" : "Harbor",
      type: "note",
      deleted: false,
      updatedAt: "2026-12-01T10:00:00.000Z",
      status: null,
      sessionNumber: null,
      sessionDate: null,
      mood: null,
      isEntity: entity,
    },
    reflection: { mood: null, standout: "", nextTime: "", notes: "" },
    entity: entity ? elara : null,
    text: "",
    revision: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  portraits = [];
  watching = new Set();
  m.listPortraits.mockImplementation(async () => portraits);
  m.onImagesChanged.mockImplementation((run) => {
    watching.add(run);
    return () => void watching.delete(run);
  });
  vi.mocked(entriesApi.getEntry).mockImplementation(async (id) => full(id, id === "elara"));
  vi.mocked(entitiesApi.listEntities).mockImplementation(async () => [elara]);
  vi.mocked(entitiesApi.listEntityTypes).mockImplementation(async () => types);
});
afterEach(cleanup);

async function show(id: string, layout: "page" | "book" | "stack" | "focus" = "page") {
  render(
    <EntryPage
      id={id}
      settings={DEFAULT_SETTINGS}
      known={known}
      layout={layout}
      onOpenEntity={() => undefined}
      onOpenEntry={() => undefined}
    />,
  );
  await screen.findByRole("textbox", { name: /^(Title|Name)$/ });
}

const shown = () => screen.queryAllByRole("img").map((img) => img.getAttribute("alt"));
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

test("PORT-01 pictures are added from the picker and a wrong file is named with the reason", async () => {
  m.pickImages.mockResolvedValue(["C:/a.png", "C:/notes.txt"]);
  m.addPortraits.mockImplementation(async (entryId) => {
    change(pictures(entryId, "a"));
    return [{ name: "notes.txt", reason: "It isn't a PNG, JPG, WebP or GIF picture." }];
  });
  await show("harbor");
  press("Add Pictures…");
  const img = await screen.findByRole("img", { name: "Harbor, main picture" });
  expect(img.getAttribute("src")).toBe("http://atreya-asset.localhost/a");
  expect(m.addPortraits).toHaveBeenCalledWith("harbor", ["C:/a.png", "C:/notes.txt"]);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("“notes.txt” wasn't added. It isn't a PNG, JPG, WebP or GIF picture.");
  press("Dismiss");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("PORT-01 closing the picker adds nothing, and a failure is shown", async () => {
  m.pickImages.mockResolvedValueOnce([]);
  await show("harbor");
  press("Add Pictures…");
  await waitFor(() => expect(m.pickImages).toHaveBeenCalled());
  expect(m.addPortraits).not.toHaveBeenCalled();
  m.pickImages.mockResolvedValueOnce(["C:/a.png"]);
  m.addPortraits.mockRejectedValueOnce({ code: "NOT_FOUND", message: "This entry isn't in the campaign any more." });
  press("Add Pictures…");
  expect((await screen.findByRole("alert")).textContent).toBe("This entry isn't in the campaign any more.");
});

test("PORT-02 PORT-04 a picked picture can become the main one or move, and only where it can go", async () => {
  portraits = pictures("harbor", "a", "b", "c");
  await show("harbor");
  await waitFor(() =>
    expect(shown()).toEqual(["Harbor, main picture", "Harbor, picture 2 of 3", "Harbor, picture 3 of 3"]),
  );
  expect(screen.queryByRole("button", { name: "Make Main Picture" })).toBeNull();
  press("Harbor, picture 3 of 3");
  expect(screen.queryByRole("button", { name: "Move Later" })).toBeNull();
  press("Move Earlier");
  await waitFor(() => expect(m.movePortrait).toHaveBeenCalledWith("c", false));
  press("Make Main Picture");
  await waitFor(() => expect(m.setPrimaryPortrait).toHaveBeenCalledWith("c"));
  press("Harbor, main picture");
  expect(screen.queryByRole("button", { name: "Make Main Picture" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Move Earlier" })).toBeNull();
  press("Move Later");
  await waitFor(() => expect(m.movePortrait).toHaveBeenCalledWith("a", true));
  press("Harbor, main picture");
  expect(screen.queryByRole("button", { name: "Move Later" })).toBeNull();
});

test("PORT-03 removing asks first and says the file stays", async () => {
  portraits = pictures("harbor", "a", "b");
  m.removePortrait.mockImplementation(async () => change(pictures("harbor", "b")));
  await show("harbor");
  fireEvent.click(await screen.findByRole("button", { name: "Harbor, main picture" }));
  press("Remove…");
  expect(screen.getByText("Remove this picture? Its file stays in the campaign folder.")).toBeTruthy();
  expect(m.removePortrait).not.toHaveBeenCalled();
  press("Keep");
  press("Remove…");
  press("Remove");
  await waitFor(() => expect(shown()).toEqual(["Harbor, main picture"]));
  expect(m.removePortrait).toHaveBeenCalledWith("a");
  expect(screen.queryByText(/Remove this picture/)).toBeNull();
});

test("PORT-05 every full page of an entity shows its pictures once, and focus mode doesn't", async () => {
  portraits = [...pictures("elara", "a"), ...pictures("other", "x")];
  for (const layout of ["book", "stack", "page"] as const) {
    await show("elara", layout);
    await waitFor(() => expect(shown()).toEqual(["Elara, main picture"]));
    cleanup();
  }
  await show("elara", "focus");
  await act(async () => undefined);
  expect(shown()).toEqual([]);
  expect(screen.queryByRole("button", { name: "Add Pictures…" })).toBeNull();
});

test("PORT-01 a note's pictures come after its text, an entity's before it", async () => {
  const before = () =>
    Boolean(
      screen.getByRole("region", { name: "Pictures" }).compareDocumentPosition(document.querySelector(".at-writing") as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    );
  await show("note", "page");
  expect(before()).toBe(false);
  cleanup();
  await show("elara", "stack");
  expect(before()).toBe(true);
});

test("PORT-05 a change made in another window appears at once", async () => {
  portraits = pictures("elara", "a");
  await show("elara", "book");
  await waitFor(() => expect(shown()).toHaveLength(1));
  act(() => void change(pictures("elara", "b", "a")));
  await waitFor(() => expect(shown()).toHaveLength(2));
});

test("PORT-02 PORT-05 a card shows the main picture, also right after it changes", async () => {
  portraits = [
    { id: "a", entryId: "elara", primary: false },
    { id: "b", entryId: "elara", primary: true },
  ];
  render(
    <Entities
      kept={{}}
      keep={{ current: {} }}
      entryId={null}
      creating={false}
      landing={{ write: false }}
      settings={DEFAULT_SETTINGS}
      onCreate={() => undefined}
      onOpen={() => undefined}
      onOpenEntry={() => undefined}
      onFocusMode={() => undefined}
    />,
  );
  const card = await screen.findByRole("button", { name: /Elara/ });
  const src = () => within(card).queryByRole("img", { name: "Picture of Elara" })?.getAttribute("src");
  await waitFor(() => expect(src()).toBe("http://atreya-asset.localhost/b"));
  act(() => void change(pictures("elara", "a", "b")));
  await waitFor(() => expect(src()).toBe("http://atreya-asset.localhost/a"));
  act(() => void change([]));
  await waitFor(() => expect(src()).toBeUndefined());
});

test("PORT-01 pictures that can't be listed say so", async () => {
  m.listPortraits.mockRejectedValue({ code: "DATABASE", message: "The campaign database could not be read." });
  await show("harbor");
  expect((await screen.findByRole("alert")).textContent).toBe("The campaign database could not be read.");
});
