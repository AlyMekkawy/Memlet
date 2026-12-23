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
