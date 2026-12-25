import { invoke } from "@tauri-apps/api/core";
import type { PartKind } from "./bindings/PartKind";
import type { Parts } from "./bindings/Parts";
import { on } from "./entries";

export const listParts = () => invoke<Parts>("part_list");
export const downloadParts = (kinds: PartKind[]) => invoke<null>("part_download", { kinds });
export const stopDownload = () => invoke<null>("part_stop");
export const revealModels = () => invoke<null>("models_reveal_folder");
export const onPartsChanged = (run: () => void) => on<null>("parts-changed", run);
