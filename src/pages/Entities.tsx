import { type KeyboardEvent, type MouseEvent, useRef, useState } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import { imageUrl } from "../api/images";
import Action from "../components/Action";
import Bar from "../components/Bar";
import EntityTypes from "../components/EntityTypes";
import EntryPage from "../components/EntryPage";
import NewEntity from "../components/NewEntity";
import Paige from "../components/Paige";
import { usePortraits } from "../components/Portraits";
import Strings from "../components/Strings";
import StubPanel from "../components/StubPanel";
import { Why } from "../components/Ties";
import { arrows } from "../state/entries";
import { useEntities } from "../state/entities";
import { type Keeping, type Landing, useKeep } from "../state/places";
import { isStub, isThreads } from "../state/settings";
import { NEW } from "../state/shortcuts";
import { countOf, useTies } from "../state/ties";

const PANEL = 1100;
const BOARD = 640;

type Props = Keeping & {
  entryId: string | null;
  creating: boolean;
  settings: Settings;
  landing: Landing;
  onCreate: () => void;
  onOpen: (id: string | null, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  onFocusMode: () => void;
  onFocusOn?: (id: string) => void;
  onNew?: () => void;
};

export default function Entities({ kept, keep, entryId, creating, settings, landing, onCreate, onOpen, onOpenEntry, onFocusMode, onFocusOn, onNew }: Props) {
  const known = useEntities();
  const portraits = usePortraits();
  const { entities, types } = known;
  const [query, setQuery] = useState(kept.query ?? "");
  const [type, setType] = useState(kept.type ?? "");
  const [deleted, setDeleted] = useState(kept.deleted ?? false);
  const [chosen, setChosen] = useState(kept.chosen ?? null);
  const [editing, setEditing] = useState(false);
  const [why, setWhy] = useState(kept.why ?? null);
  const left = useRef<string | null>(null);
  const stub = isStub(settings);
  const threads = isThreads(settings);
  const picks = stub || threads;
  const picked = entities.find((e) => e.entryId === chosen && (deleted || !e.deleted));
  const { ties, error: untied } = useTies(threads && !creating && !entryId ? picked : undefined, entities);

  const error = known.error || portraits.error || untied;

  useKeep(keep, { query, type, deleted, chosen, why });

  if (creating) {
    return <NewEntity entities={entities} types={types} onCreated={(id) => onOpen(id, true)} onCancel={() => onOpen(entryId, false)} />;
  }
  if (entryId) {
    return (
      <EntryPage
        key={entryId}
        id={entryId}
        settings={settings}
        known={known}
        layout="book"
        landing={landing}
        onFocusMode={onFocusMode}
        onOpenEntity={onOpen}
        onOpenEntry={onOpenEntry}
        onBack={() => onOpen(null, false)}
        onCreate={onCreate}
      />
    );
  }

  const reason = picked && ties.find((t) => t.entity.entryId === why);
  if (reason) {
    const back = () => {
      left.current = why;
      setWhy(null);
    };
    return <Why self={picked} tie={reason} known={known} onOpenEntry={onOpenEntry} onBack={back} />;
  }

  const wanted = query.trim().toLowerCase();
  const kind = types.some((t) => t.key === type) ? type : "";
  const shown = entities
    .filter(
      (e) => (deleted || !e.deleted) && (kind === "" || e.typeKey === kind) && e.name.toLowerCase().includes(wanted),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const empty = (known.ready || error !== "") && shown.length === 0;
  const pictures = new Map(portraits.value.filter((p) => p.primary).map((p) => [p.entryId, p.id]));
  const typeName = (key: string) => types.find((t) => t.key === key)?.name ?? key;

  const lit = threads && picked && shown.includes(picked);

  const choose = (id: string) => {
    left.current = null;
    setChosen(id);
  };
  const picking = (e: EntitySummary) => ({
    "aria-pressed": e.entryId === chosen,
    onClick: (click: MouseEvent) => (window.innerWidth < (threads ? BOARD : PANEL) ? onOpen(e.entryId, click.detail === 0) : choose(e.entryId)),
    onDoubleClick: () => onOpen(e.entryId, false),
    onKeyDown: (key: KeyboardEvent) => {
      if (key.key !== "Enter") return;
      key.preventDefault();
      onOpen(e.entryId, true);
    },
  });
  const pinOf = (e: EntitySummary) => {
    if (!lit) return null;
    if (e === picked) return <i className="threads-pin" data-pin={e.entryId} aria-hidden="true" />;
    return ties.some((t) => t.entity.id === e.id) && <i className="threads-pin" data-tie={picked.entryId} aria-hidden="true" />;
  };
  const tagOf = (e: EntitySummary) => {
    const tie = lit && ties.find((t) => t.entity.id === e.id);
    return (
      tie && (
        <button
          type="button"
          className="threads-tag"
          aria-label={`Why ${picked.name} and ${e.name} are tied: ${countOf(tie)}`}
          autoFocus={left.current === e.entryId}
          onClick={() => setWhy(e.entryId)}
        >
          {countOf(tie)}
        </button>
      )
    );
  };

  const editTypes = (
    <Action icon="edit" aria-expanded={editing} onClick={() => setEditing(!editing)}>
      Edit Types
    </Action>
  );

  const cards = (
    <ul className="app-list at-cards" aria-label="Entities">
      {shown.map((e) => stub ? (
        <li key={e.id}>
          <button
            type="button"
            className="at-card"
            data-row={e.entryId}
            {...picking(e)}
          >
            <span className="ink-circle" data-kind={e.typeKey} aria-hidden="true">
              {pictures.has(e.entryId) ? (
                <img src={imageUrl(pictures.get(e.entryId) as string)} alt="" loading="lazy" draggable={false} />
              ) : (
                typeName(e.typeKey)
              )}
            </span>
            <span className="at-title">{e.name}</span>{" "}
            <span className="at-meta">{e.deleted ? `${typeName(e.typeKey)} · Deleted` : typeName(e.typeKey)}</span>{" "}
            {e.description && <span className="at-sub">{e.description}</span>}
          </button>
        </li>
      ) : (
        <li key={e.id}>
          <button
            type="button"
            className="at-card"
            data-row={e.entryId}
            onClick={(click) => onOpen(e.entryId, click.detail === 0)}
            {...(threads && picking(e))}
          >
            {pinOf(e)}
            {pictures.has(e.entryId) && (
              <img
                className="at-card-picture"
                src={imageUrl(pictures.get(e.entryId) as string)}
                alt={`Picture of ${e.name}`}
                loading="lazy"
                draggable={false}
              />
            )}
            <span className="at-meta">{e.deleted ? `${typeName(e.typeKey)} · Deleted` : typeName(e.typeKey)}</span>
            <span className="at-title">{e.name}</span>
            {e.description && <span className="at-sub">{e.description}</span>}
          </button>
          {tagOf(e)}
        </li>
      ))}
    </ul>
  );
  const include = (
    <label className="at-check-label app-last">
      <input
        type="checkbox"
        className="at-check"
        checked={deleted}
        onChange={(e) => setDeleted(e.currentTarget.checked)}
      />
      Include deleted entities
    </label>
  );

  const list = (
    <section className={stub ? "stub-list" : undefined} onKeyDown={arrows}>
      <h2 className="app-page-title">Entities</h2>
      <div className="at-orn">
        <i />
      </div>
      {picks && (
        <div className="stub-chips" role="group" aria-label="Filter by type">
          <button type="button" className="stub-chip" aria-pressed={kind === ""} onClick={() => setType("")}>
            All
          </button>
          {types.map((t) => (
            <button key={t.key} type="button" className="stub-chip" data-kind={t.key} aria-pressed={kind === t.key} onClick={() => setType(t.key)}>
              {t.name}
            </button>
          ))}
          {editTypes}
        </div>
      )}
      <div className="app-actions app-filter">
        <input
          type="search"
          className="at-field at-grow"
          aria-label="Filter by name"
          name="filter"
          placeholder="Filter by name…"
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        {!picks && (
          <>
            <select
              className="at-select"
              aria-label="Filter by type"
              value={kind}
              onChange={(e) => setType(e.currentTarget.value)}
            >
              <option value="">All Types</option>
              {types.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.name}
                </option>
              ))}
            </select>
            {editTypes}
            <Action icon="add" onClick={onCreate}>
              New Entity
            </Action>
          </>
        )}
      </div>
      {editing && <EntityTypes types={types} />}
      {error && (
        <p className="at-meta app-status" role="alert">
          {error}
        </p>
      )}
      {threads ? (
        <div className="threads-board">
          <Strings />
          {cards}
        </div>
      ) : (
        cards
      )}
      {empty && <Paige mood={error ? "worried" : "idle"} />}
      {empty && !error && <p className="at-meta app-status">No entities here.</p>}
      {stub && (
        <div className="stub-bar">
          <button type="button" className="at-btn" title={NEW} onClick={onNew}>
            New Note
          </button>
          <button type="button" className="at-textlink" onClick={onCreate}>
            New Entity
          </button>
        </div>
      )}
      {threads ? (
        <Bar>
          {include}
          <button type="button" className="at-btn" onClick={onCreate}>
            New Entity
          </button>
        </Bar>
      ) : (
        include
      )}
    </section>
  );

  if (!picks) return list;
  return (
    <div className="stub-entities">
      {list}
      {entities.length > 0 && (
        <StubPanel
          entity={picked}
          type={picked ? typeName(picked.typeKey) : ""}
          picture={picked && pictures.get(picked.entryId)}
          reflections={settings.reflections}
          onOpen={onOpen}
          onFocus={onFocusOn}
          onOpenEntry={onOpenEntry}
        />
      )}
    </div>
  );
}
