import { useCallback } from "react";
import type { EntitySummary } from "../api/bindings/EntitySummary";
import type { EntrySummary } from "../api/bindings/EntrySummary";
import { listMentions } from "../api/entities";
import { onEntryChanged } from "../api/entries";
import { imageUrl } from "../api/images";
import { initials } from "../state/entities";
import { arrows, useReloading } from "../state/entries";
import EntryRow from "./EntryRow";
import Paige from "./Paige";

const NONE: EntrySummary[] = [];

type Props = {
  entity: EntitySummary;
  type: string;
  picture?: string;
  reflections: boolean;
  onOpen: (id: string, write: boolean) => void;
  onFocus?: (id: string) => void;
  onOpenEntry: (entry: EntrySummary, write: boolean) => void;
};

export function Mentioned({ entity, reflections, onOpenEntry }: Pick<Props, "entity" | "reflections" | "onOpenEntry">) {
  const id = entity.entryId;
  const read = useCallback(() => listMentions(id), [id]);
  const { value: mentions, error } = useReloading(read, NONE, onEntryChanged);

  return (
    <>
      <h3>Mentioned In</h3>
      <ul className="app-list">
        {mentions.map((entry) => (
          <EntryRow key={entry.id} entry={entry} reflections={reflections} onOpen={onOpenEntry} />
        ))}
      </ul>
      {mentions.length === 0 && !error && <p>{entity.deleted ? "Links to a deleted entity are unknown." : "No entry links here yet."}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Picked({ entity, type, picture, reflections, onOpen, onFocus, onOpenEntry }: Props) {
  const id = entity.entryId;

  return (
    <>
      <div className="stub-who">
        <span className="ink-circle" data-kind={entity.typeKey}>
          {picture ? <img src={imageUrl(picture)} alt={`Picture of ${entity.name}`} draggable={false} /> : <span aria-hidden="true">{initials(entity.name)}</span>}
        </span>
        <div>
          <h2>{entity.name}</h2>
          <p>{type}</p>
          {entity.deleted && <p>Deleted</p>}
        </div>
      </div>
      <div className="stub-tear" />
      <div className="stub-told">
        <p>{entity.description || "No visual description yet."}</p>
        <Mentioned entity={entity} reflections={reflections} onOpenEntry={onOpenEntry} />
      </div>
      <div className="stub-foot">
        <button type="button" className="at-btn" onClick={(e) => onOpen(id, e.detail === 0)}>
          Open Page
        </button>
        <button type="button" className="at-textlink" onClick={() => onFocus?.(id)}>
          Focus Mode
        </button>
      </div>
    </>
  );
}

export default function StubPanel({ entity, ...rest }: Omit<Props, "entity"> & { entity?: EntitySummary }) {
  return (
    <aside className="stub-sand stub-panel" aria-label="Selected entity" onKeyDown={arrows}>
      {entity ? (
        <Picked key={entity.id} entity={entity} {...rest} />
      ) : (
        <>
          <Paige />
          <p className="app-status">Click an entity to see it here. Double-click it to open its page.</p>
        </>
      )}
    </aside>
  );
}
