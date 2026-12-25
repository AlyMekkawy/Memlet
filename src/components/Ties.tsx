import { useEffect, useEffectEvent } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Entities } from "../state/entities";
import { countOf, quotes, type Tie, useTies } from "../state/ties";
import { details, kindOf } from "./EntryRow";
import Marked from "./Marked";
import Strings from "./Strings";

const typeOf = (known: Entities, { typeKey }: EntitySummary) => known.types.find((t) => t.key === typeKey)?.name ?? typeKey;

type WhyProps = {
  self: EntitySummary;
  tie: Tie;
  known: Entities;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onBack: () => void;
};

export function Why({ self, tie, known, onOpenEntry, onBack }: WhyProps) {
  const other = tie.entity;
  const leave = useEffectEvent(onBack);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) leave();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  return (
    <div className="threads-why">
      <div className="threads-head">
        <h2 className="app-page-title">Entities</h2>
        <button type="button" className="at-textlink" autoFocus onClick={onBack}>
          Back to All
        </button>
      </div>
      <div className="threads-pair">
        <Strings />
        <div className="at-card">
          <i className="threads-pin" data-pin={self.entryId} aria-hidden="true" />
          <span className="at-title">{self.name}</span>
          <span className="at-meta">{typeOf(known, self)}</span>
        </div>
        <span className="threads-tag">{countOf(tie)}</span>
        <div className="at-card">
          <i className="threads-pin" data-tie={self.entryId} aria-hidden="true" />
          <span className="at-title">{other.name}</span>
          <span className="at-meta">{typeOf(known, other)}</span>
        </div>
      </div>
      <section className="threads-sheet" aria-labelledby="threads-why">
        <h2 id="threads-why">
          Why {self.name} and {other.name} are tied
        </h2>
        {tie.pages.map(({ entry, text }) => (
          <article key={entry.id}>
            <h3>{entry.title}</h3>
            <p className="at-meta">
              {kindOf(entry)} · {details(entry)}
            </p>
            {quotes(text, [self, other], known.entities).map((said, n) => (
              <p key={n}>
                <Marked pieces={said} />
              </p>
            ))}
            <button type="button" className="at-textlink" aria-label={`Open Entry ${entry.title}`} onClick={(e) => onOpenEntry(entry, e.detail === 0)}>
              Open Entry
            </button>
          </article>
        ))}
      </section>
    </div>
  );
}

type TiedProps = { id: string; known: Entities; onOpen: (id: string, write: boolean) => void };

export function TiedTo({ id, known, onOpen }: TiedProps) {
  const { ties, error } = useTies(known.entities.find((e) => e.entryId === id), known.entities);
  return (
    <section>
      <h2 className="at-sechead" id="threads-tied">
        Tied to
      </h2>
      <ul className="threads-tied" aria-labelledby="threads-tied">
        {ties.map((tie) => (
          <li key={tie.entity.id}>
            <button type="button" className="at-card" onClick={(e) => onOpen(tie.entity.entryId, e.detail === 0)}>
              <span className="at-title">{tie.entity.name}</span>
              <span className="at-meta">
                {typeOf(known, tie.entity)} · {countOf(tie)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {ties.length === 0 && !error && <p className="at-meta app-status">Nothing yet. Link this and another name in one entry to tie them.</p>}
      {error && (
        <p className="at-meta app-status" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
