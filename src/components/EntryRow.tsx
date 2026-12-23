import { type DragEvent, memo, type ReactNode } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { localDay, playDay } from "../state/dates";
import { MoodFace } from "./Mood";

export function kindOf({ isEntity, type }: EntrySummary) {
  const kind = isEntity ? "entity" : type;
  return kind[0].toUpperCase() + kind.slice(1);
}

export function details(entry: EntrySummary) {
  const session = entry.type === "session";
  return [
    entry.deleted && "Deleted",
    session && entry.sessionNumber !== null && `No. ${entry.sessionNumber}`,
    session && (entry.sessionDate ? playDay(entry.sessionDate) : "No date"),
    entry.type === "theory" && entry.status && entry.status[0].toUpperCase() + entry.status.slice(1),
    !session && `Edited ${localDay(entry.updatedAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

type Props = {
  entry: EntrySummary;
  current?: boolean;
  typed?: boolean;
  reflections: boolean;
  onOpen: (entry: EntrySummary, write: boolean) => void;
  onDragStart?: (e: DragEvent) => void;
  children?: ReactNode;
};

const alike = <T extends object>(a: T, b: T) =>
  (Object.keys({ ...a, ...b }) as (keyof T)[]).every((key) => a[key] === b[key]);

export const sameRow = <T extends { entry: EntrySummary }>({ entry: a, ...before }: T, { entry: b, ...after }: T) =>
  alike(a, b) && alike(before, after);

export default memo(function EntryRow({ entry, current, typed, reflections, onOpen, onDragStart, children }: Props) {
  return (
    <li draggable={onDragStart !== undefined} onDragStart={onDragStart}>
      <button
        type="button"
        className="at-row"
        data-row={entry.id}
        aria-current={current || undefined}
        onClick={(e) => onOpen(entry, e.detail === 0)}
      >
        <span className="at-title">{entry.title}</span> <span className="at-sub">{typed && `${kindOf(entry)} · `}{details(entry)}</span>
        {reflections && entry.type === "session" && <MoodFace mood={entry.mood} />}
      </button>
      {children}
    </li>
  );
}, sameRow);
