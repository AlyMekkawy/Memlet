import { useLayoutEffect, useRef } from "react";
import type { MapEditor } from "./editor";
import type { Point } from "./geometry";
import { canBlend } from "./Panels";

export type Item = { label: string; run: () => void; keys?: string; off?: boolean; danger?: boolean };
type Entry = Item | "line";
type Uses = { properties: () => void; picture: (id: string) => void; fit: () => void; actual: () => void };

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
    at.style.left = `${Math.min(x, around.width - at.offsetWidth - 6)}px`;
    at.style.top = `${Math.min(y, around.height - at.offsetHeight - 6)}px`;
    at.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
  }, [x, y]);
  return (
    <div ref={box} className="map-context map-pop" role="menu">
      {items.map((item, i) =>
        item === "line" ? (
          <hr key={i} />
        ) : (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={item.danger ? "map-danger" : undefined}
            disabled={item.off}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.label}
            <span>{item.keys}</span>
          </button>
        ),
      )}
    </div>
  );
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
