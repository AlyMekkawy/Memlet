import { Component, type ReactNode, useEffect, useState } from "react";
import { messageOf } from "../api/campaign";
import { closePopouts, closeWindow, poppedOut } from "../api/entries";
import { flushAll, onCloseFailed, useSaving } from "../state/autosave";

type Props = { children: ReactNode; onReload: () => void };

export default class Crash extends Component<Props, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  render() {
    return this.state.crashed ? <CrashPage onReload={this.props.onReload} /> : this.props.children;
  }
}

function CrashPage({ onReload }: Pick<Props, "onReload">) {
  const saving = useSaving();
  const [problem, setProblem] = useState("");
  const [stuck, setStuck] = useState(false);
  const told = problem || (saving.failed ? saving.text : "");

  useEffect(
    () =>
      onCloseFailed((failed, reason) => {
        setStuck(failed);
        setProblem(reason ?? "");
      }),
    [],
  );

  async function reload() {
    try {
      await flushAll();
      onReload();
    } catch (e) {
      setProblem(`Your last changes couldn't be saved, so nothing was reloaded. ${messageOf(e)}`);
    }
  }

  async function closeAnyway() {
    try {
      if (!poppedOut()) await closePopouts();
      await closeWindow();
    } catch (e) {
      setProblem(messageOf(e));
    }
  }

  return (
    <div className="app">
      <div className="app-book app-focused">
        <main className="at-page app-page">
          <h1 className="app-page-title">Something Went Wrong</h1>
          <div className="at-orn">
            <i />
          </div>
          <p className="at-meta">
            Memlet ran into a problem and can't show this page. Press Reload to start again. What you typed is saved first.
          </p>
          {told && (
            <p className="at-meta app-status" role="alert">
              {told}
            </p>
          )}
          <div className="app-actions">
            <button type="button" className="at-textlink" autoFocus onClick={() => void reload()}>
              Reload
            </button>
            {saving.failed && (
              <button type="button" className="at-textlink" onClick={onReload}>
                Reload Without Saving
              </button>
            )}
            {stuck && (
              <button type="button" className="at-textlink" onClick={() => void closeAnyway()}>
                Close Without Saving
              </button>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
