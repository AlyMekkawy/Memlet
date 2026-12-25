import type { Piece } from "../api/bindings/Piece";

export default function Marked({ pieces }: { pieces: Piece[] }) {
  return pieces.map(({ text, hit }, n) =>
    hit ? (
      <mark key={n} className="at-mark">
        {text}
      </mark>
    ) : (
      text
    ),
  );
}
