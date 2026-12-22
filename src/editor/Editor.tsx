import { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import type { EntryFull } from "../api/bindings/EntryFull";
import { editorState, textOf } from "./markdown";

type Props = { loaded: EntryFull; onChange: (text: string) => void };

export default function Editor({ loaded, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const change = useRef(onChange);

  useEffect(() => {
    change.current = onChange;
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
      editor.setState(editorState(loaded.text, (text) => change.current(text)));
    }
  }, [loaded]);

  return <div ref={host} className="at-editor" />;
}
