import { useEffect, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { messageOf } from "../api/campaign";
import { listEntries, onEntryChanged } from "../api/entries";

export function useEntries() {
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let latest = 0;
    const load = () => {
      const asked = ++latest;
      listEntries().then(
        (list) => {
          if (asked !== latest) return;
          setEntries(list);
          setError("");
        },
        (e) => asked === latest && setError(messageOf(e)),
      );
    };
    load();
    const stop = onEntryChanged(load);
    return () => {
      latest = -1;
      stop();
    };
  }, []);

  return { entries, error };
}

const compare = (a: string | number, b: string | number) => (a < b ? 1 : a > b ? -1 : 0);

export const byPlayDate = (a: EntrySummary, b: EntrySummary) =>
  compare(a.sessionDate ?? "", b.sessionDate ?? "") || compare(a.sessionNumber ?? -1, b.sessionNumber ?? -1);
