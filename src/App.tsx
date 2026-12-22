import { useEffect, useState } from "react";
import type { CampaignInfo } from "./api/bindings/CampaignInfo";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Settings } from "./api/bindings/Settings";
import type { SettingsPatch } from "./api/bindings/SettingsPatch";
import { getSettings, messageOf, updateSettings } from "./api/campaign";
import { closeWindow, onReconcileFinished } from "./api/entries";
import Entities from "./pages/Entities";
import Home from "./pages/Home";
import Journal from "./pages/Journal";
import Sessions from "./pages/Sessions";
import Welcome from "./pages/Welcome";
import { flushAll, onCloseFailed, onRenameRefused } from "./state/autosave";

const TABS = ["Home", "Journal", "Entities", "Sessions"] as const;
type Place = {
  page: (typeof TABS)[number];
  entryId: string | null;
  entityId: string | null;
  creating: boolean;
};
const DEFAULTS: Settings = {
  recent: [],
  defaultFolder: null,
  reflections: true,
  collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null },
};
const START: Place = { page: "Home", entryId: null, entityId: null, creating: false };

export default function App() {
  const [campaign, setCampaign] = useState<CampaignInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [place, setPlace] = useState(START);
  const [notice, setNotice] = useState("");
  const [stuck, setStuck] = useState(false);

  useEffect(() => onReconcileFinished((result) => setNotice(result.error?.message ?? "")), []);
  useEffect(() => onCloseFailed(setStuck), []);
  useEffect(() => onRenameRefused(setNotice), []);

  async function opened(info: CampaignInfo) {
    let problem = "";
    const read = await getSettings().catch((e) => {
      problem = messageOf(e);
      return DEFAULTS;
    });
    setSettings(read);
    setPlace(START);
    setNotice(problem);
    setCampaign(info);
  }

  async function go(next: Partial<Place>) {
    try {
      await flushAll();
    } catch {
      return;
    }
    setPlace((now) => ({ ...now, creating: false, ...next }));
  }

  function change(patch: SettingsPatch) {
    setSettings((now) => now && { ...now, ...patch });
    updateSettings(patch).catch((e) => {
      setNotice(messageOf(e));
      getSettings().then(setSettings, () => undefined);
    });
  }

  const openEntry = (entryId: string | null) => void go({ page: "Journal", entryId });
  const openEntity = (entityId: string | null) => void go({ page: "Entities", entityId });
  const openSummary = (entry: EntrySummary) => (entry.isEntity ? openEntity(entry.id) : openEntry(entry.id));
  const making = place.page === "Entities" ? "Entities" : "Journal";
  const spread = place.page !== "Home" && (place.page !== "Entities" || (place.entityId !== null && !place.creating));
  const ready = campaign !== null && settings !== null;

  return (
    <div className="app">
      <header className="at-cover">
        <h1 className="app-title">Memlet</h1>
        {campaign && <span className="app-campaign">{campaign.name}</span>}
        {notice && (
          <span className="app-campaign app-status" role="alert">
            {notice}
          </span>
        )}
        {stuck && (
          <button
            type="button"
            className="at-btn"
            onClick={() => void closeWindow().catch((e) => setNotice(messageOf(e)))}
          >
            Close Without Saving
          </button>
        )}
        {ready && (
          <button type="button" className="at-btn app-new" onClick={() => void go({ page: making, creating: true })}>
            {making === "Entities" ? "New Entity" : "New Entry"}
          </button>
        )}
      </header>
      <div className="app-book">
        <main className={ready && spread ? "at-page app-page app-spread" : "at-page app-page"}>
          {!ready ? (
            <Welcome onOpened={opened} />
          ) : place.page === "Home" ? (
            <Home campaign={campaign} settings={settings} onOpen={openSummary} onClosed={() => setCampaign(null)} />
          ) : place.page === "Journal" ? (
            <Journal
              entryId={place.entryId}
              creating={place.creating}
              settings={settings}
              onSettings={change}
              onOpen={openEntry}
              onOpenEntity={openEntity}
              onOpenEntry={openSummary}
            />
          ) : place.page === "Entities" ? (
            <Entities
              entryId={place.entityId}
              creating={place.creating}
              settings={settings}
              onSettings={change}
              onOpen={openEntity}
              onOpenEntry={openSummary}
            />
          ) : (
            <Sessions settings={settings} onSettings={change} onOpen={openSummary} />
          )}
        </main>
        {ready && (
          <nav className="app-tabs" aria-label="Pages">
            {TABS.map((page) => (
              <button
                key={page}
                type="button"
                className="at-tab-main"
                aria-current={page === place.page ? "page" : undefined}
                onClick={() => void go(page === "Entities" && place.page === page ? { page, entityId: null } : { page })}
              >
                {page}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
