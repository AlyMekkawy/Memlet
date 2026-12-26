import { useCallback, useEffect, useRef, useState } from "react";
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
import { onReconcileFinished } from "../api/entries";
import { doneOf, PARTS, sizeOf, useParts } from "../state/ai";
import { useReloading } from "../state/entries";
import { detailOf, stoppedAt, useJobs } from "../state/jobs";
import { rest } from "../state/places";
import Action from "./Action";
import PresetPick from "./PresetPick";
import Status from "./Status";

const MOST = 20;
const CUTOFF = -55;

type Props = { entry: string; open: boolean; onClose: () => void };

export default function Transcribe({ entry, open, onClose }: Props) {
  return (
    <>
      <Work entry={entry} />
      {open && <Form entry={entry} onClose={onClose} />}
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

function Form({ entry, onClose }: { entry: string; onClose: () => void }) {
  const { value: found, error } = useReloading(listRecordings, NONE, onReconcileFinished);
  const [picked, setPicked] = useState<string | null>(null);
  const [marked, setMarked] = useState<number | null>(null);
  const [other, setOther] = useState<number | null>(null);
  const [people, setPeople] = useState("");
  const [cutoff, setCutoff] = useState(CUTOFF);
  const [preset, setPreset] = useState("recap");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const usable = found?.filter(({ tracks }) => tracks) ?? [];
  const recording = usable.find(({ name }) => name === picked) ?? usable[0];
  const count = recording?.tracks ?? 0;
  const tracks = Array.from({ length: count }, (_, n) => n);
  const mic = marked !== null && marked < count && count > 1 ? marked : null;
  const calls = tracks.filter((track) => track !== mic);
  const others = calls.find((track) => track === other) ?? calls[0];
  const speakers = /^\d+$/.test(people.trim()) ? Number(people) : 0;
  const counted = speakers >= 1 && speakers <= MOST;

  const several = speakers > 1;
  const read = useCallback(() => jobNeeds(several ? 2 : 1), [several]);
  const { value: needs, error: unknown } = useReloading(read, NO_NEEDS, onPartsChanged);
  const missing = [count > 1 && mic === null && "mark your microphone", !counted && "enter how many other people speak"].filter(Boolean);
  const ready = recording && missing.length === 0 && needs?.length === 0;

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
    <section className="at-confirm app-transcribe" aria-label="Transcribe a recording">
      {error && <Status text={error} />}
      {found && !recording && <Status text="There is no recording with sound in this campaign's recordings folder." />}
      {recording && (
        <>
          <div className="app-actions">
            <label className="at-check-label">
              Recording
              <select
                className="at-select"
                value={recording.name}
                onChange={(e) => {
                  setPicked(e.currentTarget.value);
                  setMarked(null);
                  setOther(null);
                }}
              >
                {usable.map(({ name }) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label className="at-check-label">
              How many other people speak
              <input
                className="at-field at-few"
                inputMode="numeric"
                autoComplete="off"
                value={people}
                aria-invalid={people !== "" && !counted}
                onChange={(e) => setPeople(e.currentTarget.value)}
              />
            </label>
          </div>
          {count === 1 ? (
            <p className="at-meta">This recording has one track, so your own voice is counted as one of the speakers.</p>
          ) : (
            <fieldset className="app-tracks">
              <legend className="at-meta">Which track is your microphone? Play them to find out.</legend>
              {tracks.map((track) => (
                <div key={`${recording.name} ${track}`} className="app-actions">
                  <label className="at-check-label">
                    <input type="radio" name="mic" className="at-check" checked={mic === track} onChange={() => setMarked(track)} />
                    Track {track + 1}
                  </label>
                  <Listen recording={recording.name} track={track} onProblem={setProblem} />
                </div>
              ))}
              {count > 2 && (
                <label className="at-check-label">
                  The others are on
                  <select className="at-select" value={others} onChange={(e) => setOther(Number(e.currentTarget.value))}>
                    {calls.map((track) => (
                      <option key={track} value={track}>
                        Track {track + 1}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="at-check-label">
                Microphone cut-off
                <input type="range" className="at-range" min={-80} max={-20} value={cutoff} onChange={(e) => setCutoff(Number(e.currentTarget.value))} />
                {cutoff} dB
              </label>
              <p className="at-meta">
                Quieter speech on your microphone counts as the others leaking in, and is left out. Move it left if your own lines go missing, right if the
                others appear as you.
              </p>
            </fieldset>
          )}
          <PresetPick value={preset} onPick={setPreset} />
          {people !== "" && !counted && <Status text={`Enter a whole number from 1 to ${MOST}.`} />}
          {unknown && <Status text={unknown} />}
          {needs && needs.length > 0 && <Missing needs={needs} onProblem={setProblem} />}
        </>
      )}
      {problem && <Status text={problem} />}
      <div className="app-actions">
        {recording && (
          <Action icon="session" worded disabled={!ready || busy} onClick={() => void start()}>
            Start Transcribing
          </Action>
        )}
        <Action icon="close" worded onClick={onClose}>
          Cancel
        </Action>
        {recording && missing.length > 0 && <span className="at-meta">To start, {missing.join(" and ")}.</span>}
      </div>
    </section>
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

type Heard = { recording: string; track: number; onProblem: (problem: string) => void };

function Listen({ recording, track, onProblem }: Heard) {
  const [state, setState] = useState<"quiet" | "loading" | "playing">("quiet");
  const player = useRef<AudioContext | null>(null);

  const stop = () => {
    void player.current?.close();
    player.current = null;
  };
  useEffect(() => stop, []);

  async function play() {
    onProblem("");
    setState("loading");
    const context = new AudioContext();
    player.current = context;
    try {
      const sound = await context.decodeAudioData(await previewTrack(recording, track));
      if (player.current !== context) return;
      const source = context.createBufferSource();
      source.buffer = sound;
      source.connect(context.destination);
      source.onended = () => {
        if (player.current !== context) return;
        stop();
        setState("quiet");
      };
      source.start();
      setState("playing");
    } catch (e) {
      if (player.current !== context) return;
      stop();
      setState("quiet");
      onProblem(messageOf(e));
    }
  }

  return (
    <Action
      icon={state === "quiet" ? "next" : "close"}
      worded
      onClick={() => {
        if (state === "quiet") void play();
        else {
          stop();
          setState("quiet");
        }
      }}
    >
      {`${state === "quiet" ? "Play" : state === "loading" ? "Loading" : "Stop"} Track ${track + 1}`}
    </Action>
  );
}
