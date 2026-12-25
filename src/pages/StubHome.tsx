import Bubble from "../components/Bubble";
import EntryRow from "../components/EntryRow";
import { MoodFace } from "../components/Mood";
import Paige from "../components/Paige";
import { usePortraits } from "../components/Portraits";
import { linked } from "../editor/references";
import { playDay } from "../state/dates";
import { useEntities } from "../state/entities";
import { arrows, byPlayDate, FIRST_STEP, preview, useEntries, useText } from "../state/entries";
import { NEW } from "../state/shortcuts";
import { type HomeProps, useCampaign } from "./Home";

const EARLIER = 3;
const LINKED = 3;
const MET = 4;
const THEORIES = 3;

type Props = HomeProps & {
  onNote: () => void;
  onEntity: () => void;
  onPage: (page: "Entities" | "Search" | "Sessions") => void;
};

export default function StubHome({ campaign, settings, onNew, onOpen, onClosed, onNote, onEntity, onPage }: Props) {
  const { entries, ready, error } = useEntries();
  const { entities, types } = useEntities();
  const portraits = usePortraits().value;
  const { status, reveal, close } = useCampaign(campaign, onClosed);

  const alive = entries.filter((e) => !e.deleted);
  const [last] = alive;
  const [newest, ...earlier] = alive.filter((e) => e.type === "session").sort(byPlayDate);
  const text = useText(newest);
  const theories = alive.filter((e) => e.type === "theory" && (e.status ?? "open") === "open").slice(0, THEORIES);
  const bubble = (id: string, name: string, open: (write: boolean) => void) => {
    const key = entities.find((e) => e.entryId === id)?.typeKey;
    return (
      <Bubble key={id} name={name} row={id} kind={key} picture={portraits.find((p) => p.primary && p.entryId === id)?.id} onOpen={open}>
        {types.find((t) => t.key === key)?.name ?? "Entity"}
      </Bubble>
    );
  };
  const met = alive.filter((e) => e.isEntity).slice(0, MET);
  const names = linked(text, entities).slice(0, LINKED);
  const byId = new Map(alive.map((e) => [e.id, e]));

  return (
    <section className="stub-home" onKeyDown={arrows}>
      {(status || error) && (
        <p className="at-meta app-status" role="status">
          {status || error}
        </p>
      )}
      {ready && (
        <div className="stub-columns">
          <div className="stub-main">
            <section className="stub-sand stub-ticket" aria-labelledby="stub-last">
              <p className="stub-pill">{newest ? "Last Session" : "Start Here"}</p>
              <div className="stub-tear" />
              {newest ? (
                <>
                  <p className="stub-when">
                    <span>{newest.sessionNumber === null ? "Session" : `Session ${newest.sessionNumber}`}</span>
                    <span>
                      {newest.sessionDate ? playDay(newest.sessionDate) : "No date"}
                      {settings.reflections && <MoodFace mood={newest.mood} />}
                    </span>
                  </p>
                  <h2 id="stub-last">{newest.title}</h2>
                  <p className="stub-preview">{preview(text)}</p>
                </>
              ) : (
                <>
                  <Paige mood={error ? "worried" : last ? "idle" : "happy"} />
                  <h2 id="stub-last">No sessions yet</h2>
                  {!error && <p>{last ? "New Session starts one." : FIRST_STEP}</p>}
                </>
              )}
              <div className="stub-foot">
                {newest && (
                  <button type="button" className="at-btn" data-row={newest.id} onClick={() => onOpen(newest, true)}>
                    Keep Writing
                  </button>
                )}
                <button type="button" className="at-textlink" onClick={onNew}>
                  New Session
                </button>
                {names.length > 0 && (
                  <ul className="stub-bubbles" aria-label="In this session">
                    {names.map((e) =>
                      bubble(e.entryId, e.name, (write) => {
                        const entry = byId.get(e.entryId);
                        if (entry) onOpen(entry, write);
                      }),
                    )}
                  </ul>
                )}
              </div>
            </section>
            {last && last !== newest && (
              <button type="button" className="at-row stub-continue" data-row={last.id} onClick={(e) => onOpen(last, e.detail === 0)}>
                <span className="at-title">Continue: {last.title}</span>
              </button>
            )}
          </div>
          <section className="stub-card" aria-labelledby="stub-earlier">
            <h2 id="stub-earlier">Earlier Sessions</h2>
            <ul className="app-list" aria-labelledby="stub-earlier">
              {earlier.slice(0, EARLIER).map((e) => (
                <EntryRow key={e.id} entry={e} reflections={settings.reflections} onOpen={onOpen} />
              ))}
            </ul>
            {earlier.length === 0 && !error && <p className="app-status">No earlier sessions.</p>}
            <button type="button" className="at-textlink stub-more" onClick={() => onPage("Sessions")}>
              Calendar and Moods
            </button>
          </section>
          <div className="stub-met">
            <button type="button" className="stub-tile" onClick={() => onPage("Search")}>
              <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                <path d="M10.5 10.5 14 14M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 0 0 0-9z" />
              </svg>
              Search
            </button>
            <section className="stub-card" aria-labelledby="stub-met">
              <div className="stub-head">
                <h2 id="stub-met">Recently Met</h2>
                <button type="button" className="at-textlink" onClick={() => onPage("Entities")}>
                  See All
                </button>
              </div>
              <ul className="stub-bubbles" aria-labelledby="stub-met">
                {met.map((e) => bubble(e.id, e.title, (write) => onOpen(e, write)))}
              </ul>
              {met.length === 0 && !error && <p className="app-status">No entities yet.</p>}
            </section>
          </div>
          <section className="stub-card" aria-labelledby="stub-open">
            <h2 id="stub-open">Open Theories</h2>
            <ul className="stub-theories" aria-labelledby="stub-open">
              {theories.map((e) => (
                <li key={e.id}>
                  <button type="button" data-row={e.id} onClick={(click) => onOpen(e, click.detail === 0)}>
                    {e.title}
                  </button>
                </li>
              ))}
            </ul>
            {theories.length === 0 && !error && <p className="app-status">No open theories.</p>}
          </section>
        </div>
      )}
      <div className="stub-end">
        <span className="at-meta" title={campaign.path}>
          {campaign.path}
        </span>
        <div className="stub-bar">
          <button type="button" className="at-btn" title={NEW} onClick={onNote}>
            New Note
          </button>
          <button type="button" className="at-textlink" onClick={onEntity}>
            New Entity
          </button>
          <button type="button" className="at-textlink" onClick={reveal}>
            Open Folder
          </button>
        </div>
        <button type="button" className="at-textlink" onClick={close}>
          Close Campaign
        </button>
      </div>
    </section>
  );
}
