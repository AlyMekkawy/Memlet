import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CampaignInfo } from "./api/bindings/CampaignInfo";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Settings } from "./api/bindings/Settings";
import type { SettingsPatch } from "./api/bindings/SettingsPatch";
import { getSettings, messageOf, onSettingsChanged, updateSettings } from "./api/campaign";
import { closePopouts, closeWindow, onReconcileFinished, onShowEntry } from "./api/entries";
import Entities from "./pages/Entities";
import Focus from "./pages/Focus";
import Home from "./pages/Home";
import Import from "./pages/Import";
import Journal from "./pages/Journal";
import Recovery from "./pages/Recovery";
import SearchPage from "./pages/Search";
import Sessions from "./pages/Sessions";
import SettingsPage from "./pages/Settings";
import Welcome from "./pages/Welcome";
import { flushAll, onCloseFailed, onRenameRefused } from "./state/autosave";
import { ALONE, back, cursors, NO_WORDS, open, PAGES, type Place, put, START, TABS, TOOLS, visit } from "./state/places";
import { DEFAULT_SETTINGS } from "./state/settings";
import { comboOf, NEW, shortcutsOf } from "./state/shortcuts";

const MapPage = lazy(() => import("./pages/Map"));

export default function App() {
  const [campaign, setCampaign] = useState<CampaignInfo | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [trail, setTrail] = useState(START);
  const [notice, setNotice] = useState("");
  const [fileNotice, setFileNotice] = useState("");
  const [stuck, setStuck] = useState(false);
  const [warned, setWarned] = useState(false);
  const [asked, setAsked] = useState(0);
  const [landing, setLanding] = useState({ write: false });
  const main = useRef<HTMLElement>(null);

  const place = trail.now;
  const ready = campaign !== null && settings !== null;
  const shortcuts = shortcutsOf(settings?.shortcuts ?? {});

  useEffect(() => onReconcileFinished((result) => setFileNotice(result.error?.message ?? "")), []);
  useEffect(() => onSettingsChanged((next) => setSettings((now) => now && next)), []);
  useEffect(() => onShowEntry((entry) => openSummary(entry)), []);
  useEffect(
    () =>
      onCloseFailed((failed, reason) => {
        setStuck(failed);
        setWarned(false);
        if (reason) setNotice(reason);
      }),
    [],
  );
  useEffect(() => onRenameRefused(setNotice), []);
  useEffect(() => {
    if (!campaign || ![document.body, main.current].includes(document.activeElement as HTMLElement)) return;
    const entry = open(place) && main.current?.querySelector<HTMLElement>(".app-focus-main, .at-leaf-right");
    (entry || main.current)?.focus({ preventScroll: true });
  }, [landing]);
  useLayoutEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!ready || (e.target instanceof Element && e.target.closest("[data-keys]"))) return;
      const combo = comboOf(e);
      const page = PAGES.find((name) => combo && shortcuts[name] === combo);
      const goBack = e.key === "ArrowLeft" && e.altKey && !e.ctrlKey && !e.shiftKey;
      if (!page && !goBack && combo !== NEW) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (goBack) void move(back);
      else if (page) openPage(page);
      else startNew();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });

  async function opened(info: CampaignInfo) {
    let problem = "";
    const read = await getSettings().catch((e) => {
      problem = messageOf(e);
      return DEFAULT_SETTINGS;
    });
    setSettings(read);
    setTrail(START);
    setLanding({ write: false });
    cursors.clear();
    setNotice(problem);
    setCampaign(info);
  }

  async function closeAnyway() {
    try {
      if (!warned) await closePopouts();
      await closeWindow();
    } catch (e) {
      setWarned(true);
      setNotice(`${messageOf(e)} Press Close Without Saving again to close everything and lose that text.`);
    }
  }

  async function move(step: (trail: typeof START) => typeof START, write = false) {
    try {
      await flushAll();
    } catch {
      return;
    }
    setTrail(step);
    setLanding({ write });
  }

  const go = (next: Partial<Place>, write?: boolean) =>
    move((now) => visit(now, { ...now.now, creating: false, ...next }), write);

  function change(patch: SettingsPatch) {
    setSettings((now) => now && { ...now, ...patch });
    updateSettings(patch).catch((e) => {
      setNotice(messageOf(e));
      getSettings().then(setSettings, () => undefined);
    });
  }

  const openEntry = (entryId: string | null, write?: boolean) => void go({ page: "Journal", entryId }, write);
  const openEntity = (entityId: string | null, write?: boolean) => void go({ page: "Entities", entityId }, write);
  const openSummary = (entry: EntrySummary, write?: boolean) =>
    entry.isEntity ? openEntity(entry.id, write) : openEntry(entry.id, write);
  const startNew = () => void go({ page: making, creating: true });
  const openPage = (page: Place["page"]) => {
    if (page === "Search") setAsked(asked + 1);
    void go({
      page,
      focus: null,
      ...(page === "Entities" && place.page === page && { entityId: null }),
      ...(place.page !== "Search" && { search: NO_WORDS }),
    });
  };
  const focusMode = () => void go({ focus: ALONE }, true);
  const focused = ready && place.focus ? open(place) : null;
  const message = [fileNotice, notice].filter(Boolean).join(" ");
  const making = place.page === "Entities" ? "Entities" : "Journal";
  const spread = !focused && !["Home", "Map", "Search", ...TOOLS].includes(place.page) && (place.page !== "Entities" || (place.entityId !== null && !place.creating));

  return (
    <div className="app">
      {(!focused || message || stuck) && (<header className="at-cover">
        {ready && !focused && (
          <button
            type="button"
            className="at-iconbtn"
            aria-label="Back"
            title="Back (Alt+Left)"
            disabled={trail.past.length === 0}
            onClick={() => void move(back)}
          >
            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
              <path d="M10 3 5 8l5 5" />
            </svg>
          </button>
        )}
        <h1 className="app-title">Memlet</h1>
        {ready && (
          <span className="app-campaign">
            {campaign.name} · {place.page}
          </span>
        )}
        {message && (
          <>
            <span className="app-campaign app-status" role="alert">
              {message}
            </span>
            <button
              type="button"
              className="at-iconbtn"
              aria-label="Dismiss"
              onClick={() => {
                setNotice("");
                setFileNotice("");
                setStuck(false);
              }}
            >
              <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                <path d="M3 3l10 10M13 3 3 13" />
              </svg>
            </button>
          </>
        )}
        {stuck && (
          <button
            type="button"
            className="at-btn"
            onClick={() => void closeAnyway()}
          >
            Close Without Saving
          </button>
        )}
        {ready && !focused && place.page !== "Search" && (
          <button
            type="button"
            className="at-field app-search"
            aria-label="Search"
            title={shortcuts.Search ?? undefined}
            onClick={() => openPage("Search")}
          >
            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
              <path d="M10.5 10.5 14 14M7 2.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 0 0 0-9z" />
            </svg>
            Search…
            {shortcuts.Search && <span className="app-campaign">{shortcuts.Search}</span>}
          </button>
        )}
        {ready && !focused && (
          <button type="button" className="at-btn app-new" title={NEW} onClick={startNew}>
            {making === "Entities" ? "New Entity" : "New Entry"}
          </button>
        )}
      </header>)}
      <div className={focused ? "app-book app-focused" : "app-book"}>
        <main ref={main} tabIndex={-1} className={ready && spread ? "at-page app-page app-spread" : "at-page app-page"}>
          {!ready ? (
            <Welcome onOpened={opened} />
          ) : focused ? (
            <Focus
              id={focused}
              panes={place.focus ?? ALONE}
              onPut={(id, side) => void move((now) => visit(now, put(now.now, id, side)))}
              settings={settings}
              onSettings={change}
              onOpenEntity={openEntity}
              onOpenEntry={openSummary}
              onLeave={() => void go({ focus: null }, true)}
              landing={landing}
            />
          ) : place.page === "Home" ? (
            <Home campaign={campaign} settings={settings} onOpen={openSummary} onClosed={() => setCampaign(null)} />
          ) : place.page === "Journal" ? (
            <Journal
              entryId={place.entryId}
              creating={place.creating}
              settings={settings}
              onSettings={change}
              landing={landing}
              onOpen={openEntry}
              onOpenEntity={openEntity}
              onOpenEntry={openSummary}
              onFocusMode={focusMode}
            />
          ) : place.page === "Entities" ? (
            <Entities
              entryId={place.entityId}
              creating={place.creating}
              settings={settings}
              onSettings={change}
              landing={landing}
              onOpen={openEntity}
              onOpenEntry={openSummary}
              onFocusMode={focusMode}
            />
          ) : place.page === "Map" ? (
            <Suspense fallback={null}>
              <MapPage mapId={place.mapId} onShow={(mapId) => void go({ page: "Map", mapId })} onOpenEntity={openEntity} />
            </Suspense>
          ) : place.page === "Search" ? (
            <SearchPage
              key={asked}
              search={place.search}
              onSearch={(search) => setTrail((now) => ({ ...now, now: { ...now.now, search } }))}
              onOpen={openSummary}
            />
          ) : place.page === "Import" ? (
            <Import />
          ) : place.page === "Recovery" ? (
            <Recovery onOpen={openSummary} />
          ) : place.page === "Settings" ? (
            <SettingsPage settings={settings} onSettings={change} />
          ) : (
            <Sessions settings={settings} onSettings={change} onOpen={openSummary} />
          )}
        </main>
        {ready && !focused && (
          <nav className="app-tabs" aria-label="Pages">
            {TABS.map((page) => (
              <button
                key={page}
                type="button"
                className="at-tab-main"
                aria-current={page === place.page ? "page" : undefined}
                title={shortcuts[page] ?? undefined}
                onClick={() => openPage(page)}
              >
                {page}
              </button>
            ))}
            {TOOLS.map((page) => (
              <button
                key={page}
                type="button"
                className="at-tab-tool"
                aria-current={page === place.page ? "page" : undefined}
                title={shortcuts[page] ?? undefined}
                onClick={() => openPage(page)}
              >
                {page}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
