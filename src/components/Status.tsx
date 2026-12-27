import type { ReactNode } from "react";
import { useSaving } from "../state/autosave";
import Action from "./Action";

export default function Status({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  return (
    <p className="at-meta app-status">
      <span role="alert">{text}</span>
      {onDismiss && (
        <>
          {" "}
          <Action icon="close" onClick={onDismiss}>
            Dismiss
          </Action>
        </>
      )}
    </p>
  );
}

type Sure = { label: string; action: string; onYes: () => void; onNo: () => void; children: ReactNode };

export function Confirm({ label, action, onYes, onNo, children }: Sure) {
  return (
    <div
      role="group"
      aria-label={label}
      className="app-actions app-sure"
      data-escape
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onNo();
      }}
    >
      <span className="at-meta">{children}</span>
      <Action icon="delete" worded onClick={onYes}>
        {action}
      </Action>
      <Action icon="close" worded autoFocus onClick={onNo}>
        Keep
      </Action>
    </div>
  );
}

export function Saving() {
  const { text, failed } = useSaving();
  return (
    <span role="status" className={failed ? "app-saving app-unsaved" : "app-saving"} title={failed ? text : undefined}>
      {text}
    </span>
  );
}
