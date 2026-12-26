import { type RefObject, useEffect, useMemo, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import type { MapDocument } from "../api/bindings/MapDocument";
import type { MapSummary } from "../api/bindings/MapSummary";
import { messageOf } from "../api/campaign";
import { listEntities } from "../api/entities";
import {
  addMapPicture,
  createMap,
  getMapDocument,
  getOverlay,
  imageUrl,
  listMaps,
  onImagesChanged,
  pickMapFile,
  pickPicture,
  readMapFile,
  removeMap,
  renameMap,
  setMapDocument,
} from "../api/images";
import { blankMap, canvasFor, converted, sizeOf, stretched, told } from "../map/convert";
import { MapEditor } from "../map/editor";
import Import, { type Brought } from "../map/Import";
import { targetsOf } from "../map/links";
import MapView from "../map/MapView";
import Names from "../map/Names";
import { MapBuffer } from "../map/save";
import { useEntities } from "../state/entities";
import { useEntries, useReloading } from "../state/entries";
import type { Kept, Keeping } from "../state/places";

const NONE: MapSummary[] = [];
function newName(maps: MapSummary[], base = "New Map") {
  const taken = maps.map((m) => m.name.toLowerCase());
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.includes(name.toLowerCase())) return name;
  }
}
export const NEW_MAP = "new";

const HISTORY = new Map<string, { version: string; document: MapDocument; editor: MapEditor }>();

type Loaded = { document: MapDocument; version: string | null; note: string };

async function load(map: MapSummary): Promise<Loaded> {
  const saved = await getMapDocument(map.id);
  if (saved) return { ...saved, note: "" };
  const size = await sizeOf(imageUrl(map.imageId));
  const canvas = canvasFor(size ?? { w: 4, h: 3 });
  const document = blankMap(canvas, map.imageId);
  const lost = size ? "" : "The picture of this map can't be shown. Its file may be missing. Recovery on the Settings page can check.";
  if (!map.overlay) return { document, version: null, note: lost };
  const [overlay, entities] = await Promise.all([getOverlay(map.id), listEntities()]);
  const old = converted(overlay.text, canvas, entities, "none");
  if (!old) return { document, version: null, note: "This map's old SVG can't be read, so its shapes are missing here." };
  return { document: { ...document, elements: old.elements }, version: null, note: lost || told(old) };
}

type Props = Keeping & {
  mapId: string | null;
  onShow: (id: string) => void;
  onMade: (id: string) => void;
  onOpenEntry: (entry: EntrySummary) => void;
};

export default function MapPage({ kept, keep, mapId, onShow, onMade, onOpenEntry }: Props) {
  const { value: maps, error } = useReloading(listMaps, NONE, onImagesChanged);
  const [born, setBorn] = useState<{ id: string; key: string } | null>(null);
  const [count, setCount] = useState(0);
  const [coming, setComing] = useState("");
  if (maps === NONE) return <section className="map-page">{error && <p role="alert">{error}</p>}</section>;
  const wanted = mapId ?? maps[0]?.id;
  if (wanted === coming && !maps.some((m) => m.id === coming)) return <section className="map-page" />;
  const map = maps.find((m) => m.id === wanted) ?? (wanted === NEW_MAP || wanted === born?.id ? undefined : maps[0]);
  const fresh = `${NEW_MAP}${count}`;
  const key = !map ? (born?.id === wanted ? (born?.key ?? fresh) : fresh) : map.id === born?.id ? born.key : map.id;
  return (
    <section className="map-page" aria-label="Map">
      <Opened
        key={key}
        map={map}
        maps={maps}
        kept={kept}
        keep={keep}
        onShow={onShow}
        onBlank={() => {
          setCount(count + 1);
          onShow(NEW_MAP);
        }}
        onMade={(id) => {
          setBorn({ id, key });
          onMade(id);
        }}
        onImported={(id) => {
          setComing(id);
          onShow(id);
        }}
        onOpenEntry={onOpenEntry}
      />
    </section>
  );
}

type OpenedProps = {
  map: MapSummary | undefined;
  maps: MapSummary[];
  kept: Kept;
  keep: RefObject<Kept>;
  onShow: (id: string) => void;
  onBlank: () => void;
  onMade: (id: string) => void;
  onImported: (id: string) => void;
  onOpenEntry: (entry: EntrySummary) => void;
};

function Opened(props: OpenedProps) {
  const [start] = useState(props.map);
  const [loaded, setLoaded] = useState<Loaded | null>(start ? null : { document: blankMap(), version: null, note: "" });
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!start) return;
    let alive = true;
    load(start).then(
      (now) => alive && setLoaded(now),
      (e) => alive && setProblem(messageOf(e)),
    );
    return () => {
      alive = false;
    };
  }, [start]);
  if (loaded) return <Drawing {...props} loaded={loaded} />;
  if (!problem) return null;
  return (
    <div className="map-stage map-broken">
      <p role="alert">{problem}</p>
      <Names map={props.map} maps={props.maps} onShow={props.onShow} onBlank={props.onBlank} rename={renameMap} remove={removeMap} />
    </div>
  );
}

function Drawing({ map, maps, kept, keep, onShow, onBlank, onMade, onImported, onOpenEntry, loaded }: OpenedProps & { loaded: Loaded }) {
  const known = useEntities();
  const { entries } = useEntries();
  const targets = useMemo(() => targetsOf(entries, known.entities, known.types), [entries, known.entities, known.types]);
  const [status, setStatus] = useState(loaded.version ? "Saved" : "Nothing saved yet");
  const [failure, setFailure] = useState("");
  const [note, setNote] = useState(loaded.note);
  const [importing, setImporting] = useState(false);
  const [fits, setFits] = useState(0);

  const [{ editor, buffer }] = useState(() => {
    let id = map?.id;
    let version = loaded.version;
    const buffer = new MapBuffer(
      async (document) => {
        if (id) {
          version = await setMapDocument(id, document, version);
          HISTORY.set(id, { version, document, editor });
          return;
        }
        const made = await createMap(newName(await listMaps()), document);
        [id, version] = [made.map.id, made.version];
        HISTORY.set(id, { version: made.version, document, editor });
        onMade(id);
      },
      (text, problem) => {
        setStatus(text);
        setFailure(problem);
      },
    );
    const was = map && HISTORY.get(map.id);
    const same = was && was.version === version && was.document === was.editor.state.map;
    const editor = new MapEditor(
      loaded.document,
      (document) => {
        setNote("");
        buffer.edit(document);
      },
      same ? was.editor.state : undefined,
    );
    return { editor, buffer };
  });
  useEffect(() => {
    buffer.open();
    return () => buffer.close();
  }, [buffer]);

  async function picture(id: string) {
    try {
      const path = await pickPicture();
      if (!path) return;
      const image = await addMapPicture(path);
      const now = editor.find(id);
      if (now?.kind !== "marker") return;
      editor.update(id, { image: { id: image, scale: now.image?.scale ?? 1 } });
      editor.say("Picture set.");
    } catch (e) {
      editor.say(messageOf(e));
    }
  }

  async function bring(brought: Brought, fresh: boolean) {
    const on = fresh ? new MapEditor(blankMap(brought.canvas), () => undefined) : editor;
    const now = on.state.map;
    if (brought.kind === "shapes") {
      on.addAll(stretched(brought.elements, brought.canvas, now.canvas));
      on.say(`${brought.elements.length === 1 ? "1 shape" : `${brought.elements.length} shapes`} added.`, true);
    } else {
      const image = await addMapPicture(brought.path);
      const drawing = brought.kind === "drawing";
      on.replace({
        ...now,
        canvas: brought.canvas,
        background: { image, opacity: drawing ? 0.4 : 1 },
        elements: drawing ? brought.elements : now.elements,
      });
      if (drawing) on.say(`The map was replaced by ${brought.elements.length} traced ${brought.elements.length === 1 ? "region" : "regions"}.`, true);
      else on.say("The picture is now the background. Draw over it.", true);
    }
    if (fresh) {
      const file = brought.path.split(/[\\/]/).pop() ?? "";
      const made = await createMap(newName(await listMaps(), file.replace(/\.[^.]+$/, "") || undefined), on.state.map);
      return onImported(made.map.id);
    }
    if (brought.kind !== "shapes") setFits(fits + 1);
    setImporting(false);
  }

  const banner = failure ? (
    <>
      <span role="alert">{failure}</span>
      <button type="button" className="map-btn" onClick={() => void buffer.flush().catch(() => undefined)}>
        Try again
      </button>
    </>
  ) : (
    note && (
      <>
        <span>{note}</span>
        <button type="button" className="map-btn" onClick={() => setNote("")}>
          Got it
        </button>
      </>
    )
  );

  const { elements, background } = editor.state.map;
  const filled = elements.length > 0 || background.image !== null;

  return (
    <MapView
      editor={editor}
      targets={targets}
      kept={kept}
      keep={keep}
      fits={fits}
      name={map?.name ?? newName(maps)}
      status={status}
      banner={banner}
      names={(close) => (
        <Names
          map={map}
          maps={maps}
          onShow={onShow}
          onBlank={onBlank}
          rename={renameMap}
          remove={(id) => buffer.forget(() => removeMap(id))}
          onClose={close}
        />
      )}
      onImport={() => setImporting(true)}
      onBlank={onBlank}
      imageUrl={imageUrl}
      onPicture={(id) => void picture(id)}
      onOpen={onOpenEntry}
    >
      {importing && (
        <Import
          canvas={editor.state.map.canvas}
          here={filled ? { name: map?.name ?? newName(maps), picture: background.image !== null } : null}
          pick={pickMapFile}
          read={readMapFile}
          onDone={bring}
          onClose={() => setImporting(false)}
        />
      )}
    </MapView>
  );
}
