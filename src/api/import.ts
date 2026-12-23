import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { ImportFile } from "./bindings/ImportFile";
import type { ImportItem } from "./bindings/ImportItem";
import type { Outcome } from "./bindings/Outcome";

export async function pickMarkdown(): Promise<string[]> {
  return (await open({ multiple: true, filters: [{ name: "Markdown", extensions: ["md"] }] })) ?? [];
}

export const previewImport = (paths: string[]) => invoke<ImportFile[]>("import_preview", { paths });
export const runImport = (items: ImportItem[]) => invoke<Outcome>("import_run", { items });
