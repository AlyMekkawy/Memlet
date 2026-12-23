import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  codeFolding,
  foldable,
  foldedRanges,
  foldEffect,
  foldKeymap,
  ensureSyntaxTree,
  syntaxTree,
  unfoldEffect,
} from "@codemirror/language";
import { EditorSelection, EditorState, Facet, Prec, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { find } from "./find";
import { type Links, references } from "./references";

const BOM = "\uFEFF";
const prefix = Facet.define<string, string>({
  combine: (values) => values[0] ?? "",
});

export const textOf = (state: EditorState) => state.facet(prefix) + state.sliceDoc();

const mark = { resolve: "Highlight", mark: "HighlightMark" };
type Inline = {
  char(at: number): number;
  slice(from: number, to: number): string;
  addDelimiter(type: typeof mark, from: number, to: number, open: boolean, close: boolean): number;
};
const highlight = {
  defineNodes: ["Highlight", "HighlightMark"],
  parseInline: [
    {
      name: "Highlight",
      after: "Emphasis",
      parse(cx: Inline, next: number, at: number) {
        if (next !== 61 || cx.char(at + 1) !== 61 || cx.char(at + 2) === 61) return -1;
        const blank = (text: string) => text.trim() === "";
        return cx.addDelimiter(mark, at, at + 2, !blank(cx.slice(at + 2, at + 3)), !blank(cx.slice(at - 1, at)));
      },
    },
  ],
};

const hide = Decoration.replace({});
const LINES: Record<string, string> = {
  ATXHeading1: "md-h1",
  ATXHeading2: "md-h2",
  ATXHeading3: "md-h3",
  ATXHeading4: "md-h4",
  ATXHeading5: "md-h4",
  ATXHeading6: "md-h4",
  SetextHeading1: "md-h1",
  SetextHeading2: "md-h2",
  Blockquote: "md-quote",
  FencedCode: "md-codeblock",
  CodeBlock: "md-codeblock",
};
const SPANS: Record<string, string> = {
  StrongEmphasis: "md-strong",
  Emphasis: "md-em",
  Strikethrough: "md-strike",
  Highlight: "md-mark",
  InlineCode: "md-code",
  Link: "md-link",
};
const SYMBOLS = new Set([
  "HeaderMark",
  "QuoteMark",
  "EmphasisMark",
  "StrikethroughMark",
  "HighlightMark",
  "CodeMark",
  "CodeInfo",
  "LinkMark",
  "URL",
  "LinkTitle",
]);

class Bullet extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const dot = document.createElement("span");
    dot.textContent = "•";
    return dot;
  }
}
const bullet = Decoration.replace({ widget: new Bullet() });

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const found: Range<Decoration>[] = [];
  const touched = (from: number, to: number) =>
    view.hasFocus && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
  const line = (at: number) => state.doc.lineAt(at);

  for (const visible of view.visibleRanges) {
    syntaxTree(state).iterate({
      from: visible.from,
      to: visible.to,
      enter(node) {
        const { name, from, to } = node;
        if (name === "Image") return false;
        if (name === "Link" && !node.node.getChild("URL")) return false;
        if (LINES[name]) {
          for (let at = line(Math.max(from, visible.from)).from; at <= Math.min(to, visible.to); at = line(at).to + 1) {
            found.push(Decoration.line({ class: LINES[name] }).range(at));
          }
        } else if (SPANS[name]) {
          found.push(Decoration.mark({ class: SPANS[name] }).range(from, to));
        } else if (name === "HorizontalRule") {
          if (touched(from, to)) return;
          found.push(Decoration.line({ class: "md-rule" }).range(line(from).from), hide.range(from, to));
        } else if (name === "ListMark") {
          const row = line(from);
          if (/[-*+]/.test(state.sliceDoc(from, to)) && !touched(row.from, row.to)) found.push(bullet.range(from, to));
        } else if (SYMBOLS.has(name)) {
          const parent = node.node.parent;
          if (!parent || parent.name === "LinkReference" || (name === "URL" && parent.name !== "Link")) return;
          const row = line(from);
          const near = name === "QuoteMark" ? touched(row.from, row.to) : touched(parent.from, parent.to);
          if (near) return;
          const space = (name === "HeaderMark" || name === "QuoteMark") && state.sliceDoc(to, to + 1) === " ";
          const lead = name === "LinkTitle" && state.sliceDoc(from - 1, from) === " " ? 1 : 0;
          const end = space ? to + 1 : to;
          for (let at = from - lead; at < end; at = line(at).to + 1) {
            const stop = Math.min(end, line(at).to);
            if (stop > at) found.push(hide.range(at, stop));
          }
        }
      },
    });
  }
  return Decoration.set(found, true);
}

const preview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(u: ViewUpdate) {
      if (
        u.docChanged ||
        u.selectionSet ||
        u.viewportChanged ||
        u.focusChanged ||
        syntaxTree(u.startState) !== syntaxTree(u.state)
      ) {
        this.decorations = decorate(u.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const ARROW = "m4 6 4 4 4-4";

class FoldArrow extends GutterMarker {
  constructor(private readonly folded: boolean) {
    super();
  }
  eq(other: FoldArrow) {
    return other.folded === this.folded;
  }
  toDOM() {
    const box = document.createElement("span");
    box.className = this.folded ? "md-fold md-folded" : "md-fold";
    box.title = this.folded ? "Unfold" : "Fold";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", ARROW);
    svg.append(path);
    box.append(svg);
    return box;
  }
}

function sectionAt(state: EditorState, from: number, to: number) {
  let heading = false;
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (/Heading\d$/.test(node.name) && node.from <= to && node.to >= from) heading = true;
    },
  });
  return heading ? foldable(state, from, to) : null;
}

function foldAt(state: EditorState, at: number) {
  let fold: { from: number; to: number } | null = null;
  foldedRanges(state).between(at, at, (from, to) => {
    if (from === at) fold = { from, to };
  });
  return fold as { from: number; to: number } | null;
}

const arrows = gutter({
  class: "md-folds",
  lineMarker(view, block) {
    const row = view.state.doc.lineAt(block.from);
    return sectionAt(view.state, row.from, row.to) ? new FoldArrow(foldAt(view.state, row.to) !== null) : null;
  },
  lineMarkerChange: (u) =>
    u.docChanged ||
    foldedRanges(u.startState) !== foldedRanges(u.state) ||
    syntaxTree(u.startState) !== syntaxTree(u.state),
  domEventHandlers: {
    click(view, block) {
      const row = view.state.doc.lineAt(block.from);
      const folded = foldAt(view.state, row.to);
      const section = sectionAt(view.state, row.from, row.to);
      if (folded) view.dispatch({ effects: unfoldEffect.of(folded) });
      else if (section) view.dispatch({ effects: foldEffect.of(section) });
      return true;
    },
  },
});

const FORMAT = "*_~=";

function inCode(state: EditorState, at: number) {
  for (let node = syntaxTree(state).resolveInner(at, -1); node.parent; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") return true;
    if (node.name === "InlineCode") return at < node.to;
  }
  return false;
}

function isOpen(before: string, key: string) {
  let open = 0;
  for (const run of before.matchAll(new RegExp(`\\${key}+`, "g"))) {
    const left = before[run.index - 1] ?? " ";
    const right = before[run.index + run[0].length] ?? "";
    if (/[\s([{"'*_~=]/.test(left)) open += /\s/.test(right) ? 0 : run[0].length;
    else open = Math.max(0, open - run[0].length);
  }
  return open > 0;
}

function closeFormatting(view: EditorView, from: number, to: number, key: string): boolean {
  const { state } = view;
  if (state.readOnly || view.composing || state.selection.ranges.length > 1) return false;
  const put = (insert: string, cursor: number, end = to) => {
    view.dispatch({
      changes: { from, to: end, insert },
      selection: { anchor: from + cursor },
      userEvent: "input.type",
    });
    return true;
  };
  const row = state.doc.lineAt(from);
  const before = row.text.slice(0, from - row.from);
  const after = row.text.slice(to - row.from);

  if (key === " " && from === to) {
    const lone = /(?:^|[\s([{"'])([*_]{1,2}|==|~~)$/.exec(before)?.[1];
    return lone !== undefined && after.startsWith(lone) && after[lone.length] !== lone[0]
      ? put(" ", 1, to + lone.length)
      : false;
  }
  if (key.length !== 1 || !FORMAT.includes(key)) return false;
  if (inCode(state, from)) return put(key, 1);

  const double = key === "~" || key === "=";
  if (from !== to) {
    const wrap = double ? key + key : key;
    view.dispatch({
      changes: [
        { from, insert: wrap },
        { from: to, insert: wrap },
      ],
      selection: EditorSelection.range(from + wrap.length, to + wrap.length),
      userEvent: "input.type",
    });
    return true;
  }
  const run = before.length - before.replace(new RegExp(`\\${key}+$`), "").length;
  const lead = before.slice(0, before.length - run);
  const opening = /(?:^|[\s([{"'])$/.test(lead);
  const closing = after.startsWith(key);
  if (opening && run === 1 && closing && after[1] !== key) return put(key + key, 1);
  if (closing && !opening && isOpen(before, key)) return put(key, 1, to + 1);
  if (closing && run === 0) return put(key, 1);
  if (!opening || /^\w/.test(after)) return put(key, 1);
  if (run === 1) return put(key.repeat(3), 1);
  if (run === 0 && !double && !(key === "*" && lead.trim() === "")) return put(key + key, 1);
  return put(key, 1);
}

const toggle =
  (style: string, mark: string) =>
  ({ state, dispatch }: EditorView) => {
    if (state.readOnly) return false;
    const size = mark.length;
    const change = state.changeByRange((range) => {
      const picked = state.sliceDoc(range.from, range.to);
      const from = range.from + (picked.length - picked.trimStart().length);
      const to = Math.max(from, range.to - (picked.length - picked.trimEnd().length));
      const tree = ensureSyntaxTree(state, to, 100) ?? syntaxTree(state);
      let node = tree.resolveInner(from, 1);
      while (node.parent && !(node.name === style && node.from <= from && node.to >= to)) node = node.parent;
      if (node.name === style) {
        if (from === to && to === node.to - size) return { range: EditorSelection.cursor(node.to) };
        const inside = (at: number) => Math.min(Math.max(at, node.from + size), node.to - size) - size;
        return {
          changes: [
            { from: node.from, to: node.from + size },
            { from: node.to - size, to: node.to },
          ],
          range: EditorSelection.range(inside(from), inside(to)),
        };
      }
      if (from === to && state.sliceDoc(from - size, from) === mark && state.sliceDoc(to, to + size) === mark) {
        return { changes: { from: from - size, to: to + size }, range: EditorSelection.cursor(from - size) };
      }
      const word = (from === to && state.wordAt(from)) || { from, to };
      return {
        changes: [
          { from: word.from, insert: mark },
          { from: word.to, insert: mark },
        ],
        range: EditorSelection.range(from + size, to + size),
      };
    });
    dispatch(state.update(change, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };

const MARGIN = 72;
const brackets = ["(", "[", "{", "'", '"', "`", "*", "_"];

const NO_LINKS: Links = { entities: [], onFollow: () => undefined };

export function editorState(
  text: string,
  onChange: (text: string) => void,
  links = NO_LINKS,
  cursor = { anchor: 0, head: 0 },
): EditorState {
  const bom = text.startsWith(BOM) ? BOM : "";
  const doc = text.slice(bom.length);
  const crlf = doc.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(doc);
  const extensions: Extension[] = [
    prefix.of(bom),
    EditorState.lineSeparator.of(crlf ? "\r\n" : "\n"),
    history(),
    markdown({
      base: markdownLanguage,
      extensions: highlight,
      completeHTMLTags: false,
    }),
    Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets } }])),
    Prec.high(EditorView.inputHandler.of(closeFormatting)),
    closeBrackets(),
    codeFolding(),
    arrows,
    preview,
    references(links),
    find,
    Prec.high(
      keymap.of([
        { key: "Mod-b", run: toggle("StrongEmphasis", "**") },
        { key: "Mod-i", run: toggle("Emphasis", "*") },
      ]),
    ),
    keymap.of([...closeBracketsKeymap, ...foldKeymap, ...historyKeymap, ...defaultKeymap]),
    EditorView.lineWrapping,
    EditorView.cursorScrollMargin.of(MARGIN),
    EditorView.clipboardInputFilter.of((text, state) => text.replace(/\r\n?|\n/g, state.lineBreak)),
    EditorView.contentAttributes.of({
      "aria-label": "Entry text",
      spellcheck: "true",
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) onChange(textOf(u.state));
    }),
  ];
  const at = (place: number) => Math.min(place, doc.length);
  return EditorState.create({ doc, extensions, selection: { anchor: at(cursor.anchor), head: at(cursor.head) } });
}
