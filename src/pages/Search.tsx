import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Piece } from "../api/bindings/Piece";
import type { SearchHit } from "../api/bindings/SearchHit";
import type { PageKind } from "../api/bindings/PageKind";
import { messageOf } from "../api/campaign";
import { onEntryChanged } from "../api/entries";
import { searchEntries } from "../api/search";
import { details } from "../components/EntryRow";
import Paige from "../components/Paige";
import { useReloading } from "../state/entries";
import type { Search as Asked } from "../state/places";

const DELAY = 150;
const NONE: SearchHit[] = [];
const KINDS: [PageKind, string, string][] = [
  ["session", "Sessions", "Session"],
  ["theory", "Theories", "Theory"],
  ["note", "Notes", "Note"],
  ["entity", "Entities", "Entity"],
];
const nameOf = ({ isEntity, type }: EntrySummary) => KINDS.find(([kind]) => kind === (isEntity ? "entity" : type))?.[2];

type Props = {
  search: Asked;
  onSearch: (search: Asked) => void;
  onOpen: (entry: EntrySummary, write: boolean, words: string) => void;
};

export default function Search({ search, onSearch, onOpen }: Props) {
  const [asked, setAsked] = useState(search);
  const [refused, setRefused] = useState("");
  const list = useRef<HTMLDivElement>(null);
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

  function press(e: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const from = e.target as HTMLElement;
    if (!step || from.tagName === "SELECT") return;
    e.preventDefault();
    const stops = [...(list.current?.querySelectorAll<HTMLElement>("input, .at-row") ?? [])];
    stops[stops.indexOf(from) + step]?.focus();
  }

  return (
    <section ref={list} onKeyDown={press}>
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
      {hits.length > 0 && (
        <ul className="app-list" aria-label="Results">
          {hits.map(({ entry, title, excerpt }) => (
            <li key={entry.id}>
              <button type="button" className="at-row" data-row={entry.id} onClick={(e) => onOpen(entry, e.detail === 0, search.words)}>
                <span className="at-title">
                  <Marked pieces={title} />
                </span>
                <span className="at-sub">
                  {nameOf(entry)} · {details(entry)}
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
      {!waiting && !problem && value !== NONE && hits.length === 0 && (
        <>
          <Paige />
          <p className="at-meta app-status" role="status">
            Nothing found.
          </p>
        </>
      )}
    </section>
  );
}

const Marked = ({ pieces }: { pieces: Piece[] }) =>
  pieces.map(({ text, hit }, n) =>
    hit ? (
      <mark key={n} className="at-mark">
        {text}
      </mark>
    ) : (
      text
    ),
  );
