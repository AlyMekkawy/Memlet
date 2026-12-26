import { useEffect, useRef, useState } from "react";
import type { Job } from "../api/bindings/Job";
import type { Unfinished } from "../api/bindings/Unfinished";
import { continueJob, discardJob, stopJob } from "../api/ai";
import { messageOf } from "../api/campaign";
import { clock, closeAnyway, onCloseAsked, stepOf, useJobs } from "../state/jobs";

type Props = { quiet?: boolean; onOpen: (entry: string, job?: string) => void };

export default function JobBar({ quiet, onOpen }: Props) {
  const { running, ended, unfinished } = useJobs();
  const [asked, setAsked] = useState(false);
  const [away, setAway] = useState<string | null>(null);
  const [doubted, setDoubted] = useState<string | null>(null);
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
  const told = ended && ended.id !== away ? ended : null;
  if (quiet || !(running || told || unfinished.length > 0)) return null;

  const row = (left: Unfinished) => (
    <div key={left.id} className="app-job-row">
      <span className="app-campaign">
        {left.written ? `${left.title}: the transcript is done, the AI notes are not` : `${left.title}: stopped at ${clock(left.reached)} of ${left.recording}`}
      </span>
      {doubted === left.id ? (
        <>
          <button type="button" className="at-btn" onClick={() => run(discardJob(left.id))}>
            Discard for Good
          </button>
          <button type="button" className="at-btn" onClick={() => setDoubted(null)}>
            Keep
          </button>
        </>
      ) : (
        <>
          <button type="button" className="at-btn" disabled={running !== null} onClick={() => run(continueJob(left.id))}>
            Continue
          </button>
          <button type="button" className="at-btn" disabled={running !== null} onClick={() => setDoubted(left.id)}>
            Discard
          </button>
        </>
      )}
    </div>
  );

  return (
    <section className="app-job" aria-label="Transcription">
      {running && (
        <div className="app-job-row">
          <span className="app-campaign">
            {running.title}: {stepOf(running)}
          </span>
          <progress className="at-progress" aria-label={`Progress of ${running.title}`} value={running.done} />
          <button type="button" className="at-btn" onClick={() => run(stopJob())}>
            Stop
          </button>
        </div>
      )}
      {told && (
        <div className="app-job-row">
          <span className="app-campaign" role="status">
            {told.problem ? `${told.title}: ${told.problem.message}` : `${told.title}: the generated text is ready.`}
          </span>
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
          <button type="button" className="at-btn" onClick={() => setAway(told.id)}>
            Dismiss
          </button>
        </div>
      )}
      {unfinished.map(row)}
      {problem && (
        <span className="app-campaign" role="alert">
          {problem}
        </span>
      )}
    </section>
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
          <strong>A job is still running.</strong> {job.title}
          {job.recording && ` (${job.recording})`}: {stepOf(job)}. If you close Memlet the job stops, and you can continue it later.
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
