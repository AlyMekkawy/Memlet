import { useEffect, useState } from "react";
import type { CampaignInfo } from "../api/bindings/CampaignInfo";
import type { Settings as Saved } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { appVersion, messageOf, pickFolder, revealRecordings } from "../api/campaign";
import Action from "../components/Action";
import AiSettings from "../components/AiSettings";
import Appearance from "../components/Appearance";
import Recordings from "../components/Recordings";
import ShortcutKeys from "../components/ShortcutKeys";
import { THEMES, ZOOMS } from "../state/settings";

type Props = {
  campaign: CampaignInfo;
  settings: Saved;
  onSettings: (patch: SettingsPatch) => void;
  onOpenPage: (page: "Import" | "Recovery") => void;
};

export default function Settings({ campaign, settings, onSettings, onOpenPage }: Props) {
  const [version, setVersion] = useState("");
  const [status, setStatus] = useState("");
  const [viewing, setViewing] = useState(false);
  const recordings = settings.recordings[campaign.id];

  useEffect(() => {
    appVersion().then(setVersion, (e) => setStatus(messageOf(e)));
  }, []);

  async function run(work: () => Promise<unknown>) {
    setStatus("");
    try {
      await work();
    } catch (e) {
      setStatus(messageOf(e));
    }
  }

  async function chooseFolder() {
    const defaultFolder = await pickFolder(settings.defaultFolder ?? undefined);
    if (defaultFolder) onSettings({ defaultFolder });
  }

  async function chooseRecordings() {
    const folder = await pickFolder(recordings);
    if (!folder) return;
    setViewing(false);
    onSettings({ recordings: { [campaign.id]: folder } });
  }

  return (
    <section>
      <h2 className="app-page-title">Settings</h2>
      <div className="at-orn">
        <i />
      </div>
      {status && (
        <p className="at-meta app-status" role="alert">
          {status}
        </p>
      )}
      <h3 className="at-sechead">Campaigns</h3>
      <div className="app-actions">
        <span className="at-meta">Default folder: {settings.defaultFolder ?? "none"}</span>
        <Action icon="folder" onClick={() => void run(chooseFolder)}>
          Set Default Folder…
        </Action>
      </div>
      <h3 className="at-sechead">This Campaign</h3>
      <div className="app-actions">
        <span className="at-meta">Session recordings for this campaign: {recordings ?? "none"}</span>
        <Action icon="folder" onClick={() => void run(chooseRecordings)}>
          Set Recordings Folder…
        </Action>
        {recordings && (
          <>
            <Action icon="folder" worded onClick={() => void run(revealRecordings)}>
              Show Recordings Folder
            </Action>
            <Action icon="list" worded aria-expanded={viewing} onClick={() => setViewing(!viewing)}>
              {viewing ? "Hide Recordings" : "View Recordings"}
            </Action>
          </>
        )}
      </div>
      {recordings && viewing && <Recordings />}
      <div className="app-actions">
        <Action icon="import" worded onClick={() => onOpenPage("Import")}>
          Import
        </Action>
        <span className="at-meta">Bring in Markdown files as entries or entities.</span>
      </div>
      <div className="app-actions">
        <Action icon="paw" worded onClick={() => onOpenPage("Recovery")}>
          Recovery
        </Action>
        <span className="at-meta">Look for missing or damaged files and repair them.</span>
      </div>
      <h3 className="at-sechead">Interface</h3>
      <label className="at-check-label app-actions">
        Interface size
        <select
          className="at-select"
          value={settings.zoom}
          onChange={(e) => onSettings({ zoom: Number(e.currentTarget.value) })}
        >
          {ZOOMS.map((zoom) => (
            <option key={zoom} value={zoom}>
              {zoom}%
            </option>
          ))}
        </select>
      </label>
      <label className="at-check-label app-actions">
        Theme
        <select
          className="at-select"
          value={settings.theme}
          onChange={(e) => onSettings({ theme: e.currentTarget.value })}
        >
          {THEMES.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <h3 className="at-sechead">Writing</h3>
      <label className="at-check-label app-actions">
        <input
          type="checkbox"
          className="at-check"
          checked={settings.reflections}
          onChange={(e) => onSettings({ reflections: e.currentTarget.checked })}
        />
        Show reflections
      </label>
      <Appearance editor={settings.editor} theme={settings.theme} onChange={(editor) => onSettings({ editor })} />
      <h3 className="at-sechead">AI</h3>
      <label className="at-check-label app-actions">
        <input
          type="checkbox"
          className="at-check"
          checked={settings.ai}
          onChange={(e) => onSettings({ ai: e.currentTarget.checked })}
        />
        Use AI features
      </label>
      <p className="at-meta">
        AI runs on this computer. Memlet shows the size of a download and asks before it starts.
      </p>
      {settings.ai && <AiSettings settings={settings} onSettings={onSettings} />}
      <h3 className="at-sechead">Shortcuts</h3>
      <ShortcutKeys saved={settings.shortcuts} onChange={(shortcuts) => onSettings({ shortcuts })} />
      {version && <p className="at-meta">Memlet {version}</p>}
    </section>
  );
}
