import { linked } from "../editor/references";
import { imageUrl } from "../api/images";
import type { Entities } from "../state/entities";
import Paige from "./Paige";
import { usePortraits } from "./Portraits";

type Props = { text: string; known: Entities; onOpen: (id: string, write: boolean) => void };

export default function InkNote({ text, known, onOpen }: Props) {
  const pictures = new Map(usePortraits().value.filter((p) => p.primary).map((p) => [p.entryId, p.id]));
  const names = linked(text, known.entities);
  const picture = (id: string) => pictures.get(id);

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
                  (known.types.find((t) => t.key === e.typeKey)?.name ?? e.typeKey)
                )}
              </span>
              {e.name}
            </button>
          </li>
        ))}
      </ul>
      <div className="ink-says">
        <Paige />
        <p>{names.length === 0 ? "Type [[ to link a person or a place." : names.length === 1 ? "One name linked." : `${names.length} names linked.`}</p>
      </div>
    </aside>
  );
}
