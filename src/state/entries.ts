import { type KeyboardEvent, useEffect, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { messageOf } from "../api/campaign";
import { listEntries, onEntryChanged } from "../api/entries";

export function useReloading<T>(read: () => Promise<T>, start: T, watch: (run: () => void) => () => void) {
  const [value, setValue] = useState(start);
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
        const next = await read();
        if (alive) {
          setValue(next);
          setError("");
        }
      } catch (e) {
        if (alive) setError(messageOf(e));
      }
      busy = false;
      if (alive && again) void load();
    };
    void load();
    const stop = watch(() => void load());
    return () => {
      alive = false;
      stop();
    };
  }, [read, watch]);

  return { value, error };
}

const NONE: EntrySummary[] = [];

export function useEntries() {
  const { value, error } = useReloading(listEntries, NONE, onEntryChanged);
  return { entries: value, ready: value !== NONE || error !== "", error };
}

const compare = (a: string | number, b: string | number) => (a < b ? 1 : a > b ? -1 : 0);

export const byPlayDate = (a: EntrySummary, b: EntrySummary) =>
  compare(a.sessionDate ?? "", b.sessionDate ?? "") || compare(a.sessionNumber ?? -1, b.sessionNumber ?? -1);

export const BLANK = "New Note";
const MAX_TITLE = 80;

export function firstLine(text: string) {
  const line = text.split("\n").find((row) => row.replace(/[\s#>*+-]/g, "")) ?? "";
  const plain = line.replace(/^(?:[\s#>*+-]+|\[[ xX]\])+/, "").replace(/\*\*|__|==|~~|\[\[|\]\]|`/g, "");
  return plain.slice(0, MAX_TITLE).trim() || BLANK;
}

const STOPS = 'input[type="search"], .at-sechead[aria-expanded], .at-more, .at-row, .at-card';

export function arrows(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>(STOPS)];
  const from = stops.indexOf(e.target as HTMLElement);
  if (!step || from < 0) return;
  e.preventDefault();
  stops[from + step]?.focus();
}

export const FIRST_STEP = "Press Ctrl+N and write what happened. Type [[ in it to link a person or a place.";
