import { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Settings } from "../api/bindings/Settings";
import type { Timing } from "../api/bindings/Timing";
import type { Version } from "../api/bindings/Version";
import { startNotes } from "../api/ai";
import { messageOf } from "../api/campaign";
import { onEntryChanged } from "../api/entries";
import { listAvatars, onImagesChanged } from "../api/images";
import { deleteVersion, getTiming, getVersion, saveVersion, setFaces } from "../api/versions";
import type { Shown } from "../editor/Editor";
import { EntryBuffer, flushAll } from "../state/autosave";
import { localTime } from "../state/dates";
import { useReloading } from "../state/entries";
import { jobOf, listed, renamed, staleNames, useJobs } from "../state/jobs";
import type { Landing } from "../state/places";
import Action from "./Action";
import PresetPick from "./PresetPick";
import Speakers from "./Speakers";
import Statistics from "./Statistics";
import Status, { Confirm } from "./Status";
import Timeline, { type Tool } from "./Timeline";
import type { Look, Page } from "./Versions";

type Props = Look &
  Pick<Page, "landing" | "onFind"> & {
    version: Version;
    versions: Version[];
    ai: boolean;
    settings: Settings;
    onText: (text: string) => void;
    onAdd: (part: Text) => void;
    onPick: (version: string | null, landing?: Landing) => void;
    onDeleted: () => void;
  };

const NO_TIMING: Timing | null = null;
const NO_AVATARS: string[] = [];

export default function Generated({ version, versions, ai, settings, style, edit, landing, onFind, onText, onAdd, onPick, onDeleted }: Props) {
  const { id, kind } = version;
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState("");
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [added, setAdded] = useState("");
  const [stale, setStale] = useState<string[]>([]);
  const [renames, setRenames] = useState(0);
  const [typed, setTyped] = useState("");
  const times = useCallback(async () => (kind === "transcript" ? await getTiming(id) : NO_TIMING), [id, kind]);
  const { value: timing, error: untimed } = useReloading(times, NO_TIMING, onImagesChanged);
  const { value: avatars } = useReloading(listAvatars, NO_AVATARS, onImagesChanged);
  const buffer = useRef<EntryBuffer | null>(null);
  const reload = useRef(async () => {});
  const pane = useRef<HTMLDivElement>(null);
  const writer = useRef<HTMLButtonElement>(null);
  const remover = useRef<HTMLButtonElement>(null);
  const same = versions.filter((each) => each.kind === kind);
  const scripts = versions.filter((each) => each.kind === "transcript");
  const newest = versions.find((each) => each.kind === "notes")?.id;
  const source = (scripts.find((each) => jobOf(each.id) === jobOf(id)) ?? scripts[0])?.id;
  const [notes, script] = kind === "notes" ? [id, source] : [renames > 0 ? newest : undefined, id];

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { text, revision } = await getVersion(id);
        if (!alive || own.dirty || revision < own.revision) return;
        own.loaded(revision);
        setNotice("");
        setShown({ entry: { id }, text, revision });
        setTyped(text);
        onText(text);
      } catch (e) {
        if (alive) setNotice(messageOf(e));
      }
    };
    const own = new EntryBuffer(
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
    buffer.current = own;
    reload.current = load;
    void load();
    const stop = onEntryChanged((change) => {
      if (change.id !== id || change.revision <= own.revision) return;
      if (own.dirty) void own.send().catch(() => undefined);
      else {
        own.stale = true;
        void load();
      }
    });
    return () => {
      alive = false;
      stop();
      own.close();
    };
  }, [id, onText]);

  useEffect(() => {
    setStale([]);
    if (!notes || !script) return;
    let alive = true;
    Promise.all([getVersion(notes), getVersion(script)]).then(
      ([written, spoken]) => alive && setStale(staleNames(written.text, spoken.text)),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [notes, script, renames]);

  async function rename(names: Map<string, string>, faces: Timing["faces"]) {
    setNotice("");
    try {
      if (names.size > 0) await write(names);
      await setFaces(id, faces);
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  async function write(names: Map<string, string>) {
    await buffer.current?.flush();
    const { text } = await getVersion(id);
    buffer.current?.edit({ text: renamed(text, names) });
    await buffer.current?.flush();
    await reload.current();
    setRenames((done) => done + 1);
  }

  async function remove() {
    setNotice("");
    try {
      await buffer.current?.flush();
      await deleteVersion(id);
      onDeleted();
    } catch (e) {
      setNotice(messageOf(e));
      remover.current?.focus();
    }
  }

  function add() {
    const view = pane.current && EditorView.findFromDOM(pane.current);
    if (!view) return;
    const { doc, selection } = view.state;
    const { from, to, empty } = selection.main;
    onAdd(empty ? doc : doc.slice(from, to));
    setAdded(empty ? "These notes were added at the end of Your Notes." : "The selected text was added at the end of Your Notes.");
  }

  const erase = kind === "notes" ? "Delete These Notes" : "Delete This Transcript";
  const which = same.length > 1 ? ` from ${localTime(version.made)}` : "";

  const results = same.length > 1 && (
    <label className="at-check-label">
      Result
      <select className="at-select" value={id} onChange={(e) => onPick(e.currentTarget.value)}>
        {same.map((each) => (
          <option key={each.id} value={each.id}>
            {localTime(each.made)}
          </option>
        ))}
      </select>
    </label>
  );

  const more = (
    <>
      {results}
      <Caveat said="Speaker labels can be wrong">For example when two people talk at once, or when one voice is split in two.</Caveat>
    </>
  );

  const writing = (
    <div ref={pane} className="at-writing" style={style} onBlur={() => void buffer.current?.flush().catch(() => undefined)}>
      {shown &&
        edit({
          loaded: shown,
          landing,
          onFind,
          onChange: (text) => {
            setTyped(text);
            buffer.current?.edit({ text });
          },
        })}
    </div>
  );

  const sure = (onNo: () => void) => (
    <Confirm
      label={erase}
      action="Delete"
      onYes={() => {
        onNo();
        void remove();
      }}
      onNo={onNo}
    >
      {`Delete ${kind === "notes" ? "these AI notes" : "this transcript"}${which}? Memlet won't show ${kind === "notes" ? "them" : "it"} again, but the file stays in the campaign's entries folder.`}
    </Confirm>
  );

  const tools: Tool[] = [
    {
      label: "Names and Avatars",
      icon: "name",
      body: (close) => (
        <Speakers
          text={shown?.text ?? ""}
          theme={settings.theme}
          faces={timing?.faces ?? {}}
          avatars={avatars}
          onSave={(names, faces) => void rename(names, faces)}
          onFind={(time) => onPick(id, { write: false, words: `[${time}]`, exact: true })}
          onClose={close}
        />
      ),
    },
    {
      label: "Statistics",
      icon: "list",
      body: () => <Statistics text={typed} timing={timing} theme={settings.theme} />,
    },
    { label: erase, icon: "delete", body: sure },
  ];

  return (
    <>
      {(kind === "notes" || (!shown && notice)) && (
        <div className="app-actions app-tools-row">
          {kind === "notes" && (
            <>
              <Caveat said="AI draft: check it before you rely on it">
                It can miss things or get them wrong, more so in a long session.
              </Caveat>
              <Action icon="import" worded onClick={add}>
                Copy to Your Notes
              </Action>
              {ai && source && (
                <Action ref={writer} icon="edit" worded aria-expanded={asking} onClick={() => setAsking(!asking)}>
                  Write New AI Notes
                </Action>
              )}
            </>
          )}
          {results}
          <Action ref={remover} icon="delete" worded aria-expanded={deleting} onClick={() => setDeleting(!deleting)}>
            {erase}
          </Action>
        </div>
      )}
      {deleting &&
        sure(() => {
          setDeleting(false);
          remover.current?.focus();
        })}
      {asking && (
        <Rewrite
          scripts={scripts}
          from={source}
          onClose={() => {
            setAsking(false);
            writer.current?.focus();
          }}
        />
      )}
      {stale.length > 0 &&
        (kind === "notes" ? (
          <p className="at-meta app-status" role="status">
            {`These notes still say ${listed(stale)}. You have named ${stale.length > 1 ? "those speakers" : "that speaker"} since.`}
          </p>
        ) : (
          <p className="at-meta app-status app-places" role="status">
            <span>{`The AI notes still say ${listed(stale)}.${ai ? " You can write new ones with the names." : ""}`}</span>
            <Action icon="next" worded onClick={() => onPick(newest ?? null)}>
              Open AI Notes
            </Action>
          </p>
        ))}
      {added && (
        <p className="at-meta app-status app-places" role="status">
          <span>{added}</span>
          <Action icon="next" worded onClick={() => onPick(null, { write: true })}>
            Show Your Notes
          </Action>
        </p>
      )}
      {conflict && <Status text={conflict} onDismiss={() => setConflict("")} />}
      {notice && <Status text={notice} />}
      {!shown && !notice && <p className="at-meta app-status">Loading…</p>}
      {untimed && <Status text={untimed} />}
      {kind === "transcript" && shown ? (
        <Timeline id={id} loaded={shown} text={typed} timing={timing} settings={settings} landing={landing} pane={pane} tools={tools} more={more}>
          {writing}
        </Timeline>
      ) : (
        writing
      )}
    </>
  );
}

function Caveat({ said, children }: { said: string; children: ReactNode }) {
  return (
    <details className="at-meta app-caveat">
      <summary>{said}</summary>
      {children}
    </details>
  );
}

type Asks = { scripts: Version[]; from?: string; onClose?: () => void };

export function Rewrite({ scripts, from = scripts[0]?.id, onClose }: Asks) {
  const { running, asked } = useJobs();
  const [picked, setPicked] = useState<string | null>(null);
  const preset = picked ?? asked?.preset ?? "recap";
  const [source, setSource] = useState(from);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function start() {
    if (!source) return;
    setProblem("");
    setBusy(true);
    try {
      await flushAll();
      await startNotes(source, preset);
      onClose?.();
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
  }

  return (
    <section
      className={onClose && "at-confirm"}
      aria-label="Write AI notes"
      data-escape={onClose && ""}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose?.();
      }}
    >
      <div className="app-actions">
        <PresetPick value={preset} onPick={setPicked} />
        {scripts.length > 1 && (
          <label className="at-check-label">
            From the transcript of
            <select className="at-select" value={source} onChange={(e) => setSource(e.currentTarget.value)}>
              {scripts.map((each) => (
                <option key={each.id} value={each.id}>
                  {localTime(each.made)}
                </option>
              ))}
            </select>
          </label>
        )}
        <Action icon="edit" worded disabled={busy || running !== null} onClick={() => void start()}>
          {busy ? "Starting…" : "Start Writing"}
        </Action>
        {onClose && (
          <Action icon="close" worded onClick={onClose}>
            Cancel
          </Action>
        )}
      </div>
      {onClose && <p className="at-meta">The notes you have now are kept.</p>}
      {running && <p className="at-meta">You can start when the running job is done.</p>}
      {problem && <Status text={problem} />}
    </section>
  );
}
