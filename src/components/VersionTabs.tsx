import type { KeyboardEvent, PointerEvent } from "react";
import type { VersionKind } from "../api/bindings/VersionKind";

export type Kind = VersionKind | "own";
export type Tab = { kind: Kind; name: string; missing?: boolean };
type Props = { id: string; tabs: Tab[]; now: Kind; onPick: (kind: Kind) => void };

export const tabId = (id: string, kind: Kind) => `tab-${id}-${kind}`;
export const panelId = (id: string, kind: Kind) => `panel-${id}-${kind}`;

export default function VersionTabs({ id, tabs, now, onPick }: Props) {
  function press(e: KeyboardEvent<HTMLElement>) {
    const at = tabs.findIndex(({ kind }) => tabId(id, kind) === (e.target as HTMLElement).id);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined || at < 0) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    document.getElementById(tabId(id, next.kind))?.focus();
    onPick(next.kind);
  }

  function drag(e: PointerEvent<HTMLElement>) {
    const mark = e.currentTarget;
    const row = mark.parentElement;
    if (row && mark.hasPointerCapture(e.pointerId)) mark.style.setProperty("--x", `${e.clientX - row.getBoundingClientRect().left}px`);
  }

  function drop(e: PointerEvent<HTMLElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    e.currentTarget.style.removeProperty("--x");
    const away = tabs.map(({ kind }) => {
      const at = document.getElementById(tabId(id, kind))?.getBoundingClientRect();
      return at ? Math.abs(at.left + at.width / 2 - e.clientX) : Infinity;
    });
    const { kind } = tabs[away.indexOf(Math.min(...away))];
    if (kind !== now) onPick(kind);
  }

  return (
    <div className="at-tabs" role="tablist" aria-label="Versions" onKeyDown={press}>
      {tabs.map(({ kind, name, missing }) => (
        <button
          key={kind}
          id={tabId(id, kind)}
          type="button"
          role="tab"
          tabIndex={kind === now ? 0 : -1}
          aria-selected={kind === now}
          aria-controls={kind === now ? panelId(id, kind) : undefined}
          data-missing={missing || undefined}
          title={missing ? "Not made yet" : undefined}
          onClick={() => {
            if (kind !== now) onPick(kind);
          }}
        >
          {name}
        </button>
      ))}
      <span
        className="at-tabs-mark"
        aria-hidden="true"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={drag}
        onPointerUp={drop}
        onPointerCancel={(e) => e.currentTarget.style.removeProperty("--x")}
      >
        <svg className="at-tabs-tail" viewBox="0 0 30 24">
          <path d="M0 20.5H13C24 20.5 27 14 22 10.5S14 6 16.5 3" />
        </svg>
        <svg className="at-tabs-flowers" viewBox="0 0 32 28">
          <path d="M16 20C8 19 4 14 4 9C10 10 14 14 16 20C18 14 22 10 28 9C28 14 24 19 16 20Z" />
          <circle cx="9" cy="9" r="4.5" />
          <circle cx="23" cy="9" r="4.5" />
          <circle cx="16" cy="6.5" r="5" />
          <path d="M8 14L16 17L24 14L18.5 27H13.5Z" />
        </svg>
      </span>
      <svg className="at-tabs-cat" viewBox="4.5 0 31 44" aria-hidden="true">
        <path d="M6 44C2 31 7 21 14 18C10 14 10 8 11 2L17 6C19 5.5 21 5.5 23 6L29 2C30 8 30 14 26 18C33 21 38 31 34 44Z" />
      </svg>
    </div>
  );
}
