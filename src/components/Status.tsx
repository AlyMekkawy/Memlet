import { useSaving } from "../state/autosave";

export default function Status({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  return (
    <p className="at-meta app-status">
      <span role="alert">{text}</span>
      {onDismiss && (
        <>
          {" "}
          <button type="button" className="at-textlink" onClick={onDismiss}>
            Dismiss
          </button>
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
