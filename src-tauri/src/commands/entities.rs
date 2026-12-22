use tauri::{AppHandle, Emitter, State};

use super::campaign::AppState;
use super::entries::changed;
use crate::campaign::save::EntryFull;
use crate::error::AppError;
use crate::store::entities::{EntitySummary, EntityType};
use crate::store::entries::EntrySummary;

#[tauri::command(async)]
pub fn entity_list(state: State<AppState>) -> Result<Vec<EntitySummary>, AppError> {
    state.with_session(|s| s.list_entities())
}

#[tauri::command(async)]
pub fn entity_create(
    app: AppHandle,
    state: State<AppState>,
    name: String,
    key: String,
    type_key: String,
) -> Result<EntryFull, AppError> {
    let made = state.with_session(|s| s.create_entity(&name, &key, &type_key))?;
    changed(&app, made.entry.id.clone(), made.revision);
    Ok(made)
}

#[tauri::command(async)]
pub fn entity_type_list(state: State<AppState>) -> Result<Vec<EntityType>, AppError> {
    state.with_session(|s| s.list_entity_types())
}

#[tauri::command(async)]
pub fn entity_type_save(
    app: AppHandle,
    state: State<AppState>,
    key: Option<String>,
    name: String,
) -> Result<(), AppError> {
    state.with_session(|s| s.save_entity_type(key.as_deref(), &name))?;
    let _ = app.emit("entities-changed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn entity_type_delete(
    app: AppHandle,
    state: State<AppState>,
    key: String,
) -> Result<(), AppError> {
    state.with_session(|s| s.delete_entity_type(&key))?;
    let _ = app.emit("entities-changed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn entity_rename_key(
    app: AppHandle,
    state: State<AppState>,
    entry_id: String,
    key: String,
    dry_run: bool,
) -> Result<Vec<EntrySummary>, AppError> {
    let (users, renamed) = state.with_session(|s| {
        let users = s.key_users(&entry_id, &key)?;
        let renamed = if dry_run {
            Vec::new()
        } else {
            s.rename_key(&entry_id, &key)?
        };
        Ok((users, renamed))
    })?;
    for (id, revision) in renamed {
        changed(&app, id, revision);
    }
    Ok(users)
}

#[tauri::command(async)]
pub fn entity_mentions(
    state: State<AppState>,
    entry_id: String,
) -> Result<Vec<EntrySummary>, AppError> {
    state.with_session(|s| s.mentions(&entry_id))
}
