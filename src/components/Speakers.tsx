import { useEffect, useId, useRef, useState } from "react";
import { getSettings, updateSettings } from "../api/campaign";
import { listed, nameable, voicesOf } from "../state/jobs";
import Action from "./Action";

type Props = { text: string; onRename: (names: Map<string, string>) => void; onFind: (time: string) => void };

export default function Speakers({ text, onRename, onFind }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(new Map<string, string>());
  const [joined, setJoined] = useState<string[][] | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const toggle = useRef<HTMLButtonElement>(null);
  const list = useId();
  const voices = open ? voicesOf(text) : [];

  useEffect(() => {
    if (open) getSettings().then((settings) => setPeople(settings.people), () => undefined);
  }, [open]);

  const names = new Map(
    voices.flatMap(({ name }): [string, string][] => {
      const to = nameable(typed.get(name) ?? "");
      return to && to !== name ? [[name, to]] : [];
    }),
  );

  function close() {
    setOpen(false);
    setTyped(new Map());
    setJoined(null);
    toggle.current?.focus();
  }

  function save(sure: boolean) {
    const groups = new Map<string, string[]>();
    voices.forEach(({ name }) => {
      const to = names.get(name) ?? name;
      groups.set(to, [...(groups.get(to) ?? []), name]);
    });
    const joins = [...groups.values()].filter((group) => group.length > 1);
    if (joins.length > 0 && !sure) {
      setJoined(joins);
      return;
    }
    if (names.size > 0) {
      onRename(names);
      void updateSettings({ people: [...new Set(names.values())] }).catch(() => undefined);
    }
    close();
  }

  return (
    <>
      <Action ref={toggle} icon="name" worded aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        Name the Speakers
      </Action>
      {open && (
        <form
          className="at-confirm app-speakers"
          aria-label="Speakers"
          data-escape
          onSubmit={(e) => {
            e.preventDefault();
            save(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <ul className="app-list">
            {voices.map(({ name, lines, time, quote }, n) => (
              <li key={n}>
                <label className="at-check-label">
                  <span className="app-speaker">{name}</span>
                  <input
                    className="at-field"
                    aria-label={`New name for ${name}`}
                    placeholder="New name"
                    autoComplete="off"
                    autoFocus={n === 0}
                    list={list}
                    value={typed.get(name) ?? ""}
                    onChange={(e) => {
                      setJoined(null);
                      setTyped(new Map(typed).set(name, e.currentTarget.value));
                    }}
                  />
                </label>
                <p className="at-meta app-quote">
                  <span>{lines === 1 ? "1 line" : `${lines} lines`}, for example “{quote}”</span>{" "}
                  <Action icon="scan" worded aria-label={`Find ${name} at ${time}`} onClick={() => onFind(time)}>
                    {time}
                  </Action>
                </p>
              </li>
            ))}
          </ul>
          <datalist id={list}>
            {people.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {joined?.map((group) => (
            <p key={group[0]} className="at-meta app-status" role="alert">
              {`${listed(group)} become one speaker. This can't be undone.`}
            </p>
          ))}
          {joined ? (
            <div key="joined" className="app-actions">
              <Action
                icon="close"
                worded
                autoFocus
                onClick={(e) => {
                  e.currentTarget.closest("form")?.querySelector("input")?.focus();
                  setJoined(null);
                }}
              >
                Keep Apart
              </Action>
              <Action icon="save" worded onClick={() => save(true)}>
                Join and Save
              </Action>
            </div>
          ) : (
            <div key="save" className="app-actions">
              <Action icon="save" worded type="submit" disabled={names.size === 0}>
                Save Names
              </Action>
              <Action icon="close" worded onClick={close}>
                Cancel
              </Action>
            </div>
          )}
        </form>
      )}
    </>
  );
}
