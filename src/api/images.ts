import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { AddedAvatars } from "./bindings/AddedAvatars";
import type { ImportedMaps } from "./bindings/ImportedMaps";
import type { MapDocument } from "./bindings/MapDocument";
import type { MapOverlay } from "./bindings/MapOverlay";
import type { MapSummary } from "./bindings/MapSummary";
import type { Portrait } from "./bindings/Portrait";
import type { Refused } from "./bindings/Refused";
import type { SavedMap } from "./bindings/SavedMap";
import { on } from "./entries";

export const listPortraits = () => invoke<Portrait[]>("portrait_list");
export const addPortraits = (entryId: string, paths: string[]) => invoke<Refused[]>("portrait_add", { entryId, paths });
export const removePortrait = (id: string) => invoke<null>("portrait_remove", { id });
export const setPrimaryPortrait = (id: string) => invoke<null>("portrait_set_primary", { id });
export const movePortrait = (id: string, later: boolean) => invoke<null>("portrait_reorder", { id, later });
export const listAvatars = () => invoke<string[]>("avatar_list");
export const addAvatars = (paths: string[]) => invoke<AddedAvatars>("avatar_add", { paths });
export const removeAvatar = (id: string) => invoke<null>("avatar_remove", { id });
export const listMaps = () => invoke<MapSummary[]>("map_list");
export const importMaps = (paths: string[]) => invoke<ImportedMaps>("map_import", { paths });
export const renameMap = (id: string, name: string) => invoke<null>("map_rename", { id, name });
export const removeMap = (id: string) => invoke<null>("map_remove", { id });
export const getOverlay = (id: string) => invoke<MapOverlay>("map_overlay_get", { id });
export const setOverlay = (id: string, path: string) => invoke<string | null>("map_overlay_set", { id, path });
export const linkRegion = (id: string, region: number, key: string | null, version: string) =>
  invoke<null>("map_region_link", { id, region, key, version });
export const getMapDocument = (id: string) => invoke<SavedMap | null>("map_document_get", { id });
export const setMapDocument = (id: string, document: MapDocument, version: string | null) =>
  invoke<string>("map_document_set", { id, document, version });
export const onImagesChanged = (run: () => void) => on<null>("images-changed", run);
export const imageUrl = (id: string) => convertFileSrc(id, "atreya-asset");

export async function pickImages(): Promise<string[]> {
  const extensions = ["png", "jpg", "jpeg", "webp", "gif"];
  return (await open({ multiple: true, filters: [{ name: "Pictures", extensions }] })) ?? [];
}

export const pickSvg = () => open({ filters: [{ name: "SVG", extensions: ["svg"] }] });
