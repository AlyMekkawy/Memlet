import { useEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import Appearance from "../components/Appearance";
import EntryPage from "../components/EntryPage";
import EntryRow from "../components/EntryRow";
import { useEntities } from "../state/entities";
import { useEntries } from "../state/entries";

type Props = {
  id: string;
  settings: Settings;
  onSettings: (patch: SettingsPatch) => void;
  onOpenEntity: (id: string) => void;
  onOpenEntry: (entry: EntrySummary) => void;
  onLeave: () => void;
};

export default function Focus({ id, settings, onSettings, onOpenEntity, onOpenEntry, onLeave }: Props) {
  const { entries, error } = useEntries();
  const known = useEntities();
  const [listing, setListing] = useState(false);
  const [styling, setStyling] = useState(false);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || root.current?.querySelector(".cm-tooltip-autocomplete")) return;
      e.preventDefault();
      e.stopPropagation();
      if (listing) setListing(false);
      else onLeave();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });

  const wanted = query.trim().toLowerCase();
  const shown = entries.filter((e) => !e.deleted && e.title.toLowerCase().includes(wanted));

  function pick(target: string, open: () => void) {
    if (target === id) root.current?.querySelector<HTMLElement>(".cm-content")?.focus();
    else open();
  }

  return (
    <div className="app-focus" ref={root}>
      <div className="app-actions app-focus-bar">
        <button type="button" className="at-textlink" aria-expanded={listing} onClick={() => setListing(!listing)}>
          Entries
        </button>
        <button type="button" className="at-textlink" aria-expanded={styling} onClick={() => setStyling(!styling)}>
          Editor Appearance
        </button>
        <button
          type="button"
          className="at-iconbtn app-new"
          aria-label="Leave Focus Mode"
          title="Leave Focus Mode (Escape)"
          onClick={onLeave}
        >
          <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
            <path d="M3 3l10 10M13 3 3 13" />
          </svg>
        </button>
      </div>
      {styling && <Appearance editor={settings.editor} onChange={(editor) => onSettings({ editor })} />}
      <div className="app-focus-row">
        {listing && (
          <section className="app-focus-list" aria-label="Entries">
            <input
              type="search"
              className="at-field at-wide"
              aria-label="Filter by title"
              name="filter"
              placeholder="Filter by title…"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {error && (
              <p className="at-meta app-status" role="alert">
                {error}
              </p>
            )}
            <ul className="app-list">
              {shown.map((e) => (
                <EntryRow
                  key={e.id}
                  entry={e}
                  current={e.id === id}
                  reflections={settings.reflections}
                  onOpen={() => pick(e.id, () => onOpenEntry(e))}
                />
              ))}
            </ul>
            {shown.length === 0 && !error && <p className="at-meta app-status">No entries here.</p>}
          </section>
        )}
        <section className="app-focus-main" aria-label="Entry">
          <EntryPage
            key={id}
            id={id}
            settings={settings}
            onSettings={onSettings}
            known={known}
            layout="focus"
            onOpenEntity={(target) => pick(target, () => onOpenEntity(target))}
            onOpenEntry={onOpenEntry}
          />
        </section>
      </div>
    </div>
  );
}
