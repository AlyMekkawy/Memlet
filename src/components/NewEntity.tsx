import { useRef, useState } from "react";
import { messageOf } from "../api/campaign";
import { createEntity } from "../api/entities";
import { type Entities, nameTaken, suggestKey } from "../state/entities";

type Props = Pick<Entities, "entities" | "types"> & { onCreated: (id: string) => void; onCancel: () => void };

export default function NewEntity({ entities, types, onCreated, onCancel }: Props) {
  const [name, setName] = useState("");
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
      onCreated((await createEntity(name, key, type)).entry.id);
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
      <h2 className="app-page-title">New Entity</h2>
      <div className="at-orn">
        <i />
      </div>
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
        <button type="submit" className="at-textlink">
          Create Entity
        </button>
        <button type="button" className="at-textlink" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {status && (
        <p className="at-meta app-status" role="alert">
          {status}
        </p>
      )}
    </form>
  );
}
