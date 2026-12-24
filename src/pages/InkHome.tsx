import { useEffect, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { EntryType } from "../api/bindings/EntryType";
import type { MapSummary } from "../api/bindings/MapSummary";
import { getEntry } from "../api/entries";
import { listMaps, onImagesChanged } from "../api/images";
import Action from "../components/Action";
import Bubble from "../components/Bubble";
import Drip from "../components/Drip";
import EntryRow from "../components/EntryRow";
import { MoodFace } from "../components/Mood";
import Paige from "../components/Paige";
import { usePortraits } from "../components/Portraits";
import { useEntities } from "../state/entities";
import { arrows, byPlayDate, FIRST_STEP, preview, useEntries, useReloading } from "../state/entries";
import { type HomeProps, useCampaign } from "./Home";

const NO_MAPS: MapSummary[] = [];
const BUBBLES = 4;
const NUMBERS = 5;
const ROWS = 3;

type Props = HomeProps & {
  onPage: (page: "Entities" | "Map" | "Sessions") => void;
  onList: (type: EntryType) => void;
};

function usePreview(entry: EntrySummary | undefined) {
  const [text, setText] = useState("");
  const id = entry?.id;
  const edited = entry?.updatedAt;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    getEntry(id).then(
      (full) => alive && setText(preview(full.text)),
      () => alive && setText(""),
    );
    return () => {
      alive = false;
    };
  }, [id, edited]);
  return text;
}

export default function InkHome({ campaign, settings, onNew, onOpen, onClosed, onPage, onList }: Props) {
  const { entries, ready, error } = useEntries();
  const { entities, types } = useEntities();
  const portraits = usePortraits().value;
  const maps = useReloading(listMaps, NO_MAPS, onImagesChanged).value;
  const { status, reveal, close } = useCampaign(campaign, onClosed);

  const alive = entries.filter((e) => !e.deleted);
  const [last] = alive;
  const text = usePreview(last);
  const sessions = alive.filter((e) => e.type === "session").sort(byPlayDate);
  const numbered = sessions.filter((e) => e.sessionNumber !== null).slice(0, NUMBERS).reverse();
  const known = new Map(entities.map((e) => [e.entryId, e]));
  const typeOf = (id: string) => types.find((t) => t.key === known.get(id)?.typeKey)?.name ?? "Entity";
  const pictureOf = (id: string) => portraits.find((p) => p.primary && p.entryId === id)?.id;
  const rows = [
    { name: "Open Theories", count: alive.filter((e) => e.type === "theory" && (e.status ?? "open") === "open").length, go: () => onList("theory") },
    { name: "Loose Notes", count: alive.filter((e) => e.type === "note" && !e.isEntity).length, go: () => onList("note") },
    { name: "Maps", count: maps.length, go: () => onPage("Map") },
  ];

  return (
    <section className="ink-home" onKeyDown={arrows}>
      <div className="ink-shore">
        <Drip />
        <ul className="ink-bubbles" aria-label="Recent entities">
          {alive
            .filter((e) => e.isEntity)
            .slice(0, BUBBLES)
            .map((e) => (
              <Bubble key={e.id} name={e.title} row={e.id} picture={pictureOf(e.id)} onOpen={(write) => onOpen(e, write)}>
                {typeOf(e.id)}
              </Bubble>
            ))}
          <Bubble name="All Entities" onOpen={() => onPage("Entities")}>
            All
          </Bubble>
        </ul>
      </div>
      {(status || error) && (
        <p className="at-meta app-status" role="status">
          {status || error}
        </p>
      )}
      <div className="ink-columns">
        <div className="ink-main">
          {ready && (
            <section className="ink-card ink-dark" aria-labelledby="ink-sessions">
              <div className="ink-head">
                <h2 id="ink-sessions">Sessions</h2>
                <Action icon="calendar" onClick={() => onPage("Sessions")}>
                  Calendar and Moods
                </Action>
              </div>
              <ul className="ink-numbers" aria-label="Latest sessions by number">
                {numbered.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      aria-label={`Session ${e.sessionNumber}, ${e.title}`}
                      title={e.title}
                      aria-current={e.id === sessions[0].id || undefined}
                      onClick={(click) => onOpen(e, click.detail === 0)}
                    >
                      {e.sessionNumber}
                      {settings.reflections && <MoodFace mood={e.mood} />}
                    </button>
                  </li>
                ))}
                <li>
                  <Action icon="session" className="ink-new" onClick={onNew}>
                    New Session
                  </Action>
                </li>
              </ul>
              <ul className="app-list" aria-label="Newest sessions">
                {sessions.slice(0, ROWS).map((e, n) => (
                  <EntryRow key={e.id} entry={e} current={n === 0} reflections={settings.reflections} onOpen={onOpen} />
                ))}
              </ul>
              {sessions.length === 0 && !error && <p className="app-status">No sessions yet. New Session starts one.</p>}
            </section>
          )}
          <div className="app-actions app-foot">
            <span className="at-meta">{campaign.path}</span>
            <Action icon="folder" onClick={reveal}>
              Open Campaign Folder
            </Action>
            <Action icon="leave" onClick={close}>
              Close Campaign
            </Action>
          </div>
        </div>
        {ready && (
          <div className="ink-side">
            <Paige mood={error ? "worried" : "idle"} />
            <section className="ink-card ink-peach" aria-labelledby="ink-last">
              <h2 id="ink-last">{last ? "Pick Up Where You Left Off" : "Start Here"}</h2>
              {last ? (
                <>
                  <p className="at-title">{last.title}</p>
                  {text && <p className="ink-preview">{text}</p>}
                  <button type="button" className="at-btn" onClick={() => onOpen(last, true)}>
                    Keep Writing
                  </button>
                </>
              ) : (
                !error && <p>{FIRST_STEP}</p>
              )}
            </section>
            <ul className="app-list">
              {rows.map(({ name, count, go }) => (
                <li key={name}>
                  <button type="button" className="at-row ink-go" onClick={go}>
                    <span className="at-title">{name}</span> <span className="ink-count">{count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
