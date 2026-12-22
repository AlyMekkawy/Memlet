import { useState } from "react";
import type { EntityType } from "../api/bindings/EntityType";
import { messageOf } from "../api/campaign";
import { deleteEntityType, saveEntityType } from "../api/entities";

export default function EntityTypes({ types }: { types: EntityType[] }) {
  const [added, setAdded] = useState("");
  const [status, setStatus] = useState("");

  async function run(action: () => Promise<unknown>) {
    setStatus("");
    try {
      await action();
      return true;
    } catch (e) {
      setStatus(messageOf(e));
      return false;
    }
  }

  return (
    <section className="at-types" aria-label="Entity types">
      <p className="at-meta">
        Built in:{" "}
        {types
          .filter((t) => t.builtIn)
          .map((t) => t.name)
          .join(", ")}
      </p>
      {types
        .filter((t) => !t.builtIn)
        .map((t) => (
          <div key={`${t.key} ${t.name}`} className="app-actions">
            <input
              className="at-field"
              aria-label={`Rename ${t.name}`}
              autoComplete="off"
              defaultValue={t.name}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={(e) => {
                const field = e.currentTarget;
                if (field.value.trim() === t.name) return;
                void run(() => saveEntityType(field.value, t.key)).then((ok) => {
                  if (!ok) field.value = t.name;
                });
              }}
            />
            <button
              type="button"
              className="at-textlink"
              aria-label={`Delete ${t.name}`}
              onClick={() => void run(() => deleteEntityType(t.key))}
            >
              Delete
            </button>
          </div>
        ))}
      <form
        className="app-actions"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => saveEntityType(added)).then((ok) => ok && setAdded(""));
        }}
      >
        <input
          className="at-field"
          aria-label="New type"
          autoComplete="off"
          placeholder="New type…"
          value={added}
          onChange={(e) => setAdded(e.currentTarget.value)}
        />
        <button type="submit" className="at-textlink">
          Add Type
        </button>
      </form>
      {status && (
        <p className="at-meta app-status" role="alert">
          {status}
        </p>
      )}
    </section>
  );
}
