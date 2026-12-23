import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import { editorState, textOf } from "./markdown";
import { cursors, type Landing } from "../state/places";
import { type Links, setEntities } from "./references";

type Props = { loaded: EntryFull; landing?: Landing; onChange: (text: string) => void } & Links;

export default function Editor({ loaded, landing, onChange, entities, onFollow, typeOf }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  const follow = useRef(onFollow);
  const known = useRef(entities);
  const types = useRef(typeOf);
  const { id } = loaded.entry;

  useEffect(() => {
    change.current = onChange;
    follow.current = onFollow;
    types.current = typeOf;
  });

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({ parent: host.current });
    view.current = editor;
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
    const editor = view.current;
    if (!editor || !landing?.write) return;
    editor.focus();
    if (landing.back === undefined) {
      editor.dispatch({ effects: EditorView.scrollIntoView(editor.state.selection.main.head) });
    }
  }, [landing]);

  useEffect(() => {
    known.current = entities;
    view.current?.dispatch({ effects: setEntities.of(entities) });
  }, [entities]);

  return <div ref={host} className="at-editor" />;
}
