import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Timing } from "./api/bindings/Timing";
import * as ai from "./api/ai";
import * as campaignApi from "./api/campaign";
import * as imagesApi from "./api/images";
import * as versionsApi from "./api/versions";
import { DRAWN_FACES, faceUrl } from "./components/Avatar";
import Generated from "./components/Generated";
import Editor from "./editor/Editor";
import { DEFAULT_SETTINGS } from "./state/settings";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  getSettings: vi.fn(async () => ({ people: [] })),
  updateSettings: vi.fn(async () => null),
  listRecordings: vi.fn(async () => []),
}));
vi.mock("./api/entries", () => ({ onEntryChanged: () => () => undefined, onReconcileFinished: () => () => undefined }));
vi.mock("./api/images", () => ({
  listAvatars: vi.fn(async () => []),
  addAvatars: vi.fn(),
  removeAvatar: vi.fn(async () => null),
  pickImages: vi.fn(async () => ["C:/noor.png"]),
  imageUrl: (id: string) => `asset/${id}`,
  onImagesChanged: vi.fn(() => () => undefined),
}));
vi.mock("./api/versions", () => ({ getVersion: vi.fn(), saveVersion: vi.fn(), getTiming: vi.fn(), connectRecording: vi.fn(async () => null), setFaces: vi.fn(async () => null), getSound: vi.fn() }));
const player = vi.hoisted(() => ({ play: vi.fn(), at: 0, stop: vi.fn() }));
vi.mock("./state/player", () => ({ play: player.play }));

const v = vi.mocked(versionsApi);
const i = vi.mocked(imagesApi);
const c = vi.mocked(campaignApi);

const rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect;

const TEXT = "[0:00:01] **Noor:** A dog barks.\n\n[0:00:03] **Me:** The dog.\n\n[0:00:20] **Dana:** A cat.\n";
const TIMING: Timing = {
  recording: "a.mkv",
  seconds: 60,
  lines: [
    { start: 1, end: 6, mic: false },
    { start: 3, end: 5, mic: true },
    { start: 20, end: 24, mic: false },
  ],
  faces: {},
};
let id = 0;

beforeEach(() => {
  vi.clearAllMocks();
  id += 1;
  v.getVersion.mockResolvedValue({ text: TEXT, revision: 0 });
  v.saveVersion.mockResolvedValue({ revision: 1, changed: true, conflictCopy: null });
  v.getTiming.mockResolvedValue(TIMING);
  player.at = 0;
  player.play.mockImplementation((from: number) => {
    player.at = from;
    return { at: () => player.at, stop: player.stop };
  });
});
afterEach(cleanup);

async function open(part: Partial<typeof DEFAULT_SETTINGS> = {}) {
  const version = { id: `e-job_${id}.transcript`, kind: "transcript" as const, made: "2026-12-24T20:00:00.000Z" };
  const nothing = () => undefined;
  render(
    <Generated
      version={version}
      versions={[version]}
      ai={false}
      settings={{ ...DEFAULT_SETTINGS, ...part }}
      edit={(page) => <Editor {...page} entities={[]} onFollow={nothing} />}
      onText={nothing}
      onAdd={nothing}
      onPick={nothing}
      onDeleted={nothing}
    />,
  );
  await waitFor(() => expect(document.querySelector(".cm-line")?.textContent).toContain("Noor"));
  if (part.timeline !== false) await screen.findByRole("slider");
}
const rows = () => [...document.querySelectorAll(".cm-line")].map((each) => each.textContent).filter(Boolean);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const tick = (name: string) => fireEvent.click(screen.getByRole("checkbox", { name }));
const place = () => Number(screen.getByRole("slider").getAttribute("aria-valuenow"));

test("TRN-22 a line says who it talks over, and one switch turns everything off and is remembered", async () => {
  await open();
  await waitFor(() => expect(rows()).toEqual(["[0:00:01] Noor: A dog barks.", "[0:00:03] Me over Noor: The dog.", "[0:00:20] Dana: A cat."]));
  expect(document.querySelectorAll(".cm-line .at-avatar").length).toBe(3);
  fireEvent.click(button("Turn Timeline Off"));
  expect(c.updateSettings).toHaveBeenCalledExactlyOnceWith({ timeline: false });
  await waitFor(() => expect(rows()[1]).toBe("[0:00:03] Me: The dog."));
  expect(document.querySelector(".cm-line .at-avatar")).toBeNull();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
  fireEvent.click(button("Turn Timeline On"));
  expect(await screen.findByRole("slider")).toBeTruthy();
  cleanup();
  await open({ timeline: false });
  expect(screen.queryByRole("slider")).toBeNull();
});

test("TRN-22 speakers are hidden and shown again, alone or together", async () => {
  await open();
  tick("Noor");
  await waitFor(() => expect(rows()).toEqual(["[0:00:03] Me over Noor: The dog.", "[0:00:20] Dana: A cat."]));
  expect(screen.getByText("Show everyone to change the text.")).toBeTruthy();
  fireEvent.click(button("Only Dana"));
  await waitFor(() => expect(rows()).toEqual(["[0:00:20] Dana: A cat."]));
  tick("Dana");
  await waitFor(() => expect(rows().length).toBe(3));
  fireEvent.click(button("Only Dana"));
  fireEvent.click(button("Everyone"));
  await waitFor(() => expect(rows().length).toBe(3));
  expect(screen.queryByRole("button", { name: "Everyone" })).toBeNull();
});

test("TRN-23 playing moves the time and marks what is said, and only the people shown are heard", async () => {
  await open();
  fireEvent.click(button("Play"));
  expect(player.play).toHaveBeenCalledOnce();
  const [from, next, load] = player.play.mock.calls[0];
  expect(from).toBe(0);
  expect(next(0, 10)).toEqual({ from: 0, to: 10, mic: [[0, 10]], others: [[0, 10]] });
  v.getSound.mockResolvedValue(new ArrayBuffer(4));
  await load(next(0, 10));
  expect(v.getSound).toHaveBeenCalledExactlyOnceWith(`e-job_${id}.transcript`, next(0, 10));
  player.at = 3.5;
  await waitFor(() => expect(document.querySelectorAll(".at-now").length).toBe(2));
  expect(place()).toBe(3);
  tick("Noor");
  await waitFor(() => expect(player.play).toHaveBeenCalledTimes(2));
  const only = player.play.mock.calls[1][1];
  expect(only(3.5, 10).others).toEqual([]);
  expect(only(10, 10).from).toBeCloseTo(19.85);
  tick("Skip the Others");
  await waitFor(() => expect(player.play).toHaveBeenCalledTimes(3));
  expect(player.play.mock.calls[2][1](10, 10).from).toBe(10);
  fireEvent.click(button("Pause"));
  expect(player.stop).toHaveBeenCalled();
  expect(button("Play")).toBeTruthy();
});

test("TRN-23 why something can't be played is said", async () => {
  await open();
  fireEvent.click(button("Play"));
  act(() => player.play.mock.calls[0][3]({ message: "The recording a.mkv isn't in the recordings folder any more." }));
  expect(await screen.findByText(/isn't in the recordings folder/)).toBeTruthy();
  expect(button("Play")).toBeTruthy();
  cleanup();
  id += 1;
  v.getTiming.mockResolvedValue({ recording: null, seconds: 0, lines: [], faces: {} });
  await open();
  expect(await screen.findByText(/There is no sound for this transcript/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
  expect(rows()[1]).toBe("[0:00:03] Me: The dog.");
});

test("TRN-22 the time is moved with the keyboard and stays when the transcript is opened again", async () => {
  await open();
  const slider = screen.getByRole("slider");
  fireEvent.keyDown(slider, { key: "PageDown" });
  fireEvent.keyDown(slider, { key: "ArrowDown" });
  fireEvent.keyDown(slider, { key: "ArrowUp" });
  expect(place()).toBe(10);
  expect(slider.getAttribute("aria-valuetext")).toBe("0:10 of 1:00");
  cleanup();
  await open();
  expect(place()).toBe(10);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "End" });
  expect(place()).toBe(60);
  fireEvent.click(button("Play"));
  expect(player.play.mock.calls[0][0]).toBe(0);
});

test("TRN-22 a drag keeps to where it began, even when the page scrolls under it", async () => {
  await open();
  const strip = screen.getByRole("slider").parentElement as HTMLElement;
  Object.assign(strip, { setPointerCapture: vi.fn(), hasPointerCapture: () => true });
  const top = vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ ...rect, top: 100, height: 200 });
  fireEvent.pointerDown(strip, { button: 0, clientY: 200 });
  expect(place()).toBe(30);
  top.mockReturnValue({ ...rect, top: 0, height: 200 });
  fireEvent.pointerMove(strip, { clientY: 210 });
  expect(place()).toBe(33);
});

test("TRN-22 text and time move together until they are taken apart", async () => {
  await open();
  const view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement) as EditorView;
  const click = (row: number) => {
    act(() => view.dispatch({ selection: { anchor: view.state.doc.line(row).to } }));
    fireEvent.click(view.contentDOM);
  };
  click(5);
  expect(place()).toBe(20);
  tick("Move Together");
  click(3);
  expect(place()).toBe(20);
  fireEvent.click(await screen.findByRole("button", { name: "Play From Here" }));
  expect(player.play.mock.calls[0][0]).toBe(3);
});

test("TRN-24 avatars are chosen per speaker, follow a new name and belong to this transcript", async () => {
  v.getTiming.mockResolvedValue({ ...TIMING, faces: { Dana: "own-1" } });
  i.listAvatars.mockResolvedValue(["own-1"]);
  await open({ theme: "inkblot" });
  const faces = () => [...document.querySelectorAll(".cm-line .at-avatar")].map((each) => each.getAttribute("src"));
  await waitFor(() => expect(faces()[2]).toBe("asset/own-1"));
  expect(faces().slice(0, 2)).toEqual([faceUrl("1", "inkblot"), faceUrl("2", "inkblot")]);
  expect(new Set(["book", "inkblot", "stub", "threads"].flatMap((theme) => DRAWN_FACES.map((face) => faceUrl(face, theme)))).size).toBe(40);
  fireEvent.click(button("Names and Avatars"));
  const form = screen.getByRole("form", { name: "Speakers" });
  expect(within(form).getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true);
  fireEvent.click(within(form).getByRole("button", { name: "Avatar of Noor: Black Cat" }));
  const choices = within(form).getByRole("group", { name: "Avatars for Noor" });
  expect(within(choices).getAllByRole("button").length).toBe(13);
  fireEvent.click(within(choices).getByRole("button", { name: "Pirate Cat" }));
  expect(within(form).queryByRole("group", { name: "Avatars for Noor" })).toBeNull();
  fireEvent.change(within(form).getByLabelText("New name for Noor"), { target: { value: "Noor S" } });
  fireEvent.submit(form);
  await waitFor(() => expect(v.setFaces).toHaveBeenCalledExactlyOnceWith(`e-job_${id}.transcript`, { "Noor S": "8", Me: "2", Dana: "own-1" }));
});

test("TRN-24 an own picture is added and used, and a wrong file is named", async () => {
  await open();
  i.addAvatars.mockResolvedValue({ added: ["own-2"], refused: [{ name: "a.txt", reason: "It isn't a picture." }] });
  fireEvent.click(button("Names and Avatars"));
  fireEvent.click(await screen.findByRole("button", { name: "Avatar of Me: Key" }));
  fireEvent.click(button("Add Your Own…"));
  expect(await screen.findByText(/“a.txt” wasn't added. It isn't a picture./)).toBeTruthy();
  expect(i.addAvatars).toHaveBeenCalledExactlyOnceWith(["C:/noor.png"]);
  expect(screen.getByRole("button", { name: "Avatar of Me: your own picture" })).toBeTruthy();
  fireEvent.click(button("Save"));
  await waitFor(() => expect(v.setFaces).toHaveBeenCalledWith(expect.anything(), { Noor: "1", Me: "own-2", Dana: "3" }));
  expect(v.saveVersion).not.toHaveBeenCalled();
});

test("TRN-24 an own picture is removed after you confirm, and nobody keeps it", async () => {
  v.getTiming.mockResolvedValue({ ...TIMING, faces: { Dana: "own-1" } });
  i.listAvatars.mockResolvedValue(["own-1", "own-2"]);
  await open();
  fireEvent.click(button("Names and Avatars"));
  fireEvent.click(await screen.findByRole("button", { name: "Avatar of Me: Key" }));
  fireEvent.click(button("your own picture 1"));
  fireEvent.change(screen.getByLabelText("New name for Me"), { target: { value: "Aly" } });
  fireEvent.click(button("Avatar of Me: your own picture"));
  expect(screen.getAllByRole("button", { name: /^Remove your own picture/ }).length).toBe(2);
  fireEvent.click(button("Remove your own picture 1"));
  const ask = screen.getByRole("group", { name: "Remove your own picture 1" });
  expect(ask.textContent).toContain("Its file stays in the campaign folder.");
  expect(document.activeElement?.textContent).toBe("Keep");
  fireEvent.keyDown(ask, { key: "Escape" });
  expect(screen.getByLabelText<HTMLInputElement>("New name for Me").value).toBe("Aly");
  expect(i.removeAvatar).not.toHaveBeenCalled();

  fireEvent.click(button("Remove your own picture 1"));
  v.getTiming.mockResolvedValue(TIMING);
  i.listAvatars.mockResolvedValue(["own-2"]);
  fireEvent.click(button("Remove"));
  await waitFor(() => expect(i.removeAvatar).toHaveBeenCalledExactlyOnceWith("own-1"));
  await act(async () => i.onImagesChanged.mock.calls.forEach(([run]) => run()));
  expect(await screen.findByRole("button", { name: "Avatar of Me: Key" })).toBeTruthy();
  expect(button("Avatar of Dana: Candle")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: /^Remove your own picture/ }).length).toBe(1);
  fireEvent.click(button("Save"));
  await waitFor(() => expect(v.setFaces).toHaveBeenCalledWith(expect.anything(), { Noor: "1", Aly: "2", Dana: "3" }));
});

test("TRN-25 a transcript without sound is connected to the recording that is as long, and then plays", async () => {
  v.getTiming.mockResolvedValue({ recording: null, seconds: 0, lines: [], faces: {} });
  c.listRecordings.mockResolvedValue([
    { name: "new.mkv", tracks: 2, seconds: 9000 },
    { name: "broken.mkv", tracks: null, seconds: null },
    { name: "same.mkv", tracks: 2, seconds: 30 },
  ]);
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Choose Its Recording" }));
  const form = screen.getByRole("form", { name: "Choose the recording" });
  const pick = await within(form).findByLabelText<HTMLSelectElement>("Recording");
  expect(pick.value).toBe("same.mkv");
  expect(pick.options.length).toBe(2);
  const connect = within(form).getByRole<HTMLButtonElement>("button", { name: "Connect" });
  expect(connect.disabled).toBe(true);
  fireEvent.change(pick, { target: { value: "new.mkv" } });
  expect(within(form).getByText(/much longer than this transcript/)).toBeTruthy();
  fireEvent.change(pick, { target: { value: "same.mkv" } });
  expect(within(form).queryByText(/than this transcript/)).toBeNull();
  fireEvent.click(within(form).getByRole("radio", { name: "Track 2" }));
  v.getTiming.mockResolvedValue({ recording: "same.mkv", seconds: 30, lines: [], faces: {} });
  fireEvent.submit(form);
  await waitFor(() => expect(v.connectRecording).toHaveBeenCalledExactlyOnceWith(`e-job_${id}.transcript`, "same.mkv", 1, 0));
  await act(async () => i.onImagesChanged.mock.calls.forEach(([run]) => run()));
  fireEvent.click(await screen.findByRole("button", { name: "Play" }));
  expect(player.play).toHaveBeenCalledOnce();
  expect(screen.queryByRole("form", { name: "Choose the recording" })).toBeNull();
  expect(screen.getByRole("button", { name: "Change Recording" })).toBeTruthy();
  expect(ai.startJob).not.toHaveBeenCalled();
});

test("TRN-23 the time on the timeline has its own play button", async () => {
  await open();
  fireEvent.keyDown(screen.getByRole("slider"), { key: "PageDown" });
  fireEvent.click(button("Play from 0:10"));
  expect(player.play.mock.calls[0][0]).toBe(10);
  fireEvent.click(button("Pause at 0:10"));
  expect(player.stop).toHaveBeenCalled();
});

test("TRN-26 statistics are shown only when asked for, and say when they are estimates", async () => {
  await open();
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(button("Statistics"));
  const table = screen.getByRole("table", { name: "Statistics" });
  const cells = () => within(table).getAllByRole("row").map((row) => [...row.children].map((cell) => cell.textContent));
  expect(cells()).toEqual([
    ["Speaker", "Words", "Speaking", "Words a minute", "Lines", "Longest", "Talked over others"],
    ["Noor", "3", "0:05 (45%)", "36", "1", "0:05", "0"],
    ["Dana", "2", "0:04 (36%)", "30", "1", "0:04", "0"],
    ["Me", "2", "0:02 (18%)", "60", "1", "0:02", "1"],
    ["Everyone", "7", "0:11", "38", "3", "0:05", "1"],
  ]);
  fireEvent.click(button("Statistics"));
  expect(screen.queryByRole("table")).toBeNull();
  cleanup();
  v.getTiming.mockResolvedValue({ recording: null, seconds: 0, lines: [], faces: {} });
  await open({ timeline: false });
  fireEvent.click(button("Statistics"));
  expect(screen.getByText(/Speaking times are estimated/)).toBeTruthy();
  expect(screen.getAllByRole("columnheader").map((each) => each.textContent)).toEqual(["Speaker", "Words", "Speaking", "Lines"]);
});
