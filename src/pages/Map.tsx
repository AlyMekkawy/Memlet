import {
  createElement,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { MapSummary } from "../api/bindings/MapSummary";
import type { Settings } from "../api/bindings/Settings";
import { messageOf } from "../api/campaign";
import { onReconcileFinished } from "../api/entries";
import {
  getOverlay,
  imageUrl,
  importMaps,
  linkRegion,
  listMaps,
  onImagesChanged,
  pickImages,
  pickSvg,
  removeMap,
  renameMap,
  setOverlay,
} from "../api/images";
import Action from "../components/Action";
import Bar from "../components/Bar";
import Paige from "../components/Paige";
import { reasons } from "../components/Portraits";
import Status from "../components/Status";
import Strings from "../components/Strings";
import { Mentioned } from "../components/StubPanel";
import { useEntities } from "../state/entities";
import { useReloading } from "../state/entries";
import { type Keeping, useKeep, type View } from "../state/places";
import { readOverlay } from "../state/regions";
import { isThreads } from "../state/settings";

const NONE: MapSummary[] = [];
const START: View = { x: 0, y: 0, z: 1 };
const STEP = 1.25;
const PAN = 40;
const DRAG = 4;

const watchFiles = (run: () => void) => {
  const stops = [onImagesChanged(run), onReconcileFinished(run)];
  return () => stops.forEach((stop) => stop());
};

function useNotice() {
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  async function run(action: () => Promise<string | void>) {
    if (busy.current) return;
    busy.current = true;
    setNotice("");
    try {
      setNotice((await action()) ?? "");
    } catch (e) {
      setNotice(messageOf(e));
    }
    busy.current = false;
  }
  return { status: notice && <Status text={notice} onDismiss={() => setNotice("")} />, run };
}

const CLICK = "Click a region to see its name. Double-click it to open its entity.";

type Props = Keeping & {
  mapId: string | null;
  settings: Settings;
  onShow: (id: string) => void;
  onOpenEntity: (entryId: string, write?: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
};

export default function MapPage({ kept, keep, mapId, settings, onShow, onOpenEntity, onOpenEntry }: Props) {
  const { value: maps, error } = useReloading(listMaps, NONE, onImagesChanged);
  const { status, run } = useNotice();
  const map = maps.find((m) => m.id === mapId) ?? maps[0];

  const add = () =>
    run(async () => {
      const paths = await pickImages();
      if (paths.length === 0) return;
      const made = await importMaps(paths);
      if (made.maps[0]) onShow(made.maps[0].id);
      return reasons(made.refused);
    });

  const adding = (
    <Action icon="picture" onClick={() => void add()}>
      Import Maps…
    </Action>
  );
  return (
    <section className="app-map">
      <h2 className="app-page-title">Map</h2>
      <div className="at-orn">
        <i />
      </div>
      {status}
      {error && <Status text={error} />}
      {map ? (
        <OneMap key={map.id} kept={kept} keep={keep} map={map} settings={settings} onOpenEntity={onOpenEntity} onOpenEntry={onOpenEntry}>
          <select
            className="at-select"
            aria-label="Shown map"
            value={map.id}
            onChange={(e) => onShow(e.currentTarget.value)}
          >
            {maps.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {adding}
        </OneMap>
      ) : (
        <>
          <div className="app-actions">{adding}</div>
          {(maps !== NONE || error) && <Paige mood={error ? "worried" : "idle"} />}
          {maps !== NONE && !error && (
            <p className="at-meta app-status">No maps here. Import a picture of one to start.</p>
          )}
        </>
      )}
    </section>
  );
}

type OneProps = Omit<Props, "mapId" | "onShow"> & { map: MapSummary; children: ReactNode };

function OneMap({ kept, keep, map, settings, onOpenEntity, onOpenEntry, children }: OneProps) {
  const known = useEntities();
  const { status, run } = useNotice();
  const [name, setName] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState(kept.region ?? null);
  const [view, setView] = useState(kept.view ?? START);
  useKeep(keep, { region: picked, view });
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [missing, setMissing] = useState(false);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moving: boolean } | null>(null);
  const dragged = useRef(false);

  const read = useCallback(async () => (map.overlay ? getOverlay(map.id) : null), [map.id, map.overlay]);
  const { value: file, error } = useReloading(read, null, watchFiles);
  const overlay = useMemo(() => file && readOverlay(file.text), [file]);
  const regions = overlay?.regions ?? [];
  const region = regions.find((r) => r.index === picked);
  const live = known.entities.filter((e) => !e.deleted).sort((a, b) => a.name.localeCompare(b.name));
  const targetOf = (key?: string | null) => live.find((e) => e.key === key);
  const target = targetOf(region?.entity);

  function openLinked(key?: string | null) {
    const linked = targetOf(key);
    if (linked) onOpenEntity(linked.entryId);
  }

  const zoom = (factor: number, x = 0, y = 0) =>
    setView((now) => {
      const z = Math.min(5, Math.max(0.5, now.z * factor));
      const grown = z / now.z;
      return { z, x: x - (x - now.x) * grown, y: y - (y - now.y) * grown };
    });
  const pan = (x: number, y: number) => setView((now) => ({ ...now, x: now.x + x, y: now.y + y }));

  useEffect(() => {
    const at = canvas.current;
    if (!at) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = at.getBoundingClientRect();
      const amount = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 33);
      zoom(2 ** (-amount / 400), e.clientX - box.left - box.width / 2, e.clientY - box.top - box.height / 2);
    };
    at.addEventListener("wheel", wheel, { passive: false });
    return () => at.removeEventListener("wheel", wheel);
  }, []);

  function press(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const keys: Record<string, (() => void) | undefined> = {
      "+": () => zoom(STEP),
      "=": () => zoom(STEP),
      "-": () => zoom(1 / STEP),
      "0": () => setView(START),
      ArrowLeft: () => pan(PAN, 0),
      ArrowRight: () => pan(-PAN, 0),
      ArrowUp: () => pan(0, PAN),
      ArrowDown: () => pan(0, -PAN),
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  }

  function move(e: PointerEvent) {
    const from = drag.current;
    if (!from) return;
    if (e.buttons === 0) {
      drag.current = null;
      return;
    }
    const [x, y] = [e.clientX - from.x, e.clientY - from.y];
    if (!from.moving && Math.hypot(x, y) < DRAG) return;
    if (!from.moving) canvas.current?.setPointerCapture(e.pointerId);
    dragged.current = true;
    drag.current = { x: e.clientX, y: e.clientY, moving: true };
    pan(x, y);
  }

  const replace = () =>
    run(async () => {
      const path = await pickSvg();
      if (!path) return;
      const kept = await setOverlay(map.id, path);
      setPicked(null);
      if (kept) return `The SVG from before is kept in the map folder as ${kept}.`;
    });
  const rename = () =>
    run(async () => {
      await renameMap(map.id, name ?? "");
      setName(null);
    });

  const threads = isThreads(settings);
  const stage = (
    <div
      ref={canvas}
      className="at-map"
      role="group"
      aria-label={map.name}
      tabIndex={0}
      onKeyDown={press}
      onPointerDown={(e) => {
        dragged.current = false;
        drag.current = e.button === 0 ? { x: e.clientX, y: e.clientY, moving: false } : null;
      }}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onClickCapture={(e) => dragged.current && e.stopPropagation()}
    >
      <div
        className="at-map-stage"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
          ["--ratio" as string]: size ? size.width / size.height : 1,
        }}
      >
        <img
          src={imageUrl(map.imageId)}
          alt={`Map of ${map.name}`}
          draggable={false}
          onLoad={({ currentTarget: img }) => {
            setMissing(false);
            setSize({ width: img.naturalWidth, height: img.naturalHeight });
          }}
          onError={() => setMissing(true)}
        />
        {overlay && size && (
          <svg viewBox={overlay.viewBox ?? `0 0 ${size.width} ${size.height}`} preserveAspectRatio="none">
            {regions.map((r) =>
              createElement(
                r.tag,
                {
                  ...r.shape,
                  key: r.index,
                  transform: r.transform,
                  className: r.entity ? "at-region at-region-linked" : "at-region",
                  role: "button",
                  tabIndex: 0,
                  "aria-label": r.name,
                  "aria-pressed": r === region,
                  "data-tie": threads && r === region ? target?.entryId : undefined,
                  onClick: () => setPicked(r.index),
                  onDoubleClick: () => openLinked(r.entity),
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key !== "Enter" && e.key !== " ") return;
                    e.preventDefault();
                    if (e.key === "Enter" && r === region) openLinked(r.entity);
                    else setPicked(r.index);
                  },
                },
                <title>{r.name}</title>,
              ),
            )}
          </svg>
        )}
      </div>
    </div>
  );
  const controls = (
    <>
      {region ? (
        <>
          <span className="at-map-name" role="status">
            {region.name}
          </span>
          <select
            className="at-select"
            aria-label="Entity"
            value={region.entity ?? ""}
            onChange={(e) => {
              const key = e.currentTarget.value || null;
              void run(async () => void (await linkRegion(map.id, region.index, key, file?.version ?? "")));
            }}
          >
            <option value="">Not linked</option>
            {region.entity && !target && <option value={region.entity}>{region.entity}</option>}
            {live.map((e) => (
              <option key={e.id} value={e.key}>
                {e.name}
              </option>
            ))}
          </select>
          {target && !threads && (
            <Action icon="next" worded onClick={() => onOpenEntity(target.entryId)}>
              Open {target.name}
            </Action>
          )}
          {region.entity && !target && known.ready && (
            <span className="at-meta app-status">No entity has the key “{region.entity}”.</span>
          )}
        </>
      ) : (
        <span className="at-meta app-status">
          {regions.length > 0
            ? !threads && CLICK
            : overlay
              ? "This SVG has no shapes to click."
              : !map.overlay && "Use Edit Map to add an SVG that makes parts of this map clickable."}
        </span>
      )}
      <span className="at-meta app-new">{Math.round(view.z * 100)}%</span>
      <button type="button" className="at-iconbtn" aria-label="Zoom Out" title="Zoom Out" onClick={() => zoom(1 / STEP)}>
        <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
          <path d="M3 8h10" />
        </svg>
      </button>
      <button type="button" className="at-iconbtn" aria-label="Zoom In" title="Zoom In" onClick={() => zoom(STEP)}>
        <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
          <path d="M8 3v10M3 8h10" />
        </svg>
      </button>
      <Action icon="reset" onClick={() => setView(START)}>
        Reset View
      </Action>
    </>
  );
  return (
    <>
      <div className="app-actions">
        {children}
        <Action icon="edit" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          Edit Map
        </Action>
        {!editing ? null : name !== null ? (
          <form
            className="at-check-label"
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
            onKeyDown={(e) => e.key === "Escape" && setName(null)}
          >
            <input
              className="at-field"
              aria-label="Map name"
              name="mapName"
              autoComplete="off"
              autoFocus
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
            />
            <Action icon="save" type="submit">
              Save Name
            </Action>
            <Action icon="close" onClick={() => setName(null)}>
              Cancel
            </Action>
          </form>
        ) : removing ? (
          <>
            <span className="at-meta">Remove this map? Its files stay in the campaign folder.</span>
            <Action
              icon="delete"
              worded
              onClick={() => {
                setRemoving(false);
                void run(async () => void (await removeMap(map.id)));
              }}
            >
              Remove
            </Action>
            <Action icon="close" worded onClick={() => setRemoving(false)}>
              Keep
            </Action>
          </>
        ) : (
          <>
            <Action icon="name" onClick={() => setName(map.name)}>
              Rename
            </Action>
            <Action icon="import" onClick={() => void replace()}>
              {map.overlay ? "Replace SVG…" : "Add SVG…"}
            </Action>
            <Action icon="delete" onClick={() => setRemoving(true)}>
              Remove Map…
            </Action>
          </>
        )}
      </div>
      {status}
      {error && <Status text={error} />}
      {known.error && <Status text={known.error} />}
      {file && !overlay && <Status text="This map's SVG can't be read. Replace it with another one." />}
      {missing && (
        <Status text="The picture of this map can't be shown. Its file may be missing from the campaign's assets folder. Recovery on the Settings page can check." />
      )}
      {threads ? (
        <div className="threads-map">
          <Strings />
          {stage}
          {regions.length > 0 && (
            <aside className="threads-cards" aria-label="Linked entity">
              {target ? (
                <>
                  <button type="button" className="at-card" data-row={target.entryId} onClick={(e) => onOpenEntity(target.entryId, e.detail === 0)}>
                    <i className="threads-pin" data-pin={target.entryId} aria-hidden="true" />
                    <span className="at-title">{target.name}</span>
                    <span className="at-meta">{known.types.find((t) => t.key === target.typeKey)?.name ?? target.typeKey}</span>
                  </button>
                  <section className="threads-sheet">
                    <Mentioned key={target.id} entity={target} reflections={settings.reflections} onOpenEntry={onOpenEntry} />
                  </section>
                  <button type="button" className="at-btn" onClick={(e) => onOpenEntity(target.entryId, e.detail === 0)}>
                    Open Page
                  </button>
                </>
              ) : (
                <p className="threads-sheet">{CLICK}</p>
              )}
            </aside>
          )}
        </div>
      ) : (
        stage
      )}
      {threads ? <Bar>{controls}</Bar> : <div className="app-actions app-map-bar">{controls}</div>}
    </>
  );
}
