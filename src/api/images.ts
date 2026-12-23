import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Portrait } from "./bindings/Portrait";
import type { Refused } from "./bindings/Refused";
import { on } from "./entries";

export const listPortraits = () => invoke<Portrait[]>("portrait_list");
export const addPortraits = (entryId: string, paths: string[]) => invoke<Refused[]>("portrait_add", { entryId, paths });
export const removePortrait = (id: string) => invoke<null>("portrait_remove", { id });
export const setPrimaryPortrait = (id: string) => invoke<null>("portrait_set_primary", { id });
export const movePortrait = (id: string, later: boolean) => invoke<null>("portrait_reorder", { id, later });
export const onImagesChanged = (run: () => void) => on<null>("images-changed", run);
export const imageUrl = (id: string) => convertFileSrc(id, "atreya-asset");

export async function pickImages(): Promise<string[]> {
  const extensions = ["png", "jpg", "jpeg", "webp", "gif"];
  return (await open({ multiple: true, filters: [{ name: "Pictures", extensions }] })) ?? [];
}
