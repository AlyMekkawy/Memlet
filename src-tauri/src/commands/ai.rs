use std::fs;

use tauri::{AppHandle, Emitter, Manager, State};

use super::campaign::{AppState, reveal};
use crate::ai::notes::{Preset, presets};
use crate::ai::parts::{PartKind, Parts};
use crate::ai::{Ai, Places, Told};
use crate::error::{AppError, ErrorCode};
use crate::files::failed;
use crate::settings::Settings;

pub fn places(app: &AppHandle) -> tauri::Result<Places> {
    Ok(Places {
        root: app.path().app_local_data_dir()?.join("ai"),
        engine: app.path().resource_dir()?.join("engine"),
        program: std::env::current_exe()?,
    })
}

pub fn tell(app: &AppHandle, ai: &Ai) {
    let app = app.clone();
    ai.on_told(move |news| {
        let _ = match news {
            Told::Parts => app.emit("parts-changed", ()),
        };
    });
}

impl AppState {
    pub fn with_ai(&self) -> Result<&Ai, AppError> {
        if Settings::load(&self.settings_file)?.ai {
            return Ok(&self.ai);
        }
        Err(AppError::new(
            ErrorCode::Validation,
            "AI is turned off. Turn it on in Settings first.",
        ))
    }
}

#[tauri::command(async)]
pub fn part_list(state: State<AppState>) -> Result<Parts, AppError> {
    Ok(state.with_ai()?.parts())
}

#[tauri::command]
pub fn preset_list() -> Vec<Preset> {
    presets()
}

#[tauri::command(async)]
pub fn part_download(state: State<AppState>, kinds: Vec<PartKind>) -> Result<(), AppError> {
    state.with_ai()?.download(kinds)
}

#[tauri::command(async)]
pub fn part_stop(state: State<AppState>) {
    state.ai.stop_download();
}

#[tauri::command(async)]
pub fn models_reveal_folder(state: State<AppState>) -> Result<(), AppError> {
    let folder = state.ai.places.root.join("models");
    fs::create_dir_all(&folder).map_err(failed(&folder))?;
    reveal(folder, "models")
}
