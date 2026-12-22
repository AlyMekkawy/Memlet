import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import type { EntryPatch } from "../api/bindings/EntryPatch";
import type { EntryType } from "../api/bindings/EntryType";
import type { Reflection } from "../api/bindings/Reflection";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { messageOf } from "../api/campaign";
import { convertEntry, deleteEntry, getEntry, onEntryChanged, restoreEntry } from "../api/entries";
import { EntryBuffer } from "../state/autosave";
import Appearance, { appearanceStyle } from "./Appearance";
import { MoodPicker } from "./Mood";

const Editor = lazy(() => import("../editor/Editor"));

const STATUSES = ["open", "supported", "disproved", "uncertain"];
const NOTES = [
  ["standout", "What stood out"],
  ["nextTime", "What would improve next time"],
  ["notes", "Private notes"],
] as const;

type Props = {
  id: string;
  settings: Settings;
  onSettings: (patch: SettingsPatch) => void;
};

export default function EntryPage({ id, settings, onSettings }: Props) {
  const [loaded, setLoaded] = useState<EntryFull | null>(null);
  const [title, setTitle] = useState("");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [status, setStatus] = useState("open");
  const [reflection, setReflection] = useState<Reflection | null>(null);
  const [saving, setSaving] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState("");
  const [problem, setProblem] = useState({ title: "", number: "" });
  const [confirming, setConfirming] = useState(false);
  const [styling, setStyling] = useState(false);
  const buffer = useRef<EntryBuffer | null>(null);
  const goodNumber = useRef<number | null>(null);
  const goodTitle = useRef("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const full = await getEntry(id);
        if (!alive || entry.dirty || full.revision < entry.revision) return;
        entry.loaded(full.revision);
        goodNumber.current = full.entry.sessionNumber;
        goodTitle.current = full.entry.title;
        setNotice("");
        setLoaded(full);
        setTitle(full.entry.title);
        setNumber(full.entry.sessionNumber?.toString() ?? "");
        setDate(full.entry.sessionDate ?? "");
        setStatus(full.entry.status ?? "open");
        setReflection(full.reflection);
        setProblem({ title: "", number: "" });
      } catch (e) {
        if (alive) setNotice(messageOf(e));
      }
    };
    const entry = new EntryBuffer(id, {
      onStatus: setSaving,
      onConflict: (file) =>
        setConflict(`This entry was also changed outside Memlet. That version is kept in the entries folder as ${file}.`),
      onStale: () => void load(),
    });
    buffer.current = entry;
    void load();
    const stop = onEntryChanged((change) => {
      if (change.id !== id || change.revision <= entry.revision) return;
      if (entry.dirty) void entry.flush().catch(() => undefined);
      else {
        entry.stale = true;
        void load();
      }
    });
    return () => {
      alive = false;
      stop();
      entry.close();
    };
  }, [id]);

  const edit = (patch: EntryPatch) => buffer.current?.edit(patch);
  const flush = () => void buffer.current?.flush().catch(() => undefined);

  async function act(action: () => Promise<unknown>) {
    setNotice("");
    try {
      await buffer.current?.flush();
      await action();
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  if (!loaded || !reflection) return notice ? <Status text={notice} /> : null;
  const { entry } = loaded;

  function editNumber(text: string) {
    setNumber(text);
    const bad = !/^\d*$/.test(text.trim())
      ? "A session number is a whole number, 0 or more."
      : Number(text) > Number.MAX_SAFE_INTEGER
        ? "That session number is too big."
        : "";
    setProblem((p) => ({ ...p, number: bad }));
    if (bad) return;
    goodNumber.current = text.trim() === "" ? null : Number(text);
    edit({ session: { number: goodNumber.current, date: date || null } });
  }

  function reflect(part: Partial<Reflection>) {
    const next = { ...reflection, ...part } as Reflection;
    setReflection(next);
    edit({ reflection: next });
  }

  return (
    <article className="at-entry" onBlur={flush}>
      <div className="app-actions">
        <select
          className="at-stamp"
          aria-label="Entry type"
          value={entry.type}
          onChange={(e) => {
            const type = e.currentTarget.value as EntryType;
            void act(async () => {
              await convertEntry(id, type);
              setLoaded((now) => now && { ...now, entry: { ...now.entry, type } });
            });
          }}
        >
          <option value="note">Note</option>
          <option value="theory">Theory</option>
          <option value="session">Session</option>
        </select>
        {entry.deleted && <span className="at-meta">Deleted</span>}
        <span className="at-meta app-status app-saving" role="status">
          {saving}
        </span>
      </div>
      <input
        className="at-field at-titlefield"
        aria-label="Title"
        name="title"
        autoComplete="off"
        value={title}
        aria-invalid={problem.title !== ""}
        onFocus={() => {
          if (title.trim() !== "") goodTitle.current = title;
        }}
        onChange={(e) => {
          const text = e.currentTarget.value;
          setTitle(text);
          const blank = text.trim() === "";
          setProblem((p) => ({
            ...p,
            title: blank ? "An entry needs a title." : "",
          }));
          edit({ title: blank ? goodTitle.current : text });
        }}
      />
      {problem.title && <Status text={`${problem.title} The last one is kept.`} />}
      <div className="at-orn">
        <i />
      </div>
      {entry.type === "session" && (
        <div className="app-actions">
          <label className="at-check-label">
            Session number
            <input
              className="at-field at-short"
              name="sessionNumber"
              inputMode="numeric"
              autoComplete="off"
              value={number}
              aria-invalid={problem.number !== ""}
              onChange={(e) => editNumber(e.currentTarget.value)}
            />
          </label>
          <label className="at-check-label">
            Date
            <input
              type="date"
              className="at-field"
              name="sessionDate"
              max="9999-12-31"
              value={date}
              onChange={(e) => {
                if (e.currentTarget.validity.badInput) return;
                const day = e.currentTarget.value;
                setDate(day);
                edit({
                  session: { number: goodNumber.current, date: day || null },
                });
              }}
            />
          </label>
        </div>
      )}
      {problem.number && <Status text={`${problem.number} The last one is kept.`} />}
      {entry.type === "theory" && (
        <div className="app-actions">
          <label className="at-check-label">
            Status
            <select
              className="at-select"
              value={status}
              onChange={(e) => {
                setStatus(e.currentTarget.value);
                edit({ status: e.currentTarget.value });
              }}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {conflict && <Status text={conflict} />}
      {notice && <Status text={notice} />}
      <div style={appearanceStyle(settings.editor)}>
        <Suspense fallback={null}>
          <Editor loaded={loaded} onChange={(text) => edit({ text })} />
        </Suspense>
      </div>
      {entry.type === "session" && settings.reflections && (
        <section className="at-reflection">
          <h3 className="at-sechead">Reflection</h3>
          <MoodPicker label="Mood" value={reflection.mood} onChange={(mood) => reflect({ mood })} />
          {NOTES.map(([key, label]) => (
            <label key={key} className="at-group-label at-noteline">
              {label}
              <textarea
                className="at-field at-lines"
                name={key}
                rows={key === "notes" ? 3 : 1}
                value={reflection[key]}
                onChange={(e) => reflect({ [key]: e.currentTarget.value })}
              />
            </label>
          ))}
        </section>
      )}
      <div className="app-actions">
        <button type="button" className="at-textlink" aria-expanded={styling} onClick={() => setStyling(!styling)}>
          Editor Appearance
        </button>
        {entry.deleted ? (
          <button type="button" className="at-textlink" onClick={() => void act(() => restoreEntry(id))}>
            Restore Entry
          </button>
        ) : confirming ? (
          <>
            <span className="at-meta">Delete this entry? You can restore it later from “Include deleted entries”.</span>
            <button
              type="button"
              className="at-textlink"
              onClick={() => {
                setConfirming(false);
                void act(() => deleteEntry(id));
              }}
            >
              Delete
            </button>
            <button type="button" className="at-textlink" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </>
        ) : (
          <button type="button" className="at-textlink" onClick={() => setConfirming(true)}>
            Delete Entry
          </button>
        )}
      </div>
      {styling && <Appearance editor={settings.editor} onChange={(editor) => onSettings({ editor })} />}
    </article>
  );
}

const Status = ({ text }: { text: string }) => (
  <p className="at-meta app-status" role="alert">
    {text}
  </p>
);
