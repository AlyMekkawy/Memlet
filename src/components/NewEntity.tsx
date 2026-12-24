import { useRef, useState } from "react";
import { messageOf } from "../api/campaign";
import { createEntity } from "../api/entities";
import { type Entities, nameTaken, suggestKey } from "../state/entities";
import Action from "./Action";

type Known = Pick<Entities, "entities" | "types">;
type Props = Known & { onCreated: (id: string) => void; onCancel: () => void };

export default function NewEntity({ entities, types, onCreated, onCancel }: Props) {
  return (
    <>
      <h2 className="app-page-title">New Entity</h2>
      <div className="at-orn">
        <i />
      </div>
      <EntityForm
        entities={entities}
        types={types}
        action="Create Entity"
        onSubmit={async (name, key, type) => onCreated((await createEntity(name, key, type)).entry.id)}
        onCancel={onCancel}
      />
    </>
  );
}

type FormProps = Known & {
  start?: string;
  action: string;
  onSubmit: (name: string, key: string, type: string) => Promise<void>;
  onCancel: () => void;
};

export function EntityForm({ entities, types, start = "", action, onSubmit, onCancel }: FormProps) {
  const [name, setName] = useState(start);
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const [type, setType] = useState("character");
  const [status, setStatus] = useState("");
  const busy = useRef(false);
  const key = ownKey ?? suggestKey(name, entities);
  const taken = nameTaken(key, entities);

  async function create() {
    if (busy.current) return;
    busy.current = true;
    try {
      await onSubmit(name, key, type);
    } catch (e) {
      setStatus(messageOf(e));
    } finally {
      busy.current = false;
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <div className="app-actions">
        <input
          className="at-field at-grow"
          aria-label="Name"
          name="name"
          autoComplete="off"
          placeholder="Name…"
          autoFocus
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <select
          className="at-select"
          aria-label="Type"
          value={type}
          onChange={(e) => setType(e.currentTarget.value)}
        >
          {types.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <label className="at-group-label at-noteline">
        Lookup key
        <input
          className="at-field at-wide"
          name="key"
          autoComplete="off"
          value={key}
          onChange={(e) => setOwnKey(e.currentTarget.value)}
        />
      </label>
      <p className="at-meta">Typing [[{key || "lookup key"}]] in any entry links to this entity.</p>
      {taken && <p className="at-meta app-status">{taken}</p>}
      <div className="app-actions">
        <Action icon="save" worded type="submit">
          {action}
        </Action>
        <Action icon="close" worded onClick={onCancel}>
          Cancel
        </Action>
      </div>
      {status && (
        <p className="at-meta app-status" role="alert">
          {status}
        </p>
      )}
    </form>
  );
}
