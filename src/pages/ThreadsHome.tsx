import { createPortal } from "react-dom";
import EntryRow from "../components/EntryRow";
import Paige from "../components/Paige";
import Strings from "../components/Strings";
import { linked } from "../editor/references";
import { useEntities } from "../state/entities";
import { arrows, byPlayDate, FIRST_STEP, preview, useEntries, useText } from "../state/entries";
import { type HomeProps, useCampaign } from "./Home";

const UNSETTLED = ["open", "uncertain"];
const COUNTS = ["One thing", "Two things", "Three things"];
const NAMES = 6;
const SESSIONS = 6;

export default function ThreadsHome({ campaign, settings, onNew, onOpen, onClosed, bar }: HomeProps & { bar: HTMLElement | null }) {
  const { entries, ready, error } = useEntries();
  const { entities, types } = useEntities();
  const { status, reveal, close } = useCampaign(campaign, onClosed);

  const alive = entries.filter((e) => !e.deleted);
  const [last] = alive;
  const sessions = alive.filter((e) => e.type === "session").sort(byPlayDate).slice(0, SESSIONS);
  const [newest] = sessions;
  const theories = alive.filter((e) => e.type === "theory" && UNSETTLED.includes(e.status ?? "open")).slice(0, COUNTS.length);
  const texts = [useText(theories[0]), useText(theories[1]), useText(theories[2])];
  const [quote] = preview(useText(newest)).split("\n");

  const links = theories.map((_, n) => linked(texts[n], entities));
  const lines = links.map((found, n) => preview(found.reduce((text, { key, name }) => text.split(`[[${key}]]`).join(name), texts[n])));
  const middle = (name: (typeof entities)[number]) => {
    const at = links.flatMap((found, n) => (found.includes(name) ? [n] : []));
    return at.reduce((sum, n) => sum + n, 0) / at.length;
  };
  const ranked = links.flatMap((found) => found.map((name, rank) => ({ name, rank }))).sort((a, b) => a.rank - b.rank);
  const names = [...new Set(ranked.map(({ name }) => name))].slice(0, NAMES).sort((a, b) => middle(a) - middle(b));
  const byId = new Map(alive.map((e) => [e.id, e]));

  return (
    <section className="threads-home" onKeyDown={arrows}>
      {(status || error) && (
        <p className="at-meta app-status" role="status">
          {status || error}
        </p>
      )}
      {theories.length > 0 && (
        <>
          <h2 className="app-page-title">{COUNTS[theories.length - 1]} you have not figured out</h2>
          <div className="threads-web">
            <Strings />
            <ul className="threads-theories" aria-label="Open theories">
              {theories.map((e, n) => (
                <li key={e.id}>
                  <button type="button" className="at-card" data-row={e.id} onClick={(click) => onOpen(e, click.detail === 0)}>
                    <span className="at-title">{e.title}</span>
                    {lines[n] && <span className="at-sub">{lines[n]}</span>}
                    {e.status === "uncertain" && <span className="at-meta">You marked this uncertain.</span>}
                    <span className="threads-ends" aria-hidden="true">
                      {names
                        .filter((name) => links[n].includes(name))
                        .map((name) => (
                          <i key={name.id} data-tie={name.entryId} />
                        ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {names.length > 0 && (
              <ul className="threads-names" aria-label="Names in these theories">
                {names.map((name) => (
                  <li key={name.id}>
                    <button
                      type="button"
                      className="at-card"
                      data-row={name.entryId}
                      onClick={(click) => {
                        const entry = byId.get(name.entryId);
                        if (entry) onOpen(entry, click.detail === 0);
                      }}
                    >
                      <i className="threads-pin" data-pin={name.entryId} aria-hidden="true" />
                      <span className="at-title">{name.name}</span>
                      <span className="at-meta">{types.find((t) => t.key === name.typeKey)?.name ?? name.typeKey}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {ready && theories.length === 0 && (
        <>
          <h2 className="app-page-title">{last ? "Nothing left to figure out" : campaign.name}</h2>
          <Paige mood={error ? "worried" : last ? "idle" : "happy"} />
          {!error && <p className="at-meta app-status">{last ? "A theory marked open or uncertain is pinned here." : FIRST_STEP}</p>}
        </>
      )}
      {last && (
        <div className="threads-past">
          {last !== newest && (
            <section>
              <h3 className="at-sechead" id="threads-continue">
                Continue
              </h3>
              <ul className="app-list" aria-labelledby="threads-continue">
                <EntryRow entry={last} reflections={settings.reflections} onOpen={onOpen} />
              </ul>
            </section>
          )}
          {newest && (
            <section>
              <h3 className="at-sechead" id="threads-sessions">
                Sessions
              </h3>
              <ul className="app-list" aria-labelledby="threads-sessions">
                {sessions.map((e) => (
                  <EntryRow key={e.id} entry={e} reflections={settings.reflections} onOpen={onOpen} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <div className="app-actions app-foot">
        <span className="at-meta">{campaign.path}</span>
        <button type="button" className="at-textlink" onClick={reveal}>
          Open Campaign Folder
        </button>
        <button type="button" className="at-textlink" onClick={close}>
          Close Campaign
        </button>
      </div>
      {bar &&
        ready &&
        createPortal(
          newest ? (
            <>
              <p className="threads-last">
                Last time{newest.sessionNumber !== null && `, session ${newest.sessionNumber}`}: “{quote || newest.title}”
              </p>
              <button type="button" className="at-textlink" onClick={onNew}>
                New Session
              </button>
              <button type="button" className="at-btn" onClick={() => onOpen(newest, true)}>
                Keep Writing
              </button>
            </>
          ) : (
            <button type="button" className="at-btn" onClick={onNew}>
              New Session
            </button>
          ),
          bar,
        )}
    </section>
  );
}
