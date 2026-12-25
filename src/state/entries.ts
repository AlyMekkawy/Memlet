import { type KeyboardEvent, useEffect, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { messageOf } from "../api/campaign";
import { getEntry, listEntries, onEntryChanged } from "../api/entries";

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

export function useText(entry: EntrySummary | undefined) {
  const [text, setText] = useState("");
  const id = entry?.id;
  const edited = entry?.updatedAt;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    getEntry(id).then(
      (full) => alive && setText(full.text),
      () => alive && setText(""),
    );
    return () => {
      alive = false;
    };
  }, [id, edited]);
  return text;
}

const compare = (a: string | number, b: string | number) => (a < b ? 1 : a > b ? -1 : 0);

export const byPlayDate = (a: EntrySummary, b: EntrySummary) =>
  compare(a.sessionDate ?? "", b.sessionDate ?? "") || compare(a.sessionNumber ?? -1, b.sessionNumber ?? -1);

export const BLANK = "New Note";
const MAX_TITLE = 80;

const filled = (row: string) => row.replace(/[\s#>*+-]/g, "") !== "";
export const unmarked = (row: string) =>
  row.replace(/^(?:[\s#>*+-]+|\[[ xX]\])+/, "").replace(/\*\*|__|==|~~|`/g, "");
const plain = (row: string) => unmarked(row).replace(/\[\[|\]\]/g, "");

export const firstLine = (text: string) =>
  plain(text.split("\n").find(filled) ?? "").slice(0, MAX_TITLE).trim() || BLANK;

const PREVIEW = 400;
export const preview = (text: string) =>
  text.slice(0, PREVIEW).split("\n").filter(filled).slice(0, 2).map(plain).join("\n");

const STOPS = 'input[type="search"], .at-sechead[aria-expanded], .at-more, .at-row, .at-card';

export function arrows(e: KeyboardEvent<HTMLElement>) {
  const sideways = e.currentTarget.matches(".ink-strip") && { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key] ?? sideways;
  const stops = [...e.currentTarget.querySelectorAll<HTMLElement>(STOPS)];
  const from = stops.indexOf(e.target as HTMLElement);
  if (!step || from < 0) return;
  e.preventDefault();
  stops[from + step]?.focus();
}

export const FIRST_STEP = "Press Ctrl+N and write what happened. Type [[ in it to link a person or a place.";
