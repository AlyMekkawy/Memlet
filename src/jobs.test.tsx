import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as ai from "./api/ai";
import type { Job } from "./api/bindings/Job";
import type { Jobs } from "./api/bindings/Jobs";
import * as entries from "./api/entries";
import JobBar from "./components/JobBar";
import { closeMain } from "./state/jobs";

vi.mock("./api/campaign", async (importOriginal) => ({
  messageOf: (await importOriginal<typeof import("./api/campaign")>()).messageOf,
}));
vi.mock("./api/entries", () => ({
  closeHeard: vi.fn(async () => null),
  closeWindow: vi.fn(async () => null),
  closeRefused: vi.fn(async () => null),
  closePopouts: vi.fn(async () => null),
  onReconcileFinished: vi.fn(() => () => undefined),
}));

const a = vi.mocked(ai);
const job: Job = { id: "j", entry: "e", title: "Session 4", recording: "four.mkv", step: "transcribing", done: 0.43, using: "Vulkan" };
const jobs = (part: Partial<Jobs>): Jobs => ({ running: null, ended: null, unfinished: [], ...part });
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

test("TRN-06 a running job shows its step, how far it is and what it uses, and can be stopped", async () => {
  await showBar({ running: job });
  const bar = await screen.findByRole("region", { name: "Transcription" });
  expect(bar.textContent).toContain("Session 4");
  expect(bar.textContent).toContain("43%");
  expect(bar.textContent).toContain("Vulkan");
  expect(within(bar).getByRole<HTMLProgressElement>("progressbar").value).toBe(0.43);
  fireEvent.click(within(bar).getByRole("button", { name: "Stop" }));
  expect(a.stopJob).toHaveBeenCalledOnce();
});

test("TRN-14 an unfinished job can be continued, and is discarded only after asking", async () => {
  await showBar({ unfinished: [left] });
  expect((await screen.findByText(/Session 3/)).textContent).toContain("1:01:40");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(a.continueJob).toHaveBeenCalledExactlyOnceWith("u");
  fireEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(a.discardJob).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Discard for Good" }));
  expect(a.discardJob).toHaveBeenCalledExactlyOnceWith("u");
});

test("TRN-04 the end of a job is told with a way to open the entry, and can be put away", async () => {
  const ended = { id: "j", entry: "e", title: "Session 4", problem: null };
  const onOpen = await showBar({ ended });
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith("e", "j");
  expect(screen.queryByRole("region")).toBeNull();
  cleanup();
  await showBar({ ended: { ...ended, problem: { code: "HELPER", message: "The text model stopped.", detail: null } } });
  expect(await screen.findByText(/The text model stopped\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("region")).toBeNull();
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
