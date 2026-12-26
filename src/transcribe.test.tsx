import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as ai from "./api/ai";
import type { Recording } from "./api/bindings/Recording";
import Transcribe from "./components/Transcribe";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  listRecordings: vi.fn(),
}));
vi.mock("./api/entries", () => ({ onReconcileFinished: vi.fn(() => () => undefined) }));

const { listRecordings } = vi.mocked(await import("./api/campaign"));
const a = vi.mocked(ai);
const closed = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  a.jobNeeds.mockResolvedValue([]);
});
afterEach(cleanup);

async function openForm(...recordings: Recording[]) {
  listRecordings.mockResolvedValue(recordings);
  render(<Transcribe entry="e" open onClose={closed} />);
  await screen.findByLabelText("Recording");
}
const start = () => screen.getByRole<HTMLButtonElement>("button", { name: "Start Transcribing" });
const people = (count: string) => fireEvent.change(screen.getByLabelText(/other people speak/), { target: { value: count } });

test("TRN-17 a two-track recording starts only once the microphone and the speakers are given", async () => {
  await openForm({ name: "four.mkv", tracks: 2, seconds: null });
  expect(start().disabled).toBe(true);
  expect(screen.getByText("To start, mark your microphone and enter how many other people speak.")).toBeTruthy();
  people("4");
  expect(start().disabled).toBe(true);
  expect(screen.getByText("To start, mark your microphone.")).toBeTruthy();
  fireEvent.click(screen.getByRole("radio", { name: "Track 2" }));
  expect(start().disabled).toBe(false);
  fireEvent.change(screen.getByLabelText(/cut-off/), { target: { value: "-48" } });
  fireEvent.change(await screen.findByLabelText("AI notes"), { target: { value: "short" } });
  fireEvent.click(start());
  await waitFor(() =>
    expect(a.startJob).toHaveBeenCalledExactlyOnceWith({ entry: "e", recording: "four.mkv", mic: 1, others: 0, speakers: 4, cutoff: -48, preset: "short" }),
  );
  await waitFor(() => expect(closed).toHaveBeenCalledOnce());
});

test("TRN-17 a one-track recording needs no microphone, and a third track asks who is on the call", async () => {
  await openForm({ name: "one.mp3", tracks: 1, seconds: null }, { name: "three.mkv", tracks: 3, seconds: null }, { name: "broken.mkv", tracks: null, seconds: null });
  expect(screen.queryByRole("radio")).toBeNull();
  people("5");
  await waitFor(() => expect(start().disabled).toBe(false));
  fireEvent.change(screen.getByLabelText("Recording"), { target: { value: "three.mkv" } });
  fireEvent.click(screen.getByRole("radio", { name: "Track 1" }));
  fireEvent.change(screen.getByLabelText("The others are on"), { target: { value: "2" } });
  fireEvent.click(start());
  await waitFor(() => expect(a.startJob).toHaveBeenCalledWith(expect.objectContaining({ mic: 0, others: 2, speakers: 5, cutoff: -55 })));
  expect(screen.queryByRole("option", { name: "broken.mkv" })).toBeNull();
});

test("TRN-17 a track can be played before it is marked", async () => {
  const [play, stop, shut] = [vi.fn(), vi.fn(), vi.fn(async () => undefined)];
  vi.stubGlobal(
    "AudioContext",
    class {
      destination = {};
      decodeAudioData = async () => ({});
      createBufferSource = () => ({ connect: vi.fn(), start: play, stop });
      close = shut;
    },
  );
  await openForm({ name: "four.mkv", tracks: 2, seconds: null });
  fireEvent.click(screen.getByRole("button", { name: "Play Track 2" }));
  await waitFor(() => expect(play).toHaveBeenCalledOnce());
  expect(a.previewTrack).toHaveBeenCalledExactlyOnceWith("four.mkv", 1);
  fireEvent.click(await screen.findByRole("button", { name: "Stop Track 2" }));
  expect(shut).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Play Track 2" })).toBeTruthy();
  vi.unstubAllGlobals();
});

test("TRN-21 missing files are offered with their size, and nothing starts or downloads by itself", async () => {
  a.jobNeeds.mockResolvedValue(["whisper"]);
  a.listParts.mockResolvedValue({ parts: [{ kind: "whisper", size: 1_624_555_275, ready: false, getting: null, problem: null }], nvidia: false, folder: "" });
  await openForm({ name: "one.mp3", tracks: 1, seconds: null });
  people("2");
  const get = await screen.findByRole("button", { name: "Download (1.6 GB)" });
  expect(start().disabled).toBe(true);
  expect(a.downloadParts).not.toHaveBeenCalled();
  fireEvent.click(get);
  expect(a.downloadParts).toHaveBeenCalledExactlyOnceWith(["whisper"]);
});

test("TRN-04 the reason is shown when there is no folder or the job can't start", async () => {
  listRecordings.mockRejectedValue({ message: "This campaign has no recordings folder yet." });
  render(<Transcribe entry="e" open onClose={closed} />);
  expect(await screen.findByText(/no recordings folder yet/)).toBeTruthy();
  cleanup();
  a.startJob.mockRejectedValueOnce({ message: "Another job is still running." });
  await openForm({ name: "one.mp3", tracks: 1, seconds: null });
  people("2");
  await waitFor(() => expect(start().disabled).toBe(false));
  fireEvent.click(start());
  expect(await screen.findByText("Another job is still running.")).toBeTruthy();
});

test("TRN-17 a track arrives as sound, also when the page policy turns the bytes into a list of numbers", async () => {
  const real = await vi.importActual<typeof import("./api/ai")>("./api/ai");
  const invoke = vi.fn();
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  for (const bytes of [[82, 73, 70, 70], new Uint8Array([82, 73, 70, 70]).buffer]) {
    invoke.mockResolvedValueOnce(bytes);
    const sound = await real.previewTrack("four.mkv", 1);
    expect(sound).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(sound)]).toEqual([82, 73, 70, 70]);
  }
  vi.unstubAllGlobals();
});
