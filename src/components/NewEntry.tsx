import { useRef, useState } from "react";
import type { EntryType } from "../api/bindings/EntryType";
import { messageOf } from "../api/campaign";
import { createEntry } from "../api/entries";

type Props = { onCreated: (id: string) => void; onCancel: () => void };

export default function NewEntry({ onCreated, onCancel }: Props) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState<EntryType>("note");
  const [status, setStatus] = useState("");
  const busy = useRef(false);

  async function create() {
    if (busy.current) return;
    if (title.trim() === "") {
      setStatus("Give the entry a title.");
      return;
    }
    busy.current = true;
    try {
      onCreated((await createEntry(type, title)).entry.id);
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
      <h2 className="app-page-title">New Entry</h2>
      <div className="at-orn">
        <i />
      </div>
      <div className="app-actions">
        <input
          className="at-field at-grow"
          aria-label="Title"
          name="title"
          autoComplete="off"
          placeholder="Title…"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
        <select
          className="at-select"
          aria-label="Type"
          value={type}
          onChange={(e) => setType(e.currentTarget.value as EntryType)}
        >
          <option value="note">Note</option>
          <option value="theory">Theory</option>
          <option value="session">Session</option>
        </select>
      </div>
      <div className="app-actions">
        <button type="submit" className="at-textlink">
          Create Entry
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
