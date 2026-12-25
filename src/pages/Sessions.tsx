import { useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { Settings } from "../api/bindings/Settings";
import Action from "../components/Action";
import Bar from "../components/Bar";
import EntryRow from "../components/EntryRow";
import { MoodFace, MoodPicker } from "../components/Mood";
import Paige from "../components/Paige";
import Strings from "../components/Strings";
import { monthName, monthOf, monthWeeks, shiftMonth, thisMonth } from "../state/dates";
import { arrows, byPlayDate, useEntries } from "../state/entries";
import { type Keeping, useKeep } from "../state/places";
import { isStub, isThreads } from "../state/settings";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Props = Keeping & {
  settings: Settings;
  onNew: () => void;
  onOpen: (entry: EntrySummary, write: boolean) => void;
};

export default function Sessions({ kept, keep, settings, onNew, onOpen }: Props) {
  const { entries, ready, error } = useEntries();
  const [mood, setMood] = useState(kept.mood ?? null);
  const [picked, setPicked] = useState(kept.month ?? null);
  useKeep(keep, { mood, month: picked });

  const sessions = entries.filter((e) => e.type === "session" && !e.deleted).sort(byPlayDate);
  const wanted = settings.reflections ? mood : null;
  const shown = sessions.filter((e) => wanted === null || e.mood === wanted);
  const empty = ready && shown.length === 0;
  const latest = sessions[0]?.sessionDate;
  const month = picked ?? (latest ? monthOf(latest) : thisMonth());

  const threads = isThreads(settings);
  const next = new Map(sessions.map((e, n) => [e.id, sessions[n - 1]?.id]));

  const title = <h2 className="app-page-title app-list-title">Sessions</h2>;
  const moods = settings.reflections && <MoodPicker label="Only show" value={mood} onChange={setMood} />;
  const list = (
    <section className="app-leaf at-leaf-left" aria-label="Sessions" data-scroll="list" onKeyDown={arrows}>
      {!threads && (
        <>
          {title}
          <div className="at-orn">
            <i />
          </div>
          <div className="app-actions">
            <Action icon="session" onClick={onNew}>
              New Session
            </Action>
          </div>
          {moods}
        </>
      )}
      {error && (
        <p className="at-meta app-status" role="alert">
          {error}
        </p>
      )}
      <ul className="app-list">
        {shown.map((e) => (
          <EntryRow key={e.id} entry={e} reflections={settings.reflections} onOpen={onOpen} />
        ))}
      </ul>
      {empty && <Paige mood={error ? "worried" : "idle"} />}
      {empty && !error && <p className="at-meta app-status">No sessions here.</p>}
    </section>
  );
  const calendar = (
    <section className="app-leaf at-leaf-right" aria-label="Calendar" data-scroll="page">
      {threads && <Strings />}
      <div className="at-month">
        <button
          type="button"
          className="at-iconbtn"
          aria-label="Previous Month"
          onClick={() => setPicked(shiftMonth(month, -1))}
        >
          <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
            <path d="M10 3 5 8l5 5" />
          </svg>
        </button>
        <h2 className="app-page-title app-list-title" aria-live="polite">
          {monthName(month)}
        </h2>
        <button
          type="button"
          className="at-iconbtn"
          aria-label="Next Month"
          onClick={() => setPicked(shiftMonth(month, 1))}
        >
          <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
            <path d="m6 3 5 5-5 5" />
          </svg>
        </button>
      </div>
      <table className="at-calendar">
        <thead>
          <tr>
            {DAYS.map((d) => (
              <th key={d} scope="col">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(month).map((week, i) => (
            <tr key={i}>
              {week.map((day, j) => (
                <td key={j} data-date={day ?? undefined}>
                  {day && <span className="at-day">{Number(day.slice(8))}</span>}
                  {day &&
                    shown
                      .filter((e) => e.sessionDate === day)
                      .map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          className={threads ? "at-card" : "at-textlink"}
                          title={isStub(settings) ? e.title : undefined}
                          onClick={(click) => onOpen(e, click.detail === 0)}
                        >
                          {threads && <i className="threads-pin" data-pin={e.id} data-tie={next.get(e.id)} aria-hidden="true" />}
                          {settings.reflections && <MoodFace mood={e.mood} />}
                          {e.title}
                        </button>
                      ))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
  if (!threads) {
    return (
      <>
        {list}
        {calendar}
      </>
    );
  }
  return (
    <>
      <div className="threads-head threads-sessions">
        {title}
        {moods}
      </div>
      {calendar}
      {list}
      <Bar>
        <button type="button" className="at-btn" onClick={onNew}>
          New Session
        </button>
      </Bar>
    </>
  );
}
