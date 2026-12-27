import type { EditorState } from "./editor";
import { pathOf, type Point } from "./geometry";
import { markerSize } from "./render";
import type { Pack } from "./pack";

type Props = { state: EditorState; pack: Pack; zoom: number };

export default function Overlay({ state, pack, zoom }: Props) {
  const { map, selected, corner, pen, stroke, box, cursor, snap, shape } = state;
  const [side, width] = [11 / zoom, 2.5 / zoom];
  const line = (points: Point[]) => {
    const d = pathOf(points, false, false);
    return (
      <>
        <path d={d} className="map-halo" strokeWidth={width * 2.6} />
        <path d={d} className="map-trail" strokeWidth={width} />
      </>
    );
  };
  const dashes = `${8 / zoom} ${5 / zoom}`;
  const end = pen?.[pen.length - 1];
  return (
    <g className="map-overlay">
      {selected.map((id) => {
        const e = map.elements.find((element) => element.id === id);
        if (!e) return null;
        if (e.kind === "marker") {
          const picture = e.image ? markerSize(pack, zoom) * 1.4 * e.image.scale : 0;
          const ring = { cx: e.x, cy: e.y, r: Math.max(38, 28 / zoom, picture) };
          return (
            <g key={id}>
              <circle {...ring} className="map-halo" strokeWidth={width * 2.6} />
              <circle {...ring} className="map-trail" strokeWidth={width} strokeDasharray={dashes} />
            </g>
          );
        }
        const d = pathOf(e.points, e.smooth, e.kind === "region");
        return (
          <g key={id}>
            <path d={d} className="map-halo" strokeWidth={width * 2.6} />
            <path d={d} className="map-trail" strokeWidth={width} strokeDasharray={dashes} />
            {e.points.map(([x, y], index) => (
              <rect
                key={index}
                data-corner={`${id}:${index}`}
                className={corner?.id === id && corner.index === index ? "map-corner map-corner-on" : "map-corner"}
                x={x - side / 2}
                y={y - side / 2}
                width={side}
                height={side}
                strokeWidth={width}
              />
            ))}
          </g>
        );
      })}
      {pen && line(pen)}
      {end && cursor && (
        <line
          x1={end[0]}
          y1={end[1]}
          x2={cursor[0]}
          y2={cursor[1]}
          className="map-trail"
          strokeWidth={width}
          strokeDasharray={`${5 / zoom} ${5 / zoom}`}
        />
      )}
      {pen?.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={(i === 0 && shape === "region" && pen.length >= 3 ? 9 : 6) / zoom}
          className={i === 0 ? "map-corner map-corner-on" : "map-corner"}
          strokeWidth={width}
        />
      ))}
      {stroke && line(stroke)}
      {box && (
        <rect
          x={Math.min(box.from[0], box.to[0])}
          y={Math.min(box.from[1], box.to[1])}
          width={Math.abs(box.from[0] - box.to[0])}
          height={Math.abs(box.from[1] - box.to[1])}
          className="map-box"
          strokeWidth={width}
          strokeDasharray={5 / zoom}
        />
      )}
      {snap && <circle cx={snap[0]} cy={snap[1]} r={9 / zoom} className="map-trail" strokeWidth={width} />}
    </g>
  );
}
