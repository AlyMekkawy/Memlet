import { useEffect, useLayoutEffect, useRef, useState } from "react";

const SAG = 0.75;
const FLAT = 40;

function drawn(svg: SVGSVGElement) {
  const from = svg.getBoundingClientRect();
  const centre = (end: HTMLElement) => {
    const { left, top, width, height } = end.getBoundingClientRect();
    return [left + width / 2 - from.left, top + height / 2 - from.top].map(Math.round);
  };
  const board = svg.parentElement;
  const pins = new Map([...(board?.querySelectorAll<HTMLElement>("[data-pin]") ?? [])].map((pin) => [pin.dataset.pin, pin]));
  return [...(board?.querySelectorAll<HTMLElement>("[data-tie]") ?? [])]
    .map((end) => {
      const pin = pins.get(end.dataset.tie);
      if (!pin) return "";
      const [x, y] = centre(end);
      const [toX, toY] = centre(pin);
      return `M${x} ${y}Q${(x + toX) / 2} ${y + (toY - y) * SAG + (Math.abs(toY - y) < FLAT ? FLAT : 0)} ${toX} ${toY}`;
    })
    .join("");
}

export default function Strings() {
  const svg = useRef<SVGSVGElement>(null);
  const [path, setPath] = useState("");
  const draw = () => {
    if (svg.current) setPath(drawn(svg.current));
  };

  useLayoutEffect(draw);
  useEffect(() => {
    const board = svg.current?.parentElement;
    if (!board) return;
    const watch = new ResizeObserver(draw);
    for (const part of [board, ...board.children]) watch.observe(part);
    return () => watch.disconnect();
  }, []);

  return (
    <svg ref={svg} className="threads-strings" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
