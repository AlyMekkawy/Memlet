import { invoke } from "@tauri-apps/api/core";
import type { SearchHit } from "./bindings/SearchHit";
import type { PageKind } from "./bindings/PageKind";

export const searchEntries = (words: string, kind: PageKind | null) =>
  invoke<SearchHit[]>("search_query", { words, kind });
