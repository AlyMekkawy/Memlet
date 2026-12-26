import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { MapElement } from "../api/bindings/MapElement";
import { type Kept, useKeep } from "../state/places";
import { lineOf, type Pointer, pointsOf, type MapEditor, type Tool } from "./editor";
import { boxOf, type Point } from "./geometry";
import { nameIn, type Target, targetOf } from "./links";
import { ContextMenu, Help, type Item, itemsFor, Menu, Popup, toMap } from "./Menus";
import Overlay from "./Overlay";
import { PACKS } from "./pack";
import type { LineKind } from "../api/bindings/LineKind";
import type { Terrain } from "../api/bindings/Terrain";
import { Elements, LINES, LinkPicker, Options, Properties, TERRAINS } from "./Panels";
import { renderMap } from "./render";

const SPARE = 300;
const REBASE = SPARE - 80;
const ROOM = 110;
const STRIDE = 60;
const PANEL = 306;
const HINTS = 52;
const NARROW = 960;
const EDGE = 40;
const SETTLE = 140;
const TOAST = 2600;
const TOAST_UNDO = 6000;
const [SMALLEST, LARGEST] = [0.2, 5];

type Shown = "map" | "help" | "names" | { x: number; y: number; id: string | null; at: Point };
type Pan = { x: number; y: number; viewX: number; viewY: number; button: number; moved: boolean; based: Point; to: Point; id: string | null; picks: Pointer | null };
type Props = {
  editor: MapEditor;
  targets: Target[];
  kept: Kept;
  keep: RefObject<Kept>;
  fits: number;
  name: string;
  status: string;
  banner: ReactNode;
  names: (close: () => void) => ReactNode;
  onImport: () => void;
  onBlank: () => void;
  imageUrl: (id: string) => string;
  onPicture: (id: string) => void;
  onOpen: (entry: EntrySummary) => void;
  children?: ReactNode;
};

const ART: Record<string, ReactNode> = {
  select: <path d="M5 3l14 8-6 2-3 6z" />,
  pen: <path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" />,
  freehand: <path d="M3 17c3-8 5 4 8-3s5-8 10-5" />,
  marker: (
    <>
      <path d="M12 21s-6-6-6-11a6 6 0 0 1 12 0c0 5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2" />
    </>
  ),
  region: <path d="M5 7l7-3 7 5-2 9-9 2z" />,
  line: <path d="M4 18c4-10 8 2 16-12" />,
  undo: <path d="M9 7H4v5M4 12a8 8 0 1 1 3 6" />,
  redo: <path d="M15 7h5v5M20 12a8 8 0 1 0-3 6" />,
  map: <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01" />
    </>
  ),
  in: <path d="M12 5v14M5 12h14" />,
  out: <path d="M5 12h14" />,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
};

type ToolProps = {
  art: string;
  tip: string;
  label: string;
  pressed?: boolean;
  idle?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

const ToolButton = ({ art, tip, label, pressed, idle, expanded, disabled, onClick }: ToolProps) => (
  <button
    type="button"
    className="map-tool"
    data-tip={tip}
    aria-label={label}
    aria-pressed={pressed}
    data-idle={idle}
    aria-expanded={expanded}
    disabled={disabled}
    onClick={onClick}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {ART[art]}
    </svg>
  </button>
);

const TOOLS: { tool: Tool; tip: string; label: string; key: string }[] = [
  { tool: "select", tip: "Select (V)", label: "Select tool", key: "v" },
  { tool: "pen", tip: "Pen: straight points (P)", label: "Pen tool", key: "p" },
  { tool: "freehand", tip: "Freehand (F)", label: "Freehand tool", key: "f" },
  { tool: "marker", tip: "Marker (M)", label: "Marker tool", key: "m" },
];

const LOOSE = ["range", "checkbox", "radio", "file"];
const typing = (at: Element) =>
  (at instanceof HTMLInputElement && !LOOSE.includes(at.type)) ||
  at instanceof HTMLTextAreaElement ||
  at instanceof HTMLSelectElement;

export default function MapView(props: Props) {
  const { editor, targets, kept, keep, fits, name, status, banner, names, onImport, onBlank, imageUrl, onPicture, onOpen, children } = props;
  const state = useSyncExternalStore(editor.watch, editor.read);
  const { map, tool, shape, pen, selected } = state;
  const pack = PACKS[map.style];

  const stage = useRef<HTMLDivElement>(null);
  const sheet = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const percent = useRef<HTMLSpanElement>(null);
  const coords = useRef<HTMLSpanElement>(null);
  const view = useRef(kept.view ?? { x: 0, y: 0, z: 0 });
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pan = useRef<Pan | null>(null);

  const [zoom, setZoom] = useState(kept.view?.z ?? 1);
  const [panning, setPanning] = useState(false);
  const [space, setSpace] = useState(false);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);
  const [popup, setPopup] = useState<Shown | null>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  useKeep(keep, { view: view.current });

  const size = () => stage.current?.getBoundingClientRect() ?? new DOMRect();
  const free = () => {
    const { width, height } = size();
    const from = left ? PANEL : 0;
    return { from, width: width - from - (right || state.linking ? PANEL : 0), height: height - HINTS };
  };
  const place = () => {
    const { x, y, z } = view.current;
    world.current?.setAttribute("transform", `translate(${x + SPARE} ${y + SPARE}) scale(${z})`);
    if (percent.current) percent.current.textContent = `${Math.round(z * 100)}%`;
  };
  const fit = () => {
    const { from, width, height } = free();
    const { canvas, elements } = editor.state.map;
    const all = elements.flatMap(pointsOf);
    const box = boxOf(all);
    const [x0, y0, x1, y1] = all.length
      ? [box.x0 - ROOM, box.y0 - ROOM, box.x1 + ROOM, box.y1 + ROOM]
      : [0, 0, canvas.w, canvas.h];
    const z = Math.min(LARGEST, width / (x1 - x0), height / (y1 - y0)) || 1;
    view.current = { z, x: from + (width - (x1 - x0) * z) / 2 - x0 * z, y: (height - (y1 - y0) * z) / 2 - y0 * z };
    place();
    setZoom(z);
  };
  const refit = useEffectEvent(fit);
  const zoomBy = (by: number, x: number, y: number) => {
    const now = view.current;
    const z = Math.max(SMALLEST, Math.min(LARGEST, now.z * by));
    view.current = { z, x: x - ((x - now.x) / now.z) * z, y: y - ((y - now.y) / now.z) * z };
    place();
    clearTimeout(settling.current);
    settling.current = setTimeout(() => setZoom(view.current.z), SETTLE);
  };
  const shift = (x: number, y: number) => {
    view.current = { ...view.current, x: view.current.x + x, y: view.current.y + y };
    place();
  };
  const middle = (): Point => {
    const { from, width, height } = free();
    return [from + width / 2, height / 2];
  };
  const reveal = (id: string) => {
    const element = editor.find(id);
    if (!element) return;
    const { x0, y0, x1, y1 } = boxOf(pointsOf(element));
    const { x, y, z } = view.current;
    const [atX, atY] = [x + ((x0 + x1) / 2) * z, y + ((y0 + y1) / 2) * z];
    const { from, width, height } = free();
    if (atX > from + EDGE && atX < from + width - EDGE && atY > EDGE && atY < height - EDGE) return;
    const [midX, midY] = middle();
    shift(midX - atX, midY - atY);
  };
  const zoomMiddle = (by: number) => zoomBy(by, ...middle());
  const wheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault();
    const { left: x, top: y } = size();
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - x, e.clientY - y);
  });

  useLayoutEffect(() => {
    if (view.current.z) place();
    else refit();
    const at = sheet.current;
    const turn = (e: WheelEvent) => wheel(e);
    let last = size();
    const resized = () => {
      const now = size();
      if (now.width === 0) return;
      shift((now.width - last.width) / 2, (now.height - last.height) / 2);
      last = now;
    };
    at?.addEventListener("wheel", turn, { passive: false });
    window.addEventListener("resize", resized);
    return () => {
      at?.removeEventListener("wheel", turn);
      window.removeEventListener("resize", resized);
      clearTimeout(settling.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (fits > 0) refit();
  }, [fits]);

  useEffect(() => {
    if (!state.toast) return;
    const timer = setTimeout(editor.quiet, state.toast.gone ? TOAST_UNDO : TOAST);
    return () => clearTimeout(timer);
  }, [editor, state.toast]);

  const drawn = useMemo(
    () => ({ __html: renderMap(map, pack, { zoom, nameOf: nameIn(targets), imageUrl }) }),
    [map, pack, zoom, targets, imageUrl],
  );

  const centre = (): Point => {
    const { x, y, z } = view.current;
    const [width, height] = middle();
    return [(width - x) / z, (height - y) / z];
  };
  const pointOf = (e: { clientX: number; clientY: number }): Point => {
    const box = size();
    const { x, y, z } = view.current;
    return [(e.clientX - box.left - x) / z, (e.clientY - box.top - y) / z];
  };
  const idAt = (e: { target: EventTarget }) =>
    (e.target instanceof Element && e.target.closest("[data-id]")?.getAttribute("data-id")) || undefined;
  const pointer = (e: MouseEvent): Pointer => {
    const corner = e.target instanceof Element && e.target.closest("[data-corner]")?.getAttribute("data-corner");
    const [id, index] = corner ? corner.split(":") : [];
    return {
      at: pointOf(e),
      zoom: view.current.z,
      id: idAt(e),
      corner: id ? { id, index: Number(index) } : undefined,
      shift: e.shiftKey,
      alt: e.altKey,
    };
  };

  const called = (element: MapElement) => nameIn(targets)(element) || `Unnamed ${element.kind}`;
  const openLinked = (id: string) => {
    const element = editor.find(id);
    const target = element && targetOf(targets, element);
    if (target) onOpen(target.entry);
    else editor.say("This has no link to open.");
  };

  function down(e: PointerEvent<SVGSVGElement>) {
    setPopup(null);
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const p = pointer(e);
    const link = e.ctrlKey || e.metaKey;
    const loose = tool === "select" && e.button === 0 && !p.corner && !p.shift && !link && p.id && !selected.includes(p.id);
    if (e.button === 1 || e.button === 2 || space || loose) {
      const { x, y } = view.current;
      pan.current = { x: e.clientX, y: e.clientY, viewX: x, viewY: y, button: e.button, moved: false, based: [0, 0], to: [0, 0], id: p.id ?? null, picks: loose && !space ? p : null };
      if (!loose) setPanning(true);
    } else if (e.button !== 0) return;
    else if (tool === "select" && !p.corner && p.id && link) openLinked(p.id);
    else editor.press(p);
  }

  function move(e: PointerEvent<SVGSVGElement>) {
    const p = pointer(e);
    if (coords.current) coords.current.textContent = p.at.map(Math.round).join(", ");
    const held = pan.current;
    if (held) {
      const [dx, dy] = [e.clientX - held.x, e.clientY - held.y];
      if (!held.moved && Math.hypot(dx, dy) < 5) return;
      if (!held.moved) setPanning(true);
      held.moved = true;
      held.to = [dx, dy];
      if (Math.abs(dx - held.based[0]) > REBASE || Math.abs(dy - held.based[1]) > REBASE) {
        held.based = [dx, dy];
        view.current = { ...view.current, x: held.viewX + dx, y: held.viewY + dy };
        place();
      }
      e.currentTarget.style.transform = `translate(${dx - held.based[0]}px, ${dy - held.based[1]}px)`;
      return;
    }
    editor.hover(p);
    const element = tool === "select" && e.buttons === 0 && p.id && editor.find(p.id);
    if (!element) return setTip(null);
    const box = size();
    const goes = targetOf(targets, element) ? "  • Ctrl+click opens" : element.link ? "  • Link not found" : "";
    const text = called(element) + goes;
    setTip({ text, x: Math.min(e.clientX - box.left + 14, box.width - 270), y: e.clientY - box.top + 16 });
  }

  function up(e: PointerEvent<SVGSVGElement>) {
    const held = pan.current;
    if (!held) return editor.release(pointer(e));
    pan.current = null;
    setPanning(false);
    if (held.moved) {
      view.current = { ...view.current, x: held.viewX + held.to[0], y: held.viewY + held.to[1] };
      e.currentTarget.style.transform = "";
      place();
    } else if (held.picks) {
      editor.press(held.picks);
      editor.release(held.picks);
    } else if (held.button === 2) {
      if (held.id && !selected.includes(held.id)) editor.select([held.id]);
      const box = size();
      setPopup({ x: e.clientX - box.left, y: e.clientY - box.top, id: held.id, at: pointOf(e) });
    }
  }

  const openLeft = (open: boolean) => {
    setLeft(open);
    if (open && size().width < NARROW) setRight(false);
  };
  const openRight = (open: boolean) => {
    setRight(open);
    if (open && size().width < NARROW) setLeft(false);
  };
  const properties = () => {
    flushSync(() => openRight(true));
    stage.current?.querySelector<HTMLElement>("#map-name")?.focus({ preventScroll: true });
  };

  const opens = (id: string | null): Item | undefined => {
    const element = id === null ? undefined : editor.find(id);
    const target = element && targetOf(targets, element);
    return target && { label: `Open ${target.name}`, run: () => onOpen(target.entry), keys: "Enter" };
  };
  const openMenu = () => {
    const [id] = editor.state.selected;
    const element = id && editor.find(id);
    const { x, y, z } = view.current;
    const box = element && boxOf(pointsOf(element));
    const at: Point = box ? [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2] : centre();
    setPopup({ x: x + at[0] * z, y: y + at[1] * z, id: id ?? null, at });
  };

  const press = useEffectEvent((e: KeyboardEvent) => {
    const at = e.target instanceof Element ? e.target : document.body;
    if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
    const { pen, linking, selected, tool } = editor.state;
    if (e.key === "Escape" && (popup || linking)) {
      setPopup(null);
      if (!popup) editor.link(null);
      return;
    }
    if (!stage.current?.contains(at) && !at.contains(stage.current)) return;
    const [key, ctrl] = [e.key.toLowerCase(), e.ctrlKey || e.metaKey];
    if (e.key === "Escape" && (pen || !typing(at))) return editor.escape();
    if (typing(at) || at.closest(".map-popup,.map-context,.map-picker")) return;
    const button = at instanceof HTMLButtonElement;
    const step = e.shiftKey ? 10 : 1;
    const enter: Partial<Record<Tool, () => void>> = {
      marker: () => editor.addMarker(centre()),
      ...(selected.length === 1 && { select: () => openLinked(selected[0]) }),
    };
    const withCtrl: Record<string, () => void> = {
      z: e.shiftKey ? editor.redo : editor.undo,
      y: editor.redo,
      c: editor.copy,
      x: editor.cut,
      v: () => editor.paste(),
      d: editor.duplicate,
      a: editor.selectAll,
      "[": () => editor.reorder(-1, true),
      "]": () => editor.reorder(1, true),
    };
    const alone: Record<string, (() => void) | false | undefined> = {
      e: () => openLeft(!left),
      r: () => openRight(!right),
      ...Object.fromEntries(TOOLS.map((t) => [t.key, () => editor.setTool(t.tool)])),
      " ": !button && (() => setSpace(true)),
      "+": () => zoomMiddle(1.25),
      "=": () => zoomMiddle(1.25),
      "-": () => zoomMiddle(0.8),
      "0": fit,
      contextmenu: openMenu,
      f10: e.shiftKey && openMenu,
      enter: pen !== null ? () => editor.finishPen() : !button && enter[tool],
      backspace: pen ? () => editor.unpen() : !button && editor.remove,
      delete: !button && editor.remove,
      "[": () => editor.reorder(-1),
      "]": () => editor.reorder(1),
      arrowleft: () => (selected.length ? editor.nudge(-step, 0) : shift(STRIDE, 0)),
      arrowright: () => (selected.length ? editor.nudge(step, 0) : shift(-STRIDE, 0)),
      arrowup: () => (selected.length ? editor.nudge(0, -step) : shift(0, STRIDE)),
      arrowdown: () => (selected.length ? editor.nudge(0, step) : shift(0, -STRIDE)),
    };
    const run = !e.altKey && (ctrl ? withCtrl : alone)[key];
    if (!run) return;
    e.preventDefault();
    run();
  });
  const outside = useEffectEvent((e: Event) => {
    if (!e.composedPath().some((at) => at instanceof Element && at.classList.contains("map-pop"))) setPopup(null);
  });
  useEffect(() => {
    const keyed = (e: KeyboardEvent) => press(e);
    const raised = (e: KeyboardEvent) => e.key === " " && setSpace(false);
    const clicked = (e: Event) => outside(e);
    window.addEventListener("keydown", keyed);
    window.addEventListener("keyup", raised);
    window.addEventListener("click", clicked);
    return () => {
      window.removeEventListener("keydown", keyed);
      window.removeEventListener("keyup", raised);
      window.removeEventListener("click", clicked);
    };
  }, []);

  const toggle = (which: "map" | "help" | "names") => setPopup(popup === which ? null : which);
  const hints: Record<Tool, string> = {
    select: "Click to select, then drag to move. Drag land to look around, or sea to select several. Right-click for more.",
    pen: pen
      ? "Click to add points. Click the first point, Enter or double-click to finish. Backspace undoes a point, Esc cancels."
      : `Pen: click to start ${shape === "region" ? "a region." : "a line."}`,
    freehand: "Freehand: press, drag, release. It smooths itself.",
    marker: "Marker: click to place, then pick what it links to.",
  };
  const gone = state.toast?.gone;
  const drawing = tool === "pen" || tool === "freehand";
  const cursor = panning ? "panning" : space ? "pan" : tool;

  return (
    <div className="map-stage" ref={stage}>
      <svg
        ref={sheet}
        className={`map-sheet map-${cursor}`}
        role="application"
        tabIndex={0}
        aria-label="Map canvas. Use the Elements panel for keyboard access."
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={() => setTip(null)}
        onDoubleClick={(e) => editor.double(pointer(e))}
      >
        <g ref={world}>
          <g dangerouslySetInnerHTML={drawn} />
          <Overlay state={state} pack={pack} zoom={zoom} />
        </g>
      </svg>

      <div className="map-float map-rail" role="group" aria-label="Drawing tools">
        {TOOLS.map((t) => (
          <ToolButton
            key={t.tool}
            art={t.tool}
            tip={t.tip}
            label={t.label}
            pressed={tool === t.tool}
            onClick={() => editor.setTool(t.tool)}
          />
        ))}
        <hr />
        <ToolButton art="region" tip="Draw closed regions" label="Draw as region" pressed={shape === "region"} idle={!drawing} onClick={() => editor.setShape("region")} />
        <ToolButton art="line" tip="Draw open lines" label="Draw as line" pressed={shape === "line"} idle={!drawing} onClick={() => editor.setShape("line")} />
        <hr />
        <ToolButton art="undo" tip="Undo (Ctrl+Z)" label="Undo" disabled={state.past.length === 0} onClick={editor.undo} />
        <ToolButton art="redo" tip="Redo (Ctrl+Shift+Z)" label="Redo" disabled={state.future.length === 0} onClick={editor.redo} />
      </div>

      <div className="map-float map-top map-pop">
        <button type="button" className="map-name" aria-expanded={popup === "names"} title={name} onClick={() => toggle("names")}>
          {name}
        </button>
        <span className="map-status" role="status">
          {status}
        </span>
        <ToolButton art="map" tip="Map: import, new" label="Map menu" expanded={popup === "map"} onClick={() => toggle("map")} />
        <ToolButton art="help" tip="Help" label="Help" expanded={popup === "help"} onClick={() => toggle("help")} />
      </div>
      {popup === "names" && <Popup className="map-popup map-pop">{names(() => setPopup(null))}</Popup>}
      {popup === "map" && <Menu className="map-popup" label="Map menu" items={[{ label: "Import a picture or SVG…", run: onImport }, { label: "New blank map", run: onBlank }]} onClose={() => setPopup(null)} />}
      {popup === "help" && <Popup className="map-popup map-help map-pop"><Help /></Popup>}

      {banner && (
        <div className="map-banner" role="status">
          {banner}
        </div>
      )}

      {tool === "select" && map.elements.length === 0 && !map.background.image && (
        <div className="map-float map-start" role="group" aria-label="Start this map">
          <h2>Nothing here yet</h2>
          <div className="map-buttons">
            <button
              type="button"
              className="map-btn map-btn-on"
              onClick={() => {
                editor.setShape("region");
                editor.draws({ terrain: "land" });
                editor.setTool("pen");
                toMap();
              }}
            >
              Draw land
            </button>
            <button type="button" className="map-btn" onClick={onImport}>
              Import a picture…
            </button>
          </div>
        </div>
      )}

      <div className="map-float map-zoom">
        <ToolButton art="in" tip="Zoom in" label="Zoom in" onClick={() => zoomMiddle(1.25)} />
        <span ref={percent} />
        <ToolButton art="out" tip="Zoom out" label="Zoom out" onClick={() => zoomMiddle(0.8)} />
        <ToolButton art="fit" tip="Zoom to fit" label="Zoom to fit" onClick={fit} />
      </div>
      <span className="map-coords" ref={coords} />
      <div className="map-hints">
        <div className="map-toast" role="status" hidden={!state.toast}>
          {gone ? (
            <>
              {gone.length > 1 ? `${gone.length} elements deleted.` : `${called(gone[0])} deleted.`}
              <button type="button" onClick={editor.undo}>
                Undo
              </button>
            </>
          ) : (
            state.toast?.text
          )}
        </div>
        {drawing && (
          <label className="map-float map-draws">
            Draws
            {shape === "region" ? (
              <select className="map-input" value={state.terrain} onChange={(e) => editor.draws({ terrain: e.currentTarget.value as Terrain })}>
                <Options of={TERRAINS} />
              </select>
            ) : (
              <select className="map-input" value={lineOf(state)} onChange={(e) => editor.draws({ line: e.currentTarget.value as LineKind })}>
                <Options of={LINES} />
              </select>
            )}
          </label>
        )}
        <div className="map-hint">{hints[tool]}</div>
      </div>

      <aside className="map-panel map-left" data-open={left} inert={!left} aria-label="Elements" id="map-elements">
        <Elements editor={editor} state={state} targets={targets} onShow={reveal} />
      </aside>
      <aside className="map-panel map-right" data-open={right} inert={!right || state.linking !== null} aria-label="Properties" id="map-properties">
        <Properties editor={editor} state={state} targets={targets} imageUrl={imageUrl} onPicture={onPicture} onOpen={openLinked} onImport={onImport} />
      </aside>
      <button type="button" className="map-tab map-tab-left" data-open={left} aria-expanded={left} aria-controls="map-elements" onClick={() => openLeft(!left)}>
        ELEMENTS (E)
      </button>
      <button type="button" className="map-tab map-tab-right" data-open={right} aria-expanded={right} aria-controls="map-properties" onClick={() => openRight(!right)}>
        PROPERTIES (R)
      </button>
      {state.linking && <LinkPicker key={state.linking} editor={editor} state={state} targets={targets} />}
      {popup && typeof popup === "object" && (
        <ContextMenu
          x={popup.x}
          y={popup.y}
          items={itemsFor(editor, popup.id, popup.at, {
            open: opens(popup.id),
            properties,
            picture: onPicture,
            fit,
            actual: () => zoomMiddle(1 / view.current.z),
          })}
          onClose={() => setPopup(null)}
        />
      )}
      {tip && !popup && (
        <div className="map-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </div>
      )}
      {children}
    </div>
  );
}
