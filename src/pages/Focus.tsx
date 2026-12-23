import { type DragEvent, useLayoutEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import Appearance from "../components/Appearance";
import EntryPage from "../components/EntryPage";
import EntryRow from "../components/EntryRow";
import { Saving } from "../components/Status";
import { useEntities } from "../state/entities";
import { arrows, useEntries } from "../state/entries";
import type { Landing, Panes, Side } from "../state/places";

const SIDES: Side[] = ["left", "right"];

type Props = {
  id: string;
  panes: Panes;
  onPut: (id: string | null, side: Side) => void;
  settings: Settings;
  onSettings: (patch: SettingsPatch) => void;
  landing: Landing;
  fresh: boolean;
  onOpenEntity: (id: string, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onLeave: () => void;
};

export default function Focus({ id, panes, onPut, settings, onSettings, landing, fresh, onOpenEntity, onOpenEntry, onLeave }: Props) {
  const { entries, error } = useEntries();
  const known = useEntities();
  const [listing, setListing] = useState(false);
  const [styling, setStyling] = useState(false);
  const [query, setQuery] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Side | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const textOf = (part: ParentNode | null | undefined) => part?.querySelector<HTMLElement>(".cm-content");

  useLayoutEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || root.current?.querySelector(".cm-tooltip-autocomplete")) return;
      const from = e.target instanceof Element ? e.target : null;
      if (from?.closest("[data-escape]") || from?.closest(".at-editor")?.querySelector(".md-find")) return;
      e.preventDefault();
      e.stopPropagation();
      if (listing) {
        setListing(false);
        textOf(root.current?.querySelector(".app-focus-main"))?.focus();
      } else onLeave();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });

  const wanted = query.trim().toLowerCase();
  const shown = entries.filter((e) => !e.deleted && e.title.toLowerCase().includes(wanted));

  function pick(target: string, open: () => void) {
    const shown = [...(root.current?.querySelectorAll<HTMLElement>("[data-entry]") ?? [])];
    const there = shown.find((pane) => pane.dataset.entry === target);
    if (there) textOf(there)?.focus();
    else open();
  }

  function drag(e: DragEvent, target: string) {
    e.dataTransfer.setData("application/x-memlet-entry", target);
    e.dataTransfer.effectAllowed = "move";
    setTimeout(() => setDragging(target));
  }

  function drop(side: Side | null) {
    if (dragging && side) onPut(dragging, side);
    setDragging(null);
    setOver(null);
  }

  const columns: { key: string; side?: Side }[] = [{ key: id }];
  if (panes.left) columns.unshift({ key: panes.left, side: "left" });
  if (panes.right) columns.push({ key: panes.right, side: "right" });

  return (
    <div className="app-focus" ref={root} onDragEnd={() => drop(null)}>
      <div className="app-actions app-focus-bar">
        <button type="button" className="at-textlink" aria-expanded={listing} onClick={() => setListing(!listing)}>
          Entries
        </button>
        <button type="button" className="at-textlink" aria-expanded={styling} onClick={() => setStyling(!styling)}>
          Editor Appearance
        </button>
        <Saving />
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
          <section className="app-focus-list" aria-label="Entries" onKeyDown={arrows}>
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
                  onOpen={() => pick(e.id, () => onOpenEntry(e, true))}
                  onDragStart={(event) => drag(event, e.id)}
                >
                  {e.id !== id && (
                    <span className="app-focus-sides">
                      {SIDES.map((side) => (
                        <button
                          key={side}
                          type="button"
                          className="at-textlink"
                          aria-label={`Open ${e.title} on the ${side}`}
                          onClick={() => onPut(e.id, side)}
                        >
                          {side === "left" ? "Left" : "Right"}
                        </button>
                      ))}
                    </span>
                  )}
                </EntryRow>
              ))}
            </ul>
            {shown.length === 0 && !error && <p className="at-meta app-status">No entries here.</p>}
          </section>
        )}
        <div className="app-focus-panes">
          {columns.map(({ key, side }) => (
            <section
              key={key}
              data-entry={key}
              className={side ? "app-focus-pane" : "app-focus-main"}
              tabIndex={-1}
              aria-label={side ? (side === "left" ? "Left pane" : "Right pane") : "Entry"}
            >
              {side && (
                <div className="app-focus-head" draggable onDragStart={(e) => drag(e, key)}>
                  <button
                    type="button"
                    className="at-textlink"
                    onClick={() => onPut(key, side === "left" ? "right" : "left")}
                  >
                    {side === "left" ? "Move Right" : "Move Left"}
                  </button>
                  <button type="button" className="at-iconbtn" aria-label="Close Pane" onClick={() => onPut(null, side)}>
                    <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                      <path d="M3 3l10 10M13 3 3 13" />
                    </svg>
                  </button>
                </div>
              )}
              <EntryPage
                id={key}
                settings={settings}
                onSettings={onSettings}
                known={known}
                layout={side ? "stack" : "focus"}
                landing={side ? undefined : landing}
                fresh={!side && fresh}
                onOpenEntity={(target, write) => pick(target, () => onOpenEntity(target, write))}
                onOpenEntry={(entry, write) => pick(entry.id, () => onOpenEntry(entry, write))}
              />
            </section>
          ))}
          {dragging &&
            SIDES.map((side) => (
              <div
                key={side}
                className={`app-drop app-drop-${side}`}
                data-over={side === over || undefined}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(side);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  drop(side);
                }}
              >
                {side === "left" ? "Open on the left" : "Open on the right"}
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
