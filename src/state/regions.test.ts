import { expect, test } from "vitest";
import { readOverlay } from "./regions";

const svg = (inside: string, attributes = 'viewBox="0 0 100 50"') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ${attributes}>${inside}</svg>`;
const names = (inside: string) => readOverlay(svg(inside))?.regions.map((r) => r.name);

test("MAP-02 every kind of shape becomes a region with its place in the file and its moves", () => {
  const overlay = readOverlay(
    svg(`<!-- <path/> --><title>Map</title>
      <g transform="translate(5)"><g transform="scale(2)"><path d="M0 0h1" transform="rotate(9)"/></g><rect x="1" y="2" width="3" height="4" rx="1" ry="1"/></g>
      <circle cx="1" cy="2" r="3"/><ellipse cx="1" cy="2" rx="3" ry="4"/>
      <polygon points="0,0 1,1"/><polyline points="0,0 1,1"/><line x1="0" y1="1" x2="2" y2="3"/>`),
  );
  expect(overlay?.regions.map((r) => [r.index, r.tag])).toEqual([
    [4, "path"],
    [5, "rect"],
    [6, "circle"],
    [7, "ellipse"],
    [8, "polygon"],
    [9, "polyline"],
    [10, "line"],
  ]);
  expect(overlay?.regions[0]).toMatchObject({ shape: { d: "M0 0h1" }, transform: "translate(5) scale(2) rotate(9)" });
  expect(overlay?.regions[1]).toMatchObject({
    shape: { x: "1", y: "2", width: "3", height: "4", rx: "1", ry: "1" },
    transform: "translate(5)",
  });
  expect(overlay?.regions[2].transform).toBeUndefined();
});

test("MAP-02 a hostile file gives shapes only: no scripts, handlers, styles, links or outside files", () => {
  const overlay = readOverlay(
    svg(`<script>alert(1)</script><style>@import url(http://evil)</style>
      <path d="M0 0" onclick="alert(1)" onload="alert(1)" style="fill:url(http://evil)" fill="url(http://evil)" class="x" href="http://evil" id="ok"/>
      <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><iframe src="http://evil"/><path d="M1 1"/></body></foreignObject>
      <a xlink:href="javascript:alert(1)"><rect width="1" height="1"/></a>
      <use href="http://evil#x"/><image href="http://evil"/><text>hi</text><defs><path d="M2 2"/></defs>
      <symbol><path d="M3 3"/></symbol><clipPath><path d="M4 4"/></clipPath><mask><rect/></mask><pattern><rect/></pattern><marker><path/></marker>
      <svg><path d="M5 5"/></svg><animate/><set/>
      <x:path xmlns:x="http://evil" d="M6 6"/>`),
  );
  expect(overlay?.regions).toEqual([
    { index: 3, tag: "path", shape: { d: "M0 0" }, transform: undefined, name: "Ok", entity: null, styled: true },
  ]);
});

test("MAP-02 a file that isn't a readable SVG gives nothing", () => {
  for (const text of ["", "hello", "<svg><g></svg>", "<html/>", svg("<path"), svg("&nope;")]) {
    expect(readOverlay(text)).toBeNull();
  }
  expect(readOverlay(`\ufeff<?xml version="1.0"?>${svg("<path/>")}`)?.regions).toHaveLength(1);
  expect(readOverlay("<svg><path/></svg>")?.regions).toHaveLength(1);
});

test("MAP-03 a region is named by data-name, then its title, then its id, then its number", () => {
  expect(
    names(`<path data-name=" The  Deep " id="x"><title>No</title></path>
      <path id="y"><title> Old
        Harbor </title></path>
      <path id="north-gate_2"/><path id="Elven_x20_Woods"/><path data-name=" "/><path id="--"/>`),
  ).toEqual(["The Deep", "Old Harbor", "North gate 2", "Elven Woods", "Region 5", "Region 6"]);
});

test("MAP-03 a region's link is its entity's lookup key", () => {
  const overlay = readOverlay(svg(`<path data-entity=" O'Hara &amp; Co "/><path data-entity=""/>`));
  expect(overlay?.regions.map((r) => r.entity)).toEqual(["o'hara & co", null]);
});

test("MAP-02 BUG-21 the drawing's own size sets the coordinates, else the picture's", () => {
  const box = (attributes: string) => readOverlay(svg("", attributes))?.viewBox;
  expect(box('viewBox=" -5,0 1920  946 " width="10" height="10"')).toBe("-5 0 1920 946");
  expect(box('width="800" height="600px"')).toBe("0 0 800 600");
  expect(box('width="1in" height="72pt"')).toBe("0 0 96 96");
  for (const none of ["", 'width="100%" height="100%"', 'viewBox="0 0 0 10"', 'viewBox="a b c d"', 'width="-1" height="5"']) {
    expect(box(none)).toBeNull();
  }
});
