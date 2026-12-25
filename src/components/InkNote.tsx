import { use } from "react";
import { linked } from "../editor/references";
import { imageUrl } from "../api/images";
import { type Entities, initials } from "../state/entities";
import { Ink } from "./Action";
import Bubble from "./Bubble";
import Paige from "./Paige";
import { usePortraits } from "./Portraits";

type Props = { text: string; known: Entities; onOpen: (id: string, write: boolean) => void };

export const HINT = "Type [[ to link a person or a place.";

export default function InkNote({ text, known, onOpen }: Props) {
  const ink = use(Ink);
  const pictures = new Map(usePortraits().value.filter((p) => p.primary).map((p) => [p.entryId, p.id]));
  const names = linked(text, known.entities);
  const picture = (id: string) => pictures.get(id);
  const typeOf = (key: string) => known.types.find((t) => t.key === key)?.name ?? key;

  if (!ink) {
    return (
      <aside className="stub-note" aria-labelledby="stub-note">
        <h2 id="stub-note">In This Note</h2>
        <ul>
          {names.map((e) => (
            <Bubble
              key={e.id}
              name={e.name}
              row={e.entryId}
              kind={e.typeKey}
              type={typeOf(e.typeKey)}
              typed
              picture={picture(e.entryId)}
              onOpen={(write) => onOpen(e.entryId, write)}
            >
              {initials(e.name)}
            </Bubble>
          ))}
        </ul>
        {names.length === 0 && <p>{HINT}</p>}
      </aside>
    );
  }

  return (
    <aside className="ink-card ink-dark ink-note" aria-labelledby="ink-note">
      <h2 id="ink-note">In This Note</h2>
      <ul>
        {names.map((e) => (
          <li key={e.id}>
            <button type="button" onClick={(click) => onOpen(e.entryId, click.detail === 0)}>
              <span className="ink-circle">
                {picture(e.entryId) ? (
                  <img src={imageUrl(picture(e.entryId) as string)} alt="" draggable={false} />
                ) : (
                  typeOf(e.typeKey)
                )}
              </span>
              {e.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="ink-says">
        <Paige />
        <p>{names.length === 0 ? HINT : names.length === 1 ? "One name linked." : `${names.length} names linked.`}</p>
      </div>
    </aside>
  );
}
