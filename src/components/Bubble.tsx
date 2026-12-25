import type { ReactNode } from "react";
import { imageUrl } from "../api/images";

type Props = {
  name: string;
  picture?: string;
  row?: string;
  kind?: string;
  type?: string;
  typed?: boolean;
  onOpen: (write: boolean) => void;
  children: ReactNode;
};

export default function Bubble({ name, picture, row, kind, type, typed, onOpen, children }: Props) {
  return (
    <li>
      <button type="button" className="ink-bubble" data-row={row} aria-label={name} title={type ? `${name}, ${type}` : name} onClick={(e) => onOpen(e.detail === 0)}>
        <span className="ink-circle" data-kind={kind}>{picture ? <img src={imageUrl(picture)} alt="" draggable={false} /> : children}</span>
        <span className="ink-name">{name}</span>
        {typed && <span className="ink-type">{type}</span>}
      </button>
    </li>
  );
}
