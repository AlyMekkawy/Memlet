import { useEffect, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { messageOf } from "../api/campaign";
import { listEntries, onEntryChanged } from "../api/entries";

export function useEntries() {
  const [entries, setEntries] = useState<EntrySummary[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let busy = false;
    let again = false;
    const load = async () => {
      again = busy;
      if (busy) return;
      busy = true;
      try {
        const list = await listEntries();
        if (alive) {
          setEntries(list);
          setError("");
        }
      } catch (e) {
        if (alive) setError(messageOf(e));
      }
      busy = false;
      if (alive && again) void load();
    };
    void load();
    const stop = onEntryChanged(() => void load());
    return () => {
      alive = false;
      stop();
    };
  }, []);

  return { entries, error };
}

const compare = (a: string | number, b: string | number) => (a < b ? 1 : a > b ? -1 : 0);

export const byPlayDate = (a: EntrySummary, b: EntrySummary) =>
  compare(a.sessionDate ?? "", b.sessionDate ?? "") || compare(a.sessionNumber ?? -1, b.sessionNumber ?? -1);
