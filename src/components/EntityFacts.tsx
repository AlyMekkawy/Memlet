import { type ReactNode, useCallback, useState } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { messageOf } from "../api/campaign";
import { keyUsers, listMentions, renameKey } from "../api/entities";
import { onEntryChanged } from "../api/entries";
import { type Entities, nameTaken } from "../state/entities";
import { useReloading } from "../state/entries";
import Action from "./Action";
import EntryRow from "./EntryRow";

const NONE: EntrySummary[] = [];

type Props = {
  entity: EntitySummary;
  known: Entities;
  reflections: boolean;
  onEdit: (part: { typeKey?: string; description?: string }) => void;
  onSave: () => Promise<void>;
  onOpen: (entry: EntrySummary, write: boolean) => void;
  onBack?: () => void;
  children?: ReactNode;
  banded?: boolean;
  arrange?: (parts: Record<"back" | "kind" | "looks" | "mentioned" | "key", ReactNode>) => ReactNode;
};

export default function EntityFacts({ entity, known, reflections, onEdit, onSave, onOpen, onBack, children, banded, arrange }: Props) {
  const read = useCallback(() => listMentions(entity.entryId), [entity.entryId]);
  const { types } = known;
  const { value: mentions, error } = useReloading(read, NONE, onEntryChanged);

  const looks = (
    <label className="at-group-label at-noteline">
      Visual description
      <textarea
        className="at-field at-lines"
        name="description"
        rows={2}
        disabled={entity.deleted}
        value={entity.description}
        onChange={(e) => onEdit({ description: e.currentTarget.value })}
      />
    </label>
  );
  const mentioned = (
    <>
      <h2 className="at-sechead">
        Mentioned In <span className="at-count">{mentions.length}</span>
      </h2>
      <ul className="app-list">
        {mentions.map((entry) => (
          <EntryRow key={entry.id} entry={entry} reflections={reflections} onOpen={onOpen} />
        ))}
      </ul>
      {mentions.length === 0 && !error && (
        <p className="at-meta app-status">
          {entity.deleted ? "Links to a deleted entity are unknown." : `No entry links here yet. Type [[${entity.key}]] in one.`}
        </p>
      )}
      {error && (
        <p className="at-meta app-status" role="alert">
          {error}
        </p>
      )}
    </>
  );

  const back = onBack && (
    <Action icon="list" onClick={onBack}>
      All Entities
    </Action>
  );
  const kind = (
    <select
      className="at-stamp"
      aria-label="Entity type"
      disabled={entity.deleted}
      value={entity.typeKey}
      onChange={(e) => onEdit({ typeKey: e.currentTarget.value })}
    >
      {types.map((t) => (
        <option key={t.key} value={t.key}>
          {t.name}
        </option>
      ))}
      {!types.some((t) => t.key === entity.typeKey) && <option value={entity.typeKey}>{entity.typeKey}</option>}
    </select>
  );
  const key = <LookupKey key={entity.key} entity={entity} known={known} onSave={onSave} />;
  if (arrange) return arrange({ back, kind, looks, mentioned, key });

  return (
    <>
      {back}
      <div className="app-actions">{kind}</div>
      {children}
      {banded ? (
        <>
          <section className="ink-card ink-dark">{mentioned}</section>
          {looks}
        </>
      ) : (
        <>
          {looks}
          {mentioned}
        </>
      )}
      {key}
    </>
  );
}

function LookupKey({ entity, known, onSave }: Pick<Props, "entity" | "known" | "onSave">) {
  const [key, setKey] = useState(entity.key);
  const [users, setUsers] = useState<EntrySummary[] | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const changed = key.trim().toLowerCase() !== entity.key;
  const taken = changed && nameTaken(key, known.entities, entity.id);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await onSave();
      await action();
    } catch (e) {
      setUsers(null);
      setNotice(messageOf(e));
    }
    setBusy(false);
  }

  const change = () => run(() => renameKey(entity.entryId, key));
  const preview = () =>
    run(async () => {
      const found = await keyUsers(entity.entryId, key);
      if (found.length === 0) await renameKey(entity.entryId, key);
      else setUsers(found);
    });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (changed && !users) void preview();
      }}
    >
      <label className="at-group-label at-noteline">
        Lookup key
        <input
          className="at-field at-wide"
          name="key"
          autoComplete="off"
          disabled={entity.deleted}
          readOnly={users !== null}
          value={key}
          onChange={(e) => setKey(e.currentTarget.value)}
        />
      </label>
      {taken && <p className="at-meta app-status">{taken}</p>}
      {changed && !users && (
        <div className="app-actions">
          <Action icon="key" worded type="submit">
            Change Key…
          </Action>
        </div>
      )}
      {users && (
        <fieldset className="at-confirm" aria-label="Change the lookup key">
          <p className="at-meta">
            {users.length === 1 ? "This entry links" : `These ${users.length} entries link`} with [[{entity.key}]]. The
            links will change to [[{key.trim().toLowerCase()}]].
          </p>
          <ul className="app-list">
            {users.map((entry) => (
              <li key={entry.id}>
                {entry.title}
                {entry.deleted && <span className="at-meta"> Deleted</span>}
              </li>
            ))}
          </ul>
          <div className="app-actions">
            <Action icon="key" worded autoFocus onClick={() => void change()}>
              Change Key
            </Action>
            <Action
              icon="close"
              worded
              onClick={() => {
                setUsers(null);
                setKey(entity.key);
              }}
            >
              Cancel
            </Action>
          </div>
        </fieldset>
      )}
      {notice && (
        <p className="at-meta app-status" role="alert">
          {notice}
        </p>
      )}
    </form>
  );
}
