import { EditorState, type Extension, type Range, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { unseen } from "./find";

export type Spoken = { row: number; face: string; over: string; hidden: boolean; offer: boolean };
type Handlers = { onPlay: (row: number) => void; onPut: (row: number) => void };
type Shown = { marks: DecorationSet; gone: DecorationSet; now: DecorationSet };

export const setSpoken = StateEffect.define<Spoken[]>();
export const setNow = StateEffect.define<number[]>();

const LABEL = /^(\uFEFF?\[\d+:\d\d:\d\d\]) \*\*(.+?):\*\*/;

class Face extends WidgetType {
  constructor(private readonly src: string) {
    super();
  }
  eq(other: Face) {
    return other.src === this.src;
  }
  toDOM() {
    const face = document.createElement("img");
    face.className = "at-avatar";
    face.alt = "";
    face.draggable = false;
    face.src = this.src;
    return face;
  }
}

class Over extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }
  eq(other: Over) {
    return other.text === this.text;
  }
  toDOM() {
    const over = document.createElement("span");
    over.className = "at-over";
    over.textContent = ` ${this.text}`;
    return over;
  }
}

class FromHere extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "at-textlink at-from-here";
    button.textContent = "Play From Here";
    return button;
  }
  ignoreEvent() {
    return false;
  }
}

const time = Decoration.mark({ class: "at-time", attributes: { title: "Play from here" } });
const said = Decoration.line({ class: "at-now" });
const hide = Decoration.replace({ block: true });
const offer = Decoration.widget({ widget: new FromHere(), side: 1 });

function marksOf(doc: Text, lines: Spoken[]) {
  const marks: Range<Decoration>[] = [];
  for (const { row, face, over, offer: offered, hidden } of lines) {
    if (hidden || row >= doc.lines) continue;
    const { from, to, text } = doc.line(row + 1);
    const label = LABEL.exec(text);
    if (!label) continue;
    const name = from + label[1].length + 3 + label[2].length;
    marks.push(time.range(from, from + label[1].length));
    marks.push(Decoration.widget({ widget: new Face(face), side: 1 }).range(from + label[1].length + 1));
    if (over) marks.push(Decoration.widget({ widget: new Over(over), side: 1 }).range(name));
    if (offered) marks.push(offer.range(to));
  }
  return Decoration.set(marks, true);
}

function goneOf(doc: Text, lines: Spoken[]) {
  const gone: Range<Decoration>[] = [];
  lines.forEach(({ row, hidden }, n) => {
    if (!hidden || lines[n - 1]?.hidden || row >= doc.lines) return;
    const next = lines.slice(n).find((line) => !line.hidden);
    gone.push(hide.range(doc.line(row + 1).from, doc.line(Math.min(next?.row ?? doc.lines, doc.lines)).to));
  });
  return Decoration.set(gone);
}

const NOTHING: Shown = { marks: Decoration.none, gone: Decoration.none, now: Decoration.none };

const field = StateField.define<Shown>({
  create: () => NOTHING,
  update(value, { changes, docChanged, effects, state: { doc } }) {
    if (docChanged) value = { marks: value.marks.map(changes), gone: value.gone.map(changes), now: value.now.map(changes) };
    for (const effect of effects) {
      if (effect.is(setSpoken)) value = { ...value, marks: marksOf(doc, effect.value), gone: goneOf(doc, effect.value) };
      if (effect.is(setNow)) {
        const rows = effect.value.filter((row) => row < doc.lines).sort((a, b) => a - b);
        value = { ...value, now: Decoration.set(rows.map((row) => said.range(doc.line(row + 1).from))) };
      }
    }
    return value;
  },
  provide: (shown) => [
    EditorView.decorations.from(shown, ({ marks }) => marks),
    EditorView.decorations.from(shown, ({ gone }) => gone),
    EditorView.decorations.from(shown, ({ now }) => now),
    unseen.from(shown, ({ gone }) => gone),
    EditorState.readOnly.from(shown, ({ gone }) => gone.size > 0),
  ],
});

const rowAt = (view: EditorView, at: Element) => view.state.doc.lineAt(view.posAtDOM(at)).number - 1;

export function spoken({ onPlay, onPut }: Handlers): Extension {
  return [
    field,
    EditorView.domEventHandlers({
      mousedown(event, view) {
        const at = event.target instanceof Element ? event.target.closest(".at-time") : null;
        if (!at || event.button !== 0 || event.ctrlKey || event.shiftKey) return false;
        event.preventDefault();
        onPlay(rowAt(view, at));
        return true;
      },
      click(event, view) {
        const button = event.target instanceof Element ? event.target.closest(".at-from-here") : null;
        if (button) onPlay(rowAt(view, button));
        else if (!(event.target instanceof Element && event.target.closest(".at-time")) && view.state.selection.main.empty) {
          onPut(view.state.doc.lineAt(view.state.selection.main.head).number - 1);
        }
        return false;
      },
    }),
  ];
}

export const isSpoken = (state: EditorState) => state.field(field, false) !== undefined;
