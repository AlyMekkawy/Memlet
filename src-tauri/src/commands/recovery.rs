use tauri::{AppHandle, State};

use super::campaign::AppState;
use crate::campaign::import::Outcome;
use crate::campaign::recovery::{Findings, Rebuilt, Repair};
use crate::error::AppError;

#[tauri::command(async)]
pub fn recovery_scan(app: AppHandle, state: State<AppState>) -> Result<Findings, AppError> {
    state.changing(&app, |s| s.scan())
}

#[tauri::command(async)]
pub fn recovery_repair(
    app: AppHandle,
    state: State<AppState>,
    kind: Repair,
    ids: Vec<String>,
) -> Result<Outcome, AppError> {
    state.changing(&app, |s| s.repair(kind, &ids))
}

#[tauri::command(async)]
pub fn index_rebuild(app: AppHandle, state: State<AppState>) -> Result<Rebuilt, AppError> {
    state.changing(&app, |s| s.rebuild_indexes())
}
