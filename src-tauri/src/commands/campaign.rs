use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, State, Window};
use ts_rs::TS;

use crate::campaign::{self, Session};
use crate::error::{AppError, ErrorCode};
use crate::settings::{RecentCampaign, Settings};

pub struct AppState {
    pub session: Mutex<Option<Session>>,
    pub settings_file: PathBuf,
}

impl AppState {
    fn session(&self) -> MutexGuard<'_, Option<Session>> {
        self.session.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct CampaignInfo {
    pub path: PathBuf,
    pub name: String,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct SettingsPatch {
    pub default_folder: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntryChanged {
    pub id: String,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct ReconcileFinished {
    pub changed: usize,
}

fn start(state: &AppState, session: Session) -> Result<CampaignInfo, AppError> {
    let name: String = session
        .db
        .query_row("SELECT name FROM campaigns", [], |r| r.get(0))?;
    let info = CampaignInfo {
        path: session.path.clone(),
        name,
    };
    let mut settings = Settings::load(&state.settings_file);
    settings.add_recent(&info.path, &info.name);
    settings.save(&state.settings_file)?;
    *state.session() = Some(session);
    Ok(info)
}

#[tauri::command]
pub fn campaign_check(path: PathBuf) -> Result<(), AppError> {
    campaign::check(&path).map(|_| ())
}

#[tauri::command]
pub fn campaign_open(state: State<AppState>, path: PathBuf) -> Result<CampaignInfo, AppError> {
    start(&state, campaign::open(&path)?)
}

#[tauri::command]
pub fn campaign_create(
    state: State<AppState>,
    parent: PathBuf,
    name: String,
) -> Result<CampaignInfo, AppError> {
    start(&state, campaign::create(&parent, &name)?)
}

#[tauri::command]
pub fn campaign_close(state: State<AppState>) {
    *state.session() = None;
}

#[tauri::command]
pub fn campaign_recent(state: State<AppState>) -> Vec<RecentCampaign> {
    Settings::load(&state.settings_file).recent_campaigns()
}

#[tauri::command]
pub fn campaign_reveal_folder(state: State<AppState>) -> Result<(), AppError> {
    let path = state
        .session()
        .as_ref()
        .map(|s| s.path.clone())
        .ok_or_else(|| AppError::new(ErrorCode::Validation, "No campaign is open."))?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| AppError {
        detail: Some(e.to_string()),
        ..AppError::new(ErrorCode::Io, "The campaign folder could not be shown.")
    })
}

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Settings {
    Settings::load(&state.settings_file)
}

#[tauri::command]
pub fn settings_set(state: State<AppState>, patch: SettingsPatch) -> Result<Settings, AppError> {
    let mut settings = Settings::load(&state.settings_file);
    if patch.default_folder.is_some() {
        settings.default_folder = patch.default_folder;
    }
    settings.save(&state.settings_file)?;
    Ok(settings)
}

pub fn reconcile_on_focus(window: &Window, state: &AppState) {
    let Some(Ok(changed)) = state.session().as_mut().map(Session::reconcile) else {
        return;
    };
    for (id, revision) in &changed {
        let _ = window.emit(
            "entry-changed",
            EntryChanged {
                id: id.clone(),
                revision: *revision,
            },
        );
    }
    let _ = window.emit(
        "reconcile-finished",
        ReconcileFinished {
            changed: changed.len(),
        },
    );
}
