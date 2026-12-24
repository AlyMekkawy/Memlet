import { Fragment, lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { CampaignInfo } from "./api/bindings/CampaignInfo";
import type { EntryFull } from "./api/bindings/EntryFull";
import type { EntrySummary } from "./api/bindings/EntrySummary";
import type { Settings } from "./api/bindings/Settings";
import type { SettingsPatch } from "./api/bindings/SettingsPatch";
import { getSettings, messageOf, onSettingsChanged, updateSettings } from "./api/campaign";
import {
  closePopouts,
  closeWindow,
  createEntry,
  getEntry,
  listEntries,
  onReconcileFinished,
  onShowEntry,
  onShowPage,
  saveEntry,
} from "./api/entries";
import { Ink } from "./components/Action";
import Drip from "./components/Drip";
import Paige from "./components/Paige";
import { Saving } from "./components/Status";
import Entities from "./pages/Entities";
import Focus from "./pages/Focus";
import Home from "./pages/Home";
import InkHome from "./pages/InkHome";
import Import, { type Listed } from "./pages/Import";
import Journal from "./pages/Journal";
import Recovery from "./pages/Recovery";
import SearchPage from "./pages/Search";
import Sessions from "./pages/Sessions";
import SettingsPage from "./pages/Settings";
import Welcome from "./pages/Welcome";
import { flushAll, onCloseFailed, onRenameRefused, stayed } from "./state/autosave";
import { today } from "./state/dates";
import { BLANK } from "./state/entries";
import {
  ALONE,
  back,
  cursors,
  type Kept,
  type Landing,
  NO_WORDS,
  open,
  PAGES,
  type Panes,
  type Place,
  put,
  scrolls,
  START,
  TABS,
  TOOLS,
  useLanding,
  visit,
} from "./state/places";
import { DEFAULT_SETTINGS, isInk, isStub, onto, useTheme, useZoom } from "./state/settings";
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
  const [landing, setLanding] = useState<Landing>({ write: false });
  const [listed, setListed] = useState<Listed[]>([]);
  const main = useRef<HTMLElement>(null);
  const making = useRef(false);
  const unread = useRef(false);
  const blank = useRef<string | null>(null);
  const keep = useRef<Kept>({});
  const panes = useRef<Panes>(ALONE);

  const place = trail.now;
  const ready = campaign !== null && settings !== null;
  const ink = ready && isInk(settings);
  const stub = ready && isStub(settings);
  const shortcuts = shortcutsOf(settings?.shortcuts ?? {});

  useZoom(ready ? settings : null, change);
  useTheme(ready ? settings : null);
  useEffect(() => onReconcileFinished((result) => setFileNotice(result.error?.message ?? "")), []);
  useEffect(() => onSettingsChanged(learn), []);
  useEffect(() => onShowEntry((entry) => openSummary(entry)), []);
  const showPage = useEffectEvent((name: string) => {
    if (!ready) return;
    const page = PAGES.find((known) => known === name);
    if (page) openPage(page);
    else if (name === NEW) void startNew();
  });
  useEffect(() => onShowPage((name) => showPage(name)), []);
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
  useLanding(main, place, landing);
  useEffect(() => {
    if (place.focus) panes.current = place.focus;
  }, [place.focus]);
  useLayoutEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!ready || (e.target instanceof Element && e.target.closest("[data-keys]"))) return;
      const combo = comboOf(e);
      const page = PAGES.find((name) => combo && shortcuts[name] === combo);
      const toBack = e.key === "ArrowLeft" && e.altKey && !e.ctrlKey && !e.shiftKey;
      if (!page && !toBack && combo !== NEW) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (toBack) goBack();
      else if (page) openPage(page);
      else void startNew();
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });

  async function opened(info: CampaignInfo) {
    void import("./editor/Editor");
    const upgraded = info.upgraded
      ? `This campaign was upgraded from an older version. The old database is kept in its folder as ${info.upgraded}.`
      : "";
    let problem = "";
    const read = await getSettings().catch((e) => {
      problem = messageOf(e);
      return DEFAULT_SETTINGS;
    });
    unread.current = problem !== "";
    setSettings(read);
    setTrail(START);
    setLanding({ write: false });
    cursors.clear();
    blank.current = null;
    panes.current = ALONE;
    setListed([]);
    setNotice([upgraded, problem].filter(Boolean).join(" "));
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

  const saved = () =>
    flushAll().then(
      () => true,
      () => {
        stayed();
        return false;
      },
    );

  async function move(step: (trail: typeof START) => typeof START, next: Landing = { write: false }) {
    if (!(await saved())) return;
    const kept = { ...keep.current, ...scrolls(main.current) };
    setTrail(({ now, past }) => {
      const scroll = { ...now.kept.scroll, ...kept.scroll };
      return step({ past, now: { ...now, kept: { ...now.kept, ...kept, scroll } } });
    });
    setLanding(next);
  }

  const goBack = () =>
    void move(back, { write: trail.past[trail.past.length - 1]?.kept.writing ?? false, back: open(place) });

  const go = (next: Partial<Place>, write = false, words?: string) =>
    move((now) => visit(now, { ...now.now, creating: false, fresh: false, ...next }), { write, words });

  function learn(next: Settings) {
    unread.current = false;
    setSettings((now) => now && next);
  }

  async function change(patch: SettingsPatch) {
    setSettings((now) => now && { ...now, ...patch });
    try {
      if (unread.current) {
        const read = await getSettings();
        patch = onto(read, patch);
        learn({ ...read, ...patch });
      }
      await updateSettings(patch);
    } catch (e) {
      setNotice(messageOf(e));
      getSettings().then(learn, () => undefined);
    }
  }

  const openEntity = (entityId: string | null, write?: boolean) => void go({ page: "Entities", entityId }, write);
  const openSummary = ({ id, isEntity }: EntrySummary, write?: boolean, words?: string) =>
    void go(isEntity ? { page: "Entities", entityId: id } : { page: "Journal", entryId: id }, write, words);

  async function make(create: () => Promise<EntryFull>, fresh: boolean) {
    if (making.current) return;
    making.current = true;
    if (!(await saved())) {
      making.current = false;
      return;
    }
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    try {
      const { entry } = await create();
      await go({ page: "Journal", entryId: entry.id, fresh }, true);
    } catch (e) {
      setNotice(messageOf(e));
      setLanding({ write: true });
    }
    making.current = false;
  }

  const startNew = () =>
    make(async () => {
      const last = blank.current ? await getEntry(blank.current).catch(() => null) : null;
      if (last && !last.entry.deleted && last.entry.type === "note" && last.entry.title === BLANK && !last.text) return last;
      const made = await createEntry("note", BLANK);
      blank.current = made.entry.id;
      return made;
    }, true);

  const startSession = () =>
    make(async () => {
      const last = (await listEntries()).reduce((most, { sessionNumber: n }) => Math.max(most, n ?? -1), -1);
      const made = await createEntry("session", `Session ${last + 1}`);
      const session = { number: made.entry.sessionNumber, date: today() };
      await saveEntry(made.entry.id, { session }, made.revision).catch((e) => setNotice(messageOf(e)));
      return made;
    }, false);

  const openPage = (page: Place["page"]) => {
    if (page === "Search") setAsked(asked + 1);
    void go({
      page,
      focus: null,
      ...(page === "Entities" && place.page === page && { entityId: null }),
      ...(place.page !== "Search" && { search: NO_WORDS }),
    });
  };
  const markOf = (page: Place["page"]) =>
    page === place.page || (page === "Settings" && TOOLS.some((tool) => tool === place.page)) ? "page" : undefined;
  const focusMode = () => void go({ focus: panes.current }, true);
  const focused = ready && place.focus ? open(place) : null;
  const message = [fileNotice, notice].filter(Boolean).join(" ");
  const entityOpen = place.page === "Entities" && place.entityId !== null && !place.creating;
  const banded = ink && (place.page === "Home" || place.page === "Journal" || entityOpen);
  const spread = !focused && !["Home", "Map", "Search", ...TOOLS].includes(place.page) && (place.page !== "Entities" || entityOpen);

  return (
    <Ink value={ink}>
      <div className="app">
        {stub && !focused && (
          <nav className="stub-rail" aria-label="Pages">
            {([...TABS, "Search", "Settings"] as const).map((page) => (
              <button key={page} type="button" aria-current={markOf(page)} title={shortcuts[page] ?? undefined} onClick={() => openPage(page)}>
                {page}
              </button>
            ))}
          </nav>
        )}
        {(!focused || message || stuck) && (<header className="at-cover">
          {ready && !focused && (
            <button
              type="button"
              className="at-iconbtn"
              aria-label="Back"
              title="Back (Alt+Left)"
              disabled={trail.past.length === 0}
              onClick={goBack}
            >
              <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                <path d="M10 3 5 8l5 5" />
              </svg>
            </button>
          )}
          <h1 className="app-title">{ink || stub ? campaign.name : "Memlet"}</h1>
          {ready && <span className="app-campaign">{ink || stub ? place.page : <>{campaign.name} · {place.page}</>}</span>}
          {ready && !focused && <Saving />}
          {message && (
            <>
              <span className="app-campaign app-status" role="alert">
                {message}
              </span>
              {fileNotice && ready && place.page !== "Recovery" && (
                <button type="button" className="at-btn" onClick={() => openPage("Recovery")}>
                  Open Recovery
                </button>
              )}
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
          {ready && !focused && !stub && place.page !== "Search" && (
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
          {ready && !focused && !ink && (
            <button type="button" className="at-btn app-new" title={NEW} onClick={() => void startNew()}>
              New Note
            </button>
          )}
          {stub && !focused && (
            <span className="stub-mascot">
              <Paige />
            </span>
          )}
        </header>)}
        {!focused && !banded && !stub && <Drip />}
        <div className={focused ? "app-book app-focused" : "app-book"}>
          <main ref={main} tabIndex={-1} data-scroll={spread || focused ? undefined : "main"} className={ready && spread ? "at-page app-page app-spread" : "at-page app-page"}>
            {!ready ? (
              <Welcome onOpened={opened} />
            ) : focused ? (
              <Focus
                id={focused}
                panes={place.focus ?? ALONE}
                onPut={(id, side) => void move((now) => visit(now, put(now.now, id, side)))}
                settings={settings}
                onOpenEntity={openEntity}
                onOpenEntry={openSummary}
                onLeave={() => void go({ focus: null }, true)}
                landing={landing}
                fresh={place.fresh}
              />
            ) : place.page === "Home" && ink ? (
              <InkHome
                campaign={campaign}
                settings={settings}
                onNew={() => void startSession()}
                onOpen={openSummary}
                onClosed={() => setCampaign(null)}
                onPage={openPage}
                onList={(type) => void go({ page: "Journal", kept: { type, listed: true, undecided: type === "theory" } })}
              />
            ) : place.page === "Home" ? (
              <Home campaign={campaign} settings={settings} onNew={() => void startSession()} onOpen={openSummary} onClosed={() => setCampaign(null)} />
            ) : place.page === "Journal" ? (
              <Journal
                kept={place.kept}
                keep={keep}
                entryId={place.entryId}
                fresh={place.fresh}
                settings={settings}
                onSettings={change}
                landing={landing}
                onShow={(entryId) => setTrail((now) => (now.now.entryId ? now : { ...now, now: { ...now.now, entryId } }))}
                onOpenEntity={openEntity}
                onOpenEntry={openSummary}
                onFocusMode={focusMode}
              />
            ) : place.page === "Entities" ? (
              <Entities
                kept={place.kept}
                keep={keep}
                entryId={place.entityId}
                creating={place.creating}
                settings={settings}
                landing={landing}
                onCreate={() => void go({ page: "Entities", creating: true })}
                onOpen={openEntity}
                onOpenEntry={openSummary}
                onFocusMode={focusMode}
              />
            ) : place.page === "Map" ? (
              <Suspense fallback={null}>
                <MapPage kept={place.kept} keep={keep} mapId={place.mapId} onShow={(mapId) => void go({ page: "Map", mapId })} onOpenEntity={openEntity} />
              </Suspense>
            ) : place.page === "Search" ? (
              <SearchPage
                key={asked}
                search={place.search}
                onSearch={(search) => setTrail((now) => ({ ...now, now: { ...now.now, search } }))}
                onOpen={openSummary}
              />
            ) : place.page === "Import" ? (
              <Import files={listed} onFiles={setListed} />
            ) : place.page === "Recovery" ? (
              <Recovery onOpen={openSummary} />
            ) : place.page === "Settings" ? (
              <SettingsPage settings={settings} onSettings={change} onOpenPage={openPage} />
            ) : (
              <Sessions kept={place.kept} keep={keep} settings={settings} onNew={() => void startSession()} onOpen={openSummary} />
            )}
          </main>
          {ink && !focused && (
            <nav className="app-dock" aria-label="Pages">
              {([...TABS, "Settings"] as const).map((page) => (
                <Fragment key={page}>
                  {page === "Map" && (
                    <button type="button" className="app-dock-new" aria-label={BLANK} title={NEW} onClick={() => void startNew()}>
                      <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                        <path d="M8 2v12M2 8h12" />
                      </svg>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-current={markOf(page)}
                    title={shortcuts[page] ?? undefined}
                    onClick={() => openPage(page)}
                  >
                    {page}
                  </button>
                </Fragment>
              ))}
            </nav>
          )}
          {ready && !focused && !ink && !stub && (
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
              <button
                type="button"
                className="at-tab-tool"
                aria-current={TOOLS.some((page) => page === place.page) ? "page" : undefined}
                title={shortcuts.Settings ?? undefined}
                onClick={() => openPage("Settings")}
              >
                Settings
              </button>
            </nav>
          )}
        </div>
      </div>
    </Ink>
  );
}
