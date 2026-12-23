import { autocompletion, type CompletionContext, pickedCompletion } from "@codemirror/autocomplete";
import { type EditorState, type Extension, Prec, type Range, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type { EntitySummary } from "../api/bindings/EntitySummary";

export type Target = { entryId: string } | { create: string };
export type Links = { entities: EntitySummary[] | null; onFollow: (target: Target, write: boolean) => void };
type Match = { entity?: EntitySummary; shared: boolean };
type Known = { entities: EntitySummary[]; match: ReturnType<typeof matcher> } | null;

const MAX_SUGGESTIONS = 8;
const fold = (text: string) => text.trim().toLowerCase();

export function findLinks(text: string) {
  const found: { from: number; to: number }[] = [];
  let at = 0;
  for (let start = text.indexOf("[["); start >= 0; start = text.indexOf("[[", at)) {
    const from = start + 2;
    const length = text.slice(from).search(/[[\]\n]/);
    const to = length < 0 ? text.length : from + length;
    const embed = start > at && text[start - 1] === "!";
    if (!embed && text.startsWith("]]", to) && text.slice(from, to).trim() !== "") {
      found.push({ from, to });
      at = to + 2;
    } else at = start + 1;
  }
  return found;
}

export function matcher(entities: EntitySummary[]) {
  const keys = new Map<string, EntitySummary>();
  const names = new Map<string, EntitySummary | null>();
  for (const entity of entities) {
    if (entity.deleted) continue;
    keys.set(entity.key, entity);
    const name = fold(entity.name);
    names.set(name, names.has(name) ? null : entity);
  }
  return (raw: string): Match => {
    const wanted = fold(raw);
    const entity = keys.get(wanted) ?? names.get(wanted);
    return { entity: entity ?? undefined, shared: entity === null };
  };
}

export const setEntities = StateEffect.define<EntitySummary[] | null>();

const know = (entities: EntitySummary[] | null): Known => entities && { entities, match: matcher(entities) };

const known = StateField.define<Known>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setEntities)) value = know(effect.value);
    }
    return value;
  },
});

class Name extends WidgetType {
  constructor(private readonly name: string) {
    super();
  }
  eq(other: Name) {
    return other.name === this.name;
  }
  toDOM() {
    const link = document.createElement("span");
    link.className = "at-ref";
    link.title = "Ctrl+click to open.";
    link.textContent = this.name;
    return link;
  }
  ignoreEvent() {
    return false;
  }
}

const hide = Decoration.replace({});
const plain = Decoration.mark({ class: "at-ref", attributes: { title: "Ctrl+click to open." } });
const flagged = (title: string) => Decoration.mark({ class: "at-ref at-ref-new", attributes: { title } });
const unknown = flagged("No entity has this name or key. Ctrl+click to create it.");
const shared = flagged("More than one entity has this name. Use a lookup key.");

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const match = state.field(known)?.match;
  if (!match) return Decoration.none;
  const found: Range<Decoration>[] = [];
  let done = -1;
  for (const visible of view.visibleRanges) {
    for (let at = visible.from; at <= visible.to; ) {
      const row = state.doc.lineAt(at);
      at = row.to + 1;
      if (row.from <= done) continue;
      done = row.from;
      for (const link of findLinks(row.text)) {
        const [from, to] = [row.from + link.from, row.from + link.to];
        const touched = view.hasFocus && state.selection.ranges.some((r) => r.from <= to + 2 && r.to >= from - 2);
        const target = match(row.text.slice(link.from, link.to));
        if (target.entity && !touched) {
          found.push(Decoration.replace({ widget: new Name(target.entity.name) }).range(from - 2, to + 2));
          continue;
        }
        if (!touched) found.push(hide.range(from - 2, from), hide.range(to, to + 2));
        found.push((target.entity ? plain : target.shared ? shared : unknown).range(from, to));
      }
    }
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
        u.startState.field(known) !== u.state.field(known)
      ) {
        this.decorations = decorate(u.view);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

function targetAt(state: EditorState, at: number): Target | null {
  const row = state.doc.lineAt(at);
  const link = findLinks(row.text).find((l) => row.from + l.from - 2 <= at && at < row.from + l.to + 2);
  if (!link) return null;
  const raw = row.text.slice(link.from, link.to);
  const { entity, shared } = state.field(known)?.match(raw) ?? { shared: true };
  if (entity) return { entryId: entity.entryId };
  return shared ? null : { create: raw.trim() };
}

function suggest(context: CompletionContext) {
  const typed = context.matchBefore(/\[\[[^[\]]*$/);
  if (!typed || context.state.sliceDoc(typed.from - 1, typed.from) === "!") return null;
  const wanted = typed.text.slice(2).trimStart().toLowerCase();
  const entities = context.state.field(known)?.entities ?? [];
  const rank = (e: EntitySummary) => {
    const [name, key] = [e.name.toLowerCase(), e.key];
    if (name.startsWith(wanted) || key.startsWith(wanted)) return 0;
    return name.includes(wanted) || key.includes(wanted) ? 1 : 2;
  };
  const options = entities
    .filter((e) => !e.deleted && rank(e) < 2)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS)
    .map((e) => ({ label: e.name, detail: e.key, apply: pick(e.key) }));
  return options.length > 0 ? { from: typed.from + 2, options, filter: false } : null;
}

const pick = (key: string) => (view: EditorView, option: object, from: number, to: number) => {
  const rest = view.state.sliceDoc(to, view.state.doc.lineAt(to).to);
  const end = to + (/^[^[\]]*\]\]/.exec(rest)?.[0].length ?? 0);
  view.dispatch({
    changes: { from, to: end, insert: `${key}]]` },
    selection: { anchor: from + key.length + 2 },
    annotations: pickedCompletion.of(option as { label: string }),
    userEvent: "input.complete",
  });
};

export function references({ entities, onFollow }: Links): Extension {
  return [
    known.init(() => know(entities)),
    preview,
    Prec.highest(
      keymap.of([
        {
          key: "Mod-Enter",
          run({ state }) {
            const at = state.selection.main.head;
            const row = state.doc.lineAt(at);
            const link = findLinks(row.text).find((l) => row.from + l.from - 2 <= at && at <= row.from + l.to + 2);
            if (!link) return false;
            const target = state.field(known) && targetAt(state, row.from + link.from);
            if (target) onFollow(target, true);
            return true;
          },
        },
      ]),
    ),
    autocompletion({ override: [suggest], icons: false }),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const link = event.target instanceof Element ? event.target.closest(".at-ref") : null;
        if (!link || event.button !== 0 || !event.ctrlKey) return false;
        const target = targetAt(view.state, view.posAtDOM(link));
        event.preventDefault();
        if (target) onFollow(target, false);
        return true;
      },
    }),
  ];
}
