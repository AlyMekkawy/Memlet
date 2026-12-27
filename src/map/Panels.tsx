import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { LineKind } from "../api/bindings/LineKind";
import type { MapElement } from "../api/bindings/MapElement";
import type { MarkerIcon } from "../api/bindings/MarkerIcon";
import type { Terrain } from "../api/bindings/Terrain";
import { canBlend, type EditorState, type MapEditor } from "./editor";
import { LONGEST_NAME } from "./convert";
import { matching, nameIn, type Target, targetOf } from "./links";
import { toMap, useReturn, walk } from "./Menus";

export const TERRAINS: Terrain[] = ["land", "water", "forest", "mountain", "desert", "urban", "none"];
export const LINES: LineKind[] = ["river", "road", "coast", "border", "path"];
const ICONS: MarkerIcon[] = ["city", "town", "fort", "dungeon", "ruin", "camp", "landmark", "danger", "port"];
const SIGNS = { marker: "●", line: "∿", region: "■" };

const titled = (kind: string) => (kind === "none" ? "Outline only" : kind[0].toUpperCase() + kind.slice(1));
const kindOf = (e: MapElement) => {
  if (e.kind === "line") return titled(e.line);
  if (e.kind === "marker") return `${titled(e.icon)} marker`;
  return e.terrain === "none" ? titled(e.terrain) : `${titled(e.terrain)} region`;
};
export const Options = ({ of }: { of: string[] }) =>
  of.map((option) => (
    <option key={option} value={option}>
      {titled(option)}
    </option>
  ));

type Props = { editor: MapEditor; state: EditorState; targets: Target[] };

export function Elements({ editor, state, targets, onShow }: Props & { onShow: (id: string) => void }) {
  const [words, setWords] = useState("");
  const { elements } = state.map;
  const nameOf = nameIn(targets);
  const list = useRef<HTMLDivElement>(null);
  const wanted = words.trim().toLowerCase();
  const about = (e: MapElement) => `${nameOf(e)} ${e.kind} ${kindOf(e)}`.toLowerCase();
  const top = elements.filter((e) => about(e).includes(wanted)).reverse();
  const choose = (id: string) => {
    editor.select([id]);
    onShow(id);
  };
  const stop = top.find((e) => state.selected.includes(e.id)) ?? top[0];
  function keyed(e: KeyboardEvent<HTMLDivElement>) {
    const id = walk(e)?.dataset.row;
    if (id) return choose(id);
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const at = top.findIndex((element) => element.id === (e.target as HTMLElement).dataset.row);
    if (at < 0) return;
    e.preventDefault();
    flushSync(() => {
      if (!state.selected.includes(top[at].id)) editor.select([top[at].id]);
      editor.remove();
    });
    const rows = list.current?.querySelectorAll<HTMLElement>("button") ?? [];
    (rows[Math.min(at, rows.length - 1)] ?? list.current)?.focus();
  }
  return (
    <>
      <h2>
        Elements <span className="map-small">({wanted && `${top.length} of `}{elements.length})</span>
      </h2>
      <div className="map-small">Top of list = drawn on top</div>
      {elements.length > 0 && (
        <input
          className="map-input"
          type="search"
          placeholder="Filter"
          aria-label="Filter elements"
          value={words}
          onChange={(e) => setWords(e.currentTarget.value)}
        />
      )}
      <div ref={list} className="map-list" role="listbox" aria-label="Elements, top first" aria-multiselectable="true" tabIndex={-1} onKeyDown={keyed}>
        {top.map((e) => (
          <button
            key={e.id}
            type="button"
            className="map-row"
            role="option"
            data-row={e.id}
            tabIndex={e === stop ? 0 : -1}
            aria-selected={state.selected.includes(e.id)}
            onClick={(event) =>
              event.shiftKey || event.ctrlKey || event.metaKey ? editor.toggle(e.id) : choose(e.id)
            }
          >
            {SIGNS[e.kind]} {nameOf(e) || "(unnamed)"}
            <span className="map-meta">
              {kindOf(e)}
              {e.link && ("unresolvedKey" in e.link ? ", link not found" : ", linked")}
            </span>
          </button>
        ))}
        {elements.length === 0 && <div className="map-small">Nothing drawn yet.</div>}
        {elements.length > 0 && top.length === 0 && <div className="map-small">Nothing matches.</div>}
      </div>
    </>
  );
}

type Pick<T extends string> = { id: string; label: string; value: T; options: T[]; onPick: (value: T) => void };

function Choice<T extends string>({ id, label, value, options, onPick }: Pick<T>) {
  return (
    <>
      <label className="map-label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="map-input" value={value} onChange={(e) => onPick(e.currentTarget.value as T)}>
        <Options of={options} />
      </select>
    </>
  );
}

type SlideProps = { id: string; label: string; value: number; min: number; max: number; onSlide: (value: number) => void };

export function Slide({ id, label, value, min, max, onSlide }: SlideProps) {
  return (
    <>
      <label className="map-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        className="map-slide"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onSlide(Number(e.currentTarget.value))}
      />
    </>
  );
}

function removed(editor: MapEditor) {
  editor.remove();
  toMap();
}

type PropertyProps = Props & { onOpen: (id: string) => void; imageUrl: (id: string) => string; onPicture: (id: string) => void };

export function Properties({ onImport, ...rest }: PropertyProps & { onImport: () => void }) {
  const { editor, state, targets, imageUrl, onPicture, onOpen } = rest;
  const { map, selected } = state;
  const one = selected.length === 1 ? map.elements.find((e) => e.id === selected[0]) : undefined;
  if (selected.length > 1)
    return (
      <>
        <h2>{selected.length} selected</h2>
        <div className="map-small">Drag to move together. Arrow keys nudge.</div>
        <button type="button" className="map-btn map-danger" onClick={() => removed(editor)}>
          Delete selected
        </button>
      </>
    );
  if (!one) {
    const { image, opacity } = map.background;
    const percent = Math.round(opacity * 100);
    return (
      <>
        <h2>Map</h2>
        <div className="map-small">Nothing selected.</div>
        <div className="map-label">Canvas</div>
        <div className="map-small">
          {map.canvas.w} × {map.canvas.h}
        </div>
        <div className="map-label">Background picture</div>
        {image ? (
          <>
            <div className="map-small">Locked behind the drawing.</div>
            <Slide
              id="map-opacity"
              label={`Opacity: ${percent}%`}
              value={percent}
              min={0}
              max={100}
              onSlide={(value) => editor.setBackground({ opacity: value / 100 }, "opacity")}
            />
            <button type="button" className="map-btn" onClick={() => editor.setBackground({ image: null })}>
              Remove picture
            </button>
          </>
        ) : (
          <>
            <div className="map-small">None.</div>
            <div className="map-buttons">
              <button type="button" className="map-btn" onClick={onImport}>
                Import…
              </button>
            </div>
          </>
        )}
        <div className="map-small map-after">Autosaves after every change. No Save button.</div>
      </>
    );
  }
  return <One editor={editor} element={one} targets={targets} imageUrl={imageUrl} onPicture={onPicture} onOpen={onOpen} />;
}

type OneProps = Omit<PropertyProps, "state"> & { element: MapElement };

function One({ editor, element: e, targets, imageUrl, onPicture, onOpen }: OneProps) {
  const target = targetOf(targets, e);
  const update = (changes: Parameters<MapEditor["update"]>[1], key?: string) => editor.update(e.id, changes, key);
  const image = e.kind === "marker" ? e.image : null;
  const percent = Math.round((image?.scale ?? 1) * 100);
  return (
    <>
      <h2>{titled(e.kind)}</h2>
      <label className="map-label" htmlFor="map-name">
        Name
      </label>
      <input
        id="map-name"
        className="map-input"
        autoComplete="off"
        maxLength={LONGEST_NAME}
        placeholder={target?.name ?? (e.link ? "" : "Unnamed")}
        value={e.name}
        onChange={(event) => update({ name: event.currentTarget.value }, "name")}
      />
      {e.kind === "region" && (
        <Choice id="map-terrain" label="Terrain" value={e.terrain} options={TERRAINS} onPick={(terrain) => update({ terrain })} />
      )}
      {e.kind === "region" && canBlend(e) && (
        <>
          <Check label="Blend into touching shapes" on={e.blend} onCheck={(blend) => update({ blend })} />
          <div className="map-small">
            Overlapping shapes of the same kind show one outline, like a single landmass. They stay separate elements.
          </div>
        </>
      )}
      {e.kind === "line" && (
        <Choice id="map-line" label="Line type" value={e.line} options={LINES} onPick={(line) => update({ line })} />
      )}
      {e.kind === "marker" && (
        <>
          <Choice id="map-icon" label="Icon" value={e.icon} options={ICONS} onPick={(icon) => update({ icon })} />
          <div className="map-label">Picture</div>
          {image ? (
            <>
              <img className="map-thumb" src={imageUrl(image.id)} alt="" />
              <Slide
                id="map-scale"
                label={`Size: ${percent}%`}
                value={percent}
                min={40}
                max={400}
                onSlide={(value) => update({ image: { ...image, scale: value / 100 } }, "scale")}
              />
            </>
          ) : (
            <div className="map-small">None. The style's icon is used.</div>
          )}
          <Buttons>
            <button type="button" className="map-btn" onClick={() => onPicture(e.id)}>
              {image ? "Change picture…" : "Use a picture…"}
            </button>
            {image && (
              <button type="button" className="map-btn" onClick={() => update({ image: null })}>
                Remove
              </button>
            )}
          </Buttons>
        </>
      )}
      {e.kind !== "marker" && (
        <>
          <Check label="Smooth curve" on={e.smooth} onCheck={(smooth) => update({ smooth })} />
          <div className="map-small">{e.points.length} points</div>
        </>
      )}
      <div className="map-label">Link</div>
      {!e.link ? (
        <div className="map-small">Not linked.</div>
      ) : "unresolvedKey" in e.link ? (
        <>
          <span className="map-chip">Not found: {e.link.unresolvedKey}</span>
          <div className="map-small">From the old map. Pick a link to fix it.</div>
        </>
      ) : (
        <>
          <span className="map-chip">{target?.name ?? "Its page is gone"}</span> <span className="map-small">{target?.kind}</span>
        </>
      )}
      <Buttons>
        {target && (
          <button type="button" className="map-btn map-btn-on" onClick={() => onOpen(e.id)}>
            Open {target.name}
          </button>
        )}
        <button type="button" className="map-btn" onClick={() => editor.link(e.id)}>
          {e.link ? "Change link…" : "Choose link…"}
        </button>
        {e.link && (
          <button type="button" className="map-btn" onClick={() => update({ link: null })}>
            Clear
          </button>
        )}
      </Buttons>
      <Buttons after>
        <button type="button" className="map-btn" onClick={() => editor.reorder(1)}>
          Forward <kbd>]</kbd>
        </button>
        <button type="button" className="map-btn" onClick={() => editor.reorder(-1)}>
          Back <kbd>[</kbd>
        </button>
      </Buttons>
      <button type="button" className="map-btn map-danger map-after" onClick={() => removed(editor)}>
        Delete <kbd>Del</kbd>
      </button>
    </>
  );
}

const Buttons = ({ after, children }: { after?: boolean; children: ReactNode }) => (
  <div className={after ? "map-buttons map-after" : "map-buttons"}>{children}</div>
);

function Check({ label, on, onCheck }: { label: string; on: boolean; onCheck: (on: boolean) => void }) {
  return (
    <label className="map-label">
      <input type="checkbox" checked={on} onChange={(e) => onCheck(e.currentTarget.checked)} /> {label}
    </label>
  );
}

export function LinkPicker({ editor, state, targets }: Props) {
  const [words, setWords] = useState("");
  useReturn();
  const { linking } = state;
  const found = matching(targets, words);
  const pick = (link: MapElement["link"]) => {
    if (linking) editor.update(linking, { link });
    editor.link(null);
  };
  const typed = words.trim().slice(0, LONGEST_NAME);
  const known = found.some((target) => target.name.toLowerCase() === typed.toLowerCase());
  const name = () => {
    if (linking) editor.update(linking, { name: typed });
    editor.link(null);
  };
  return (
    <div className="map-panel map-picker" role="dialog" aria-label="Choose a link">
      <h2>Link to…</h2>
      <input
        className="map-input"
        type="search"
        autoFocus
        placeholder="Search entities and entries"
        aria-label="Search entities and entries"
        value={words}
        onChange={(e) => setWords(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !typed) return;
          e.preventDefault();
          if (found.length > 0) pick({ entryId: found[0].entry.id });
          else name();
        }}
      />
      <div className="map-list">
        {found.map(({ entry, name, kind }) => (
          <button key={entry.id} type="button" className="map-row" onClick={() => pick({ entryId: entry.id })}>
            {name}
            <span className="map-meta">{kind}</span>
          </button>
        ))}
        {found.length === 0 && <div className="map-small">{typed ? "No page has this name yet." : "No pages yet."}</div>}
        {typed && !known && (
          <button type="button" className="map-btn" onClick={name}>
            Name it “{typed}”
          </button>
        )}
      </div>
      <div className="map-buttons map-after">
        <button type="button" className="map-btn" onClick={() => pick(null)}>
          No link
        </button>
        <button type="button" className="map-btn" onClick={() => editor.link(null)}>
          Close
        </button>
      </div>
    </div>
  );
}
