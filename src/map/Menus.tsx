import { type ComponentProps, type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { canBlend, type MapEditor } from "./editor";
import type { Point } from "./geometry";

export type Item = { label: string; run: () => void; keys?: string; off?: boolean; danger?: boolean };
type Entry = Item | "line";
type Uses = { open?: Item; properties: () => void; picture: (id: string) => void; fit: () => void; actual: () => void };

export const toMap = () => document.querySelector<SVGSVGElement>(".map-sheet")?.focus({ preventScroll: true });

export function useReturn() {
  const [from] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      const lost = () => document.activeElement === document.body;
      if (lost() && (from instanceof HTMLElement || from instanceof SVGElement)) from.focus({ preventScroll: true });
      if (lost()) toMap();
    },
    [from],
  );
}

export function walk(e: KeyboardEvent<HTMLElement>) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button:enabled")];
  const now = all.findIndex((one) => one === document.activeElement);
  const to = { ArrowDown: now + 1, ArrowUp: Math.max(now, 0) - 1, Home: 0, End: -1 }[e.key];
  if (to === undefined || all.length === 0) return null;
  e.preventDefault();
  const next = all[(to + all.length) % all.length];
  next.focus();
  return next;
}

export function Popup(props: ComponentProps<"div">) {
  useReturn();
  return <div {...props} />;
}

type MenuProps = { box?: RefObject<HTMLDivElement | null>; className: string; label: string; items: Entry[]; onClose: () => void };

export function Menu({ box, className, label, items, onClose }: MenuProps) {
  const first = items.findIndex((item) => item !== "line" && !item.off);
  return (
    <Popup
      ref={box}
      className={`${className} map-pop`}
      role="menu"
      aria-label={label}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== "Tab") return void walk(e);
        e.preventDefault();
        onClose();
      }}
    >
      {items.map((item, i) =>
        item === "line" ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            tabIndex={-1}
            autoFocus={i === first}
            className={item.danger ? "map-danger" : undefined}
            disabled={item.off}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.label}
            {item.keys && <span>{item.keys}</span>}
          </button>
        ),
      )}
    </Popup>
  );
}

export function itemsFor(editor: MapEditor, id: string | null, at: Point, uses: Uses): Entry[] {
  const { selected, copied, map } = editor.state;
  const element = id && editor.find(id);
  if (!element)
    return [
      { label: "Paste here", run: () => editor.paste(at), keys: "Ctrl+V", off: copied.length === 0 },
      { label: "Add marker here", run: () => editor.addMarker(at) },
      { label: "Select all", run: editor.selectAll, keys: "Ctrl+A", off: map.elements.length === 0 },
      "line",
      { label: "Zoom to fit", run: uses.fit },
      { label: "Reset zoom to 100%", run: uses.actual },
    ];
  const many = selected.length > 1;
  const one: Entry[] = [];
  if (!many && element.kind === "region" && canBlend(element))
    one.push({
      label: element.blend ? "Stop blending into touching shapes" : "Blend into touching shapes",
      run: () => editor.update(id, { blend: !element.blend }),
    });
  if (!many && element.kind === "marker") one.push({ label: "Use a picture…", run: () => uses.picture(id) });
  return [
    ...(uses.open && !many ? [uses.open] : []),
    { label: many ? `Select (${selected.length} selected)` : "Select", run: () => editor.select([id]), off: many },
    { label: "Properties…", run: uses.properties, keys: "R" },
    { label: "Choose link…", run: () => !many && editor.link(id) },
    ...one,
    "line",
    { label: "Copy", run: editor.copy, keys: "Ctrl+C" },
    { label: "Cut", run: editor.cut, keys: "Ctrl+X" },
    { label: "Duplicate", run: editor.duplicate, keys: "Ctrl+D" },
    "line",
    { label: "Bring forward", run: () => editor.reorder(1), keys: "]" },
    { label: "Send backward", run: () => editor.reorder(-1), keys: "[" },
    { label: "Bring to front", run: () => editor.reorder(1, true), keys: "Ctrl+]" },
    { label: "Send to back", run: () => editor.reorder(-1, true), keys: "Ctrl+[" },
    "line",
    { label: "Delete", run: editor.remove, keys: "Del", danger: true },
  ];
}

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: Entry[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = box.current;
    const around = at?.parentElement?.getBoundingClientRect();
    if (!at || !around) return;
    at.style.left = `${Math.max(6, Math.min(x, around.width - at.offsetWidth - 6))}px`;
    at.style.top = `${Math.max(6, Math.min(y, around.height - at.offsetHeight - 6))}px`;
  }, [x, y]);
  return <Menu box={box} className="map-context" label="Actions" items={items} onClose={onClose} />;
}

export const HELP = (
  <>
    <h2>Try this</h2>
    <ul>
      <li>
        <b>Pen (P):</b> click points, click the first one to close.
      </li>
      <li>
        <b>Draw as Line</b> + Freehand (F): draw a river.
      </li>
      <li>
        <b>Marker (M):</b> click, pick a link.
      </li>
      <li>
        <b>Right-click</b> an item for its menu. <b>Right-drag</b> or middle-drag pans.
      </li>
      <li>Elements (E) and Properties (R) slide in from the edges.</li>
      <li>Ctrl+click a linked item. Ctrl+C / V / D copy, paste, duplicate.</li>
      <li>Map menu: import a picture.</li>
    </ul>
  </>
);
