import { invoke } from "@tauri-apps/api/core";
import type { Findings } from "./bindings/Findings";
import type { Outcome } from "./bindings/Outcome";
import type { Rebuilt } from "./bindings/Rebuilt";
import type { Repair } from "./bindings/Repair";

export const scanCampaign = () => invoke<Findings>("recovery_scan");
export const repair = (kind: Repair, ids: string[]) => invoke<Outcome>("recovery_repair", { kind, ids });
export const rebuildIndexes = () => invoke<Rebuilt>("index_rebuild");
