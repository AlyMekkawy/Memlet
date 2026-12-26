import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { PartKind } from "../api/bindings/PartKind";
import type { Recording } from "../api/bindings/Recording";
import {
  continueJob,
  discardJob,
  downloadParts,
  jobNeeds,
  onPartsChanged,
  previewTrack,
  startJob,
  stopDownload,
  stopJob,
} from "../api/ai";
import { listRecordings, messageOf } from "../api/campaign";
import { onReconcileFinished, showPage } from "../api/entries";
import { connectRecording } from "../api/versions";
import { doneOf, PARTS, sizeOf, useParts } from "../state/ai";
import { dayIn, daysApart, playDay } from "../state/dates";
import { useReloading } from "../state/entries";
import { clock, detailOf, lengthOf, listed, stoppedAt, useJobs } from "../state/jobs";
import { rest } from "../state/places";
import Action from "./Action";
import PresetPick from "./PresetPick";
import Status from "./Status";

const MOST = 20;
const CUTOFF = -55;

type Props = { entry: string; date: string; open: boolean; onClose: () => void };

export default function Transcribe({ entry, date, open, onClose }: Props) {
  return (
    <>
      <Work entry={entry} />
      {open && <Form entry={entry} date={date} onClose={onClose} />}
    </>
  );
}

function Work({ entry }: { entry: string }) {
  const { running, ended, unfinished } = useJobs();
  const [doubted, setDoubted] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const run = (work: Promise<unknown>, from: Element) => {
    rest(from);
    setProblem("");
    work.catch((e) => setProblem(messageOf(e)));
  };

  const lost = ended?.entry === entry && !unfinished.some(({ id }) => id === ended.id) && ended.problem;

  return (
    <>
      {lost && <Status text={lost.message} />}
      {running?.entry === entry && (
        <div className="app-actions app-work">
          <span className="at-meta">{detailOf(running)}</span>
          <progress className="at-progress" aria-label="Progress of this entry's job" value={running.done} />
          <Action icon="close" worded onClick={(e) => run(stopJob(), e.currentTarget)}>
            Stop Transcribing
          </Action>
        </div>
      )}
      {unfinished
        .filter((left) => left.entry === entry)
        .map((left) => {
          const failed = ended?.id === left.id ? ended.problem : null;
          const doubt = doubted === left.id;
          return (
            <div key={left.id} className="app-actions app-work">
              <span className="at-meta">
                {failed && `${failed.message} `}
                {stoppedAt(left)}
                {running && " You can continue it when the running job is done."}
              </span>
              {!running && (
                <>
                  <Action
                    icon={doubt ? "delete" : "next"}
                    worded
                    onClick={(e) => run(doubt ? discardJob(left.id) : continueJob(left.id), e.currentTarget)}
                  >
                    {doubt ? "Discard for Good" : failed ? "Try Again" : "Continue"}
                  </Action>
                  <Action icon="close" worded onClick={() => setDoubted(doubt ? null : left.id)}>
                    {doubt ? "Keep" : "Discard"}
                  </Action>
                </>
              )}
            </div>
          );
        })}
      {problem && <Status text={problem} />}
    </>
  );
}

const NONE = null as Recording[] | null;
const NO_NEEDS = null as PartKind[] | null;

const NEAR = 1;
const DAY = /^\d{4}-\d\d-\d\d$/;

function ofDay(usable: Recording[], date: string) {
  if (!DAY.test(date)) return undefined;
  const near = usable
    .map((recording) => ({ recording, apart: daysApart(dayIn(recording.name), date) }))
    .filter(({ apart }) => apart <= NEAR)
    .sort((a, b) => a.apart - b.apart);
  return near[0]?.recording;
}

function Form({ entry, date, onClose }: Omit<Props, "open">) {
  const { value: found, error } = useReloading(listRecordings, NONE, onReconcileFinished);
  const { running, asked } = useJobs();
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [moved, setMoved] = useState<number | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const wrong = useId();

  useEffect(() => title.current?.focus(), []);

  const usable = found?.filter(({ tracks }) => tracks) ?? [];
  const recording = usable.find(({ name }) => name === picked) ?? ofDay(usable, date) ?? usable[0];
  const day = recording ? dayIn(recording.name) : "";
  const elsewhere = DAY.test(date) && day !== "" && daysApart(day, date) > NEAR;
  const tracks = useTracks(recording);
  const { count, mic, others } = tracks;
  const people = typed ?? asked?.speakers.toString() ?? "";
  const cutoff = moved ?? asked?.cutoff ?? CUTOFF;
  const preset = kind ?? asked?.preset ?? "recap";
  const speakers = /^\d+$/.test(people.trim()) ? Number(people) : 0;
  const counted = speakers >= 1 && speakers <= MOST;
  const bad = people !== "" && !counted;

  const several = speakers > 1;
  const read = useCallback(() => jobNeeds(several ? 2 : 1), [several]);
  const { value: needs, error: unknown } = useReloading(read, NO_NEEDS, onPartsChanged);
  const missing = [
    count > 1 && mic === null && "mark your microphone",
    !counted && `enter how many ${count > 1 ? "other " : ""}people speak`,
    needs && needs.length > 0 && "download the missing files",
  ].filter((each) => typeof each === "string");
  const ready = recording && missing.length === 0 && needs !== null && !running;

  async function start() {
    if (!recording) return;
    setProblem("");
    setBusy(true);
    try {
      await startJob({ entry, recording: recording.name, mic, others, speakers, cutoff, preset });
      onClose();
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <section
      className="at-confirm app-transcribe"
      aria-label="Transcribe a recording"
      data-escape
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <h3 ref={title} tabIndex={-1} className="app-form-title">
        Transcribe a Recording
      </h3>
      {running && <Status text="Another job is running. You can start this one when it is done." />}
      {error && (
        <>
          <Status text={error} />
          <Action icon="next" worded onClick={() => void showPage("Settings").catch((e) => setProblem(messageOf(e)))}>
            Open Settings
          </Action>
        </>
      )}
      {!found && !error && <p className="at-meta app-status">Looking for recordings…</p>}
      {found && !recording && <Status text="There is no recording with sound in this campaign's recordings folder." />}
      {recording && (
        <>
          <div className="app-actions">
            <Pick usable={usable} value={recording.name} onPick={setPicked} />
            {elsewhere && (
              <span className="at-meta app-status">
                {`This recording is from ${playDay(day)}, the session is on ${playDay(date)}. Check that it is the right one.`}
              </span>
            )}
          </div>
          <Tracks key={recording.name} recording={recording.name} picked={tracks} onProblem={setProblem} />
          <div className="app-actions">
            <label className="at-check-label">
              {count > 1 ? "How many other people speak" : "How many people speak, you included"}
              <input
                className="at-field at-few"
                name="people"
                inputMode="numeric"
                autoComplete="off"
                value={people}
                aria-invalid={bad}
                aria-describedby={bad ? wrong : undefined}
                onChange={(e) => setTyped(e.currentTarget.value)}
              />
            </label>
            {bad && (
              <span id={wrong} className="at-meta app-status" role="alert">
                Enter a whole number from 1 to {MOST}.
              </span>
            )}
            <PresetPick value={preset} onPick={setKind} />
          </div>
          {count > 1 && (
            <details className="at-meta app-caveat">
              <summary>If your lines go missing, or the others appear as you</summary>
              <label className="at-check-label">
                Microphone cut-off
                <input
                  type="range"
                  className="at-range"
                  name="cutoff"
                  min={-80}
                  max={-20}
                  value={cutoff}
                  aria-valuetext={`${cutoff} decibels`}
                  onChange={(e) => setMoved(Number(e.currentTarget.value))}
                />
                {`${cutoff}\u00a0dB`}
              </label>
              <p>
                Quieter speech on your microphone counts as the others leaking in, and is left out. Move it left to keep more of your own lines, right to
                leave out more of the others.
              </p>
            </details>
          )}
          {unknown && <Status text={unknown} />}
          {needs && needs.length > 0 && <Missing needs={needs} onProblem={setProblem} />}
        </>
      )}
      {problem && <Status text={problem} />}
      <div className="app-actions">
        {recording && (
          <Action icon="session" worded disabled={!ready || busy} onClick={() => void start()}>
            {busy ? "Starting…" : "Start Transcribing"}
          </Action>
        )}
        <Action icon="close" worded onClick={onClose}>
          Cancel
        </Action>
        {recording && missing.length > 0 && (
          <span className="at-meta" aria-live="polite">
            To start, {listed(missing)}.
          </span>
        )}
      </div>
    </section>
  );
}

function Pick({ usable, value, onPick }: { usable: Recording[]; value: string; onPick: (name: string) => void }) {
  return (
    <label className="at-check-label">
      Recording
      <select className="at-select" name="recording" value={value} onChange={(e) => onPick(e.currentTarget.value)}>
        {usable.map(({ name, seconds }) => (
          <option key={name} value={name}>
            {seconds === null ? name : `${name} (${lengthOf(seconds)})`}
          </option>
        ))}
      </select>
    </label>
  );
}

const UNMARKED = { name: "", mic: null as number | null, other: null as number | null };

function useTracks(recording: Recording | undefined) {
  const [marked, setMarked] = useState(UNMARKED);
  const name = recording?.name ?? "";
  const count = recording?.tracks ?? 0;
  const now = marked.name === name ? marked : UNMARKED;
  const mic = count > 1 && now.mic !== null && now.mic < count ? now.mic : null;
  const calls = Array.from({ length: count }, (_, n) => n).filter((track) => track !== mic);
  const others = calls.find((track) => track === now.other) ?? calls[0];
  const mark = (part: { mic?: number; other?: number }) => setMarked({ ...now, ...part, name });
  return { count, mic, calls, others, mark };
}

type Picked = { recording: string; picked: ReturnType<typeof useTracks>; onProblem: (problem: string) => void };

function Tracks({ recording, picked, onProblem }: Picked) {
  const { count, mic, calls, others, mark } = picked;
  const [heard, setHeard] = useState<number | null>(null);
  if (count < 2) return null;
  return (
    <fieldset className="app-tracks">
      <legend className="at-meta">Which track is your microphone? Play them to find out.</legend>
      {Array.from({ length: count }, (_, track) => (
        <div key={track} className="app-actions">
          <label className="at-check-label">
            <input type="radio" name="mic" className="at-check" checked={mic === track} onChange={() => mark({ mic: track })} />
            Track {track + 1}
          </label>
          <Listen recording={recording} track={track} heard={heard === track} onHear={setHeard} onProblem={onProblem} />
        </div>
      ))}
      {count > 2 && (
        <label className="at-check-label">
          The others are on
          <select className="at-select" name="others" value={others} onChange={(e) => mark({ other: Number(e.currentTarget.value) })}>
            {calls.map((track) => (
              <option key={track} value={track}>
                Track {track + 1}
              </option>
            ))}
          </select>
        </label>
      )}
    </fieldset>
  );
}

const LONGER = 120;

export function Connect({ id, connected, seconds }: { id: string; connected: boolean; seconds: number }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <>
      <p className="at-meta app-status app-places">
        <span>
          {connected
            ? "This transcript's times are rough, because it was made before Memlet kept exact ones."
            : "There is no sound for this transcript yet, because it was made before Memlet kept that. Choose its recording to play it."}
        </span>
        <Action ref={opener} icon="session" worded aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
          {connected ? "Change Recording" : "Choose Its Recording"}
        </Action>
      </p>
      {open && <Connecting id={id} seconds={seconds} onClose={close} />}
    </>
  );
}

function Connecting({ id, seconds, onClose }: { id: string; seconds: number; onClose: () => void }) {
  const { value: found, error } = useReloading(listRecordings, NONE, onReconcileFinished);
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const usable = found?.filter(({ tracks }) => tracks) ?? [];
  const away = (each: Recording) => Math.abs((each.seconds ?? Infinity) - seconds);
  const recording = usable.find(({ name }) => name === picked) ?? [...usable].sort((a, b) => away(a) - away(b))[0];
  const tracks = useTracks(recording);
  const unlike = recording?.seconds != null && away(recording) > LONGER;

  async function connect() {
    setProblem("");
    setBusy(true);
    try {
      await connectRecording(id, recording.name, tracks.mic, tracks.others);
      onClose();
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <form
      className="at-confirm app-transcribe"
      aria-label="Choose the recording"
      data-escape
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      {error && <Status text={error} />}
      {!found && !error && <p className="at-meta app-status">Looking for recordings…</p>}
      {found && !recording && <Status text="There is no recording with sound in this campaign's recordings folder." />}
      {recording && (
        <>
          <div className="app-actions">
            <Pick usable={usable} value={recording.name} onPick={setPicked} />
            {unlike && (
              <span className="at-meta app-status">
                {`This recording is much ${(recording.seconds ?? 0) > seconds ? "longer" : "shorter"} than this transcript, which ends at ${clock(seconds)}. Check that it is the right one.`}
              </span>
            )}
          </div>
          <Tracks key={recording.name} recording={recording.name} picked={tracks} onProblem={setProblem} />
        </>
      )}
      {problem && <Status text={problem} />}
      {busy && (
        <p className="at-meta" role="status">
          Listening to a few parts of the recording. A long one takes about half a minute.
        </p>
      )}
      <div className="app-actions">
        {recording && (
          <Action icon="save" worded type="submit" disabled={busy || (tracks.count > 1 && tracks.mic === null)}>
            {busy ? "Connecting…" : "Connect"}
          </Action>
        )}
        <Action icon="close" worded onClick={onClose}>
          Cancel
        </Action>
      </div>
    </form>
  );
}

function Missing({ needs, onProblem }: { needs: PartKind[]; onProblem: (problem: string) => void }) {
  const { value: found } = useParts();
  const missing = found?.parts.filter(({ kind }) => needs.includes(kind)) ?? [];
  if (missing.length === 0) return null;
  const now = missing.find((part) => part.getting);
  const failed = missing.find((part) => part.problem);
  const run = (work: Promise<unknown>) => {
    onProblem("");
    work.catch((e) => onProblem(messageOf(e)));
  };
  return (
    <div className="app-actions">
      <span className="at-meta">This needs files that are not on this computer yet: {missing.map(({ kind }) => PARTS[kind][0]).join(", ")}.</span>
      {failed?.problem && <Status text={failed.problem.message} />}
      {now?.getting ? (
        <>
          <progress className="at-progress" aria-label={`Downloading ${PARTS[now.kind][0]}`} value={now.getting.done / now.getting.total} />
          <span className="at-meta">{doneOf(now.getting)}</span>
          <Action icon="close" worded onClick={() => run(stopDownload())}>
            Stop
          </Action>
        </>
      ) : (
        <Action icon="import" worded onClick={() => run(downloadParts(missing.map(({ kind }) => kind)))}>
          {`Download (${sizeOf(missing.reduce((all, { size }) => all + size, 0))})`}
        </Action>
      )}
    </div>
  );
}

type Heard = { recording: string; track: number; heard: boolean; onHear: (track: number | null) => void; onProblem: (problem: string) => void };

function Listen({ recording, track, heard, onHear, onProblem }: Heard) {
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!heard) return;
    const context = new AudioContext();
    let alive = true;
    const play = async () => {
      const sound = await context.decodeAudioData(await previewTrack(recording, track));
      if (!alive) return;
      const source = context.createBufferSource();
      source.buffer = sound;
      source.connect(context.destination);
      source.onended = () => alive && onHear(null);
      source.start();
      setPlaying(true);
    };
    play().catch((e) => {
      if (!alive) return;
      onHear(null);
      onProblem(messageOf(e));
    });
    return () => {
      alive = false;
      setPlaying(false);
      void context.close();
    };
  }, [heard, recording, track, onHear, onProblem]);

  return (
    <Action
      icon={heard ? "close" : "next"}
      worded
      onClick={() => {
        onProblem("");
        onHear(heard ? null : track);
      }}
    >
      {`${!heard ? "Play" : playing ? "Stop" : "Loading"} Track ${track + 1}${heard && !playing ? "…" : ""}`}
    </Action>
  );
}
