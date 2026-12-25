import { useState } from "react";
import type { Part } from "../api/bindings/Part";
import { downloadParts, revealModels, stopDownload } from "../api/ai";
import { messageOf } from "../api/campaign";
import { doneOf, PARTS, sizeOf, useParts } from "../state/ai";
import Action from "./Action";
import Status from "./Status";

export default function AiSettings() {
  const { value: found, error } = useParts();
  const [problem, setProblem] = useState("");
  const busy = found?.parts.some((part) => part.getting) ?? false;

  async function run(work: () => Promise<unknown>) {
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(messageOf(e));
    }
  }

  const row = (part: Part) => {
    const [name, about] = PARTS[part.kind];
    return (
      <li key={part.kind} aria-label={name}>
        <span className="at-title">{name}</span>
        <p className="at-meta">{about}</p>
        {part.problem && <Status text={part.problem.message} />}
        {part.getting ? (
          <div className="app-actions">
            <progress className="at-progress" aria-label={`Downloading ${name}`} value={part.getting.done / part.getting.total} />
            <span className="at-meta">{doneOf(part.getting)}</span>
            <Action icon="close" worded onClick={() => void run(stopDownload)}>
              Stop
            </Action>
          </div>
        ) : part.ready ? (
          <p className="at-meta">Ready</p>
        ) : (
          <Action icon="import" worded disabled={busy} onClick={() => void run(() => downloadParts([part.kind]))}>
            {`Download (${sizeOf(part.size)})`}
          </Action>
        )}
      </li>
    );
  };

  return (
    <>
      {(problem || error) && <Status text={problem || error} />}
      {found && (
        <>
          <ul className="app-list at-files">{found.parts.filter(({ kind }) => found.nvidia || (kind !== "cuda" && kind !== "names")).map(row)}</ul>
          <div className="app-actions">
            <span className="at-meta">Models are kept in {found.folder}</span>
            <Action icon="folder" worded onClick={() => void run(revealModels)}>
              Show Models Folder
            </Action>
          </div>
        </>
      )}
    </>
  );
}
