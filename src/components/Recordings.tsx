import { useEffect, useState } from "react";
import type { Recording } from "../api/bindings/Recording";
import { listRecordings, messageOf } from "../api/campaign";
import { onReconcileFinished } from "../api/entries";

function about(tracks: number | null) {
  if (tracks === null) return "Memlet can't read this file. It may be damaged, or still being recorded.";
  if (tracks === 0) return "No sound in this file.";
  return Array.from({ length: tracks }, (_, n) => `Track ${n + 1}`).join(" · ");
}

export default function Recordings() {
  const [found, setFound] = useState<Recording[] | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const read = () =>
      void listRecordings().then(
        (recordings) => {
          setFound(recordings);
          setProblem("");
        },
        (e) => {
          setFound(null);
          setProblem(messageOf(e));
        },
      );
    read();
    return onReconcileFinished(read);
  }, []);

  if (problem) {
    return (
      <p className="at-meta app-status" role="alert">
        {problem}
      </p>
    );
  }
  if (found?.length === 0) return <p className="at-meta">This folder has no MP3, M4A, OGG, MKV or MP4 files.</p>;
  return (
    <ul className="app-list at-files">
      {found?.map(({ name, tracks }) => (
        <li key={name} aria-label={name}>
          <span className="at-title">{name}</span>
          {tracks !== 1 && <p className="at-meta">{about(tracks)}</p>}
        </li>
      ))}
    </ul>
  );
}
