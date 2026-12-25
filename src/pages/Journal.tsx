import { use, useEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { EntryType } from "../api/bindings/EntryType";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import Action, { Ink } from "../components/Action";
import Drip from "../components/Drip";
import EntryPage from "../components/EntryPage";
import EntryRow from "../components/EntryRow";
import Paige from "../components/Paige";
import StubPage from "../components/StubPage";
import { useEntities } from "../state/entities";
import { arrows, byPlayDate, FIRST_STEP, useEntries } from "../state/entries";
import { type Keeping, type Landing, useKeep } from "../state/places";
import { isStub, isThreads } from "../state/settings";

const GROUPS: [EntryType, string][] = [
  ["session", "Sessions"],
  ["theory", "Theories"],
  ["note", "Notes"],
];

const LATEST = 5;
const STRIP = 12;

type Props = Keeping & {
  entryId: string | null;
  fresh: boolean;
  settings: Settings;
  onSettings: (patch: SettingsPatch) => void;
  landing: Landing;
  onShow: (id: string) => void;
  onOpenEntity: (id: string, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onFocusMode: () => void;
  onNew: () => void;
};

export default function Journal({ kept, keep, entryId, fresh, settings, onSettings, landing, onShow, onOpenEntity, onOpenEntry, onFocusMode, onNew }: Props) {
  const { entries, ready, error } = useEntries();
  const known = useEntities();
  const [query, setQuery] = useState(kept.query ?? "");
  const [type, setType] = useState(kept.type ?? "");
  const [deleted, setDeleted] = useState(kept.deleted ?? false);
  const [all, setAll] = useState(kept.all ?? false);
  const [listed, setListed] = useState(kept.listed ?? false);
  const [undecided, setUndecided] = useState(kept.undecided ?? false);
  const strip = useRef<HTMLUListElement>(null);
  const ink = use(Ink);
  useKeep(keep, { query, type, deleted, all, listed, undecided });

  const last = entryId ? undefined : entries.find((e) => !e.isEntity && !e.deleted)?.id;
  useEffect(() => {
    if (last) onShow(last);
  }, [last]);
  useEffect(() => {
    strip.current?.querySelector("[aria-current]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [entryId, ready, ink]);

  const onlyOpen = ink && type === "theory" && undecided;
  const wanted = query.trim().toLowerCase();
  const shown = entries.filter(
    (e) =>
      !e.isEntity &&
      (deleted || !e.deleted) &&
      (type === "" || e.type === type) &&
      (!onlyOpen || (e.status ?? "open") === "open") &&
      e.title.toLowerCase().includes(wanted),
  );
  const collapsed = settings.collapsedGroups;
  const toggle = (group: string) =>
    onSettings({
      collapsedGroups: collapsed.includes(group) ? collapsed.filter((g) => g !== group) : [...collapsed, group],
    });

  const list = (
    <section className="app-leaf at-leaf-left" aria-label="Entries" data-scroll="list" onKeyDown={arrows}>
      <h2 className="app-page-title app-list-title">Journal</h2>
      <div className="at-orn">
        <i />
      </div>
      <div className="app-actions app-filter">
        <input
          type="search"
          className="at-field at-grow"
          aria-label="Filter by title"
          name="filter"
          placeholder="Filter by title…"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        <select
          className="at-select"
          aria-label="Filter by type"
          value={type}
          onChange={(e) => setType(e.currentTarget.value)}
        >
          <option value="">All Types</option>
          {GROUPS.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </div>
      {ink && type === "theory" && (
        <label className="at-check-label">
          <input
            type="checkbox"
            className="at-check"
            checked={undecided}
            onChange={(e) => setUndecided(e.currentTarget.checked)}
          />
          Only open theories
        </label>
      )}
      {error && (
        <p className="at-meta app-status" role="alert">
          {error}
        </p>
      )}
      {GROUPS.map(([key, name]) => {
        const group = shown.filter((e) => e.type === key);
        if (group.length === 0) return null;
        const open = !collapsed.includes(key);
        const sessions = key === "session";
        if (sessions) group.sort(byPlayDate);
        const short = sessions && !all && !wanted && !type;
        const rows = group.filter((e, n) => !short || n < LATEST || e.id === entryId);
        return (
          <section key={key}>
            <button type="button" className="at-sechead" aria-expanded={open} onClick={() => toggle(key)}>
              <span className={open ? "md-fold" : "md-fold md-folded"} aria-hidden="true">
                <svg viewBox="0 0 16 16">
                  <path d="m4 6 4 4 4-4" />
                </svg>
              </span>
              {name} <span className="at-count">{group.length}</span>
            </button>
            {open && (
              <ul className="app-list">
                {rows.map((e) => (
                  <EntryRow
                    key={e.id}
                    entry={e}
                    current={e.id === entryId}
                    reflections={settings.reflections}
                    onOpen={onOpenEntry}
                  />
                ))}
              </ul>
            )}
            {open && rows.length < group.length && (
              <Action icon="list" className="at-more" onClick={() => setAll(true)}>
                All Sessions
              </Action>
            )}
          </section>
        );
      })}
      {shown.length === 0 && !error && <p className="at-meta app-status">No entries here.</p>}
      <label className="at-check-label app-last">
        <input
          type="checkbox"
          className="at-check"
          checked={deleted}
          onChange={(e) => setDeleted(e.currentTarget.checked)}
        />
        Include deleted entries
      </label>
    </section>
  );
  const note = entryId ? (
    <EntryPage
      key={entryId}
      id={entryId}
      settings={settings}
      known={known}
      layout="page"
      landing={landing}
      fresh={fresh}
      onFocusMode={onFocusMode}
      onOpenEntity={onOpenEntity}
      onOpenEntry={onOpenEntry}
      onNew={onNew}
    />
  ) : (
    ready &&
    !last && (
      <>
        <Paige mood={error ? "worried" : "idle"} />
        {!error && <p className="at-meta app-status">{FIRST_STEP}</p>}
      </>
    )
  );
  if (isStub(settings)) {
    return (
      <>
        {list}
        {entryId ? note : <StubPage onNew={onNew}>{note}</StubPage>}
      </>
    );
  }
  if (entryId && isThreads(settings)) {
    return (
      <>
        {list}
        {note}
      </>
    );
  }
  const page = (
    <section className="app-leaf at-leaf-right" aria-label="Entry" data-scroll="page" tabIndex={-1}>
      {note}
    </section>
  );
  if (!ink) {
    return (
      <>
        {list}
        {page}
      </>
    );
  }
  const recent = entries.filter((e) => !e.isEntity && !e.deleted).slice(0, STRIP);
  const open = entries.find((e) => e.id === entryId);
  return (
    <>
      <div className="ink-top">
        <ul
          className="ink-strip"
          aria-label="Recent entries"
          ref={strip}
          data-scroll={listed ? undefined : "list"}
          onKeyDown={arrows}
        >
          {(open && !recent.includes(open) ? [open, ...recent] : recent).map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              typed
              current={e.id === entryId}
              reflections={settings.reflections}
              onOpen={onOpenEntry}
            />
          ))}
        </ul>
        <Action icon="list" aria-expanded={listed} onClick={() => setListed(!listed)}>
          All Entries
        </Action>
      </div>
      <Drip path="journal" />
      {listed && list}
      {page}
    </>
  );
}
