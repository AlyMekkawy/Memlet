use tauri::{AppHandle, State};

use super::campaign::AppState;
use super::entries::changed;
use crate::campaign::save::EntryFull;
use crate::error::AppError;
use crate::store::entities::EntitySummary;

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
