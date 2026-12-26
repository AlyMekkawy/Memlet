import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { type EditorState, type Extension, Facet, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, type Panel, showPanel } from "@codemirror/view";
import { findLinks } from "./references";

type Match = { from: number; to: number };
type Asked = { query: string; starts: boolean; after: number };
type Finding = Asked & { matches: Match[]; at: number };

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const LETTER = /[\p{L}\p{N}]/u;

export function matchesOf(text: string, query: string, starts: boolean): Match[] {
  const wanted = plain(query);
  const words = (starts ? wanted.split(/[^\p{L}\p{N}]+/u) : [wanted]).filter((word) => word.trim());
  if (words.length === 0) return [];
  const places: number[] = [];
  let folded = "";
  for (let i = 0; i < text.length; i += 1) {
    const part = text[i] < "\x80" ? text[i].toLowerCase() : plain(text[i]);
    folded += part;
    for (let n = 0; n < part.length; n += 1) places.push(i);
  }
  places.push(text.length);
  const found = words.flatMap((word) => {
    const all: Match[] = [];
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + word.length)) {
      if (starts && LETTER.test(folded[at - 1] ?? "")) continue;
      all.push({ from: places[at], to: places[at + word.length] });
    }
    return all;
  });
  let end = 0;
  return found
    .sort((a, b) => a.from - b.from || b.to - a.to)
    .filter(({ from, to }) => from >= end && (end = to) > from);
}

export const FOUND = "md-find";

const ask = StateEffect.define<Asked | null>();
const step = StateEffect.define<number>();

export const unseen = Facet.define<DecorationSet, DecorationSet>({ combine: (values) => values[0] ?? Decoration.none });

function look(state: EditorState, asked: Asked): Finding {
  const gone = state.facet(unseen);
  const seen = ({ from, to }: Match) => {
    let shown = true;
    gone.between(from, to, () => (shown = false));
    return shown;
  };
  const matches = matchesOf(state.doc.toString(), asked.query, asked.starts).filter(seen);
  return { ...asked, matches, at: Math.max(0, matches.findIndex((m) => m.to >= asked.after)) };
}

const finding = StateField.define<Finding | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(ask)) return effect.value && look(tr.state, effect.value);
      if (effect.is(step) && value) value = { ...value, at: effect.value };
    }
    if (!value || (!tr.docChanged && tr.startState.facet(unseen) === tr.state.facet(unseen))) return value;
    const next = look(tr.state, value);
    return { ...next, at: Math.max(0, Math.min(value.at, next.matches.length - 1)) };
  },
  provide: (field) => showPanel.from(field, (value) => (value ? panel : null)),
});

const all = Decoration.mark({ class: "at-mark", inclusive: true });
const one = Decoration.mark({ class: "at-mark at-mark-now", inclusive: true });

const marks = EditorView.decorations.compute([finding], (state) => {
  const now = state.field(finding);
  if (!now) return Decoration.none;
  let end = 0;
  const found = now.matches.flatMap((match, n) => {
    const row = state.doc.lineAt(match.from);
    const link = findLinks(row.text).find((l) => row.from + l.from <= match.from && match.to <= row.from + l.to);
    const [from, to] = link ? [row.from + link.from - 2, row.from + link.to + 2] : [match.from, match.to];
    if (from < end) return [];
    end = to;
    return (n === now.at ? one : all).range(from, to);
  });
  return Decoration.set(found);
});

function show(view: EditorView, wanted: number) {
  const { matches } = view.state.field(finding) ?? { matches: [] };
  if (matches.length === 0) return;
  const at = (wanted + matches.length) % matches.length;
  const { from, to } = matches[at];
  const open: StateEffect<Match>[] = [];
  foldedRanges(view.state).between(from, to, (start, end) => void open.push(unfoldEffect.of({ from: start, to: end })));
  view.dispatch({
    effects: [...open, step.of(at), EditorView.scrollIntoView(from, { y: "center" })],
    selection: { anchor: to },
  });
}

function close(view: EditorView) {
  if (!view.state.field(finding)) return false;
  view.dispatch({ effects: ask.of(null) });
  view.focus();
  return true;
}

function iconButton(label: string, shape: string, run: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "at-iconbtn";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg viewBox="0 0 16 16" class="at-icon" aria-hidden="true"><path d="${shape}"/></svg>`;
  button.addEventListener("click", run);
  return button;
}

function panel(view: EditorView): Panel {
  const now = () => view.state.field(finding);
  const move = (by: number) => show(view, (now()?.at ?? 0) + by);
  const dom = document.createElement("div");
  dom.className = "md-find";
  dom.dataset.escape = "";
  const input = document.createElement("input");
  input.className = "at-field at-grow";
  input.name = "find";
  input.autocomplete = "off";
  input.placeholder = "Find in this entry…";
  input.setAttribute("aria-label", "Find in this entry");
  input.value = now()?.query ?? "";
  const count = document.createElement("span");
  count.className = "at-meta";
  count.setAttribute("role", "status");
  const tell = () => {
    const { query, matches, at } = now() ?? { query: "", matches: [], at: 0 };
    announce(query);
    count.textContent = !query.trim() ? "" : matches.length === 0 ? "Not found" : `${at + 1} of ${matches.length}`;
  };
  let told = "";
  const announce = (query: string) => {
    if (query === told) return;
    told = query;
    view.dom.dispatchEvent(new CustomEvent(FOUND, { detail: query, bubbles: true }));
  };
  input.addEventListener("input", () => {
    view.dispatch({ effects: ask.of({ query: input.value, starts: false, after: view.state.selection.main.head }) });
    show(view, now()?.at ?? 0);
  });
  dom.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close(view);
    else if (e.key === "Enter" && e.target === input) move(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  dom.append(
    input,
    count,
    iconButton("Previous match", "m4 10 4-4 4 4", () => move(-1)),
    iconButton("Next match", "m4 6 4 4 4-4", () => move(1)),
    iconButton("Close", "M3 3l10 10M13 3 3 13", () => close(view)),
  );
  return { dom, top: true, mount: tell, update: tell, destroy: () => announce("") };
}

export function openFind(view: EditorView) {
  const { main } = view.state.selection;
  const picked = view.state.sliceDoc(main.from, main.to);
  if (!view.state.field(finding) || picked) {
    const query = picked.includes("\n") ? "" : picked;
    view.dispatch({ effects: ask.of({ query, starts: false, after: main.from }) });
  }
  const input = view.dom.querySelector<HTMLInputElement>(".md-find input");
  input?.focus();
  input?.select();
}

export function jumpTo(view: EditorView, words: string, starts = true) {
  if (matchesOf(view.state.doc.toString(), words, starts).length === 0) return false;
  view.dispatch({ effects: ask.of({ query: words, starts, after: 0 }) });
  show(view, 0);
  return true;
}

export const find: Extension = [finding, marks, keymap.of([{ key: "Escape", run: close }])];
