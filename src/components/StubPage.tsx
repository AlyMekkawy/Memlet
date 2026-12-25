import type { ReactNode } from "react";

type Props = { label?: string; side?: ReactNode; buttons?: ReactNode; children: ReactNode };

export default function StubPage({ label = "Entry", side, buttons, children }: Props) {
  return (
    <div className="stub-open">
      <div className="stub-scroll" data-scroll={side ? "facts" : undefined}>
        <section className="app-leaf at-leaf-right" aria-label={label} data-scroll="page" tabIndex={-1}>
          {children}
        </section>
        {side}
      </div>
      {buttons && <div className="stub-bar">{buttons}</div>}
    </div>
  );
}
