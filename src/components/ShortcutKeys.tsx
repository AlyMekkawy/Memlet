import { useState } from "react";
import {
  comboOf,
  DEFAULTS,
  LATER,
  NEW,
  BACK,
  problemWith,
  type ShortcutPage,
  type Shortcuts,
  shortcutsOf,
} from "../state/shortcuts";

type Props = { saved: Partial<Shortcuts>; onChange: (shortcuts: Partial<Shortcuts>) => void };

export default function ShortcutKeys({ saved, onChange }: Props) {
  const [problem, setProblem] = useState("");
  const now = shortcutsOf(saved);

  function set(page: ShortcutPage, combo: string | null) {
    const found = combo === null ? "" : problemWith(combo, page, now);
    setProblem(found);
    if (!found) onChange({ ...saved, [page]: combo });
  }

  return (
    <>
      <p className="at-meta">
        Click a field and press the keys you want. New Entry is always {NEW}, Back is always {BACK}, and Ctrl+Enter opens
        the link at your cursor.
      </p>
      {problem && (
        <p className="at-meta app-status" role="alert">
          {problem}
        </p>
      )}
      <ul className="app-list at-keys">
        {(Object.keys(DEFAULTS) as ShortcutPage[]).map((page) => (
          <li key={page}>
            <label className="at-check-label">
              <span>{page}</span>
              <input
                className="at-field"
                name={`keys${page}`}
                data-keys
                readOnly
                size={14}
                placeholder="None"
                value={now[page] ?? ""}
                onKeyDown={(e) => {
                  if (["Tab", "Escape"].includes(e.key)) return;
                  e.preventDefault();
                  const combo = comboOf(e.nativeEvent);
                  if (combo) set(page, combo);
                }}
              />
            </label>
            {now[page] !== null && (
              <button
                type="button"
                className="at-textlink"
                aria-label={`Clear the ${page} shortcut`}
                onClick={() => set(page, null)}
              >
                Clear
              </button>
            )}
            {LATER.includes(page) && <span className="at-meta">Not available yet</span>}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="at-textlink"
        onClick={() => {
          setProblem("");
          onChange({});
        }}
      >
        Reset Shortcuts
      </button>
    </>
  );
}
