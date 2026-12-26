use std::path::PathBuf;

use tauri::http::{Response, StatusCode, header};
use tauri::ipc;
use tauri::{AppHandle, State};

use super::campaign::AppState;
use crate::campaign::images::{
    ImportedMaps, MadeMap, MapOverlay, Refused, read_image, read_map_file,
};
use crate::campaign::map_document::{MapDocument, SavedMap};
use crate::campaign::timing::AddedAvatars;
use crate::error::AppError;
use crate::store::maps::MapSummary;
use crate::store::portraits::Portrait;

pub const SCHEME: &str = "atreya-asset";

pub fn serve(state: &AppState, id: &str) -> Response<Vec<u8>> {
    let image = state
        .with_session(|s| s.image_file(id))
        .ok()
        .flatten()
        .and_then(|file| read_image(&file).ok());
    let mut answer = Response::new(Vec::new());
    let headers = answer.headers_mut();
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    match image {
        Some(image) => {
            headers.insert(
                header::CONTENT_TYPE,
                header::HeaderValue::from_static(image.mime),
            );
            *answer.body_mut() = image.bytes;
        }
        None => *answer.status_mut() = StatusCode::NOT_FOUND,
    }
    answer
}

#[tauri::command(async)]
pub fn portrait_list(state: State<AppState>) -> Result<Vec<Portrait>, AppError> {
    state.with_session(|s| s.list_portraits())
}

#[tauri::command(async)]
pub fn portrait_add(
    app: AppHandle,
    state: State<AppState>,
    entry_id: String,
    paths: Vec<PathBuf>,
) -> Result<Vec<Refused>, AppError> {
    state.changing(&app, |s| s.add_portraits(&entry_id, &paths))
}

#[tauri::command(async)]
pub fn portrait_remove(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    state.changing(&app, |s| s.remove_portrait(&id))
}

#[tauri::command(async)]
pub fn portrait_set_primary(
    app: AppHandle,
    state: State<AppState>,
    id: String,
) -> Result<(), AppError> {
    state.changing(&app, |s| s.set_primary_portrait(&id))
}

#[tauri::command(async)]
pub fn portrait_reorder(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    later: bool,
) -> Result<(), AppError> {
    state.changing(&app, |s| s.move_portrait(&id, later))
}

#[tauri::command(async)]
pub fn avatar_list(state: State<AppState>) -> Result<Vec<String>, AppError> {
    state.with_session(|s| s.list_avatars())
}

#[tauri::command(async)]
pub fn avatar_add(
    app: AppHandle,
    state: State<AppState>,
    paths: Vec<PathBuf>,
) -> Result<AddedAvatars, AppError> {
    state.changing(&app, |s| s.add_avatars(&paths))
}

#[tauri::command(async)]
pub fn avatar_remove(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    state.changing(&app, |s| s.remove_avatar(&id))
}

#[tauri::command(async)]
pub fn map_list(state: State<AppState>) -> Result<Vec<MapSummary>, AppError> {
    state.with_session(|s| s.list_maps())
}

#[tauri::command(async)]
pub fn map_import(
    app: AppHandle,
    state: State<AppState>,
    paths: Vec<PathBuf>,
) -> Result<ImportedMaps, AppError> {
    state.changing(&app, |s| s.import_maps(&paths))
}

#[tauri::command(async)]
pub fn map_rename(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    name: String,
) -> Result<(), AppError> {
    state.changing(&app, |s| s.rename_map(&id, &name))
}

#[tauri::command(async)]
pub fn map_remove(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    state.changing(&app, |s| s.remove_map(&id))
}

#[tauri::command(async)]
pub fn map_overlay_get(state: State<AppState>, id: String) -> Result<MapOverlay, AppError> {
    state.with_session(|s| s.overlay(&id))
}

#[tauri::command(async)]
pub fn map_overlay_set(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    path: PathBuf,
) -> Result<Option<String>, AppError> {
    state.changing(&app, |s| s.set_overlay(&id, &path))
}

#[tauri::command(async)]
pub fn map_region_link(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    region: usize,
    key: Option<String>,
    version: String,
) -> Result<(), AppError> {
    state.changing(&app, |s| {
        s.link_region(&id, region, key.as_deref(), &version)
    })
}

#[tauri::command(async)]
pub fn map_document_get(state: State<AppState>, id: String) -> Result<Option<SavedMap>, AppError> {
    state.with_session(|s| s.map_document(&id))
}

#[tauri::command(async)]
pub fn map_document_set(
    state: State<AppState>,
    id: String,
    document: MapDocument,
    version: Option<String>,
) -> Result<String, AppError> {
    state.with_session(|s| s.save_map_document(&id, &document, version.as_deref()))
}

#[tauri::command(async)]
pub fn map_create(
    app: AppHandle,
    state: State<AppState>,
    name: String,
    document: MapDocument,
) -> Result<MadeMap, AppError> {
    state.changing(&app, |s| s.create_map(&name, &document))
}

#[tauri::command(async)]
pub fn map_picture_add(state: State<AppState>, path: PathBuf) -> Result<String, AppError> {
    state.with_session(|s| s.add_map_picture(&path))
}

#[tauri::command(async)]
pub fn map_file_read(path: PathBuf) -> Result<ipc::Response, AppError> {
    Ok(ipc::Response::new(read_map_file(&path)?))
}
