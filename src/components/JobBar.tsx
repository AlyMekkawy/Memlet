import { useEffect, useRef, useState } from "react";
import type { Job } from "../api/bindings/Job";
import { stopJob } from "../api/ai";
import { messageOf } from "../api/campaign";
import { closeAnyway, detailOf, onCloseAsked, percentOf, phaseOf, stoppedAt, useJobs } from "../state/jobs";
import { rest } from "../state/places";

type Props = { quiet?: boolean; onOpen: (entry: string, job?: string) => void };

export default function JobBar({ quiet, onOpen }: Props) {
  const { running, ended, unfinished } = useJobs();
  const [asked, setAsked] = useState(false);
  const [away, setAway] = useState<string | null>(null);
  const [problem, setProblem] = useState("");

  const idle = running === null;
  useEffect(() => onCloseAsked(() => setAsked(true)), []);
  useEffect(() => {
    if (idle) setAsked(false);
  }, [idle]);

  function run(work: Promise<unknown>) {
    setProblem("");
    work.catch((e) => setProblem(messageOf(e)));
  }

  if (asked && running) return <Closing job={running} alone={quiet} onStay={() => setAsked(false)} />;
  if (quiet) return null;
  const told = ended && ended.id !== away ? ended : null;
  const left = running ? [] : unfinished.filter(({ id }) => id !== told?.id);
  const news = told && `${told.title}: ${told.problem ? told.problem.message : "the AI notes are ready."}`;
  const said = running ? `${running.title}: ${phaseOf(running)}` : (news ?? "");
  const shown = said !== "" || left.length > 0 || problem !== "";
  const count = `${left.length} Unfinished`;

  return (
    <div className="app-job-line" role={shown ? "region" : undefined} aria-label={shown ? "Transcription" : undefined}>
      <span aria-live="polite" className="app-campaign app-job-said" title={running ? detailOf(running) : said}>
        {said}
      </span>
      {running && (
        <>
          <span className="app-campaign app-job-done">{percentOf(running)}</span>
          <progress className="at-progress" aria-label={`Progress of ${running.title}`} value={running.done} />
          <button
            type="button"
            className="at-btn app-job-stop"
            onClick={(e) => {
              rest(e.currentTarget);
              run(stopJob());
            }}
          >
            Stop
          </button>
        </>
      )}
      {told && (
        <>
          <button
            type="button"
            className="at-btn"
            onClick={() => {
              setAway(told.id);
              onOpen(told.entry, told.id);
            }}
          >
            Open
          </button>
          <button
            type="button"
            className="at-btn"
            onClick={(e) => {
              rest(e.currentTarget);
              setAway(told.id);
            }}
          >
            Dismiss
          </button>
        </>
      )}
      {left.length === 1 && (
        <button type="button" className="at-btn" onClick={() => onOpen(left[0].entry)}>
          {count}
        </button>
      )}
      {left.length > 1 && (
        <>
          <button type="button" className="at-btn" popoverTarget="app-unfinished">
            {count}
          </button>
          <ul id="app-unfinished" popover="auto" className="app-list at-page app-unfinished">
            {left.map((job) => (
              <li key={job.id}>
                <button
                  type="button"
                  className="at-row"
                  onClick={(e) => {
                    e.currentTarget.closest("ul")?.hidePopover?.();
                    onOpen(job.entry);
                  }}
                >
                  <span className="at-title">{job.title}</span>
                  <span className="at-sub">{stoppedAt(job)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {problem && (
        <span className="app-campaign" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

function Closing({ job, alone, onStay }: { job: Job; alone?: boolean; onStay: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  const leave = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement;
    stay.current?.focus();
    return () => {
      if (before instanceof HTMLElement) before.focus();
    };
  }, []);
  return (
    <section
      className={alone ? "app-job at-cover" : "app-job"}
      role="alertdialog"
      aria-modal="true"
      aria-label="A job is still running"
      aria-describedby="job-details"
      onKeyDown={(e) => {
        if (e.key === "Escape") onStay();
        if (e.key !== "Tab") return;
        e.preventDefault();
        (document.activeElement === stay.current ? leave : stay).current?.focus();
      }}
    >
      <div className="app-job-row">
        <span id="job-details" className="app-campaign">
          <strong>A job is still running.</strong> {job.title}: {detailOf(job)}. If you close Memlet the job stops, and you can continue it later.
        </span>
        <span className="app-job-row">
          <button type="button" className="at-btn" ref={stay} onClick={onStay}>
            Keep Open
          </button>
          <button type="button" className="at-btn" ref={leave} onClick={() => void closeAnyway()}>
            Close Anyway
          </button>
        </span>
      </div>
    </section>
  );
}
