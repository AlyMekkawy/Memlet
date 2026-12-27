import { useEffect, useState } from "react";
import type { Job } from "../api/bindings/Job";
import type { Jobs } from "../api/bindings/Jobs";
import type { Preset } from "../api/bindings/Preset";
import type { Unfinished } from "../api/bindings/Unfinished";
import { listJobs, listPresets, onJobsChanged, stopJob } from "../api/ai";
import { messageOf } from "../api/campaign";
import { closeHeard, closePopouts } from "../api/entries";
import { saveThenClose } from "./autosave";
import { useReloading } from "./entries";

const NONE: Jobs = { running: null, ended: null, unfinished: [], asked: null };

export const useJobs = () => useReloading(listJobs, NONE, onJobsChanged).value;

export function usePresets() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    listPresets().then(setPresets, (e) => setError(messageOf(e)));
  }, []);
  return { presets, error };
}

const STEPS: Record<Job["step"], [string, string]> = {
  reading: ["step 1 of 3", "reading"],
  transcribing: ["step 2 of 3", "transcribing"],
  notes: ["last step", "writing the AI notes"],
  joining: ["last step", "joining the AI notes"],
};

export const phaseOf = ({ step }: Job) => STEPS[step].join(", ");

export function doneOf({ step, done, part }: Job) {
  if (!part) return `${Math.floor(done * 100)}%`;
  const [at, of] = part;
  return `part ${at} of ${step === "notes" && at < of ? "about " : ""}${of}`;
}

const minutesOf = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

export const lengthOf = (seconds: number) => minutesOf(Math.max(1, Math.round(seconds / 60)));

const ENOUGH = 0.02;
let pace = { step: "", from: 0, began: 0, done: 0, left: "" };

export function leftOf({ id, step, done }: Job, now = Date.now()) {
  if (pace.step !== `${id} ${step}`) pace = { step: `${id} ${step}`, from: done, began: now, done, left: "" };
  if (done === pace.done || done - pace.from < ENOUGH) return pace.left;
  const minutes = Math.round(((1 - done) * (now - pace.began)) / (done - pace.from) / 60_000);
  pace = { ...pace, done, left: `${minutes < 1 ? "less than a minute" : `about ${minutesOf(minutes)}`} left in this step` };
  return pace.left;
}

export function detailOf(job: Job) {
  const [step, doing] = STEPS[job.step];
  const what = job.step === "notes" || job.step === "joining" || !job.recording ? doing : `${doing} ${job.recording}`;
  const all = [step, what, doneOf(job), leftOf(job), job.using && `using ${job.using}`].filter(Boolean).join(", ");
  return all[0].toUpperCase() + all.slice(1);
}

export const clock = (seconds: number) => {
  const s = Math.floor(seconds);
  const two = (n: number) => String(n % 60).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60))}:${two(s)}`;
};

export const stoppedAt = ({ written, recording, reached }: Unfinished) =>
  written
    ? "The transcript is done, the AI notes are not."
    : `Transcribing ${recording} stopped at ${clock(reached)} in the recording.`;

const watchers = new Set<() => void>();

export function onCloseAsked(run: () => void) {
  watchers.add(run);
  return () => void watchers.delete(run);
}

export async function closeMain() {
  void closeHeard().catch(() => undefined);
  const jobs = await listJobs().catch(() => NONE);
  if (jobs.running && watchers.size > 0) watchers.forEach((run) => run());
  else await saveThenClose(closePopouts);
}

export const closeAnyway = () =>
  saveThenClose(async () => {
    await closePopouts();
    await stopJob();
  });

export const ME = "Me";

const LABEL = /^(\[\d+:\d\d:\d\d\] )\*\*(.+?):\*\*/gm;

export const speakersOf = (text: string) => [...new Set([...text.matchAll(LABEL)].map((found) => found[2]))];

export const nameable = (name: string) => name.replace(/[*:\r\n]+/g, " ").replace(/\s+/g, " ").trim();

export const renamed = (text: string, names: Map<string, string>) =>
  text.replace(LABEL, (_, time: string, who: string) => `${time}**${names.get(who) ?? who}:**`);

const LINE = /^\[(\d+:\d\d:\d\d)\] \*\*(.+?):\*\*(.*)$/gm;
const TELLING = 40;
const LONGEST = 120;

export function voicesOf(text: string) {
  const voices = new Map<string, { name: string; lines: number; time: string; quote: string }>();
  for (const [, time, name, said] of text.matchAll(LINE)) {
    const quote = said.trim();
    const voice = voices.get(name) ?? { name, lines: 0, time: "", quote: "" };
    const better = voice.lines === 0 || (voice.quote.length < TELLING && quote.length > voice.quote.length);
    voices.set(name, { ...voice, lines: voice.lines + 1, ...(better && { time, quote }) });
  }
  return [...voices.values()].map((voice) => ({
    ...voice,
    quote: voice.quote.length > LONGEST ? `${voice.quote.slice(0, LONGEST).trimEnd()}…` : voice.quote,
  }));
}

export function staleNames(notes: string, script: string) {
  const now = speakersOf(script);
  if (now.length === 0) return [];
  return [...new Set(notes.match(/\bSpeaker \d+\b/g))].filter((name) => !now.includes(name)).sort();
}

export const jobOf = (version: string) => /-job_(.+)\.(?:transcript|notes)$/.exec(version)?.[1];

export const listed = (names: string[]) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
