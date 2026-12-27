import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as ai from "./api/ai";
import type { Job } from "./api/bindings/Job";
import type { Jobs } from "./api/bindings/Jobs";
import * as entries from "./api/entries";
import JobBar from "./components/JobBar";
import Transcribe from "./components/Transcribe";
import { closeMain, leftOf } from "./state/jobs";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
  listRecordings: vi.fn(async () => []),
}));
vi.mock("./api/entries", () => ({
  closeHeard: vi.fn(async () => null),
  closeWindow: vi.fn(async () => null),
  closeRefused: vi.fn(async () => null),
  closePopouts: vi.fn(async () => null),
  onReconcileFinished: vi.fn(() => () => undefined),
}));

const a = vi.mocked(ai);
const job: Job = { id: "j", entry: "e", title: "Session 4", recording: "four.mkv", step: "transcribing", done: 0.43, using: "Vulkan", part: null };
const jobs = (part: Partial<Jobs>): Jobs => ({ running: null, ended: null, unfinished: [], asked: null, ...part });
const left = { id: "u", entry: "e", title: "Session 3", recording: "three.mkv", reached: 3700, written: false };

beforeEach(() => {
  vi.clearAllMocks();
  a.listJobs.mockResolvedValue(jobs({}));
  a.jobNeeds.mockResolvedValue([]);
});
afterEach(cleanup);

const showBar = async (part: Partial<Jobs>) => {
  a.listJobs.mockResolvedValue(jobs(part));
  const onOpen = vi.fn();
  render(<JobBar onOpen={onOpen} />);
  await waitFor(() => expect(a.listJobs).toHaveBeenCalled());
  return onOpen;
};
const tellJobs = async (part: Partial<Jobs>) => {
  a.listJobs.mockResolvedValue(jobs(part));
  await act(async () => a.onJobsChanged.mock.calls.forEach(([run]) => run()));
};

test("TRN-06 a running job takes one line with its step and how far it is, and can be stopped", async () => {
  await showBar({ running: job });
  const bar = await screen.findByRole("region", { name: "Transcription" });
  expect(bar.textContent).toContain("Session 4: step 2 of 3, transcribing");
  expect(bar.textContent).toContain("43%");
  expect(within(bar).getByRole<HTMLProgressElement>("progressbar").value).toBe(0.43);
  fireEvent.click(within(bar).getByRole("button", { name: "Stop" }));
  expect(a.stopJob).toHaveBeenCalledOnce();
});

test("TRN-06 a new step is announced, the percentage is not", async () => {
  await showBar({});
  const said = document.querySelector("[aria-live=polite]") as HTMLElement;
  expect(said.textContent).toBe("");
  expect(screen.queryByRole("region")).toBeNull();
  await tellJobs({ running: job });
  expect(said.textContent).toBe("Session 4: step 2 of 3, transcribing");
  await tellJobs({ running: { ...job, step: "notes", done: 0.1 } });
  expect(said.textContent).toBe("Session 4: last step, writing the AI notes");
});

test("TRN-06 writing the notes says which part it is at instead of a percentage", async () => {
  const notes = (part: [number, number] | null, step: Job["step"] = "notes") => ({ running: { ...job, using: null, step, part } });
  await showBar(notes([7, 15]));
  expect(await screen.findByText("part 7 of about 15")).toBeTruthy();
  await tellJobs(notes([15, 15]));
  expect(screen.getByText("part 15 of 15")).toBeTruthy();
  await tellJobs(notes([2, 4], "joining"));
  expect(screen.getByText("Session 4: last step, joining the AI notes")).toBeTruthy();
  expect(screen.getByText("part 2 of 4")).toBeTruthy();
  await tellJobs(notes(null));
  expect(screen.getByText("43%")).toBeTruthy();
});

test("TRN-06 the time left is worked out from the pace of the step", () => {
  const at = (done: number, seconds: number, step: Job["step"] = "transcribing") => leftOf({ ...job, id: "pace", step, done }, seconds * 1000);
  expect(at(0.1, 0)).toBe("");
  expect(at(0.11, 5)).toBe("");
  expect(at(0.3, 60)).toBe("about 4 min left in this step");
  expect(at(0.3, 90)).toBe("about 4 min left in this step");
  expect(at(0.95, 200)).toBe("less than a minute left in this step");
  expect(at(0, 210, "notes")).toBe("");
  expect(at(0.02, 330, "notes")).toBe("about 1 h 38 min left in this step");
});

test("TRN-14 unfinished jobs take one quiet button that leads to their entries", async () => {
  const onOpen = await showBar({ unfinished: [left] });
  fireEvent.click(await screen.findByRole("button", { name: "1 Unfinished" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("e");
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  await tellJobs({ running: job, unfinished: [left] });
  expect(screen.queryByRole("button", { name: /Unfinished/ })).toBeNull();
  await tellJobs({ unfinished: [left, { ...left, id: "w", entry: "f", title: "Session 2" }] });
  expect(screen.getByRole("button", { name: "2 Unfinished" }).getAttribute("popovertarget")).toBe("app-unfinished");
  fireEvent.click(within(document.getElementById("app-unfinished") as HTMLElement).getByText("Session 2"));
  expect(onOpen).toHaveBeenLastCalledWith("f");
});

const showEntry = async (part: Partial<Jobs>) => {
  a.listJobs.mockResolvedValue(jobs(part));
  render(<Transcribe entry="e" date="" open={false} onClose={vi.fn()} />);
  await waitFor(() => expect(a.listJobs).toHaveBeenCalled());
};

test("TRN-14 an unfinished job is continued on its entry, and is discarded only after asking", async () => {
  await showEntry({ unfinished: [left, { ...left, id: "w", entry: "f" }] });
  expect((await screen.findByText(/three\.mkv/)).textContent).toBe("Transcribing three.mkv stopped at 1:01:40 in the recording.");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(a.continueJob).toHaveBeenCalledExactlyOnceWith("u");
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(a.discardJob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Discard for Good" }));
  expect(a.discardJob).toHaveBeenCalledExactlyOnceWith("u");
});

test("TRN-14 while another job runs an unfinished one says it has to wait", async () => {
  await showEntry({ running: { ...job, entry: "f" }, unfinished: [left] });
  expect(await screen.findByText(/You can continue it when the running job is done\./)).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("TRN-06 the entry of a running job says so, with what it uses", async () => {
  await showEntry({ running: job });
  expect((await screen.findByText(/transcribing/)).textContent).toBe("Step 2 of 3, transcribing four.mkv, 43%, using Vulkan");
  fireEvent.click(screen.getByRole("button", { name: "Stop Transcribing" }));
  expect(a.stopJob).toHaveBeenCalledOnce();
});

test("TRN-04 notes that could not be written can be tried again on the entry", async () => {
  const problem = { code: "HELPER" as const, message: "The text model stopped.", detail: null };
  await showEntry({ ended: { id: "u", entry: "e", title: "Session 3", problem }, unfinished: [{ ...left, written: true }] });
  expect((await screen.findByText(/The text model stopped\./)).textContent).toMatch(/transcript is done/);
  fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
  expect(a.continueJob).toHaveBeenCalledExactlyOnceWith("u");
});

test("TRN-04 a job that left nothing to continue still says on its entry why it failed", async () => {
  const problem = { code: "HELPER" as const, message: "The text model stopped.", detail: null };
  await showEntry({ ended: { id: "gone", entry: "e", title: "Session 3", problem } });
  expect(await screen.findByText("The text model stopped.")).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});

test("TRN-04 the end of a job is told with a way to open the entry, and can be put away", async () => {
  const ended = { id: "j", entry: "e", title: "Session 4", problem: null };
  const onOpen = await showBar({ ended });
  expect(await screen.findByText("Session 4: the AI notes are ready.")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("e", "j");
  expect(screen.queryByRole("region")).toBeNull();
  cleanup();
  const problem = { code: "HELPER" as const, message: "The text model stopped.", detail: null };
  await showBar({ ended: { ...ended, problem }, unfinished: [{ ...left, id: "j", written: true }] });
  expect(await screen.findByText(/The text model stopped\./)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Unfinished/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.getByRole("button", { name: "1 Unfinished" })).toBeTruthy();
});

test("TRN-07 closing while a job runs asks first, and closing anyway stops the job", async () => {
  await showBar({ running: job });
  await screen.findByRole("region");
  await act(closeMain);
  expect(entries.closeHeard).toHaveBeenCalled();
  expect(entries.closeWindow).not.toHaveBeenCalled();
  const asked = screen.getByRole("alertdialog", { name: "A job is still running" });
  expect(asked.textContent).toMatch(/Session 4.*four\.mkv.*43%.*continue it later/);
  expect(document.activeElement).toBe(within(asked).getByRole("button", { name: "Keep Open" }));
  fireEvent.click(within(asked).getByRole("button", { name: "Keep Open" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await act(closeMain);
  fireEvent.click(screen.getByRole("button", { name: "Close Anyway" }));
  await waitFor(() => expect(entries.closeWindow).toHaveBeenCalledOnce());
  expect(a.stopJob).toHaveBeenCalledOnce();
});

test("TRN-07 with no job, or when the jobs can't be read, the window just closes", async () => {
  await showBar({});
  await act(closeMain);
  expect(entries.closeWindow).toHaveBeenCalledTimes(1);
  a.listJobs.mockRejectedValue({ message: "no" });
  await act(closeMain);
  expect(entries.closeWindow).toHaveBeenCalledTimes(2);
});

test("TRN-07 a warning that was not answered is gone once its job has ended", async () => {
  await showBar({ running: job });
  await screen.findByRole("region");
  await act(closeMain);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
  await tellJobs({});
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await tellJobs({ running: { ...job, id: "next" } });
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("TRN-07 the warning keeps the keyboard, offers the safe answer first, and gives the keyboard back", async () => {
  await showBar({ running: job });
  const before = document.body.appendChild(document.createElement("input"));
  await screen.findByRole("region");
  before.focus();
  await act(closeMain);
  const asked = screen.getByRole("alertdialog");
  const [stay, close] = within(asked).getAllByRole("button");
  expect([stay.textContent, close.textContent]).toEqual(["Keep Open", "Close Anyway"]);
  expect(fireEvent.keyDown(stay, { key: "Tab" })).toBe(false);
  expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Tab" });
  expect(document.activeElement).toBe(stay);
  fireEvent.keyDown(stay, { key: "Escape" });
  expect(document.activeElement).toBe(before);
  before.remove();
});

test("TRN-07 in Focus Mode the warning lies on the cover, not on the page", async () => {
  a.listJobs.mockResolvedValue(jobs({ running: job }));
  render(<JobBar quiet onOpen={vi.fn()} />);
  await waitFor(() => expect(a.listJobs).toHaveBeenCalled());
  expect(screen.queryByRole("region")).toBeNull();
  await act(closeMain);
  expect((await screen.findByRole("alertdialog")).classList.contains("at-cover")).toBe(true);
});
