import { useState } from "react";
import type { CampaignInfo } from "../api/bindings/CampaignInfo";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import { closeCampaign, messageOf, revealCampaignFolder } from "../api/campaign";
import { closePopouts } from "../api/entries";
import EntryRow from "../components/EntryRow";
import Paige from "../components/Paige";
import { flushAll } from "../state/autosave";
import { arrows, byPlayDate, FIRST_STEP, useEntries } from "../state/entries";

const MAX_SESSIONS = 6;

export type HomeProps = {
  campaign: CampaignInfo;
  settings: Settings;
  onNew: () => void;
  onOpen: (entry: EntrySummary, write: boolean) => void;
  onClosed: () => void;
};

export function useCampaign(campaign: CampaignInfo, onClosed: () => void) {
  const [status, setStatus] = useState(campaign.recentsError?.message ?? "");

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

  return { status, reveal: () => void run(revealCampaignFolder), close: () => void run(closeAll) };
}

export default function Home({ campaign, settings, onNew, onOpen, onClosed }: HomeProps) {
  const { entries, ready, error } = useEntries();
  const { status, reveal, close } = useCampaign(campaign, onClosed);
  const sessions = entries
    .filter((e) => e.type === "session" && !e.deleted)
    .sort(byPlayDate)
    .slice(0, MAX_SESSIONS);

  const last = entries.find((e) => !e.deleted);
  const empty = ready && sessions.length === 0;

  return (
    <section className="app-home" onKeyDown={arrows}>
      <h2 className="app-page-title">{campaign.name}</h2>
      <div className="at-orn">
        <i />
      </div>
      {(status || error) && (
        <p className="at-meta app-status" role="status">
          {status || error}
        </p>
      )}
      {last && (
        <>
          <h3 className="at-sechead" id="continue">
            Continue
          </h3>
          <ul className="app-list" aria-labelledby="continue">
            <EntryRow entry={last} reflections={settings.reflections} onOpen={onOpen} />
          </ul>
        </>
      )}
      <div className="app-headed">
        <h3 className="at-sechead" id="recent-sessions">
          Recent Sessions
        </h3>
        <button type="button" className="at-textlink" onClick={onNew}>
          New Session
        </button>
      </div>
      <ul className="app-list" aria-labelledby="recent-sessions">
        {sessions.map((e) => (
          <EntryRow key={e.id} entry={e} reflections={settings.reflections} onOpen={onOpen} />
        ))}
      </ul>
      {empty && <Paige mood={error ? "worried" : entries.length === 0 ? "happy" : "idle"} />}
      {empty && !error && <p className="at-meta app-status">{last ? "No sessions yet. New Session starts one." : FIRST_STEP}</p>}
      <div className="app-actions app-foot">
        <span className="at-meta">{campaign.path}</span>
        <button type="button" className="at-textlink" onClick={reveal}>
          Open Campaign Folder
        </button>
        <button type="button" className="at-textlink" onClick={close}>
          Close Campaign
        </button>
      </div>
    </section>
  );
}
