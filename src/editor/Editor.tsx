import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import { editorState, textOf } from "./markdown";
import { type Links, setEntities } from "./references";

type Props = { loaded: EntryFull; onChange: (text: string) => void } & Links;

export default function Editor({ loaded, onChange, entities, onFollow }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);
  const follow = useRef(onFollow);
  const known = useRef(entities);

  useEffect(() => {
    change.current = onChange;
    follow.current = onFollow;
  });

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({ parent: host.current });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
    };
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const fresh = editor.state.doc.length === 0 && loaded.text === "";
    if (fresh || textOf(editor.state) !== loaded.text) {
      editor.setState(
        editorState(loaded.text, (text) => change.current(text), {
          entities: known.current,
          onFollow: (target) => follow.current(target),
        }),
      );
    }
  }, [loaded.text, loaded.revision]);

  useEffect(() => {
    known.current = entities;
    view.current?.dispatch({ effects: setEntities.of(entities) });
  }, [entities]);

  return <div ref={host} className="at-editor" />;
}
