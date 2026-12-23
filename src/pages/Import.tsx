import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import type { ImportFile } from "../api/bindings/ImportFile";
import type { ImportItem } from "../api/bindings/ImportItem";
import type { PageKind } from "../api/bindings/PageKind";
import { messageOf } from "../api/campaign";
import { pickMarkdown, previewImport, runImport } from "../api/import";
import { EntityForm } from "../components/NewEntity";
import Paige from "../components/Paige";
import { useEntities } from "../state/entities";

const KINDS: [PageKind, string][] = [
  ["note", "Note"],
  ["theory", "Theory"],
  ["session", "Session"],
  ["entity", "Entity"],
];

export type Listed = ImportFile & { kind: PageKind; unreadable: boolean };
type Props = { files: Listed[]; onFiles: Dispatch<SetStateAction<Listed[]>> };

export default function Import({ files, onFiles: setFiles }: Props) {
  const { entities, types } = useEntities();
  const [asking, setAsking] = useState("");
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const busy = useRef(false);
  const readable = files.filter((f) => !f.unreadable);
  const shared = readable.every((f) => f.kind === readable[0].kind) ? readable[0]?.kind : "";

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setStatus("");
    setProblem("");
    try {
      await action();
    } catch (e) {
      setStatus("");
      setProblem(messageOf(e));
    } finally {
      busy.current = false;
    }
  }

  const choose = () =>
    run(async () => {
      const paths = await pickMarkdown();
      if (paths.length === 0) return;
      const found = (await previewImport(paths)).map((n) => ({ ...n, unreadable: n.error !== null }));
      setFiles((now) => {
        const kept = now.map((f) => ({ ...f, ...found.find((n) => n.path === f.path) }));
        const added = found.filter((n) => !now.some((f) => f.path === n.path));
        return [...kept, ...added.map((n) => ({ ...n, kind: "note" as const }))];
      });
    });

  const bring = (items: ImportItem[]) =>
    run(async () => {
      setStatus("Importing…");
      const { done, failed } = await runImport(items);
      const sent = new Set(items.map((item) => item.path));
      const reasons = new Map(failed.map((f) => [f.id, f.message]));
      setAsking((now) => (reasons.has(now) ? now : ""));
      setFiles((now) =>
        now
          .filter((f) => !sent.has(f.path) || reasons.has(f.path))
          .map((f) => ({ ...f, error: reasons.get(f.path) ?? f.error })),
      );
      const left = failed.length === 0 ? "" : ` ${failed.length} couldn't be; the reason is with ${failed.length === 1 ? "it" : "each"} below.`;
      setStatus(`${done} ${done === 1 ? "file" : "files"} imported.${left}`);
    });

  const change = (path: string, kind: PageKind) => {
    setAsking("");
    setFiles((now) => now.map((f) => (path === "" || f.path === path ? { ...f, kind } : f)));
  };

  return (
    <section>
      <h2 className="app-page-title">Import</h2>
      <div className="at-orn">
        <i />
      </div>
      <div className="app-actions">
        <button type="button" className="at-textlink" onClick={() => void choose()}>
          Choose Files…
        </button>
        {readable.length > 0 && (
          <>
            <label className="at-check-label">
              All files as
              <Kinds value={shared} onChange={(kind) => change("", kind)} />
            </label>
            <button
              type="button"
              className="at-textlink"
              onClick={() => void bring(readable.map(({ path, kind }) => ({ path, kind })))}
            >
              Import All
            </button>
          </>
        )}
      </div>
      {status && (
        <p className="at-meta app-status" role="status">
          {status}
        </p>
      )}
      {problem && (
        <p className="at-meta app-status" role="alert">
          {problem}
        </p>
      )}
      {files.length === 0 && (
        <>
          <Paige mood={problem ? "worried" : status ? "happy" : "idle"} />
          <p className="at-meta app-status">
            Choose .md files to copy into this campaign. The originals stay where they are, unchanged.
          </p>
        </>
      )}
      <ul className="app-list at-files">
        {files.map((f) => (
          <li key={f.path} aria-label={f.name}>
            <span className="at-title">{f.name}</span>
            {f.head && <span className="at-excerpt">{f.head.replace(/\n\s*\n/g, "\n")}</span>}
            {f.error && <p className="at-meta app-status">{f.error}</p>}
            <div className="app-actions">
              {!f.unreadable && (
                <>
                  <label className="at-check-label">
                    Import as
                    <Kinds value={f.kind} onChange={(kind) => change(f.path, kind)} />
                  </label>
                  <button
                    type="button"
                    className="at-textlink"
                    onClick={() => (f.kind === "entity" ? setAsking(f.path) : void bring([{ path: f.path, kind: f.kind }]))}
                  >
                    Import
                  </button>
                </>
              )}
              <button
                type="button"
                className="at-textlink"
                onClick={() => setFiles((now) => now.filter((other) => other.path !== f.path))}
              >
                Remove
              </button>
            </div>
            {asking === f.path && (
              <div className="at-confirm">
                <EntityForm
                  entities={entities}
                  types={types}
                  start={f.title}
                  action="Import Entity"
                  onSubmit={(name, key, typeKey) => bring([{ path: f.path, kind: "entity", name, key, typeKey }])}
                  onCancel={() => setAsking("")}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Kinds({ value, onChange }: { value: PageKind | ""; onChange: (kind: PageKind) => void }) {
  return (
    <select className="at-select" value={value} onChange={(e) => onChange(e.currentTarget.value as PageKind)}>
      {value === "" && <option value="">Different Types</option>}
      {KINDS.map(([kind, name]) => (
        <option key={kind} value={kind}>
          {name}
        </option>
      ))}
    </select>
  );
}
