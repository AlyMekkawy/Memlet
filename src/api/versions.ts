import { invoke } from "@tauri-apps/api/core";
import type { EntrySaved } from "./bindings/EntrySaved";
import type { Version } from "./bindings/Version";
import type { VersionText } from "./bindings/VersionText";

export const listVersions = (id: string) => invoke<Version[]>("version_list", { id });
export const getVersion = (id: string) => invoke<VersionText>("version_get", { id });
export const saveVersion = (id: string, text: string | undefined, baseRevision: number) =>
  invoke<EntrySaved>("version_save", { id, text, baseRevision });
