import { useEffect, useState } from "react";
import type { Job } from "../api/bindings/Job";
import type { Jobs } from "../api/bindings/Jobs";
import type { Preset } from "../api/bindings/Preset";
import { listJobs, listPresets, onJobsChanged, stopJob } from "../api/ai";
import { closeHeard, closePopouts } from "../api/entries";
import { saveThenClose } from "./autosave";
import { useReloading } from "./entries";

const NONE: Jobs = { running: null, ended: null, unfinished: [] };

export const useJobs = () => useReloading(listJobs, NONE, onJobsChanged).value;

export function usePresets() {
  const [presets, setPresets] = useState<Preset[]>([]);
  useEffect(() => {
    listPresets().then(setPresets, () => undefined);
  }, []);
  return presets;
}

const STEPS: Record<Job["step"], string> = {
  reading: "Reading the recording",
  transcribing: "Transcribing",
  notes: "Writing the AI notes",
};

export const stepOf = ({ step, done, using }: Job) =>
  `${STEPS[step]}, ${Math.floor(done * 100)}%${using ? `, using ${using}` : ""}`;

export const clock = (seconds: number) => {
  const s = Math.floor(seconds);
  const two = (n: number) => String(n % 60).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60))}:${two(s)}`;
};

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

const LABEL = /^(\[\d+:\d\d:\d\d\] )\*\*(.+?):\*\*/gm;

export const speakersOf = (text: string) => [...new Set([...text.matchAll(LABEL)].map((found) => found[2]))];

export const nameable = (name: string) => name.replace(/[*:\r\n]+/g, " ").replace(/\s+/g, " ").trim();

export const renamed = (text: string, from: string, to: string) =>
  text.replace(LABEL, (all, time: string, who: string) => (who === from ? `${time}**${to}:**` : all));
