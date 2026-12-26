import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { type ComponentProps, type CSSProperties, type PointerEvent, type ReactNode, type RefObject, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Settings } from "../api/bindings/Settings";
import type { Timing } from "../api/bindings/Timing";
import { messageOf, updateSettings } from "../api/campaign";
import { getSound } from "../api/versions";
import type { Shown } from "../editor/Editor";
import { isSpoken, setNow, setSpoken, spoken } from "../editor/spoken";
import { clock, listed } from "../state/jobs";
import type { Landing } from "../state/places";
import { play, type Sound } from "../state/player";
import { currentOf, eyeOf, type Line, linesOf, nearest, overlapsOf, stretchOf, windowAt } from "../state/timeline";
import Action from "./Action";
import Avatar, { faceOf, faceUrl } from "./Avatar";
import Status from "./Status";
import { Connect } from "./Transcribe";

export type Tool = { label: string; icon: ComponentProps<typeof Action>["icon"]; body: (close: () => void) => ReactNode };
type Props = {
  id: string;
  loaded: Shown;
  text: string;
  timing: Timing | null;
  settings: Settings;
  landing?: Landing;
  pane: RefObject<HTMLDivElement | null>;
  tools: Tool[];
  more: ReactNode;
  children: ReactNode;
};

const PER_SECOND = 9;
const LEAST_TALL = 180;
const LEAST_SHEET = 100;
const BEST_SHEET = 300;
const LANES_FROM = 500;
const FAR = 12;
const NEAR = 2;
const SETTLE = 200;
const CALM = 2000;
const MENU = "Options";
const EDGE = 12;
const KEYS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -Infinity, End: Infinity };
const INPUTS = ["wheel", "pointerdown", "keydown", "touchmove"];
const USES = [...INPUTS, "pointermove"];
const places = new Map<string, number>();
const everyone: ReadonlySet<string> = new Set();
const share = (part: number, of: number) => `${((part / Math.max(of, 1)) * 100).toFixed(3)}%`;

function scrollerOf(from: Element | null) {
  for (let at = from?.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

export default function Timeline({ id, loaded, text, timing, settings, landing, pane, tools, more, children }: Props) {
  const { theme } = settings;
  const spans = timing?.lines;
  const typed = useDeferredValue(text);
  const lines = useMemo(() => linesOf(typed, spans ?? []), [typed, spans]);
  const people = useMemo(() => [...new Set(lines.map(({ who }) => who))], [lines]);
  const whole = useMemo(() => lines.reduce((most, { end }) => Math.max(most, end), timing?.seconds ?? 0), [lines, timing?.seconds]);
  const said = lines[lines.length - 1]?.end ?? 0;
  const both = useMemo(() => overlapsOf(lines), [lines]);
  const [on, setOn] = useState(settings.timeline);
  const [at, setAt] = useState(() => places.get(id) ?? 0);
  const [playing, setPlaying] = useState(false);
  const [linked, setLinked] = useState(true);
  const [away, setAway] = useState(() => at > 0 && settings.timeline && !landing);
  const [panel, setPanel] = useState<string | null>(null);
  const [hidden, setHidden] = useState(everyone);
  const [skip, setSkip] = useState(true);
  const [put, setPut] = useState<number | null>(null);
  const [read, setRead] = useState(0);
  const [chase, setChase] = useState(0);
  const [from, setFrom] = useState(0);
  const [size, setSize] = useState({ bar: 0, covered: 0, room: 500, wide: true });
  const [problem, setProblem] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const sound = useRef<Sound | null>(null);
  const later = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touched = useRef({ user: 0, own: 0, used: 0 });
  const held = useRef({ top: 0, height: 1 });

  const tall = Math.max(LEAST_TALL, size.room);
  const long = Math.max(20, Math.min(tall / PER_SECOND, whole));
  const shown = (who: string) => !hidden.has(who);
  const filtered = people.some((who) => hidden.has(who));
  const face = (who: string) => faceOf(timing?.faces ?? {}, people, who);
  const say = (seconds: number) => (whole >= 3600 ? clock(seconds) : clock(seconds).replace(/^0:0?/, ""));
  const near = nearest(lines, at, shown);
  const current = on ? currentOf(lines, at, shown).map((n) => lines[n].row) : [];
  const apart = on && (!linked || away);
  const lost = apart && lines.length > 0 && ((away && playing) || Math.abs(lines[near].start - read) > FAR);
  const view = () => (pane.current && EditorView.findFromDOM(pane.current)) ?? null;

  const metas = useMemo(
    () =>
      lines.map(({ row, who, over }) => ({
        row,
        face: faceUrl(faceOf(timing?.faces ?? {}, people, who), theme),
        over: over.length > 0 ? `over ${listed(over)}` : "",
        hidden: hidden.has(who),
        offer: !linked && row === put,
      })),
    [lines, people, timing?.faces, theme, hidden, linked, put],
  );
  const looks = useMemo(() => JSON.stringify(metas.map(({ face, over, hidden, offer }) => [face, over, hidden, offer])), [metas]);

  function start(seconds: number) {
    const begin = seconds >= whole ? 0 : seconds;
    setProblem("");
    setAt(begin);
    setPlaying(true);
    sound.current = play(
      begin,
      (next, most) => stretchOf({ lines, shown: filtered ? shown : null, skip, whole }, next, most),
      (stretch) => getSound(id, stretch),
      (failed) => {
        sound.current = null;
        setPlaying(false);
        if (failed) setProblem(messageOf(failed));
      },
    );
  }

  function silence() {
    clearTimeout(later.current);
    sound.current?.stop();
    sound.current = null;
  }

  function seek(seconds: number, still = false) {
    const next = Math.max(0, Math.min(whole, seconds));
    setAt(next);
    setAway(false);
    if (linked && !still) setChase((times) => times + 1);
    if (playing) {
      silence();
      later.current = setTimeout(() => act.current.start(next), SETTLE);
    }
  }

  function toggle() {
    setAway(false);
    if (playing) {
      setAt(sound.current?.at() ?? at);
      silence();
      setPlaying(false);
    } else {
      start(at);
      settle();
    }
  }

  function playFrom(line: Line | undefined) {
    if (!line || !timing?.recording) return;
    setPut(line.row);
    if (playing) seek(line.start, true);
    else {
      setAway(false);
      start(line.start);
    }
  }

  function show(next: ReadonlySet<string>) {
    setHidden(people.every((who) => next.has(who)) ? everyone : next);
    if (!away) settle();
    again();
  }

  function again() {
    if (!playing) return;
    const now = sound.current?.at() ?? at;
    silence();
    later.current = setTimeout(() => act.current.start(now), SETTLE);
  }

  const flip = (who: string) => show(new Set(hidden.has(who) ? [...hidden].filter((each) => each !== who) : [...hidden, who]));
  const alone = (who: string) => filtered && people.every((each) => shown(each) === (each === who));
  const solo = (who: string) => show(alone(who) ? everyone : new Set(people.filter((each) => each !== who)));
  const lineAt = (row: number) => lines.filter((line) => line.row <= row).pop();

  function putAt(row: number) {
    const line = lineAt(row);
    if (!on || !line) return;
    setPut(line.row);
    setRead(line.start);
    if (linked) seek(line.start, true);
  }

  function stuck() {
    const box = scrollerOf(wrap.current);
    if (!box || !bar.current) return false;
    return bar.current.getBoundingClientRect().top - box.getBoundingClientRect().top <= size.covered - size.bar + 1;
  }

  function settle(moves = linked) {
    if (moves && stuck()) setChase((times) => times + 1);
  }

  function covered() {
    const box = scrollerOf(wrap.current);
    const under = sheet.current?.getBoundingClientRect().bottom ?? 0;
    return Math.max(size.covered, box ? under - box.getBoundingClientRect().top : 0);
  }

  function keepUp() {
    if (stuck()) {
      follow(true);
      return;
    }
    const editor = view();
    const line = lines[near];
    const box = scrollerOf(wrap.current);
    if (!editor || !box || !line || line.row >= editor.state.doc.lines) return;
    const place = editor.coordsAtPos(editor.state.doc.line(line.row + 1).from);
    const { top } = box.getBoundingClientRect();
    if (place && place.top >= top && place.bottom <= top + box.clientHeight) return;
    if (panel === null && performance.now() - touched.current.used > CALM) follow(true);
  }

  function close() {
    setPanel(null);
    opener.current?.focus({ preventScroll: true });
  }

  function follow(smooth: boolean) {
    const editor = view();
    const line = lines[near];
    if (!editor || !line || line.row >= editor.state.doc.lines) return;
    const { from: pos } = editor.state.doc.line(line.row + 1);
    const box = scrollerOf(editor.dom);
    const height = box?.clientHeight ?? 0;
    const eye = eyeOf(height, size.covered);
    const place = smooth && box && editor.coordsAtPos(pos);
    touched.current.own = performance.now();
    setRead(line.start);
    if (place) {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      const top = place.top - box.getBoundingClientRect().top - eye;
      if (Math.abs(top) < height) {
        box.scrollBy({ top, behavior: calm ? "auto" : "smooth" });
        return;
      }
    }
    editor.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: Math.max(0, eye - covered()) }) });
  }

  function scrolled(box: HTMLElement) {
    const editor = view();
    if (!editor || touched.current.user <= touched.current.own) return;
    const below = box.scrollHeight - box.clientHeight - box.scrollTop;
    const eye = Math.max(eyeOf(box.clientHeight, size.covered), box.clientHeight * 0.95 - below);
    const height = box.getBoundingClientRect().top + eye - editor.documentTop;
    const block = editor.lineBlockAtHeight(height);
    const line = lineAt(editor.state.doc.lineAt(block.from).number - 1) ?? lines[0];
    if (!line) return;
    setRead(line.start);
    if (!on || !linked) return;
    if (playing) setAway(true);
    else if (!away) setAt(line.start);
  }

  const act = useRef({ start, playFrom, putAt, lineAt, follow, keepUp, covered, scrolled, seek, at });
  useLayoutEffect(() => void (act.current = { start, playFrom, putAt, lineAt, follow, keepUp, covered, scrolled, seek, at }));

  useEffect(() => setOn(settings.timeline), [settings.timeline]);
  useEffect(() => void places.set(id, at), [id, at]);
  useEffect(() => silence, []);
  useLayoutEffect(() => setFrom((now) => windowAt(at, now, long, whole)), [at, long, whole]);

  useLayoutEffect(() => {
    if (landing) setHidden(everyone);
  }, [landing]);

  useEffect(() => {
    const editor = view();
    if (!editor) return;
    const fresh = !isSpoken(editor.state);
    if (fresh) {
      const handlers = {
        onPlay: (row: number) => act.current.playFrom(act.current.lineAt(row)),
        onPut: (row: number) => act.current.putAt(row),
      };
      const margins = EditorView.scrollMargins.of(() => ({ top: act.current.covered() }));
      editor.dispatch({ effects: StateEffect.appendConfig.of([spoken(handlers), margins]) });
    }
    editor.dispatch({ effects: setSpoken.of(on ? metas : []) });
  }, [looks, on, loaded]);

  useEffect(() => {
    view()?.dispatch({ effects: setNow.of(current) });
  }, [current.join(), looks, on, loaded]);

  useEffect(() => {
    if (chase > 0) act.current.follow(false);
  }, [chase]);

  useEffect(() => {
    if (playing && on && linked && !away) act.current.keepUp();
  }, [near, playing]);

  useEffect(() => {
    const part = sheet.current;
    if (part && panel !== MENU && !part.contains(document.activeElement)) part.focus({ preventScroll: true });
    if (panel === null) return;
    const outside = (e: globalThis.PointerEvent) => {
      if (sheet.current?.querySelector("form")) return;
      if (!(e.target instanceof Node && bar.current?.contains(e.target))) setPanel(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [panel]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const move = () => {
      const now = sound.current?.at();
      if (now !== undefined) setAt((last) => (Math.abs(now - last) > 1 / 24 ? now : last));
      frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  useEffect(() => {
    const box = scrollerOf(wrap.current);
    const [rows, all] = [bar.current, wrap.current];
    if (!box || !rows || !all) return;
    const measure = () => {
      const tabs = Number.parseFloat(getComputedStyle(all).getPropertyValue("--tabs")) || 0;
      const covered = (Number.parseFloat(getComputedStyle(box).paddingTop) || 0) + tabs + rows.offsetHeight;
      const { bottom } = rows.getBoundingClientRect();
      const top = Math.max(bottom, box.getBoundingClientRect().top + covered);
      const room = Math.round(box.getBoundingClientRect().top + box.clientHeight - top - EDGE * 2);
      const next = { bar: rows.offsetHeight, covered, room, wide: all.clientWidth >= LANES_FROM };
      setSize((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
    };
    const user = () => (touched.current.user = performance.now());
    const used = () => (touched.current.used = performance.now());
    const move = () => {
      measure();
      act.current.scrolled(box);
    };
    const sized = new ResizeObserver(measure);
    [box, rows, all].forEach((part) => sized.observe(part));
    INPUTS.forEach((type) => box.addEventListener(type, user, { passive: true, capture: true }));
    USES.forEach((type) => box.addEventListener(type, used, { passive: true, capture: true }));
    box.addEventListener("scroll", move, { passive: true });
    measure();
    return () => {
      sized.disconnect();
      INPUTS.forEach((type) => box.removeEventListener(type, user, true));
      USES.forEach((type) => box.removeEventListener(type, used, true));
      box.removeEventListener("scroll", move);
    };
  }, [on]);

  useEffect(() => {
    const part = side.current;
    if (!part) return;
    const turn = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      e.preventDefault();
      act.current.seek(act.current.at + e.deltaY / 40);
    };
    part.addEventListener("wheel", turn, { passive: false });
    return () => part.removeEventListener("wheel", turn);
  }, [on]);

  const drag = (all: boolean) => {
    const move = (e: PointerEvent<HTMLElement>) => {
      const { top, height } = held.current;
      const part = Math.max(0, Math.min(1, (e.clientY - top) / Math.max(height, 1)));
      seek(all ? part * whole : from + part * long);
    };
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        held.current = e.currentTarget.getBoundingClientRect();
        move(e);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
      },
    };
  };

  const marks = useMemo(
    () => lines.filter(({ who }) => !hidden.has(who)).map(({ start, end }) => `M0 ${start.toFixed(1)}h1V${end.toFixed(1)}H0z`).join(""),
    [lines, hidden],
  );
  const seen = ({ start, end }: { start: number; end: number }) => end > from && start < from + long;
  const spot = (start: number, end = start): CSSProperties => ({ top: share(start - from, long), height: share(end - start, long) });
  const ticks = Array.from({ length: Math.ceil(long / 10) + 1 }, (_, n) => (Math.ceil(from / 10) + n) * 10).filter((s) => s < from + long && s <= whole);
  const word = playing ? "Pause" : "Play";
  const sign = (
    <svg viewBox="0 0 14 14" aria-hidden="true">
      <path d={playing ? "M2 1h3.500v12H2zM8.500 1H12v12H8.500z" : "M2 1l11 6L2 13z"} />
    </svg>
  );
  const spoke = people.length > 0;
  const rough = timing !== null && timing.lines.length === 0;
  const recording: Tool = {
    label: timing?.recording ? "Change Recording" : "Choose Its Recording",
    icon: "session",
    body: (done) => <Connect id={id} connected={timing?.recording != null} seconds={said} onClose={done} />,
  };
  const offered = [...tools.slice(0, -1), ...(spoke && rough && timing.recording ? [recording] : []), ...tools.slice(-1)];
  const opened = panel === null || panel === MENU ? undefined : [recording, ...tools].find(({ label }) => label === panel);
  const toggled = (name: string) => (panel === name ? close() : setPanel(name));

  return (
    <div ref={wrap} className="at-spoken" style={{ "--bar": `${size.bar}px` } as CSSProperties}>
      <div ref={bar} className="at-player">
        <div className="app-actions">
          {on && spoke && (
            <>
              {timing?.recording && (
                <button type="button" className="at-play" onClick={toggle}>
                  {sign}
                  {word}
                </button>
              )}
              {timing && !timing.recording && (
                <button type="button" className="at-play" aria-expanded={panel === recording.label} onClick={() => toggled(recording.label)}>
                  {recording.label}
                </button>
              )}
              <span className="at-meta at-clock">
                <b>{say(at)}</b>
                {size.wide && ` of ${say(whole)}`}
              </span>
              {filtered && (
                <button type="button" className="at-textlink" title="Show everyone to change the text" onClick={() => show(everyone)}>
                  Show Everyone
                </button>
              )}
            </>
          )}
          <Action ref={opener} icon="list" worded className="at-options" aria-expanded={panel === MENU} onClick={() => toggled(MENU)}>
            {MENU}
          </Action>
        </div>
        {(panel === MENU || opened) && (
          <div
            ref={sheet}
            className="at-panel"
            data-menu={panel === MENU || undefined}
            style={{ maxHeight: Math.max(LEAST_SHEET, Math.min(size.room, Math.max(BEST_SHEET, size.room * 0.75))) }}
            role="region"
            aria-label={panel ?? undefined}
            tabIndex={-1}
            data-escape
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
            }}
          >
            {opened?.body(close)}
            {panel === MENU && (
              <>
                <div>
                  {offered.map(({ label, icon }) => (
                    <Action key={label} icon={icon} worded onClick={() => setPanel(label)}>
                      {label}
                    </Action>
                  ))}
                </div>
                {on && spoke && (
                  <div className="at-people" role="group" aria-label="Show and hear">
                    <p className="at-meta">Show and hear</p>
                    {people.map((who) => (
                      <label key={who} className="at-check-label">
                        <input type="checkbox" checked={shown(who)} onChange={() => flip(who)} />
                        <Avatar face={face(who)} theme={theme} />
                        {who}
                      </label>
                    ))}
                    {filtered && timing?.recording && (
                      <label className="at-check-label">
                        <input
                          type="checkbox"
                          checked={skip}
                          onChange={() => {
                            setSkip(!skip);
                            again();
                          }}
                        />
                        Skip the Others
                      </label>
                    )}
                  </div>
                )}
                <div>
                  {spoke && (
                    <label className="at-check-label">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          silence();
                          setPlaying(false);
                          setAway(false);
                          setOn(!on);
                          void updateSettings({ timeline: !on }).catch(() => undefined);
                        }}
                      />
                      Timeline
                    </label>
                  )}
                  {spoke && on && (
                    <label className="at-check-label">
                      <input
                        type="checkbox"
                        checked={linked}
                        onChange={() => {
                          setLinked(!linked);
                          setAway(false);
                          settle(!linked);
                        }}
                      />
                      Move Together
                    </label>
                  )}
                  {more}
                </div>
              </>
            )}
          </div>
        )}
        {problem && <Status text={problem} onDismiss={() => setProblem("")} />}
      </div>
      <div className="at-spoken-row">
        <div className="at-spoken-text">
          {children}
          {lost && (
            <button
              type="button"
              className="at-back"
              onClick={() => {
                setAway(false);
                setChase((times) => times + 1);
              }}
            >
              {away && playing ? "Back to What’s Playing" : `Bring Text to ${say(at)}`}
            </button>
          )}
        </div>
        {on && spoke && (
          <div ref={side} className="at-side" style={{ "--people": people.length, height: tall } as CSSProperties}>
            {size.wide && (
              <div className="at-lanes">
                <div className="at-lane-names">
                  {people.map((who) => (
                    <button
                      key={who}
                      type="button"
                      aria-label={alone(who) ? "Show everyone again" : `Only ${who}`}
                      title={alone(who) ? "Show everyone again" : `Only ${who}`}
                      aria-pressed={alone(who)}
                      data-off={hidden.has(who) || undefined}
                      onClick={() => solo(who)}
                    >
                      <Avatar face={face(who)} theme={theme} />
                    </button>
                  ))}
                </div>
                <div className="at-lane-times" {...drag(false)}>
                  {ticks.map((second) => (
                    <div key={second} className="at-tick" style={{ top: share(second - from, long) }}>
                      {Math.abs(second - at) >= NEAR && say(second)}
                    </div>
                  ))}
                  {both
                    .filter(([start, end]) => seen({ start, end }))
                    .map(([start, end]) => (
                      <div key={`${start} ${end}`} className="at-both" style={spot(start, end)} />
                    ))}
                  {lines.filter(seen).map(({ row, who, start, end }) => (
                    <div
                      key={row}
                      className="at-said"
                      data-off={hidden.has(who) || undefined}
                      data-now={current.includes(row) || undefined}
                      style={{ ...spot(start, end), "--lane": people.indexOf(who) } as CSSProperties}
                    />
                  ))}
                  {apart && read >= from && read <= from + long && (
                    <div className="at-text-here" style={{ top: share(read - from, long) }}>
                      <span>Text is here</span>
                    </div>
                  )}
                  <div className="at-head" data-edge={at - from < NEAR ? "top" : from + long - at < NEAR ? "bottom" : undefined} style={{ top: share(at - from, long) }}>
                    <span>
                      {timing?.recording && (
                        <button type="button" aria-label={`${playing ? "Pause at" : "Play from"} ${say(at)}`} onPointerDown={(e) => e.stopPropagation()} onClick={toggle}>
                          {sign}
                        </button>
                      )}
                      {say(at)}
                    </span>
                  </div>
                </div>
              </div>
            )}
            <div className="at-strip">
              <div className="at-lane-names">All</div>
              <div className="at-strip-times" {...drag(true)}>
                <svg viewBox={`0 0 1 ${Math.max(whole, 1)}`} preserveAspectRatio="none" aria-hidden="true">
                  <path d={marks} />
                </svg>
                {size.wide && <div className="at-window" style={{ top: share(from, whole), height: share(long, whole) }} />}
                {apart && <div className="at-text-here" style={{ top: share(read, whole) }} />}
                <div
                  role="slider"
                  tabIndex={0}
                  className="at-head"
                  aria-label="Playing position"
                  aria-orientation="vertical"
                  aria-valuemin={0}
                  aria-valuemax={Math.floor(whole)}
                  aria-valuenow={Math.floor(at)}
                  aria-valuetext={`${say(at)} of ${say(whole)}`}
                  style={{ top: share(at, whole) }}
                  onKeyDown={(e) => {
                    const by = KEYS[e.key];
                    if (by === undefined) return;
                    e.preventDefault();
                    seek(at + by);
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
