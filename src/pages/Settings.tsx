import { useEffect, useState } from "react";
import type { Settings as Saved } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { appVersion, messageOf, pickFolder } from "../api/campaign";
import Appearance from "../components/Appearance";
import ShortcutKeys from "../components/ShortcutKeys";

type Props = { settings: Saved; onSettings: (patch: SettingsPatch) => void };

export default function Settings({ settings, onSettings }: Props) {
  const [version, setVersion] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    appVersion().then(setVersion, (e) => setStatus(messageOf(e)));
  }, []);

  async function chooseFolder() {
    setStatus("");
    try {
      const defaultFolder = await pickFolder(settings.defaultFolder ?? undefined);
      if (defaultFolder) onSettings({ defaultFolder });
    } catch (e) {
      setStatus(messageOf(e));
    }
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
        <button type="button" className="at-textlink" onClick={() => void chooseFolder()}>
          Set Default Folder…
        </button>
      </div>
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
      <Appearance editor={settings.editor} onChange={(editor) => onSettings({ editor })} />
      <h3 className="at-sechead">Shortcuts</h3>
      <ShortcutKeys saved={settings.shortcuts} onChange={(shortcuts) => onSettings({ shortcuts })} />
      {version && <p className="at-meta">Memlet {version}</p>}
    </section>
  );
}
