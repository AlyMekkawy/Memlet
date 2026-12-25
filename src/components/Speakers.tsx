import { useState } from "react";
import { nameable, speakersOf } from "../state/jobs";
import Action from "./Action";

type Props = { text: string; onRename: (from: string, to: string) => void };

export default function Speakers({ text, onRename }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const speakers = speakersOf(text);
  if (speakers.length === 0) return null;
  return (
    <>
      <Action icon="name" worded aria-expanded={open} onClick={() => setOpen(!open)}>
        Name the Speakers
      </Action>
      {open && (
        <ul className="app-list app-speakers" aria-label="Speakers">
          {speakers.map((who) => {
            const to = nameable(typed[who] ?? "");
            const join = to !== who && speakers.includes(to);
            return (
              <li key={who} className="app-actions">
                <span className="at-meta">{who}</span>
                <input
                  className="at-field"
                  aria-label={`New name for ${who}`}
                  autoComplete="off"
                  value={typed[who] ?? ""}
                  onChange={(e) => setTyped({ ...typed, [who]: e.currentTarget.value })}
                />
                <Action
                  icon="save"
                  worded
                  disabled={to === "" || to === who}
                  onClick={() => {
                    onRename(who, to);
                    setTyped({ ...typed, [who]: "" });
                  }}
                >
                  {join ? `Join with ${to}` : "Rename"}
                </Action>
                {join && <span className="at-meta">These two become one speaker. This can't be undone.</span>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
