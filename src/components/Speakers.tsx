import { useEffect, useId, useRef, useState } from "react";
import { getSettings, messageOf, updateSettings } from "../api/campaign";
import { addAvatars, pickImages, removeAvatar } from "../api/images";
import { listed, nameable, voicesOf } from "../state/jobs";
import Action from "./Action";
import Avatar, { DRAWN_FACES, faceName, faceOf } from "./Avatar";
import { reasons } from "./Portraits";
import Status, { Confirm } from "./Status";

type Faces = { [who in string]: string };
type Props = {
  text: string;
  theme: string;
  faces: Faces;
  avatars: string[];
  onSave: (names: Map<string, string>, faces: Faces) => void;
  onFind: (time: string) => void;
};

export default function Speakers({ text, theme, faces, avatars, onSave, onFind }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(new Map<string, string>());
  const [joined, setJoined] = useState<string[][] | null>(null);
  const [people, setPeople] = useState<string[]>([]);
  const [picked, setPicked] = useState<Faces>({});
  const [picking, setPicking] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const pickers = useRef(new Map<string, HTMLButtonElement | null>());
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

  const everyone = voices.map(({ name }) => name);
  const face = (name: string) => picked[name] ?? faceOf(faces, everyone, name);
  const own = [...new Set([...avatars, ...added])];

  const called = (each: string) => (own.includes(each) ? `your own picture ${own.indexOf(each) + 1}` : faceName(each, theme));

  function pick(name: string, next: string) {
    setPicked({ ...picked, [name]: next });
    choose(null);
    pickers.current.get(name)?.focus();
  }

  function choose(name: string | null) {
    setPicking(name);
    setRemoving(null);
  }

  async function remove(name: string, gone: string) {
    setNotice("");
    setRemoving(null);
    pickers.current.get(name)?.focus();
    try {
      await removeAvatar(gone);
      setAdded((all) => all.filter((each) => each !== gone));
      setPicked((all) => Object.fromEntries(Object.entries(all).filter(([, each]) => each !== gone)));
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  async function upload(name: string) {
    setNotice("");
    try {
      const paths = await pickImages();
      if (paths.length === 0) return;
      const { added: made, refused } = await addAvatars(paths);
      setAdded([...added, ...made]);
      setNotice(reasons(refused));
      if (made.length > 0) pick(name, made[0]);
    } catch (e) {
      setNotice(messageOf(e));
    }
  }

  function close() {
    setOpen(false);
    setPicked({});
    choose(null);
    setNotice("");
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
    const chosen: Faces = {};
    voices.forEach(({ name }) => (chosen[names.get(name) ?? name] ??= face(name)));
    onSave(names, chosen);
    if (names.size > 0) {
      void updateSettings({ people: [...new Set(names.values())] }).catch(() => undefined);
    }
    close();
  }

  return (
    <>
      <Action ref={toggle} icon="name" worded aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        Names and Avatars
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
                <button
                  ref={(button) => void pickers.current.set(name, button)}
                  type="button"
                  className="at-face-now"
                  aria-expanded={picking === name}
                  aria-label={`Avatar of ${name}: ${faceName(face(name), theme)}`}
                  title="Change the avatar"
                  onClick={() => choose(picking === name ? null : name)}
                >
                  <Avatar face={face(name)} theme={theme} />
                </button>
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
                {picking === name && (
                  <div className="at-faces" role="group" aria-label={`Avatars for ${name}`}>
                    {[...DRAWN_FACES, ...own].map((each) => (
                      <span key={each}>
                        <button
                          type="button"
                          aria-label={called(each)}
                          title={called(each)}
                          aria-pressed={each === face(name)}
                          onClick={() => pick(name, each)}
                        >
                          <Avatar face={each} theme={theme} />
                        </button>
                        {own.includes(each) && (
                          <button
                            type="button"
                            className="at-iconbtn"
                            aria-label={`Remove ${called(each)}`}
                            title={`Remove ${called(each)}`}
                            onClick={() => setRemoving(each)}
                          >
                            <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
                              <path d="M3 3l10 10M13 3 3 13" />
                            </svg>
                          </button>
                        )}
                      </span>
                    ))}
                    <Action icon="picture" worded onClick={() => void upload(name)}>
                      Add Your Own…
                    </Action>
                    {removing && (
                      <Confirm
                        key={removing}
                        label={`Remove ${called(removing)}`}
                        action="Remove"
                        onYes={() => void remove(name, removing)}
                        onNo={() => {
                          setRemoving(null);
                          pickers.current.get(name)?.focus();
                        }}
                      >
                        <Avatar face={removing} theme={theme} /> Remove this picture? Speakers who have it get a drawing again, in every
                        transcript. Its file stays in the campaign folder.
                      </Confirm>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <datalist id={list}>
            {people.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {notice && <Status text={notice} onDismiss={() => setNotice("")} />}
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
              <Action icon="save" worded type="submit" disabled={names.size === 0 && Object.keys(picked).length === 0}>
                Save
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
