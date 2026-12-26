import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Version } from "../api/bindings/Version";
import type { VersionKind } from "../api/bindings/VersionKind";
import { messageOf } from "../api/campaign";
import { onEntryChanged, onReconcileFinished } from "../api/entries";
import { getVersion, listVersions, saveVersion } from "../api/versions";
import { startNotes } from "../api/ai";
import type { Shown } from "../editor/Editor";
import { EntryBuffer, flushAll, stayed } from "../state/autosave";
import { localTime } from "../state/dates";
import { useReloading } from "../state/entries";
import { renamed } from "../state/jobs";
import { type Landing, reading } from "../state/places";
import Action from "./Action";
import PresetPick from "./PresetPick";
import Speakers from "./Speakers";
import Status from "./Status";

const NONE: Version[] = [];
const OWN = "Your Notes";
const TABS: [VersionKind, string][] = [
  ["transcript", "Raw Transcript"],
  ["notes", "AI Notes"],
];

export type Page = { loaded: Shown; landing?: Landing; onChange: (text: string) => void; onFind?: (query: string) => void };
type Look = { style?: CSSProperties; edit: (page: Page) => ReactNode };
type Props = Look & { id: string; ai: boolean; own: Page; children?: ReactNode };
type Place = { name: string; id: string | null; count: number };

const nameOf = ({ kind, made }: Version) => `${TABS.find(([each]) => each === kind)?.[1]}, ${localTime(made)}`;

export default function Versions({ id, ai, style, edit, own, children }: Props) {
  const read = useCallback(() => listVersions(id), [id]);
  const { value: versions, error } = useReloading(read, NONE, onReconcileFinished);
  const [picked, setPicked] = useState(() => (own.landing?.words || own.landing?.made ? null : (reading.get(id) ?? null)));
  const [jump, setJump] = useState<{ to: string | null; landing: Landing; after?: Landing } | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const typed = useRef(own.loaded.text);
  const landed = useRef<Landing>(undefined);
  const asked = useRef("");
  const shown = versions.find((version) => version.id === picked);
  const tabbed = versions.length > 0;
  const same = versions.filter((version) => version.kind === shown?.kind);

  useEffect(() => void (typed.current = own.loaded.text), [own.loaded.text, own.loaded.revision]);

  const show = useCallback((version: string | null, landing?: Landing) => {
    void flushAll().then(() => {
      setPlaces([]);
      setJump(landing ? { to: version, landing } : null);
      setPicked(version);
      reading.set(id, version);
    }, stayed);
  }, [id]);

  useEffect(() => {
    const { landing } = own;
    const made = landing?.made && versions.filter((version) => version.id.includes(`-job_${landing.made}.`));
    const notes = versions.find((version) => version.kind === "notes");
    if (!landing || landed.current === landing) return;
    if (made && made.length > 0) {
      landed.current = landing;
      show((made.find(({ kind }) => kind === "notes") ?? made[0]).id);
    }
    if (!landing.words || !notes) return;
    landed.current = landing;
    const words = landing.words;
    void Promise.all([getVersion(notes.id), import("../editor/find")]).then(([{ text }, { matchesOf }]) => {
      const here = (each: string) => matchesOf(each, words, true).length > 0;
      if (!here(typed.current) && here(text)) show(notes.id, landing);
    }, () => undefined);
  }, [versions, own.landing, show]);

  async function look(query: string) {
    asked.current = query;
    const others = versions.filter((version) => version.id !== picked);
    if (!query.trim() || !tabbed) {
      setPlaces([]);
      return;
    }
    try {
      const [{ matchesOf }, ...texts] = await Promise.all([import("../editor/find"), ...others.map((version) => getVersion(version.id))]);
      const all = [
        ...(picked ? [{ name: OWN, id: null, text: typed.current }] : []),
        ...others.map((version, n) => ({ name: nameOf(version), id: version.id, text: texts[n].text })),
      ];
      if (asked.current !== query) return;
      setPlaces(all.map(({ text, ...place }) => ({ ...place, count: matchesOf(text, query, false).length })).filter(({ count }) => count > 0));
    } catch {
      setPlaces([]);
    }
  }
  const landingOf = (target: string | null) => (jump && jump.to === target ? jump.landing : undefined);
  const mine = useMemo(() => landingOf(null) ?? own.landing, [jump, own.landing]);
  const tab = (name: string, selected: boolean, target: string | null | undefined) => (
    <button
      key={name}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-disabled={target === undefined || undefined}
      onClick={() => {
        if (!selected && target !== undefined) show(target);
      }}
    >
      {name}
    </button>
  );

  return (
    <>
      {error && <Status text={error} />}
      {tabbed && (
        <div className="app-actions">
          <div className="at-tabs" role="tablist" aria-label="Versions">
            {tab(OWN, !shown, null)}
            {TABS.map(([kind, name]) => tab(name, shown?.kind === kind, versions.find((v) => v.kind === kind)?.id))}
          </div>
          {shown && same.length > 1 && (
            <label className="at-check-label">
              Result
              <select className="at-select" value={shown.id} onChange={(e) => show(e.currentTarget.value)}>
                {same.map((version) => (
                  <option key={version.id} value={version.id}>
                    {localTime(version.made)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {children}
      {places.length > 0 && (
        <p className="at-meta app-status" role="status">
          Also found in:{" "}
          {places.map(({ name, id: place, count }) => (
            <button
              key={name}
              type="button"
              className="at-textlink"
              onClick={() => show(place, { write: false, words: asked.current, exact: true })}
            >
              {name} ({count})
            </button>
          ))}
        </p>
      )}
      <div className="at-writing" style={style} hidden={shown !== undefined}>
        {edit({
          ...own,
          landing: mine,
          onChange: (text) => {
            typed.current = text;
            own.onChange(text);
          },
          onFind: (query) => {
            if (!shown) void look(query);
          },
        })}
      </div>
      {shown && (
        <Generated
          key={shown.id}
          id={shown.id}
          kind={shown.kind}
          ai={ai}
          style={style}
          edit={edit}
          landing={landingOf(shown.id)}
          onFind={(query) => void look(query)}
        />
      )}
    </>
  );
}

type Shows = Look & Pick<Page, "landing" | "onFind"> & { id: string; kind: VersionKind; ai: boolean };

function Generated({ id, kind, ai, style, edit, landing, onFind }: Shows) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState("");
  const [preset, setPreset] = useState("recap");
  const buffer = useRef<EntryBuffer | null>(null);
  const reload = useRef(async () => {});

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { text, revision } = await getVersion(id);
        if (!alive || version.dirty || revision < version.revision) return;
        version.loaded(revision);
        setNotice("");
        setShown({ entry: { id }, text, revision });
      } catch (e) {
        if (alive) setNotice(messageOf(e));
      }
    };
    const version = new EntryBuffer(
      id,
      {
        onConflict: (file) =>
          setConflict(`This text was also changed outside Memlet. That version is kept in the entries folder as ${file}.`),
        onStale: () => void load(),
        onBlocked: () => undefined,
        onSaved: () => undefined,
      },
      (target, { text }, base) => saveVersion(target, text, base),
    );
    buffer.current = version;
    reload.current = load;
    void load();
    const stop = onEntryChanged((change) => {
      if (change.id !== id || change.revision <= version.revision) return;
      if (version.dirty) void version.send().catch(() => undefined);
      else {
        version.stale = true;
        void load();
      }
    });
    return () => {
      alive = false;
      stop();
      version.close();
    };
  }, [id]);

  async function act(action: () => Promise<unknown>) {
    setNotice("");
    try {
      await buffer.current?.flush();
      await action();
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  const rename = (from: string, to: string) =>
    act(async () => {
      const { text } = await getVersion(id);
      buffer.current?.edit({ text: renamed(text, from, to) });
      await buffer.current?.flush();
      await reload.current();
    });

  return (
    <>
      {kind === "notes" ? (
        <p className="at-meta">Draft written by AI. Check it before you rely on it: it can miss things or get them wrong, more so in a long session.</p>
      ) : (
        <>
          <p className="at-meta">Speaker labels can be wrong, for example when two people talk at once or when one voice is split in two.</p>
          <div className="app-actions">
            {shown && <Speakers text={shown.text} onRename={(from, to) => void rename(from, to)} />}
            {ai && (
              <>
                <PresetPick value={preset} onPick={setPreset} />
                <Action icon="edit" worded onClick={() => void act(() => startNotes(id, preset))}>
                  Write New AI Notes
                </Action>
              </>
            )}
          </div>
        </>
      )}
      {conflict && <Status text={conflict} onDismiss={() => setConflict("")} />}
      {notice && <Status text={notice} />}
      <div className="at-writing" style={style} onBlur={() => void buffer.current?.flush().catch(() => undefined)}>
        {shown && edit({ loaded: shown, landing, onFind, onChange: (text) => buffer.current?.edit({ text }) })}
      </div>
    </>
  );
}
