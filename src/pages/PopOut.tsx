import { useEffect, useLayoutEffect, useState } from "react";
import type { Settings } from "../api/bindings/Settings";
import { getSettings, messageOf, onSettingsChanged, updateSettings } from "../api/campaign";
import { closeWindow, keepOnTop, nameWindow, showEntry, showPage } from "../api/entries";
import Action, { Ink } from "../components/Action";
import EntryPage from "../components/EntryPage";
import { Saving } from "../components/Status";
import { onCloseFailed, onRenameRefused } from "../state/autosave";
import { useEntities } from "../state/entities";
import { useEntries } from "../state/entries";
import { PAGES } from "../state/places";
import { DEFAULT_SETTINGS, isInk, useTheme, useZoom } from "../state/settings";
import { comboOf, NEW, shortcutsOf } from "../state/shortcuts";

export default function PopOut({ id }: { id: string }) {
  const known = useEntities();
  const { entries } = useEntries();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [notice, setNotice] = useState("");
  const [stuck, setStuck] = useState(false);
  const [pinned, setPinned] = useState(true);
  const title = entries.find((e) => e.id === id)?.title;

  const run = (action: Promise<unknown>) => void action.catch((e) => setNotice(messageOf(e)));

  useZoom(settings, (patch) => {
    setSettings((now) => now && { ...now, ...patch });
    run(updateSettings(patch));
  });
  useTheme(settings);
  useLayoutEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!settings || (e.target instanceof Element && e.target.closest("[data-keys]"))) return;
      const combo = comboOf(e);
      const shortcuts = shortcutsOf(settings.shortcuts);
      const page = combo === NEW ? NEW : PAGES.find((name) => combo && shortcuts[name] === combo);
      if (!page) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) run(showPage(page));
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });
  useEffect(() => onSettingsChanged(setSettings), []);
  useEffect(() => onCloseFailed(setStuck), []);
  useEffect(() => onRenameRefused(setNotice), []);
  useEffect(() => {
    getSettings().then(setSettings, (e) => {
      setNotice(messageOf(e));
      setSettings((now) => now ?? DEFAULT_SETTINGS);
    });
  }, []);
  useEffect(() => {
    if (title) run(nameWindow(title));
  }, [title]);

  return (
    <Ink value={isInk(settings)}>
      <main className="at-page app-popout">
        <div className="app-actions app-focus-bar">
          <Saving />
          {notice && (
            <span className="at-meta app-status" role="alert">
              {notice}
            </span>
          )}
          {stuck && (
            <Action icon="close" worded onClick={() => run(closeWindow())}>
              Close Without Saving
            </Action>
          )}
          <button
            type="button"
            className="at-iconbtn at-pin app-new"
            aria-label="Keep on Top"
            title="Keep on Top"
            aria-pressed={pinned}
            onClick={() => run(keepOnTop(!pinned).then(() => setPinned(!pinned)))}
          >
            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
              <path d="M6 2h4l-.5 5L12 9.5H4L6.5 7zM8 9.5V14" />
            </svg>
          </button>
        </div>
        {settings && (
          <EntryPage
            id={id}
            settings={settings}
            known={known}
            layout="stack"
            onOpenEntity={(target) => run(showEntry(target))}
            onOpenEntry={(entry) => run(showEntry(entry.id))}
          />
        )}
      </main>
    </Ink>
  );
}
