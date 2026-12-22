import { invoke } from "@tauri-apps/api/core";
import type { EntityType } from "./bindings/EntityType";
import type { EntitySummary } from "./bindings/EntitySummary";
import type { EntryFull } from "./bindings/EntryFull";
import { on } from "./entries";

export const listEntities = () => invoke<EntitySummary[]>("entity_list");
export const createEntity = (name: string, key: string, typeKey: string) =>
  invoke<EntryFull>("entity_create", { name, key, typeKey });
export const listEntityTypes = () => invoke<EntityType[]>("entity_type_list");
export const saveEntityType = (name: string, key?: string) => invoke<null>("entity_type_save", { key, name });
export const deleteEntityType = (key: string) => invoke<null>("entity_type_delete", { key });
export const onEntitiesChanged = (run: () => void) => on<null>("entities-changed", run);
