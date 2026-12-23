import { invoke } from "@tauri-apps/api/core";
import type { SearchHit } from "./bindings/SearchHit";
import type { SearchKind } from "./bindings/SearchKind";

export const searchEntries = (words: string, kind: SearchKind | null) =>
  invoke<SearchHit[]>("search_query", { words, kind });
