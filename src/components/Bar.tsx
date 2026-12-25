import { createContext, type ReactNode, use } from "react";
import { createPortal } from "react-dom";

export const BarPlace = createContext<HTMLElement | null>(null);

export default function Bar({ children }: { children: ReactNode }) {
  const place = use(BarPlace);
  return place && createPortal(children, place);
}
