import { vi } from "vitest";

vi.mock("./api/ai", () => ({
  listParts: vi.fn(async () => ({ parts: [], nvidia: false, folder: "C:/ai" })),
  downloadParts: vi.fn(async () => null),
  listPresets: vi.fn(async () => [
    { id: "recap", name: "Session Recap", instructions: "Write a recap." },
    { id: "short", name: "Short Summary", instructions: "Ten lines." },
  ]),
  stopDownload: vi.fn(async () => null),
  revealModels: vi.fn(async () => null),
  onPartsChanged: vi.fn(() => () => undefined),
  listJobs: vi.fn(async () => ({ running: null, ended: null, unfinished: [], asked: null })),
  listModels: vi.fn(async () => []),
  jobNeeds: vi.fn(async () => []),
  startJob: vi.fn(async () => null),
  continueJob: vi.fn(async () => null),
  discardJob: vi.fn(async () => null),
  stopJob: vi.fn(async () => null),
  startNotes: vi.fn(async () => null),
  previewTrack: vi.fn(async () => new ArrayBuffer(8)),
  onJobsChanged: vi.fn(() => () => undefined),
}));

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
