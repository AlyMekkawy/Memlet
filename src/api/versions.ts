import { invoke } from "@tauri-apps/api/core";
import type { Stretch } from "../state/timeline";
import type { EntrySaved } from "./bindings/EntrySaved";
import type { Timing } from "./bindings/Timing";
import type { Version } from "./bindings/Version";
import type { VersionText } from "./bindings/VersionText";

export const listVersions = (id: string) => invoke<Version[]>("version_list", { id });
export const getVersion = (id: string) => invoke<VersionText>("version_get", { id });
export const saveVersion = (id: string, text: string | undefined, baseRevision: number) =>
  invoke<EntrySaved>("version_save", { id, text, baseRevision });
export const deleteVersion = (id: string) => invoke<null>("version_delete", { id });
export const getTiming = (id: string) => invoke<Timing>("version_timing", { id });
export const connectRecording = (id: string, recording: string, mic: number | null, others: number) =>
  invoke<null>("version_connect", { id, recording, mic, others });
export const setFaces = (id: string, faces: Timing["faces"]) => invoke<null>("version_faces", { id, faces });
export async function getSound(id: string, stretch: Stretch) {
  const bytes = await invoke<ArrayBuffer | number[]>("version_sound", { id, ...stretch });
  return new Uint8Array(bytes).buffer;
}
