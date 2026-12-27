import { imageUrl } from "../api/images";

const ART = import.meta.glob<string>("../mascots/*/avatars/*.svg", { eager: true, query: "?url", import: "default" });

const DRAWN: Record<string, [string, string[]]> = {
  book: ["Living Book", ["Quill", "Key", "Candle", "Crown", "Moon", "Sword", "Leaf", "Skull", "Star", "Anchor"]],
  inkblot: [
    "Inkblot",
    ["Black Cat", "Ginger Cat", "White Cat", "Cat With Glasses", "Siamese Cat", "Calico Cat", "Tuxedo Cat", "Pirate Cat", "Sleepy Cat", "Witch Cat"],
  ],
  stub: [
    "Stub",
    [
      "Brainy Zombie",
      "Stitched Zombie",
      "One-Eyed Zombie",
      "Punk Zombie",
      "Bandaged Zombie",
      "Zombie With a Bow",
      "Builder Zombie",
      "Zombie With Glasses",
      "Bearded Zombie",
      "Dizzy Zombie",
    ],
  ],
  threads: ["Loose Threads", ["Fedora", "Glasses", "Beard", "Bun", "Curls", "Cap", "Moustache", "Hood", "Sunglasses", "Top Hat"]],
};

const drawn = (theme: string) => DRAWN[theme] ?? DRAWN.book;

export const DRAWN_FACES = DRAWN.book[1].map((_, n) => String(n + 1));

export const faceOf = (faces: Partial<Record<string, string>>, people: string[], who: string) =>
  faces[who] ?? DRAWN_FACES[Math.max(0, people.indexOf(who)) % DRAWN_FACES.length];

export const faceUrl = (face: string, theme: string) =>
  DRAWN_FACES.includes(face) ? ART[`../mascots/${drawn(theme)[0]}/avatars/${face}.svg`] : imageUrl(face);

export const faceName = (face: string, theme: string) => drawn(theme)[1][Number(face) - 1] ?? "your own picture";

export default function Avatar({ face, theme }: { face: string; theme: string }) {
  return <img className="at-avatar" src={faceUrl(face, theme)} alt="" draggable={false} />;
}
