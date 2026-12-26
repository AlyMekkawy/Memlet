use std::collections::BTreeMap;
use std::path::Path;

use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, State};

use super::ai::check_tracks;
use super::campaign::{AppState, EntryChanged, reconcile_and_tell};
use crate::ai::audio::{gain_of, mix, seconds};
use crate::campaign::save::{EntryFull, EntryPatch, EntrySaved};
use crate::campaign::timing::{Timing, Track};
use crate::campaign::versions::{Version, VersionText};
use crate::error::{AppError, ErrorCode};
use crate::store::entries::{EntrySummary, EntryType};

const LONGEST_PIECE: f64 = 30.0;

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
pub fn version_delete(app: AppHandle, state: State<AppState>, id: String) -> Result<(), AppError> {
    state.with_session(|s| s.delete_version(&id))?;
    reconcile_and_tell(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn version_timing(state: State<AppState>, id: String) -> Result<Timing, AppError> {
    state.with_session(|s| s.timing(&id))
}

#[tauri::command(async)]
pub fn version_faces(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    faces: BTreeMap<String, String>,
) -> Result<(), AppError> {
    state.changing(&app, |s| s.set_faces(&id, faces))
}

#[tauri::command(async)]
pub fn version_sound(
    state: State<AppState>,
    id: String,
    from: f64,
    to: f64,
    mic: Vec<(f64, f64)>,
    others: Vec<(f64, f64)>,
) -> Result<Response, AppError> {
    Ok(Response::new(state.sound(&id, from, to, &mic, &others)?))
}

#[tauri::command(async)]
pub fn version_connect(
    app: AppHandle,
    state: State<AppState>,
    id: String,
    recording: String,
    mic: Option<usize>,
    others: usize,
) -> Result<(), AppError> {
    state.connect_recording(&id, &recording, mic, others)?;
    state.changing(&app, |_| Ok(()))
}

impl AppState {
    pub fn connect_recording(
        &self,
        id: &str,
        recording: &str,
        mic: Option<usize>,
        others: usize,
    ) -> Result<(), AppError> {
        if Path::new(recording).file_name() != Some(recording.as_ref()) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "Pick a recording from the list.",
            ));
        }
        let file = self.recordings_folder()?.join(recording);
        check_tracks(&file, mic, others)?;
        let heard = |track| -> Result<Track, AppError> {
            Ok(Track {
                track,
                gain: gain_of(&file, track)?,
            })
        };
        let found = Timing {
            recording: Some(recording.into()),
            size: file.metadata()?.len(),
            seconds: seconds(&file, others)?.unwrap_or_default(),
            mic: mic.map(heard).transpose()?,
            others: Some(heard(others)?),
            ..Default::default()
        };
        self.with_session(|s| s.connect(id, found))
    }

    pub fn sound(
        &self,
        id: &str,
        from: f64,
        to: f64,
        mic: &[(f64, f64)],
        others: &[(f64, f64)],
    ) -> Result<Vec<u8>, AppError> {
        let refused = |message: &str| AppError::new(ErrorCode::Validation, message);
        if !(from >= 0.0 && to > from && to - from <= LONGEST_PIECE) {
            return Err(refused(
                "Memlet can't play that much of a recording at once.",
            ));
        }
        let timing = self.with_session(|s| s.timing(id))?;
        let name = timing
            .recording
            .filter(|name| Path::new(name).file_name() == Some(name.as_ref()))
            .ok_or_else(|| {
                refused("This transcript doesn't say which recording it was made from, so it can't be played.")
            })?;
        let file = self.recordings_folder()?.join(&name);
        let about = file.metadata().map_err(|e| AppError {
            detail: Some(e.to_string()),
            ..refused(&format!(
                "The recording {name} isn't in the recordings folder any more. Put it back to play this transcript."
            ))
        })?;
        if about.len() != timing.size {
            return Err(refused(&format!(
                "The recording {name} was changed after this transcript was made, so the two don't fit together any more."
            )));
        }
        let parts: Vec<_> = [(timing.mic, mic), (timing.others, others)]
            .into_iter()
            .filter_map(|(heard, times)| Some((heard?.track, heard?.gain, times.to_vec())))
            .collect();
        mix(&file, &parts, from, to)
    }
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
