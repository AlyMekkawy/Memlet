import { invoke } from "@tauri-apps/api/core";
import type { EntityType } from "./bindings/EntityType";
import type { EntitySummary } from "./bindings/EntitySummary";
import type { EntryFull } from "./bindings/EntryFull";
import type { EntrySummary } from "./bindings/EntrySummary";
import { on } from "./entries";

export const listEntities = () => invoke<EntitySummary[]>("entity_list");
export const createEntity = (name: string, key: string, typeKey: string) =>
  invoke<EntryFull>("entity_create", { name, key, typeKey });
export const listEntityTypes = () => invoke<EntityType[]>("entity_type_list");
export const saveEntityType = (name: string, key?: string) => invoke<null>("entity_type_save", { key, name });
export const deleteEntityType = (key: string) => invoke<null>("entity_type_delete", { key });
export const onEntitiesChanged = (run: () => void) => on<null>("entities-changed", run);
export const keyUsers = (entryId: string, key: string) =>
  invoke<EntrySummary[]>("entity_rename_key", { entryId, key, dryRun: true });
export const renameKey = (entryId: string, key: string) =>
  invoke<EntrySummary[]>("entity_rename_key", { entryId, key, dryRun: false });
export const listMentions = (entryId: string) => invoke<EntrySummary[]>("entity_mentions", { entryId });
