import { EditorView } from "@codemirror/view";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { listMentions } from "../api/entities";
import { onEntryChanged } from "../api/entries";
import { linked } from "../editor/references";
import type { Entities } from "../state/entities";
import { useReloading } from "../state/entries";
import { firstLinks, mostShared } from "../state/ties";
import { HINT } from "./InkNote";
import Strings from "./Strings";

const NONE: EntrySummary[][] = [];

type Props = {
  id: string;
  text: string;
  known: Entities;
  onOpen: (id: string, write: boolean) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
  children: ReactNode;
};

export default function ThreadsNote({ id, text, known, onOpen, onOpenEntry, children }: Props) {
  const { entities, types } = known;
  const names = linked(text, entities);
  const ids = names.map((e) => e.entryId).join(" ");
  const read = useCallback(() => Promise.all(ids.split(" ").filter(Boolean).map(listMentions)), [ids]);
  const { value: mentions } = useReloading(read, NONE, onEntryChanged);
  const theory = names.length > 0 ? mostShared(mentions, id) : undefined;
  const sheet = useRef<HTMLElement>(null);
  const [dots, setDots] = useState("");

  const place = () => {
    const leaf = sheet.current;
    const editor = leaf && EditorView.findFromDOM(leaf);
    if (!leaf || !editor) return;
    if (leaf.querySelector(".at-writing[hidden]")) {
      setDots("");
      return;
    }
    const start = leaf.getBoundingClientRect().top - leaf.scrollTop;
    const found = [...firstLinks(editor.state.doc.toString(), entities)].flatMap(([entryId, at]) => {
      const line = editor.coordsAtPos(at);
      return line ? [`${entryId} ${Math.round((line.top + line.bottom) / 2 - start)}`] : [];
    });
    setDots(found.join("|"));
  };
  const latest = useRef(place);
  latest.current = place;

  useLayoutEffect(place);
  useEffect(() => {
    const leaf = sheet.current;
    if (!leaf) return;
    const again = () => latest.current();
    const written = new MutationObserver(again);
    const sized = new ResizeObserver(again);
    written.observe(leaf, { childList: true, subtree: true, characterData: true });
    sized.observe(leaf);
    leaf.addEventListener("scroll", again, { passive: true });
    return () => {
      written.disconnect();
      sized.disconnect();
      leaf.removeEventListener("scroll", again);
    };
  }, []);

  return (
    <div className="threads-open" data-scroll="facts">
      <Strings />
      <section ref={sheet} className="app-leaf at-leaf-right" aria-label="Entry" data-scroll="page" tabIndex={-1}>
        {children}
        {dots.split("|").filter(Boolean).map((dot) => {
          const [entryId, top] = dot.split(" ");
          return <i key={entryId} className="threads-dot" data-tie={entryId} style={{ top: Number(top) }} aria-hidden="true" />;
        })}
      </section>
      <aside className="threads-cards" aria-label="Names and theory">
        <h2 id="threads-note">In this note</h2>
        <ul aria-labelledby="threads-note">
          {names.map((e) => (
            <li key={e.id}>
              <button type="button" className="at-card" data-row={e.entryId} onClick={(click) => onOpen(e.entryId, click.detail === 0)}>
                <i className="threads-pin" data-pin={e.entryId} aria-hidden="true" />
                <span className="at-title">{e.name}</span>
                <span className="at-meta">{types.find((t) => t.key === e.typeKey)?.name ?? e.typeKey}</span>
              </button>
            </li>
          ))}
        </ul>
        {names.length === 0 && <p>{HINT}</p>}
        {theory && (
          <section aria-labelledby="threads-theory">
            <h2 id="threads-theory">Related theory</h2>
            <button type="button" className="at-card" data-row={theory.id} onClick={(click) => onOpenEntry(theory, click.detail === 0)}>
              <span className="at-title">{theory.title}</span>
            </button>
          </section>
        )}
      </aside>
    </div>
  );
}
