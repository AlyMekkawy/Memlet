import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import type { EntitySummary } from "./api/bindings/EntitySummary";
import type { ImportFile } from "./api/bindings/ImportFile";
import { listEntities } from "./api/entities";
import * as api from "./api/import";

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
  listMaps: vi.fn(async () => []),
  onImagesChanged: () => () => undefined,
}));
vi.mock("./api/entries", () => ({
  listEntries: vi.fn(async () => []),
  onEntryChanged: () => () => undefined,
  onReconcileFinished: () => () => undefined,
  onShowEntry: vi.fn(() => () => undefined),
  onShowPage: vi.fn(() => () => undefined),
}));
vi.mock("./api/entities", () => ({
  listEntities: vi.fn(async () => []),
  listEntityTypes: vi.fn(async () => [
    { key: "character", name: "Character", builtIn: true },
    { key: "place", name: "Place", builtIn: true },
  ]),
  onEntitiesChanged: () => () => undefined,
}));
vi.mock("./api/import", () => ({ pickMarkdown: vi.fn(), previewImport: vi.fn(), runImport: vi.fn() }));

const m = vi.mocked(api);
const file = (title: string, part: Partial<ImportFile> = {}): ImportFile => ({
  path: `D:/${title}.md`,
  name: `${title}.md`,
  title,
  head: `Start of ${title}`,
  error: null,
  ...part,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.runImport.mockImplementation(async (items) => ({ done: items.length, failed: [] }));
});

afterEach(cleanup);

const row = (name: string) => within(screen.getByRole("listitem", { name }));
const names = () => screen.queryAllByRole("listitem").map((item) => item.getAttribute("aria-label"));
const click = (name: string, within = screen as Pick<typeof screen, "getByRole">) =>
  fireEvent.click(within.getByRole("button", { name }));

async function openImport(...files: ImportFile[]) {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: /Strahd/ }));
  await screen.findByRole("button", { name: "Home", current: "page" });
  fireEvent.keyDown(document.body, { code: "KeyI", ctrlKey: true, shiftKey: true });
  await screen.findByRole("heading", { name: "Import" });
  if (files.length) await choose(...files);
}

async function choose(...files: ImportFile[]) {
  m.pickMarkdown.mockResolvedValueOnce(files.map((f) => f.path));
  m.previewImport.mockResolvedValueOnce(files);
  click("Choose Files…");
  await waitFor(() => files.forEach((f) => expect(names()).toContain(f.name)));
}

test("IMP-01 chosen files show their name and how they start, and nothing is imported yet", async () => {
  await openImport();
  expect(document.querySelector(".at-paige")).toBeTruthy();
  m.pickMarkdown.mockResolvedValueOnce([]);
  click("Choose Files…");
  await waitFor(() => expect(m.pickMarkdown).toHaveBeenCalledTimes(1));
  expect(m.previewImport).not.toHaveBeenCalled();
  await choose(file("Docks"), file("Bad", { head: "", error: "This file isn't saved as UTF-8 text." }));
  expect(row("Docks.md").getByText("Start of Docks")).toBeTruthy();
  expect(row("Bad.md").getByText("This file isn't saved as UTF-8 text.")).toBeTruthy();
  expect(m.runImport).not.toHaveBeenCalled();
  expect(document.querySelector(".at-paige")).toBeNull();
});

test("IMP-01 more files can be added, the same file is listed once, and a file can be taken off", async () => {
  await openImport(file("Docks"), file("Tom"));
  await choose(file("Tom", { head: "Newer start" }), file("Zed"));
  expect(names()).toEqual(["Docks.md", "Tom.md", "Zed.md"]);
  expect(row("Tom.md").getByText("Newer start")).toBeTruthy();
  click("Remove", row("Docks.md"));
  expect(names()).toEqual(["Tom.md", "Zed.md"]);
});

test("IMP-02 one file is imported as the type you pick, and leaves the list", async () => {
  await openImport(file("Docks"), file("Tom"));
  fireEvent.change(row("Docks.md").getByLabelText("Import as"), { target: { value: "session" } });
  click("Import", row("Docks.md"));
  expect(await screen.findByText("1 file imported.")).toBeTruthy();
  expect(m.runImport).toHaveBeenCalledExactlyOnceWith([{ path: "D:/Docks.md", kind: "session" }]);
  expect(names()).toEqual(["Tom.md"]);
});

test("IMP-04 importing one entity asks for its name, key and type first", async () => {
  vi.mocked(listEntities).mockResolvedValue([{ name: "Tom", key: "tom", deleted: false } as EntitySummary]);
  await openImport(file("Tom"));
  fireEvent.change(row("Tom.md").getByLabelText("Import as"), { target: { value: "entity" } });
  click("Import", row("Tom.md"));
  expect(m.runImport).not.toHaveBeenCalled();
  const name = row("Tom.md").getByLabelText<HTMLInputElement>("Name");
  const key = row("Tom.md").getByLabelText<HTMLInputElement>("Lookup key");
  expect([name.value, key.value]).toEqual(["Tom", "tom 2"]);
  click("Cancel", row("Tom.md"));
  click("Import", row("Tom.md"));
  fireEvent.change(row("Tom.md").getByLabelText("Name"), { target: { value: "Old Tom" } });
  fireEvent.change(row("Tom.md").getByLabelText("Lookup key"), { target: { value: "old tom" } });
  fireEvent.change(row("Tom.md").getByLabelText("Type"), { target: { value: "place" } });
  m.runImport.mockResolvedValueOnce({ done: 0, failed: [{ id: "D:/Tom.md", name: "Tom.md", message: "Key taken." }] });
  click("Import Entity", row("Tom.md"));
  expect(await row("Tom.md").findByText("Key taken.")).toBeTruthy();
  expect(row("Tom.md").getByLabelText<HTMLInputElement>("Name").value).toBe("Old Tom");
  click("Import Entity", row("Tom.md"));
  await waitFor(() => expect(names()).toEqual([]));
  expect(m.runImport).toHaveBeenLastCalledWith([
    { path: "D:/Tom.md", kind: "entity", name: "Old Tom", key: "old tom", typeKey: "place" },
  ]);
});

test("IMP-05 IMP-06 all at once: files that fail stay with their reason and can be tried again", async () => {
  await openImport(file("Docks"), file("Tom"), file("TOM", { path: "E:/TOM.md" }));
  fireEvent.change(screen.getByLabelText("All files as"), { target: { value: "entity" } });
  m.runImport.mockResolvedValueOnce({
    done: 2,
    failed: [{ id: "E:/TOM.md", name: "TOM.md", message: "The lookup key “tom” already belongs to Tom." }],
  });
  click("Import All");
  expect(await screen.findByText("2 files imported. 1 couldn't be; the reason is with it below.")).toBeTruthy();
  expect(m.runImport.mock.calls[0][0]).toEqual(
    ["D:/Docks.md", "D:/Tom.md", "E:/TOM.md"].map((path) => ({ path, kind: "entity" })),
  );
  expect(names()).toEqual(["TOM.md"]);
  expect(row("TOM.md").getByText("The lookup key “tom” already belongs to Tom.")).toBeTruthy();
  fireEvent.change(row("TOM.md").getByLabelText("Import as"), { target: { value: "note" } });
  click("Import All");
  expect(await screen.findByText("1 file imported.")).toBeTruthy();
  expect(names()).toEqual([]);
});

test("IMP-02 the choice for all files follows the single ones", async () => {
  await openImport(file("Docks"), file("Tom"));
  const all = () => screen.getByLabelText<HTMLSelectElement>("All files as").value;
  expect(all()).toBe("note");
  fireEvent.change(row("Tom.md").getByLabelText("Import as"), { target: { value: "theory" } });
  expect(all()).toBe("");
  fireEvent.change(screen.getByLabelText("All files as"), { target: { value: "session" } });
  expect(row("Docks.md").getByLabelText<HTMLSelectElement>("Import as").value).toBe("session");
});

test("IMP-06 a second click while importing does nothing, and a failed command keeps every file", async () => {
  await openImport(file("Docks"));
  let fail: (reason: object) => void = () => undefined;
  m.runImport.mockImplementationOnce(() => new Promise((_, no) => (fail = no)));
  click("Import All");
  click("Import All");
  click("Import", row("Docks.md"));
  expect(m.runImport).toHaveBeenCalledTimes(1);
  fail({ message: "No campaign is open." });
  expect((await screen.findByRole("alert")).textContent).toBe("No campaign is open.");
  expect(names()).toEqual(["Docks.md"]);
});

test("IMP-01 the chosen files are still listed after you visit another page", async () => {
  await openImport(file("Docks"), file("Tom"));
  fireEvent.change(row("Tom.md").getByLabelText("Import as"), { target: { value: "theory" } });
  click("Home");
  await screen.findByRole("button", { name: "Home", current: "page" });
  fireEvent.keyDown(document.body, { code: "KeyI", ctrlKey: true, shiftKey: true });
  await screen.findByRole("heading", { name: "Import" });
  expect(names()).toEqual(["Docks.md", "Tom.md"]);
  expect(row("Tom.md").getByLabelText<HTMLSelectElement>("Import as").value).toBe("theory");
});

test("IMP-02 a file that can't be read offers only Remove and is left out of Import All", async () => {
  const bad = file("Bad", { head: "", error: "This file isn't saved as UTF-8 text." });
  await openImport(file("Docks"), bad);
  expect(row("Bad.md").getAllByRole("button").map((b) => b.textContent)).toEqual(["Remove"]);
  expect(row("Bad.md").queryByLabelText("Import as")).toBeNull();
  fireEvent.change(screen.getByLabelText("All files as"), { target: { value: "theory" } });
  click("Import All");
  await screen.findByText("1 file imported.");
  expect(m.runImport).toHaveBeenCalledExactlyOnceWith([{ path: "D:/Docks.md", kind: "theory" }]);
  expect(names()).toEqual(["Bad.md"]);
  expect(screen.queryByRole("button", { name: "Import All" })).toBeNull();
  await choose(file("Bad"));
  expect(row("Bad.md").getByRole("button", { name: "Import" })).toBeTruthy();
});
