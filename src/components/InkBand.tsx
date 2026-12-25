import type { ReactNode } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import { imageUrl } from "../api/images";
import type { Entities } from "../state/entities";
import Action from "./Action";
import Bubble from "./Bubble";
import { usePortraits } from "./Portraits";

const OTHERS = 3;

type Props = {
  entity: EntitySummary;
  known: Entities;
  onOpen: (id: string, write: boolean) => void;
  onBack?: () => void;
  onCreate?: () => void;
  tools: ReactNode;
  children: ReactNode;
};

export default function InkBand({ entity, known, onOpen, onBack, onCreate, tools, children }: Props) {
  const pictures = new Map(usePortraits().value.filter((p) => p.primary).map((p) => [p.entryId, p.id]));
  const picture = pictures.get(entity.entryId);
  const others = known.entities.filter((e) => !e.deleted && e.id !== entity.id).slice(0, OTHERS);

  return (
    <header className="ink-band">
      <div className="ink-others">
        <ul className="ink-bubbles" aria-label="Other entities">
          {others.map((e) => (
            <Bubble key={e.id} name={e.name} row={e.entryId} picture={pictures.get(e.entryId)} onOpen={(write) => onOpen(e.entryId, write)}>
              {known.types.find((t) => t.key === e.typeKey)?.name ?? e.typeKey}
            </Bubble>
          ))}
        </ul>
        <Action icon="list" onClick={onBack}>
          All Entities
        </Action>
        <Action icon="add" onClick={onCreate}>
          New Entity
        </Action>
      </div>
      <div className="ink-who">
        {children}
        <div className="ink-arch">
          <div className="ink-portrait">
            {picture ? (
              <img src={imageUrl(picture)} alt={`Picture of ${entity.name}`} draggable={false} />
            ) : (
              <span aria-hidden="true">{[...entity.name.trim()][0]?.toUpperCase()}</span>
            )}
          </div>
        </div>
      </div>
      <div className="ink-tools">{tools}</div>
    </header>
  );
}
