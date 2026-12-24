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

export function Saving() {
  const { text, failed } = useSaving();
  return (
    <span role="status" className={failed ? "app-saving app-unsaved" : "app-saving"} title={failed ? text : undefined}>
      {text}
    </span>
  );
}
