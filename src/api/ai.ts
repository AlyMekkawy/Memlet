import { invoke } from "@tauri-apps/api/core";
import type { JobAsk } from "./bindings/JobAsk";
import type { Jobs } from "./bindings/Jobs";
import type { PartKind } from "./bindings/PartKind";
import type { Parts } from "./bindings/Parts";
import type { Preset } from "./bindings/Preset";
import type { TextModel } from "./bindings/TextModel";
import { on } from "./entries";

export const listParts = () => invoke<Parts>("part_list");
export const listPresets = () => invoke<Preset[]>("preset_list");
export const listModels = () => invoke<TextModel[]>("model_list");
export const downloadParts = (kinds: PartKind[]) => invoke<null>("part_download", { kinds });
export const stopDownload = () => invoke<null>("part_stop");
export const revealModels = () => invoke<null>("models_reveal_folder");
export const onPartsChanged = (run: () => void) => on<null>("parts-changed", run);
export const listJobs = () => invoke<Jobs>("job_list");
export const jobNeeds = (speakers: number) => invoke<PartKind[]>("job_needs", { speakers });
export const startJob = (ask: JobAsk) => invoke<null>("job_start", { ask });
export const continueJob = (id: string) => invoke<null>("job_continue", { id });
export const discardJob = (id: string) => invoke<null>("job_discard", { id });
export const stopJob = () => invoke<null>("job_stop");
export const startNotes = (id: string, preset: string) => invoke<null>("notes_start", { id, preset });
export async function previewTrack(recording: string, track: number) {
  const bytes = await invoke<ArrayBuffer | number[]>("track_preview", { recording, track });
  return new Uint8Array(bytes).buffer;
}
export const onJobsChanged = (run: () => void) => on<null>("jobs-changed", run);
