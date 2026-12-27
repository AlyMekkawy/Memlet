import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { FOUND, jumpTo, openFind } from "./find";
import { editorState, textOf } from "./markdown";
import { cursors, ENTRIES, type Landing, SHOWN } from "../state/places";
import { type Links, setEntities } from "./references";

export type Shown = { entry: { id: string }; text: string; revision: number };
type Props = { loaded: Shown; landing?: Landing; onChange: (text: string) => void; onFind?: (query: string) => void } & Links;

export default function Editor({ loaded, landing, onChange, onFind, entities, onFollow, typeOf }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  const find = useRef(onFind);
  const follow = useRef(onFollow);
  const known = useRef(entities);
  const types = useRef(typeOf);
  const { id } = loaded.entry;

  useEffect(() => {
    change.current = onChange;
    find.current = onFind;
    follow.current = onFollow;
    types.current = typeOf;
  });

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({ parent: host.current });
    view.current = editor;
    const tell = (e: Event) => find.current?.((e as CustomEvent<string>).detail);
    editor.dom.addEventListener(FOUND, tell);
    return () => {
      view.current = null;
      if (editor.state.doc.length > 0) {
        const { anchor, head } = editor.state.selection.main;
        cursors.set(id, { anchor, head });
      }
      editor.destroy();
    };
  }, [id]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const fresh = editor.state.doc.length === 0 && loaded.text === "";
    if (fresh || textOf(editor.state) !== loaded.text) {
      editor.setState(
        editorState(
          loaded.text,
          (text) => change.current(text),
          {
            entities: known.current,
            onFollow: (target, write) => follow.current(target, write),
            typeOf: (key) => types.current?.(key) ?? key,
          },
          cursors.get(id),
        ),
      );
    }
  }, [id, loaded.text, loaded.revision]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !e.ctrlKey || e.altKey || e.shiftKey || !view.current) return;
      const pane = document.activeElement?.closest("[data-entry]") ?? document;
      const text = `${SHOWN} .at-editor`;
      const editors = pane.querySelector(ENTRIES)?.querySelector(text) ?? pane.querySelector(text);
      if (!editors || editors !== host.current) return;
      e.preventDefault();
      openFind(view.current);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || !landing) return;
    const found = landing.words !== undefined && jumpTo(editor, landing.words, !landing.exact);
    if (!landing.write) return;
    editor.focus();
    if (!found && landing.back === undefined) {
      editor.dispatch({ effects: EditorView.scrollIntoView(editor.state.selection.main.head) });
    }
  }, [landing]);

  useEffect(() => {
    known.current = entities;
    view.current?.dispatch({ effects: setEntities.of(entities) });
  }, [entities]);

  return <div ref={host} className="at-editor" />;
}
