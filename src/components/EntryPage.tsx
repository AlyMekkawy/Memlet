import { useEffect, useRef, useState } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { EntryPatch } from "../api/bindings/EntryPatch";
import type { EntryType } from "../api/bindings/EntryType";
import type { Reflection } from "../api/bindings/Reflection";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { messageOf } from "../api/campaign";
import { createEntity } from "../api/entities";
import { convertEntry, deleteEntry, getEntry, onEntryChanged, popOut, restoreEntry } from "../api/entries";
import { codeOf, EntryBuffer } from "../state/autosave";
import { firstLine } from "../state/entries";
import { type Entities, nameTaken, suggestKey } from "../state/entities";
import Appearance, { appearanceStyle } from "./Appearance";
import type { Target } from "../editor/references";
import type { Landing } from "../state/places";
import EntityFacts from "./EntityFacts";
import { MoodPicker } from "./Mood";
import Portraits from "./Portraits";
import Status from "./Status";

let Editor: typeof import("../editor/Editor").default | undefined;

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
  known: Entities;
  onOpenEntity: (id: string, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onBack?: () => void;
  onFocusMode?: () => void;
  layout: "page" | "book" | "stack" | "focus";
  landing?: Landing;
  fresh?: boolean;
};

export default function EntryPage({ id, settings, onSettings, known, onOpenEntity, onOpenEntry, onBack, onFocusMode, layout, landing, fresh }: Props) {
  const [loaded, setLoaded] = useState<EntryFull | null>(null);
  const [title, setTitle] = useState("");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [status, setStatus] = useState("open");
  const [reflection, setReflection] = useState<Reflection | null>(null);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState("");
  const [problem, setProblem] = useState({ title: "", number: "" });
  const [confirming, setConfirming] = useState(false);
  const [styling, setStyling] = useState(false);
  const [newKey, setNewKey] = useState<string | null>(null);
  const buffer = useRef<EntryBuffer | null>(null);
  const goodNumber = useRef<number | null>(null);
  const goodTitle = useRef("");
  const savedTitle = useRef("");
  const creating = useRef(false);
  const foot = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const named = useRef("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [full, editor] = await Promise.all([getEntry(id), import("../editor/Editor")]);
        Editor = editor.default;
        if (!alive || entry.dirty || full.revision < entry.revision) return;
        entry.loaded(full.revision);
        goodNumber.current = full.entry.sessionNumber;
        savedTitle.current = full.entry.title;
        named.current = firstLine(full.text);
        setNotice("");
        setLoaded(full);
        if (!entry.holding) {
          goodTitle.current = full.entry.title;
          setTitle(full.entry.title);
          setProblem((p) => ({ ...p, title: "" }));
        }
        setNumber(full.entry.sessionNumber?.toString() ?? "");
        setDate(full.entry.sessionDate ?? "");
        setStatus(full.entry.status ?? "open");
        setReflection(full.reflection);
        setProblem((p) => ({ ...p, number: "" }));
      } catch (e) {
        if (alive) setNotice(messageOf(e));
      }
    };
    const entry = new EntryBuffer(id, {
      onConflict: (file) =>
        setConflict(`This entry was also changed outside Memlet. That version is kept in the entries folder as ${file}.`),
      onStale: () => void load(),
      onBlocked: () => setTitle(savedTitle.current),
      onSaved: (patch) => {
        savedTitle.current = patch.title ?? savedTitle.current;
      },
    });
    buffer.current = entry;
    void load();
    const stop = onEntryChanged((change) => {
      if (change.id !== id || change.revision <= entry.revision) return;
      if (entry.dirty) void entry.send().catch(() => undefined);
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

  useEffect(() => {
    if (!pressed.current || document.activeElement !== document.body) return;
    foot.current?.querySelector<HTMLElement>("button:last-child")?.focus();
  }, [confirming, loaded?.entry.deleted]);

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
  const { entity } = loaded;
  const taken = newKey !== null && nameTaken(newKey, known.entities, entity?.id);
  const noun = entity ? "Entity" : "Entry";
  const bare = layout === "focus";

  function editFacts(part: { typeKey?: string; description?: string }) {
    if (!entity) return;
    const next = { ...entity, ...part };
    setLoaded((now) => now && { ...now, entity: next });
    edit({ entity: { typeKey: next.typeKey, description: next.description } });
  }

  function write(text: string) {
    const auto = fresh && title === named.current;
    named.current = firstLine(text);
    if (auto) setTitle(named.current);
    edit(auto ? { text, title: named.current } : { text });
  }

  async function follow(target: Target, write: boolean) {
    if ("entryId" in target) {
      onOpenEntity(target.entryId, write);
      return;
    }
    if (creating.current) return;
    creating.current = true;
    await act(async () => {
      const made = await createEntity(target.create, target.create.toLowerCase(), "other");
      onOpenEntity(made.entry.id, true);
    });
    creating.current = false;
  }

  const restore = (key?: string) =>
    act(async () => {
      try {
        await restoreEntry(id, key);
        setNewKey(null);
      } catch (e) {
        if (entity && codeOf(e) === "KEY_TAKEN") setNewKey(suggestKey(key ?? entity.key, known.entities));
        throw e;
      }
    });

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

  const portraits = !bare && (
    <Portraits entryId={id} name={entity ? entity.name : title.trim() || entry.title} locked={entry.deleted} />
  );
  const article = (
    <article className="at-entry" onBlur={flush}>
      <div className="app-actions">
        {!entity && !bare && (<select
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
        </select>)}
        {entry.deleted && <span className="at-meta">Deleted</span>}
        {onFocusMode && (
          <button
            type="button"
            className="at-iconbtn app-new"
            aria-label="Pop Out"
            title="Open in its own window"
            onClick={() => void act(() => popOut(id))}
          >
            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
              <path d="M9 2h5v5M14 2 7 9M12 10v4H2V4h4" />
            </svg>
          </button>
        )}
        {onFocusMode && (
          <button
            type="button"
            className="at-iconbtn"
            aria-label="Focus Mode"
            title="Focus Mode"
            onClick={onFocusMode}
          >
            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
              <path d="M6 2H2v4M10 2h4v4M6 14H2v-4M10 14h4v-4" />
            </svg>
          </button>
        )}
      </div>
      <input
        className="at-field at-titlefield"
        aria-label={entity ? "Name" : "Title"}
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
            title: blank ? `An ${noun.toLowerCase()} needs a ${entity ? "name" : "title"}.` : "",
          }));
          const patch = { title: blank ? goodTitle.current : text };
          if (entity) buffer.current?.hold(patch);
          else edit(patch);
        }}
        onKeyDown={(e) => entity && e.key === "Enter" && e.currentTarget.blur()}
      />
      {problem.title && <Status text={`${problem.title} The last one is kept.`} />}
      <div className="at-orn">
        <i />
      </div>
      {!entity && !bare && entry.type === "session" && (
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
      {!entity && !bare && entry.type === "theory" && (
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
      {conflict && <Status text={conflict} onDismiss={() => setConflict("")} />}
      {notice && <Status text={notice} onDismiss={() => setNotice("")} />}
      {known.error && <Status text={known.error} />}
      {(!entity || layout !== "book") && portraits}
      <div className="at-writing" style={appearanceStyle(settings.editor)}>
        {Editor && (
          <Editor
            loaded={loaded}
            landing={landing}
            onChange={write}
            entities={known.ready ? known.entities : null}
            onFollow={(target, write) => void follow(target, write)}
            typeOf={(key) => known.types.find((t) => t.key === key)?.name ?? key}
          />
        )}
      </div>
      {!entity && !bare && entry.type === "session" && settings.reflections && (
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
      {!bare && (<div
        className="app-actions"
        ref={foot}
        data-escape={confirming || undefined}
        onClick={() => (pressed.current = true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setConfirming(false);
        }}
      >
        <button type="button" className="at-textlink" aria-expanded={styling} onClick={() => setStyling(!styling)}>
          Editor Appearance
        </button>
        {entry.deleted ? (
          <>
            {newKey !== null && (
              <label className="at-check-label">
                New lookup key
                <input
                  className="at-field"
                  name="newKey"
                  autoComplete="off"
                  autoFocus
                  value={newKey}
                  onChange={(e) => setNewKey(e.currentTarget.value)}
                />
              </label>
            )}
            {taken && <span className="at-meta app-status">{taken}</span>}
            <button type="button" className="at-textlink" onClick={() => void restore(newKey ?? undefined)}>
              Restore {noun}
            </button>
          </>
        ) : confirming ? (
          <>
            <span className="at-meta">Delete this {noun.toLowerCase()}? You can restore it later from “Include deleted{" "}
              {entity ? "entities" : "entries"}”.</span>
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
            Delete {noun}
          </button>
        )}
      </div>)}
      {styling && <Appearance editor={settings.editor} onChange={(editor) => onSettings({ editor })} />}
    </article>
  );
  if (!entity || bare) return article;
  const facts = (
    <EntityFacts
      entity={{ ...entity, deleted: entry.deleted }}
      known={known}
      reflections={settings.reflections}
      onEdit={editFacts}
      onSave={async () => buffer.current?.flush()}
      onOpen={onOpenEntry}
      onBack={onBack}
    >
      {layout === "book" && portraits}
    </EntityFacts>
  );
  if (layout !== "book") {
    return (
      <>
        {article}
        <section aria-label="Entity" onBlur={flush}>
          {facts}
        </section>
      </>
    );
  }
  return (
    <>
      <section className="app-leaf at-leaf-left" aria-label="Entity" data-scroll="facts" onBlur={flush}>
        {facts}
      </section>
      <section className="app-leaf at-leaf-right" aria-label="Entity text" data-scroll="page" tabIndex={-1}>
        {article}
      </section>
    </>
  );
}
