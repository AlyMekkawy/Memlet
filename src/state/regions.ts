const NAMESPACE = "http://www.w3.org/2000/svg";
const SHAPES = {
  path: ["d"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  polygon: ["points"],
  polyline: ["points"],
  line: ["x1", "y1", "x2", "y2"],
};
const PIXELS: Record<string, number> = { "": 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, pc: 16 };

type Tag = keyof typeof SHAPES;
export type Region = {
  index: number;
  tag: Tag;
  shape: Record<string, string>;
  transform: string | undefined;
  name: string;
  entity: string | null;
  styled: boolean;
};
export type Overlay = { viewBox: string | null; regions: Region[] };

const isShape = (tag: string): tag is Tag => Object.keys(SHAPES).includes(tag);
const plain = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

function readable(id: string) {
  const words = plain(
    id
      .replace(/_x([\da-f]{2,4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
      .replace(/[-_]+/g, " "),
  );
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function length(text: string | null) {
  const [, number, unit] = /^\s*([\d.]+)([a-z]*)\s*$/.exec(text ?? "") ?? [];
  return Number(number) * PIXELS[unit];
}

function boxOf(root: Element) {
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) return box.join(" ");
  const [width, height] = [length(root.getAttribute("width")), length(root.getAttribute("height"))];
  return width > 0 && height > 0 ? `0 0 ${width} ${height}` : null;
}

export function readOverlay(text: string): Overlay | null {
  const file = new DOMParser().parseFromString(text.replace(/^\ufeff/, ""), "image/svg+xml");
  const root = file.documentElement;
  if (root?.localName !== "svg" || file.getElementsByTagName("parsererror").length > 0) return null;
  const places = new Map([...file.getElementsByTagName("*")].map((element, index) => [element, index]));
  const regions: Region[] = [];

  const collect = (parent: Element, outer: string) => {
    for (const element of parent.children) {
      const tag = element.localName;
      if (element.namespaceURI !== NAMESPACE && element.namespaceURI !== null) continue;
      const transform = `${outer} ${element.getAttribute("transform") ?? ""}`.trim();
      if (tag === "g") collect(element, transform);
      if (!isShape(tag)) continue;
      const title = [...element.children].find((child) => child.localName === "title");
      regions.push({
        index: places.get(element) as number,
        tag,
        shape: Object.fromEntries(
          SHAPES[tag].filter((name) => element.hasAttribute(name)).map((name) => [name, element.getAttribute(name) ?? ""]),
        ),
        transform: transform || undefined,
        name:
          plain(element.getAttribute("data-name")) ||
          plain(title?.textContent) ||
          readable(element.id) ||
          `Region ${regions.length + 1}`,
        entity: element.getAttribute("data-entity")?.trim().toLowerCase() || null,
        styled: ["style", "class", "fill", "stroke"].some((name) => element.hasAttribute(name)),
      });
    }
  };
  collect(root, "");
  return { viewBox: boxOf(root), regions };
}
