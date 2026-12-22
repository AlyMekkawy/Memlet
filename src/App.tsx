import { useState } from "react";
import type { CampaignInfo } from "./api/bindings/CampaignInfo";
import Campaign from "./pages/Campaign";
import Welcome from "./pages/Welcome";

const TABS = ["Home", "Journal", "Entities"];

export default function App() {
  const [campaign, setCampaign] = useState<CampaignInfo | null>(null);

  return (
    <div className="app">
      <header className="at-cover">
        <h1 className="app-title">Memlet</h1>
        {campaign && <span className="app-campaign">{campaign.name}</span>}
      </header>
      <div className="app-book">
        <main className="at-page app-page">
          {campaign ? (
            <Campaign campaign={campaign} onClosed={() => setCampaign(null)} />
          ) : (
            <Welcome onOpened={setCampaign} />
          )}
        </main>
        <nav className="app-tabs" aria-label="Pages">
          {TABS.map((t) => (
            <button key={t} type="button" className="at-tab-main">
              {t}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
