import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Version } from "../api/bindings/Version";
import type { VersionKind } from "../api/bindings/VersionKind";
import { messageOf } from "../api/campaign";
import { onEntryChanged, onReconcileFinished } from "../api/entries";
import { getVersion, listVersions, saveVersion } from "../api/versions";
import type { Shown } from "../editor/Editor";
import { EntryBuffer, flushAll, stayed } from "../state/autosave";
import { localTime } from "../state/dates";
import { useReloading } from "../state/entries";
import Status from "./Status";

const NONE: Version[] = [];
const OWN = "Your Notes";
const TABS: [VersionKind, string][] = [
  ["transcript", "Raw Transcript"],
  ["notes", "AI Notes"],
];

type Edit = (shown: Shown, onChange: (text: string) => void) => ReactNode;
type Props = { id: string; style?: CSSProperties; edit: Edit; children: ReactNode };

export default function Versions({ id, style, edit, children }: Props) {
  const read = useCallback(() => listVersions(id), [id]);
  const { value: versions, error } = useReloading(read, NONE, onReconcileFinished);
  const [picked, setPicked] = useState<string | null>(null);
  const shown = versions.find((version) => version.id === picked);
  const tabbed = versions.length > 0;
  const same = versions.filter((version) => version.kind === shown?.kind);

  const show = (version: string | null) => void flushAll().then(() => setPicked(version), stayed);
  const tab = (name: string, selected: boolean, target: string | null | undefined) => (
    <button
      key={name}
      type="button"
      role="tab"
      aria-selected={selected}
      aria-disabled={target === undefined || undefined}
      onClick={() => {
        if (!selected && target !== undefined) show(target);
      }}
    >
      {name}
    </button>
  );

  return (
    <>
      {error && <Status text={error} />}
      {tabbed && (
        <div className="app-actions">
          <div className="at-tabs" role="tablist" aria-label="Versions">
            {tab(OWN, !shown, null)}
            {TABS.map(([kind, name]) => tab(name, shown?.kind === kind, versions.find((v) => v.kind === kind)?.id))}
          </div>
          {shown && same.length > 1 && (
            <label className="at-check-label">
              Result
              <select className="at-select" value={shown.id} onChange={(e) => show(e.currentTarget.value)}>
                {same.map((version) => (
                  <option key={version.id} value={version.id}>
                    {localTime(version.made)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <div className="at-writing" style={style} hidden={shown !== undefined}>
        {children}
      </div>
      {shown && <Generated key={shown.id} id={shown.id} style={style} edit={edit} />}
    </>
  );
}

function Generated({ id, style, edit }: Omit<Props, "children">) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState("");
  const buffer = useRef<EntryBuffer | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const { text, revision } = await getVersion(id);
        if (!alive || version.dirty || revision < version.revision) return;
        version.loaded(revision);
        setNotice("");
        setShown({ entry: { id }, text, revision });
      } catch (e) {
        if (alive) setNotice(messageOf(e));
      }
    };
    const version = new EntryBuffer(
      id,
      {
        onConflict: (file) =>
          setConflict(`This text was also changed outside Memlet. That version is kept in the entries folder as ${file}.`),
        onStale: () => void load(),
        onBlocked: () => undefined,
        onSaved: () => undefined,
      },
      (target, { text }, base) => saveVersion(target, text, base),
    );
    buffer.current = version;
    void load();
    const stop = onEntryChanged((change) => {
      if (change.id !== id || change.revision <= version.revision) return;
      if (version.dirty) void version.send().catch(() => undefined);
      else {
        version.stale = true;
        void load();
      }
    });
    return () => {
      alive = false;
      stop();
      version.close();
    };
  }, [id]);

  return (
    <>
      {conflict && <Status text={conflict} onDismiss={() => setConflict("")} />}
      {notice && <Status text={notice} />}
      <div className="at-writing" style={style} onBlur={() => void buffer.current?.flush().catch(() => undefined)}>
        {shown && edit(shown, (text) => buffer.current?.edit({ text }))}
      </div>
    </>
  );
}
