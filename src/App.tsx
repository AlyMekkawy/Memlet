import { useEffect, useState } from "react";
import type { CampaignInfo } from "./api/bindings/CampaignInfo";
import type { Settings } from "./api/bindings/Settings";
import type { SettingsPatch } from "./api/bindings/SettingsPatch";
import { getSettings, messageOf, updateSettings } from "./api/campaign";
import { onReconcileFinished } from "./api/entries";
import Home from "./pages/Home";
import Journal from "./pages/Journal";
import Sessions from "./pages/Sessions";
import Welcome from "./pages/Welcome";
import { flushAll } from "./state/autosave";

const TABS = ["Home", "Journal", "Sessions"] as const;
type Place = {
  page: (typeof TABS)[number];
  entryId: string | null;
  creating: boolean;
};
const START: Place = { page: "Home", entryId: null, creating: false };

export default function App() {
  const [campaign, setCampaign] = useState<CampaignInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [place, setPlace] = useState(START);
  const [notice, setNotice] = useState("");

  useEffect(() => onReconcileFinished((result) => setNotice(result.error?.message ?? "")), []);

  async function opened(info: CampaignInfo) {
    setSettings(await getSettings());
    setPlace(START);
    setNotice("");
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
    updateSettings(patch).then(setSettings, (e) => setNotice(messageOf(e)));
  }

  const openEntry = (entryId: string | null) => void go({ page: "Journal", entryId });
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
        {ready && (
          <button type="button" className="at-btn app-new" onClick={() => void go({ page: "Journal", creating: true })}>
            New Entry
          </button>
        )}
      </header>
      <div className="app-book">
        <main className={ready && place.page !== "Home" ? "at-page app-page app-spread" : "at-page app-page"}>
          {!ready ? (
            <Welcome onOpened={opened} />
          ) : place.page === "Home" ? (
            <Home campaign={campaign} settings={settings} onOpen={openEntry} onClosed={() => setCampaign(null)} />
          ) : place.page === "Journal" ? (
            <Journal {...place} settings={settings} onSettings={change} onOpen={openEntry} />
          ) : (
            <Sessions settings={settings} onSettings={change} onOpen={openEntry} />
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
                onClick={() => void go({ page })}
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
