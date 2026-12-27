import { EditorView } from "@codemirror/view";
import { Text } from "@codemirror/state";
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Settings } from "../api/bindings/Settings";
import type { Version } from "../api/bindings/Version";
import type { VersionKind } from "../api/bindings/VersionKind";
import { onReconcileFinished } from "../api/entries";
import { getVersion, listVersions } from "../api/versions";
import type { Shown } from "../editor/Editor";
import { flushAll, stayed } from "../state/autosave";
import { localTime } from "../state/dates";
import { useReloading } from "../state/entries";
import { type Landing, reading } from "../state/places";
import Generated, { Rewrite } from "./Generated";
import Status from "./Status";
import VersionTabs, { type Kind, panelId, tabId } from "./VersionTabs";

const NONE: Version[] = [];
const OWN = "Your Notes";
const MADE: [VersionKind, string][] = [
  ["transcript", "Raw Transcript"],
  ["notes", "AI Notes"],
];

export type Page = { loaded: Shown; landing?: Landing; onChange: (text: string) => void; onFind?: (query: string) => void };
export type Look = { style?: CSSProperties; edit: (page: Page) => ReactNode };
type Props = Look & { id: string; ai: boolean; settings: Settings; own: Page; onShow?: (text: string | null) => void; children?: ReactNode };
type Place = { name: string; id: string | null; count: number };

const nameOf = ({ kind, made }: Version) => `${MADE.find(([each]) => each === kind)?.[1]}, ${localTime(made)}`;

export default function Versions({ id, ai, settings, style, edit, own, onShow, children }: Props) {
  const read = useCallback(() => listVersions(id), [id]);
  const { value: versions, error } = useReloading(read, NONE, onReconcileFinished);
  const [picked, setPicked] = useState(() => (own.landing?.words || own.landing?.made ? null : (reading.get(id) ?? null)));
  const [jump, setJump] = useState<{ to: string | null; landing: Landing } | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);
  const [text, setText] = useState("");
  const mine = useRef<HTMLDivElement>(null);
  const typed = useRef(own.loaded.text);
  const landed = useRef<Landing>(undefined);
  const asked = useRef("");
  const wanted = picked?.replace(/.*\./, "");
  const shown = versions.find((version) => version.id === picked) ?? versions.find((version) => version.kind === wanted);
  const tabbed = versions.length > 0;
  const missing = tabbed && !shown ? MADE.find(([kind]) => kind === wanted)?.[0] : undefined;
  const now: Kind = shown?.kind ?? missing ?? "own";
  const scripts = versions.filter(({ kind }) => kind === "transcript");

  useEffect(() => void (typed.current = own.loaded.text), [own.loaded.text, own.loaded.revision]);
  useEffect(() => onShow?.(now === "own" ? null : missing ? "" : text), [now, missing, text, onShow]);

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
    const others = versions.filter((version) => version.id !== shown?.id);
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
  const landing = useMemo(() => landingOf(null) ?? own.landing, [jump, own.landing]);

  function add(part: Text) {
    const view = mine.current && EditorView.findFromDOM(mine.current);
    if (!view) return;
    const { length } = view.state.doc;
    const start = length > 0 ? Text.of(["", "", ""]).append(part) : part;
    view.dispatch({ changes: { from: length, insert: start }, selection: { anchor: length + start.length }, userEvent: "input.paste" });
  }

  return (
    <>
      {error && <Status text={error} />}
      {tabbed && (
        <VersionTabs
          id={id}
          now={now}
          tabs={[
            { kind: "own", name: OWN },
            ...MADE.map(([kind, name]) => ({ kind, name, missing: !versions.some((version) => version.kind === kind) })),
          ]}
          onPick={(kind) => show(kind === "own" ? null : (versions.find((version) => version.kind === kind)?.id ?? kind))}
        />
      )}
      {children}
      {places.length > 0 && (
        <p className="at-meta app-status app-places" role="status">
          Also found in:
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
      <div
        ref={mine}
        className="at-writing"
        style={style}
        hidden={now !== "own"}
        {...(tabbed && { role: "tabpanel", id: panelId(id, "own"), "aria-labelledby": tabId(id, "own") })}
      >
        {edit({
          ...own,
          landing,
          onChange: (next) => {
            typed.current = next;
            own.onChange(next);
          },
          onFind: (query) => {
            if (now === "own") void look(query);
          },
        })}
      </div>
      {now !== "own" && (
        <div className="app-version" role="tabpanel" id={panelId(id, now)} aria-labelledby={tabId(id, now)}>
          {missing === "transcript" && (
            <p className="at-meta">There is no transcript yet. Transcribe makes one from a session recording.</p>
          )}
          {missing === "notes" && (
            <>
              <p className="at-meta">
                There are no AI notes yet. {ai ? "They are written from the raw transcript." : "Turn on AI in Settings to write them."}
              </p>
              {ai && <Rewrite scripts={scripts} />}
            </>
          )}
          {shown && (
            <Generated
              key={shown.id}
              version={shown}
              versions={versions}
              ai={ai}
              settings={settings}
              style={style}
              edit={edit}
              landing={landingOf(shown.id)}
              onFind={(query) => void look(query)}
              onText={setText}
              onAdd={add}
              onPick={show}
              onDeleted={() => {
                if (versions.length === 1) show(null, { write: true });
                else document.getElementById(tabId(id, now))?.focus();
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
