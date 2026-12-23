use std::path::PathBuf;

use tauri::{AppHandle, State};

use super::campaign::AppState;
use crate::campaign::import::{self, ImportFile, ImportItem, Outcome};
use crate::error::AppError;

#[tauri::command(async)]
pub fn import_preview(paths: Vec<PathBuf>) -> Vec<ImportFile> {
    import::preview(paths)
}

#[tauri::command(async)]
pub fn import_run(
    app: AppHandle,
    state: State<AppState>,
    items: Vec<ImportItem>,
) -> Result<Outcome, AppError> {
    state.changing(&app, |s| Ok(s.import(items)))
}
