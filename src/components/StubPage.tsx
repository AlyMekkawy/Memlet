import type { ReactNode } from "react";
import { NEW } from "../state/shortcuts";

type Props = { onNew?: () => void; side?: ReactNode; buttons?: ReactNode; children: ReactNode };

export default function StubPage({ onNew, side, buttons, children }: Props) {
  return (
    <div className="stub-open">
      <div className="stub-scroll" data-scroll="facts">
        <section className="app-leaf at-leaf-right" aria-label="Entry" data-scroll="page" tabIndex={-1}>
          {children}
        </section>
        {side}
      </div>
      <div className="stub-bar">
        <button type="button" className="at-btn" title={NEW} onClick={onNew}>
          <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          <span>New Note</span>
        </button>
        {buttons}
      </div>
    </div>
  );
}
