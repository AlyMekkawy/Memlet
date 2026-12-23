import { useState } from "react";
import type { CampaignInfo } from "../api/bindings/CampaignInfo";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import { closeCampaign, messageOf, revealCampaignFolder } from "../api/campaign";
import { closePopouts } from "../api/entries";
import EntryRow from "../components/EntryRow";
import Paige from "../components/Paige";
import { flushAll } from "../state/autosave";
import { arrows, byPlayDate, useEntries } from "../state/entries";

const MAX_SESSIONS = 6;

type Props = {
  campaign: CampaignInfo;
  settings: Settings;
  onNew: () => void;
  onOpen: (entry: EntrySummary, write: boolean) => void;
  onClosed: () => void;
};

export default function Home({ campaign, settings, onNew, onOpen, onClosed }: Props) {
  const { entries, ready, error } = useEntries();
  const [status, setStatus] = useState(campaign.recentsError?.message ?? "");
  const sessions = entries
    .filter((e) => e.type === "session" && !e.deleted)
    .sort(byPlayDate)
    .slice(0, MAX_SESSIONS);

  const empty = ready && sessions.length === 0;

  async function run(action: () => Promise<unknown>) {
    setStatus("");
    try {
      await action();
    } catch (e) {
      setStatus(messageOf(e));
    }
  }

  async function closeAll() {
    await closePopouts();
    await flushAll();
    await closeCampaign();
    onClosed();
  }

  return (
    <section onKeyDown={arrows}>
      <h2 className="app-page-title">{campaign.name}</h2>
      <div className="at-orn">
        <i />
      </div>
      <p className="at-meta">{campaign.path}</p>
      <div className="app-actions">
        <button type="button" className="at-textlink" onClick={onNew}>
          New Session
        </button>
        <button type="button" className="at-textlink" onClick={() => void run(revealCampaignFolder)}>
          Open Campaign Folder
        </button>
        <button type="button" className="at-textlink" onClick={() => void run(closeAll)}>
          Close Campaign
        </button>
      </div>
      {(status || error) && (
        <p className="at-meta app-status" role="status">
          {status || error}
        </p>
      )}
      <h3 className="at-sechead">Recent Sessions</h3>
      <ul className="app-list">
        {sessions.map((e) => (
          <EntryRow key={e.id} entry={e} reflections={settings.reflections} onOpen={onOpen} />
        ))}
      </ul>
      {empty && <Paige mood={error ? "worried" : entries.length === 0 ? "happy" : "idle"} />}
      {empty && !error && <p className="at-meta app-status">No sessions yet.</p>}
    </section>
  );
}
