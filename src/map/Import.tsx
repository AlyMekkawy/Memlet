import { useEffect, useRef, useState } from "react";
import { useReturn } from "./Menus";
import type { MapElement } from "../api/bindings/MapElement";
import { messageOf } from "../api/campaign";
import type { MapFile } from "../api/images";
import { canvasFor, converted, shapeSize, type Size } from "./convert";
import { pathOf } from "./geometry";
import { Slide } from "./Panels";
import { LEAST_DETAIL, MOST_DETAIL, type Pixels, TRACE_SIDE, traced } from "./trace";

export type Brought =
  | { kind: "picture"; path: string; canvas: Size }
  | { kind: "drawing"; path: string; canvas: Size; elements: MapElement[] }
  | { kind: "shapes"; path: string; canvas: Size; elements: MapElement[] };
type Props = {
  canvas: Size;
  here: { name: string; picture: boolean } | null;
  pick: () => Promise<string | null>;
  read: (path: string) => Promise<MapFile>;
  onDone: (brought: Brought, fresh: boolean) => Promise<void>;
  onClose: () => void;
};
type Chosen = { path: string; name: string; image: HTMLImageElement | null; canvas: Size; shapes: MapElement[] };
type Mode = "keep" | "convert";

function loaded(url: string) {
  return new Promise<HTMLImageElement>((done, failed) => {
    const image = new Image();
    image.onload = () => done(image);
    image.onerror = () => failed({ message: "This picture can't be shown. It may be damaged." });
    image.src = url;
  });
}

function pixelsOf(image: HTMLImageElement): Pixels {
  const by = Math.min(1, TRACE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const paper = document.createElement("canvas");
  paper.width = Math.max(1, Math.round(image.naturalWidth * by));
  paper.height = Math.max(1, Math.round(image.naturalHeight * by));
  const pen = paper.getContext("2d");
  if (!pen) throw new Error("This picture can't be read.");
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, 0, 0, paper.width, paper.height);
  return pen.getImageData(0, 0, paper.width, paper.height);
}

export default function Import({ canvas, here, pick, read, onDone, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [mode, setMode] = useState<Mode>("keep");
  const [fresh, setFresh] = useState(here !== null);
  const [detail, setDetail] = useState(5);
  const [percent, setPercent] = useState<number | null>(null);
  const [found, setFound] = useState<MapElement[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const svg = chosen !== null && chosen.image === null;
  const image = chosen?.image;
  const outlines = svg ? chosen.shapes : (found ?? []);

  useEffect(() => dialog.current?.showModal(), []);
  useReturn();

  async function trying(work: () => Promise<void>) {
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
    setPercent(null);
  }

  const choose = () =>
    trying(async () => {
      const path = await pick();
      if (!path) return;
      const file = await read(path);
      const name = path.split(/[\\/]/).pop() ?? path;
      setFound(null);
      if ("url" in file) {
        const image = await loaded(file.url);
        const size = canvasFor({ w: image.naturalWidth || 1, h: image.naturalHeight || 1 });
        return setChosen({ path, name, image, canvas: size, shapes: [] });
      }
      const size = shapeSize(file.svg) ?? canvas;
      const shapes = converted(file.svg, size, [], "land")?.elements;
      if (!shapes?.length) throw { message: "This SVG has no shapes that can be drawn." };
      setChosen({ path, name, image: null, canvas: size, shapes });
    });

  const go = () =>
    trying(async () => {
      if (!chosen) return;
      const { path, canvas: size, shapes } = chosen;
      if (!image) await onDone({ kind: "shapes", path, canvas: size, elements: shapes }, fresh);
      else if (mode === "keep") await onDone({ kind: "picture", path, canvas: size }, fresh);
      else if (found) await onDone({ kind: "drawing", path, canvas: size, elements: found }, fresh);
      else setFound(await traced(pixelsOf(image), detail, size, setPercent));
    });

  const option = (group: string, on: boolean, choose: () => void, title: string, text: string) => (
    <label className={on ? "map-option map-option-on" : "map-option"}>
      <input type="radio" name={group} checked={on} onChange={choose} />
      <span>
        <b>{title}</b>
        <br />
        <span className="map-small">{text}</span>
      </span>
    </label>
  );

  const turn = (to: Mode) => () => {
    setMode(to);
    setFound(null);
  };
  const effect = svg
    ? "The shapes are added on top of what is there."
    : mode === "convert"
      ? "Everything on it is replaced. Undo brings it back."
      : here?.picture
        ? "The picture takes the place of its background."
        : "The picture goes behind what is there.";

  return (
    <dialog ref={dialog} className="map-dialog" aria-labelledby="map-import-title" onClose={onClose}>
      <div>
        <h2 id="map-import-title">Import a map picture</h2>
        <div className="map-chooser">
          <div className="map-preview">
            {image && <img src={image.src} alt="" />}
            {chosen && outlines.length > 0 && (
              <svg viewBox={`0 0 ${chosen.canvas.w} ${chosen.canvas.h}`} aria-hidden="true">
                {outlines.map((e) => e.kind !== "marker" && <path key={e.id} d={pathOf(e.points, e.smooth, e.kind === "region")} />)}
              </svg>
            )}
          </div>
          <div>
            <button type="button" className="map-btn" disabled={busy} onClick={() => void choose()}>
              Choose File…
            </button>
            <div className="map-small">
              {!chosen
                ? "A picture or an SVG."
                : image
                  ? `${chosen.name} (${image.naturalWidth}×${image.naturalHeight})`
                  : `${chosen.name} (${chosen.shapes.length} shapes)`}
            </div>
          </div>
        </div>
        {svg ? (
          <div className="map-small">You correct the shapes with the normal tools.</div>
        ) : (
          <>
            {option("map-import", mode === "keep", turn("keep"), "Keep as picture", "The picture is the background. You draw over it.")}
            {option(
              "map-import",
              mode === "convert",
              turn("convert"),
              "Convert to drawing",
              "The app guesses regions from the picture. You correct them, and draw rivers and roads yourself.",
            )}
            {mode === "convert" && (
              <div>
                <Slide
                  id="map-detail"
                  label={`Detail: ${detail}`}
                  value={detail}
                  min={LEAST_DETAIL}
                  max={MOST_DETAIL}
                  onSlide={(value) => {
                    setDetail(value);
                    setFound(null);
                  }}
                />
              </div>
            )}
          </>
        )}
        {here && (
          <div className="map-options">
            {option("map-place", fresh, () => setFresh(true), "On a new map", "This map stays as it is.")}
            {option("map-place", !fresh, () => setFresh(false), `On “${here.name}”`, effect)}
          </div>
        )}
        {percent !== null && (
          <div>
            <progress className="map-progress" max={100} value={percent} aria-label="Tracing" />
            <div className="map-small">Tracing… {percent}%</div>
          </div>
        )}
        {found && (
          <div className="map-small" role="status">
            <b>{found.length === 1 ? "1 region found." : `${found.length} regions found.`}</b>{" "}
            {found.length > 0
              ? "Terrain types are guesses; you correct them afterwards. The picture stays behind them at 40%. Not close enough? Move the Detail slider and trace again."
              : "Move the Detail slider and trace again, or keep it as a picture."}
          </div>
        )}
        {problem && (
          <div className="map-small" role="alert">
            {problem}
          </div>
        )}
        <div className="map-buttons map-ends">
          <button type="button" className="map-btn" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="map-btn map-btn-on" disabled={!chosen || busy || found?.length === 0} onClick={() => void go()}>
            {svg || mode === "keep" ? "Add to map" : found ? "Accept drawing" : "Trace picture"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
