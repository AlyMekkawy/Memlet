import { type ReactNode, use, useEffect, useRef, useState } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { EntryPatch } from "../api/bindings/EntryPatch";
import type { EntryType } from "../api/bindings/EntryType";
import type { Reflection } from "../api/bindings/Reflection";
import type { Settings } from "../api/bindings/Settings";
import { messageOf } from "../api/campaign";
import { createEntity } from "../api/entities";
import { convertEntry, deleteEntry, getEntry, onEntryChanged, popOut, restoreEntry } from "../api/entries";
import { codeOf, EntryBuffer } from "../state/autosave";
import { firstLine } from "../state/entries";
import { type Entities, nameTaken, suggestKey } from "../state/entities";
import { isStub, isThreads } from "../state/settings";
import { NEW } from "../state/shortcuts";
import Action, { Ink } from "./Action";
import { appearanceStyle } from "./Appearance";
import type { Target } from "../editor/references";
import { type Landing, SHOWN } from "../state/places";
import Bar from "./Bar";
import EntityFacts from "./EntityFacts";
import InkBand from "./InkBand";
import InkNote from "./InkNote";
import { MoodFace, MoodPicker } from "./Mood";
import Portraits from "./Portraits";
import Status from "./Status";
import StubPage from "./StubPage";
import ThreadsNote from "./ThreadsNote";
import Transcribe from "./Transcribe";
import { TiedTo } from "./Ties";
import Versions, { type Page } from "./Versions";

let Editor: typeof import("../editor/Editor").default | undefined;

const PAUSE = 300;
const STATUSES = ["open", "supported", "disproved", "uncertain"];
const NOTES = [
  ["standout", "What stood out"],
  ["nextTime", "What would improve next time"],
  ["notes", "Private notes"],
] as const;

type Props = {
  id: string;
  settings: Settings;
  known: Entities;
  onOpenEntity: (id: string, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onBack?: () => void;
  onFocusMode?: () => void;
  onCreate?: () => void;
  onNew?: () => void;
  layout: "page" | "book" | "stack" | "focus";
  landing?: Landing;
  fresh?: boolean;
};

export default function EntryPage({ id, settings, known, onOpenEntity, onOpenEntry, onBack, onFocusMode, onCreate, onNew, layout, landing, fresh }: Props) {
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
  const [newKey, setNewKey] = useState<string | null>(null);
  const buffer = useRef<EntryBuffer | null>(null);
  const goodNumber = useRef<number | null>(null);
  const goodTitle = useRef("");
  const savedTitle = useRef("");
  const creating = useRef(false);
  const footer = useRef<HTMLDivElement>(null);
  const ink = use(Ink) && (layout === "page" || layout === "book");
  const stub = isStub(settings) && layout === "page";
  const threads = isThreads(settings) && layout === "page";
  const stubEntity = isStub(settings) && layout === "book";
  const [paused, setPaused] = useState("");
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pressed = useRef(false);
  const named = useRef("");
  const [transcribing, setTranscribing] = useState(false);
  const opener = useRef<HTMLElement>(null);
  const [other, setOther] = useState<string | null>(null);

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
        clearTimeout(typing.current);
        setPaused(full.text);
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
      clearTimeout(typing.current);
      stop();
      entry.close();
    };
  }, [id]);

  useEffect(() => {
    if (!pressed.current || document.activeElement !== document.body) return;
    footer.current?.querySelector<HTMLElement>("button:last-child")?.focus();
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

  const able = settings.ai && layout !== "focus" && loaded !== null && !loaded.entry.deleted;
  const transcribe = able && (
    <Action
      icon="session"
      worded={!ink}
      title="Transcribe a session recording"
      aria-expanded={transcribing}
      onClick={(e) => {
        opener.current = e.currentTarget;
        setTranscribing(!transcribing);
      }}
    >
      Transcribe
    </Action>
  );
  const buttons = (
    <>
      {transcribe}
      <button type="button" className="at-textlink" title="Focus Mode" onClick={onFocusMode}>
        <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
          <path d="M6 2H2v4M10 2h4v4M6 14H2v-4M10 14h4v-4" />
        </svg>
        <span>Focus Mode</span>
      </button>
      <button type="button" className="at-textlink" title="Open in its own window" onClick={() => void act(() => popOut(id))}>
        <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
          <path d="M9 2h5v5M14 2 7 9M12 10v4H2V4h4" />
        </svg>
        <span>Pop Out</span>
      </button>
    </>
  );
  const bar = (reflecting?: ReactNode) => (
    <Bar>
      {reflecting}
      {buttons}
      <button type="button" className="at-btn" title={NEW} onClick={onNew}>
        New Note
      </button>
    </Bar>
  );
  if (!loaded || !reflection) {
    const failed = notice && <Status text={notice} />;
    if (threads) {
      return (
        <ThreadsNote id={id} text="" known={known} onOpen={onOpenEntity} onOpenEntry={onOpenEntry}>
          {failed}
          {bar()}
        </ThreadsNote>
      );
    }
    return stub ? <StubPage>{failed}</StubPage> : failed || null;
  }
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
    clearTimeout(typing.current);
    if ((ink || stub || threads) && !entity) typing.current = setTimeout(() => setPaused(text), PAUSE);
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

  const mine = other === null || entry.deleted;
  const portraits = !bare && mine && (
    <Portraits entryId={id} name={entity ? entity.name : title.trim() || entry.title} locked={entry.deleted} />
  );
  const kind = !entity && !bare && (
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
  );
  const deleted = entry.deleted && <span className="at-meta">Deleted</span>;
  const views = onFocusMode && (
    <>
      <button
        type="button"
        className="at-iconbtn"
        aria-label="Pop Out"
        title="Open in its own window"
        onClick={() => void act(() => popOut(id))}
      >
        <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
          <path d="M9 2h5v5M14 2 7 9M12 10v4H2V4h4" />
        </svg>
      </button>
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
    </>
  );
  const tools = (transcribe || views) && (
    <div className="app-tools app-new">
      {transcribe}
      {views}
    </div>
  );
  const heading = (
    <>
      <h2 className="app-heading">
        <textarea
          className="at-field at-titlefield"
          rows={1}
          aria-label={entity ? "Name" : "Title"}
          name="title"
          autoComplete="off"
          value={title}
          aria-invalid={problem.title !== ""}
          onFocus={() => {
            if (title.trim() !== "") goodTitle.current = title;
          }}
          onChange={(e) => {
            const text = e.currentTarget.value.replace(/\s*[\r\n]+\s*/g, " ");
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
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.closest("article")?.querySelector<HTMLElement>(`${SHOWN} .cm-content`)?.focus();
          }}
        />
      </h2>
      {problem.title && <Status text={`${problem.title} The last one is kept.`} />}
    </>
  );
  const numbered = (
    <>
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
    </>
  );
  const decided = (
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
  );
  const badNumber = problem.number && <Status text={`${problem.number} The last one is kept.`} />;
  const session = !entity && !bare && entry.type === "session";
  const theory = !entity && !bare && entry.type === "theory";
  const notices = (
    <>
      {conflict && <Status text={conflict} onDismiss={() => setConflict("")} />}
      {notice && <Status text={notice} onDismiss={() => setNotice("")} />}
      {known.error && <Status text={known.error} />}
    </>
  );
  const editing = (page: Page) =>
    Editor && (
      <Editor
        {...page}
        entities={known.ready ? known.entities : null}
        onFollow={(target, write) => void follow(target, write)}
        typeOf={(key) => known.types.find((t) => t.key === key)?.name ?? key}
      />
    );
  const writing = (
    <Versions
      key={entry.id}
      id={entry.id}
      ai={settings.ai && !entry.deleted}
      settings={settings}
      style={appearanceStyle(settings.editor)}
      own={{ loaded, landing, onChange: write }}
      edit={editing}
      onShow={setOther}
    >
      {able && (
        <Transcribe
          entry={entry.id}
          date={entry.type === "session" ? date : ""}
          open={transcribing}
          onClose={() => {
            setTranscribing(false);
            opener.current?.focus();
          }}
        />
      )}
    </Versions>
  );
  const moods = <MoodPicker label="Mood" value={reflection.mood} onChange={(mood) => reflect({ mood })} />;
  const reflecting = (
    <>
      {!threads && moods}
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
    </>
  );
  const foot = !bare && mine && (
    <div
    className="app-actions"
    ref={footer}
    data-escape={confirming || undefined}
    onClick={() => (pressed.current = true)}
    onKeyDown={(e) => {
      if (e.key === "Escape") setConfirming(false);
    }}
  >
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
        <Action icon="reset" worded onClick={() => void restore(newKey ?? undefined)}>
          Restore {noun}
        </Action>
      </>
    ) : confirming ? (
      <>
        <span className="at-meta">Delete this {noun.toLowerCase()}? You can restore it later from “Include deleted{" "}
          {entity ? "entities" : "entries"}”.</span>
        <Action
          icon="delete"
          worded
          onClick={() => {
            setConfirming(false);
            void act(() => deleteEntry(id));
          }}
        >
          Delete
        </Action>
        <Action icon="close" worded onClick={() => setConfirming(false)}>
          Keep
        </Action>
      </>
    ) : (
      <Action icon="delete" onClick={() => setConfirming(true)}>
        Delete {noun}
      </Action>
    )}
  </div>
  );
  if (ink && entity) {
    return (
      <section className="app-leaf at-leaf-right ink-entity" aria-label="Entity" data-scroll="page" tabIndex={-1} onBlur={flush}>
        <article>
          <InkBand
            entity={entity}
            known={known}
            onOpen={onOpenEntity}
            onBack={onBack}
            onCreate={onCreate}
            tools={tools}
          >
            {heading}
          </InkBand>
          <div className="ink-facts">
            <EntityFacts
              entity={{ ...entity, deleted: entry.deleted }}
              known={known}
              reflections={settings.reflections}
              onEdit={editFacts}
              onSave={async () => buffer.current?.flush()}
              onOpen={onOpenEntry}
              banded
            >
              <div className="ink-notices">
                {deleted}
                {notices}
              </div>
              <section className="ink-card">
                <h2 className="at-sechead">Your Notes</h2>
                {writing}
              </section>
            </EntityFacts>
            <div className="ink-foot">
              {portraits}
              {foot}
            </div>
          </div>
        </article>
      </section>
    );
  }
  if (ink) {
    const note = (
      <article className="at-entry" onBlur={flush}>
        {heading}
        <div className="app-actions">
          {kind}
          {session && numbered}
          {theory && decided}
          {deleted}
          {tools}
        </div>
        {badNumber}
        {notices}
        {writing}
        {mine && session && settings.reflections && (
          <details className="at-reflection">
            <summary className="at-row">
              <span className="md-fold" aria-hidden="true">
                <svg viewBox="0 0 16 16">
                  <path d="m4 6 4 4 4-4" />
                </svg>
              </span>
              <span className="at-title">Reflection</span>
              <MoodFace mood={reflection.mood} />
            </summary>
            {reflecting}
          </details>
        )}
        {portraits}
        {foot}
      </article>
    );
    return (
      <div className="ink-open">
        {note}
        <InkNote text={other ?? paused} known={known} onOpen={onOpenEntity} />
      </div>
    );
  }
  if (entity && layout === "book" && isThreads(settings)) {
    return (
      <article className="threads-entity" data-scroll="page" onBlur={flush}>
        <EntityFacts
          entity={{ ...entity, deleted: entry.deleted }}
          known={known}
          reflections={settings.reflections}
          onEdit={editFacts}
          onSave={async () => buffer.current?.flush()}
          onOpen={onOpenEntry}
          onBack={onBack}
          arrange={({ back, kind, looks, mentioned, key }) => (
            <>
              <div className="threads-head">
                {heading}
                {kind}
                {deleted}
                {back}
              </div>
              <div className="threads-notices">{notices}</div>
              <section className="threads-sheet" aria-label="Entity">
                {portraits}
                {looks}
                {key}
              </section>
              <section className="threads-sheet at-leaf-right" aria-label="Entity text" tabIndex={-1}>
                <div className="threads-tools">
                  <h2>Your notes</h2>
                  {tools}
                </div>
                {writing}
                {foot}
              </section>
              <div className="threads-side">
                <section className="threads-sheet">{mentioned}</section>
                <TiedTo id={id} known={known} onOpen={onOpenEntity} />
              </div>
            </>
          )}
        />
      </article>
    );
  }
  const reflected = session && settings.reflections;
  const article = (
    <article className="at-entry" onBlur={flush}>
      <div className="app-actions">
        {kind}
        {deleted}
        {!stub && !stubEntity && !threads && tools}
      </div>
      {heading}
      <div className="at-orn">
        <i />
      </div>
      {session && <div className="app-actions">{numbered}</div>}
      {badNumber}
      {theory && <div className="app-actions">{decided}</div>}
      {notices}
      {entity && layout !== "book" && portraits}
      {writing}
      {mine && reflected && !stub && (
        <section className="at-reflection">
          <h3 className="at-sechead">Reflection</h3>
          {reflecting}
        </section>
      )}
      {!entity && portraits}
      {foot}
    </article>
  );
  if (stub) {
    const side = (
      <div className="stub-side" onBlur={flush}>
        <InkNote text={other ?? paused} known={known} onOpen={onOpenEntity} />
        {reflected && (
          <section className="stub-sand stub-reflection" aria-labelledby="stub-reflection">
            <h2 id="stub-reflection">Reflection</h2>
            {reflecting}
          </section>
        )}
      </div>
    );
    return (
      <StubPage side={side} buttons={buttons}>
        {article}
      </StubPage>
    );
  }
  if (threads) {
    const toReflection = () => {
      const part = footer.current?.closest("article")?.querySelector(".at-reflection");
      part?.scrollIntoView?.();
      part?.querySelector("textarea")?.focus({ preventScroll: true });
    };
    return (
      <ThreadsNote id={id} text={other ?? paused} known={known} onOpen={onOpenEntity} onOpenEntry={onOpenEntry}>
        {article}
        {bar(
          reflected && (
            <>
              {moods}
              {mine && (
                <button type="button" className="at-textlink" onClick={toReflection}>
                  Reflection
                </button>
              )}
            </>
          ),
        )}
      </ThreadsNote>
    );
  }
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
      {stubEntity ? (
        <StubPage label="Entity text" buttons={buttons}>
          {article}
        </StubPage>
      ) : (
        <section className="app-leaf at-leaf-right" aria-label="Entity text" data-scroll="page" tabIndex={-1}>
          {article}
        </section>
      )}
    </>
  );
}
