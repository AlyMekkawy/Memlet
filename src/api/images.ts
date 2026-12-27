import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { AddedAvatars } from "./bindings/AddedAvatars";
import type { MadeMap } from "./bindings/MadeMap";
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
export const renameMap = (id: string, name: string) => invoke<null>("map_rename", { id, name });
export const removeMap = (id: string) => invoke<null>("map_remove", { id });
export const getOverlay = (id: string) => invoke<MapOverlay>("map_overlay_get", { id });
export const getMapDocument = (id: string) => invoke<SavedMap | null>("map_document_get", { id });
export const setMapDocument = (id: string, document: MapDocument, version: string | null) =>
  invoke<string>("map_document_set", { id, document, version });
export const createMap = (name: string, document: MapDocument) => invoke<MadeMap>("map_create", { name, document });
export const addMapPicture = (path: string) => invoke<string>("map_picture_add", { path });
export const onImagesChanged = (run: () => void) => on<null>("images-changed", run);
export const imageUrl = (id: string) => convertFileSrc(id, "atreya-asset");

const PICTURES = ["png", "jpg", "jpeg", "webp", "gif"];

export async function pickImages(): Promise<string[]> {
  return (await open({ multiple: true, filters: [{ name: "Pictures", extensions: PICTURES }] })) ?? [];
}

export const pickPicture = () => open({ filters: [{ name: "Pictures", extensions: PICTURES }] });
export const pickMapFile = () => open({ filters: [{ name: "Pictures and SVG", extensions: [...PICTURES, "svg"] }] });

export type MapFile = { url: string } | { svg: string };
export async function readMapFile(path: string): Promise<MapFile> {
  const bytes = new Uint8Array(await invoke<ArrayBuffer | number[]>("map_file_read", { path }));
  if (/\.svg$/i.test(path)) return { svg: new TextDecoder().decode(bytes) };
  const reader = new FileReader();
  return new Promise((done, failed) => {
    reader.onload = () => done({ url: String(reader.result) });
    reader.onerror = () => failed({ message: "This picture couldn't be read." });
    reader.readAsDataURL(new Blob([bytes], { type: "image/png" }));
  });
}
