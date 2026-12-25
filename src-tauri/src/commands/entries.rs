use tauri::{AppHandle, Emitter, State};

use super::campaign::{AppState, EntryChanged};
use crate::campaign::save::{EntryFull, EntryPatch, EntrySaved};
use crate::campaign::versions::{Version, VersionText};
use crate::error::AppError;
use crate::store::entries::{EntrySummary, EntryType};

pub fn changed(app: &AppHandle, id: String, revision: u64) {
    let _ = app.emit("entry-changed", EntryChanged { id, revision });
}

#[tauri::command(async)]
pub fn entry_list(state: State<AppState>) -> Result<Vec<EntrySummary>, AppError> {
    state.with_session(|s| s.list_entries())
}

#[tauri::command(async)]
pub fn entry_get(
    app: AppHandle,
    state: State<AppState>,
    id: String,
) -> Result<EntryFull, AppError> {
    state.changing(&app, |s| s.get_entry(&id))
}

#[tauri::command(async)]
pub fn entry_create(
    app: AppHandle,
    state: State<AppState>,
    entry_type: EntryType,
    title: String,
) -> Result<EntryFull, AppError> {
    let made = state.with_session(|s| s.create_entry(entry_type, &title))?;
    changed(&app, made.entry.id.clone(), made.revision);
    Ok(made)
}

#[tauri::command(async)]
pub fn entry_save(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    patch: EntryPatch,
    base_revision: u64,
) -> Result<EntrySaved, AppError> {
    let saved = state.changing(&app, |s| s.save_entry(&id, patch, base_revision))?;
    if saved.changed {
        changed(&app, id, saved.revision);
    }
    Ok(saved)
}

#[tauri::command(async)]
pub fn version_list(state: State<AppState>, id: String) -> Result<Vec<Version>, AppError> {
    state.with_session(|s| s.list_versions(&id))
}

#[tauri::command(async)]
pub fn version_get(
    app: AppHandle,
    state: State<AppState>,
    id: String,
) -> Result<VersionText, AppError> {
    state.changing(&app, |s| s.get_version(&id))
}

#[tauri::command(async)]
pub fn version_save(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    text: String,
    base_revision: u64,
) -> Result<EntrySaved, AppError> {
    let saved = state.with_session(|s| s.save_version(&id, &text, base_revision))?;
    if saved.changed {
        changed(&app, id, saved.revision);
    }
    Ok(saved)
}

#[tauri::command(async)]
pub fn entry_convert(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    entry_type: EntryType,
) -> Result<(), AppError> {
    let revision = state.with_session(|s| s.convert_entry(&id, entry_type))?;
    changed(&app, id, revision);
    Ok(())
}

#[tauri::command(async)]
pub fn entry_delete(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    let revision = state.with_session(|s| s.delete_entry(&id))?;
    changed(&app, id, revision);
    Ok(())
}

#[tauri::command(async)]
pub fn entry_restore(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    key: Option<String>,
) -> Result<(), AppError> {
    let revision = state.with_session(|s| s.restore_entry(&id, key.as_deref()))?;
    changed(&app, id, revision);
    Ok(())
}
