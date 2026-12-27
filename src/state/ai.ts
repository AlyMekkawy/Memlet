import type { Part } from "../api/bindings/Part";
import type { PartKind } from "../api/bindings/PartKind";
import type { Parts } from "../api/bindings/Parts";
import { listParts, onPartsChanged } from "../api/ai";
import { useReloading } from "./entries";

export const PARTS: Record<PartKind, [name: string, about: string]> = {
  whisper: ["Speech model", "Whisper large-v3-turbo. It turns speech into text."],
  speakers: ["Voice model", "Tells the other players' voices apart."],
  notes: ["Notes model", "Qwen2.5 7B with its own small program. It writes the AI notes."],
  cuda: ["CUDA files", "Another way to use an NVIDIA card. It can be faster, depending on the card."],
  names: ["Best names engine", "faster-whisper with its own private Python. It needs an NVIDIA card."],
};

const inGiga = (bytes: number) => (bytes / 1e9).toFixed(1);
export const sizeOf = (bytes: number) => (bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${inGiga(bytes)} GB`);
export const doneOf = ({ done, total }: NonNullable<Part["getting"]>) =>
  total < 1e9 ? `${Math.floor(done / 1e6)} of ${sizeOf(total)}` : `${inGiga(done)} of ${sizeOf(total)}`;

const NONE = null as Parts | null;

export const useParts = () => useReloading<Parts | null>(listParts, NONE, onPartsChanged);
