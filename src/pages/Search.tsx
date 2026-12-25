import { useCallback, useEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { SearchHit } from "../api/bindings/SearchHit";
import type { PageKind } from "../api/bindings/PageKind";
import { messageOf } from "../api/campaign";
import { onEntryChanged } from "../api/entries";
import { searchEntries } from "../api/search";
import { details, kindOf } from "../components/EntryRow";
import Marked from "../components/Marked";
import Paige from "../components/Paige";
import { useEntities } from "../state/entities";
import { arrows, useReloading } from "../state/entries";
import type { Search as Asked } from "../state/places";

const DELAY = 150;
const MOST = 50;
const NONE: SearchHit[] = [];
const KINDS: [PageKind, string][] = [
  ["session", "Sessions"],
  ["theory", "Theories"],
  ["note", "Notes"],
  ["entity", "Entities"],
];

type Props = {
  search: Asked;
  onSearch: (search: Asked) => void;
  onOpen: (entry: EntrySummary, write: boolean, words: string) => void;
  onOpenCard?: (entryId: string, write: boolean) => void;
};

function Cards({ words, onOpen }: { words: string; onOpen: (entryId: string, write: boolean) => void }) {
  const { entities, types } = useEntities();
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean);
  const found = entities
    .filter((e) => !e.deleted && wanted.length > 0 && wanted.every((word) => e.name.toLowerCase().includes(word)))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    found.length > 0 && (
      <aside className="threads-found" aria-label="Cards" onKeyDown={arrows}>
        <h2 className="at-sechead" id="threads-found">
          Cards that match
        </h2>
        <ul className="threads-tied" aria-labelledby="threads-found">
          {found.map((e) => (
            <li key={e.id}>
              <button type="button" className="at-card" data-row={e.entryId} onClick={(click) => onOpen(e.entryId, click.detail === 0)}>
                <span className="at-title">{e.name}</span>
                <span className="at-meta">{types.find((t) => t.key === e.typeKey)?.name ?? e.typeKey}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
    )
  );
}

export default function Search({ search, onSearch, onOpen, onOpenCard }: Props) {
  const [asked, setAsked] = useState(search);
  const [refused, setRefused] = useState("");
  const latest = useRef(search);
  latest.current = search;

  useEffect(() => {
    const timer = setTimeout(() => setAsked(search), DELAY);
    return () => clearTimeout(timer);
  }, [search]);

  const read = useCallback(async () => (asked.words.trim() ? searchEntries(asked.words, asked.kind) : NONE), [asked]);
  const { value, error } = useReloading(read, NONE, onEntryChanged);
  const waiting = search.words.trim() === "";
  const problem = waiting ? "" : refused || error;
  const hits = waiting || problem ? NONE : value;

  const nothing = !waiting && !problem && value !== NONE && hits.length === 0;
  const said =
    hits.length === MOST
      ? `Only the first ${MOST} results are shown. Another word narrows them down.`
      : hits.length > 0
        ? `${hits.length} ${hits.length === 1 ? "result" : "results"}.`
        : nothing && "Nothing found.";

  function change(next: Asked) {
    setRefused("");
    onSearch(next);
  }

  async function openBest() {
    if (waiting) return;
    try {
      const best = (await searchEntries(search.words, search.kind))[0];
      if (best && latest.current === search) onOpen(best.entry, true, search.words);
    } catch (e) {
      setRefused(messageOf(e));
    }
  }

  const page = (
    <section onKeyDown={arrows}>
      <h2 className="app-page-title">Search</h2>
      <div className="at-orn">
        <i />
      </div>
      <div className="app-actions">
        <input
          type="search"
          className="at-field at-grow"
          aria-label="Search every entry"
          name="search"
          autoComplete="off"
          placeholder="Search titles, text, entities and reflections…"
          autoFocus
          value={search.words}
          onChange={(e) => change({ ...search, words: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void openBest();
          }}
        />
        <select
          className="at-select"
          aria-label="Type"
          value={search.kind ?? ""}
          onChange={(e) => change({ ...search, kind: KINDS.find(([kind]) => kind === e.currentTarget.value)?.[0] ?? null })}
        >
          <option value="">All Types</option>
          {KINDS.map(([kind, name]) => (
            <option key={kind} value={kind}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {problem && (
        <p className="at-meta app-status" role="alert">
          {problem}
        </p>
      )}
      {nothing && <Paige />}
      <p className="at-meta app-status" role="status">
        {said}
      </p>
      {hits.length > 0 && (
        <ul className="app-list" aria-label="Results">
          {hits.map(({ entry, title, excerpt }) => (
            <li key={entry.id}>
              <button type="button" className="at-row" data-row={entry.id} onClick={(e) => onOpen(entry, e.detail === 0, search.words)}>
                <span className="at-title">
                  <Marked pieces={title} />
                </span>
                <span className="at-sub">
                  {kindOf(entry)} · {details(entry)}
                </span>
                <span className="at-excerpt">
                  <Marked pieces={excerpt} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {waiting && (
        <>
          <Paige mood="searching" />
          <p className="at-meta app-status">Type the start of any word. With several words, all of them must match.</p>
        </>
      )}
      {problem && <Paige mood="worried" />}
    </section>
  );
  if (!onOpenCard) return page;
  return (
    <div className="threads-search">
      {page}
      <Cards words={search.words} onOpen={onOpenCard} />
    </div>
  );
}
