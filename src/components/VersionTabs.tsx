import type { KeyboardEvent } from "react";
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
    </div>
  );
}
