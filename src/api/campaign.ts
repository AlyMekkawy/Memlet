import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import type { CampaignInfo } from "./bindings/CampaignInfo";
import type { RecentCampaign } from "./bindings/RecentCampaign";
import type { Recording } from "./bindings/Recording";
import type { Settings } from "./bindings/Settings";
import type { SettingsPatch } from "./bindings/SettingsPatch";
import { on } from "./entries";

export const checkCampaign = (path: string) => invoke<null>("campaign_check", { path });
export const openCampaign = (path: string) => invoke<CampaignInfo>("campaign_open", { path });
export const createCampaign = (parent: string, name: string) =>
  invoke<CampaignInfo>("campaign_create", { parent, name });
export const closeCampaign = () => invoke<null>("campaign_close");
export const recentCampaigns = () => invoke<RecentCampaign[]>("campaign_recent");
export const revealCampaignFolder = () => invoke<null>("campaign_reveal_folder");
export const revealRecordings = () => invoke<null>("recordings_reveal_folder");
export const listRecordings = () => invoke<Recording[]>("recording_list");
export const getSettings = () => invoke<Settings>("settings_get");
export const updateSettings = (patch: SettingsPatch) => invoke<Settings>("settings_set", { patch });
export const setDefaultFolder = (defaultFolder: string) => updateSettings({ defaultFolder });

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const picked = await open({ directory: true, defaultPath });
  return typeof picked === "string" ? picked : null;
}

export function messageOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error && !(error instanceof Error)) {
    return String(error.message);
  }
  return "Memlet didn't expect this problem. Try again. If it keeps happening, close Memlet and open it again.";
}

export const setZoom = (percent: number) => getCurrentWebviewWindow().setZoom(percent / 100);
export const appVersion = () => getVersion();
export const onSettingsChanged = (run: (settings: Settings) => void) => on("settings-changed", run);
