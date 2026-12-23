import { useRef, useState } from "react";
import type { Portrait } from "../api/bindings/Portrait";
import type { Refused } from "../api/bindings/Refused";
import { messageOf } from "../api/campaign";
import {
  addPortraits,
  imageUrl,
  listPortraits,
  movePortrait,
  onImagesChanged,
  pickImages,
  removePortrait,
  setPrimaryPortrait,
} from "../api/images";
import { useReloading } from "../state/entries";

const NONE: Portrait[] = [];

export const usePortraits = () => useReloading(listPortraits, NONE, onImagesChanged);

export const reasons = (refused: Refused[]) =>
  refused.map(({ name, reason }) => `“${name}” wasn't added. ${reason}`).join(" ");

type Props = { entryId: string; name: string; locked: boolean };

export default function Portraits({ entryId, name, locked }: Props) {
  const { value, error } = usePortraits();
  const [picked, setPicked] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState("");
  const busy = useRef(false);

  const owned = value.filter((p) => p.entryId === entryId);
  const at = owned.findIndex((p) => p.id === picked);
  const current = locked ? undefined : owned[at];

  async function run(action: () => Promise<unknown>) {
    if (busy.current) return;
    busy.current = true;
    setNotice("");
    try {
      await action();
    } catch (e) {
      setNotice(messageOf(e));
    }
    busy.current = false;
  }

  const add = () =>
    run(async () => {
      const paths = await pickImages();
      if (paths.length > 0) setNotice(reasons(await addPortraits(entryId, paths)));
    });

  function pick(id: string | null) {
    setPicked(id);
    setRemoving(false);
  }

  return (
    <section aria-label="Pictures">
      {owned.length > 0 && (
        <ul className="at-portraits">
          {owned.map((p, n) => (
            <li key={p.id}>
              <button
                type="button"
                className={p.primary ? "at-portrait at-portrait-main" : "at-portrait"}
                aria-pressed={p === current}
                disabled={locked}
                onClick={() => pick(p === current ? null : p.id)}
              >
                <img
                  src={imageUrl(p.id)}
                  alt={p.primary ? `${name}, main picture` : `${name}, picture ${n + 1} of ${owned.length}`}
                  draggable={false}
                />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!locked && (
        <div className="app-actions">
          {current && removing ? (
            <>
              <span className="at-meta">Remove this picture? Its file stays in the campaign folder.</span>
              <button
                type="button"
                className="at-textlink"
                onClick={() => {
                  setRemoving(false);
                  void run(() => removePortrait(current.id));
                }}
              >
                Remove
              </button>
              <button type="button" className="at-textlink" onClick={() => setRemoving(false)}>
                Keep
              </button>
            </>
          ) : (
            <>
              {current && !current.primary && (
                <button type="button" className="at-textlink" onClick={() => void run(() => setPrimaryPortrait(current.id))}>
                  Make Main Picture
                </button>
              )}
              {current && at > 0 && (
                <button type="button" className="at-textlink" onClick={() => void run(() => movePortrait(current.id, false))}>
                  Move Earlier
                </button>
              )}
              {current && at < owned.length - 1 && (
                <button type="button" className="at-textlink" onClick={() => void run(() => movePortrait(current.id, true))}>
                  Move Later
                </button>
              )}
              {current && (
                <button type="button" className="at-textlink" onClick={() => setRemoving(true)}>
                  Remove…
                </button>
              )}
              <button type="button" className="at-textlink" onClick={() => void add()}>
                Add Pictures…
              </button>
            </>
          )}
        </div>
      )}
      {(notice || error) && (
        <p className="at-meta app-status">
          <span role="alert">{notice || error}</span>
          {notice && (
            <>
              {" "}
              <button type="button" className="at-textlink" onClick={() => setNotice("")}>
                Dismiss
              </button>
            </>
          )}
        </p>
      )}
    </section>
  );
}
