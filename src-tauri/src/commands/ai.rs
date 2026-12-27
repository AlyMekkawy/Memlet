use std::fs;
use std::path::Path;
use std::time::Duration;

use serde::Deserialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, State};
use ts_rs::TS;

use super::campaign::{AppState, reconcile_and_tell, reveal};
use crate::ai::audio::preview;
use crate::ai::job::{Jobs, Models, needs};
use crate::ai::notes::{Preset, TextModel, instructions, models, presets};
use crate::ai::parts::{PartKind, Parts};
use crate::ai::transcript::{Plan, Seen};
use crate::ai::{Ai, Places, Told};
use crate::campaign::now;
use crate::campaign::versions::entry_of;
use crate::error::{AppError, ErrorCode};
use crate::files::failed;
use crate::recordings;
use crate::settings::{Asked, Instructions, Settings};

const STOPPING: Duration = Duration::from_secs(5);
const MOST_SPEAKERS: usize = 20;
const CUTOFFS: std::ops::RangeInclusive<f32> = -80.0..=-20.0;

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
            Told::Jobs => app.emit("jobs-changed", ()),
            Told::Made => {
                reconcile_and_tell(&app);
                Ok(())
            }
        };
    });
}

#[derive(Debug, Clone, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct JobAsk {
    pub entry: String,
    pub recording: String,
    pub mic: Option<usize>,
    pub others: usize,
    pub speakers: usize,
    pub cutoff: f32,
    pub preset: String,
}

fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::Validation, message)
}

fn job_id() -> Result<String, AppError> {
    Ok(now()?.replace(':', "-"))
}

pub(super) fn check_tracks(
    recording: &Path,
    mic: Option<usize>,
    others: usize,
) -> Result<(), AppError> {
    let tracks = recordings::tracks(recording).unwrap_or(0);
    if tracks == 0 {
        return Err(refused(
            "Memlet can't find any sound in this recording. Pick another one.",
        ));
    }
    let marked = match mic {
        Some(mic) => tracks > 1 && mic < tracks && mic != others,
        None => tracks == 1,
    };
    if !marked || others >= tracks {
        return Err(refused("Mark which track is your microphone first."));
    }
    Ok(())
}

impl AppState {
    pub fn plan(&self, ask: JobAsk) -> Result<Plan, AppError> {
        if Path::new(&ask.recording).file_name() != Some(ask.recording.as_ref()) {
            return Err(refused("Pick a recording from the list."));
        }
        let recording = self.recordings_folder()?.join(&ask.recording);
        let seen = Seen::of(&recording)?;
        check_tracks(&recording, ask.mic, ask.others)?;
        if !(1..=MOST_SPEAKERS).contains(&ask.speakers) {
            return Err(refused("Enter how many other people speak, from 1 to 20."));
        }
        if !CUTOFFS.contains(&ask.cutoff) {
            return Err(refused(
                "The microphone cut-off must be between -80 and -20.",
            ));
        }
        instructions(&ask.preset, &Instructions::new())?;
        self.with_session(|s| {
            Ok(Plan {
                id: job_id()?,
                campaign: s.path.clone(),
                campaign_id: s.id()?,
                title: s.get_entry(&ask.entry)?.entry.title,
                entry: ask.entry,
                recording,
                seen,
                mic: ask.mic,
                others: ask.others,
                speakers: ask.speakers,
                cutoff: ask.cutoff,
                names: s.names()?,
                preset: ask.preset,
                script: None,
            })
        })
    }

    pub fn notes_plan(&self, version: &str, preset: &str) -> Result<Plan, AppError> {
        instructions(preset, &Instructions::new())?;
        self.with_session(|s| {
            s.get_version(version)?;
            let entry = entry_of(version).unwrap_or_default().to_string();
            Ok(Plan {
                id: job_id()?,
                campaign: s.path.clone(),
                campaign_id: s.id()?,
                title: s.get_entry(&entry)?.entry.title,
                entry,
                recording: Default::default(),
                seen: Seen {
                    size: 0,
                    modified: 0,
                },
                mic: None,
                others: 0,
                speakers: 1,
                cutoff: 0.0,
                names: s.names()?,
                preset: preset.into(),
                script: Some(version.into()),
            })
        })
    }

    pub fn jobs(&self) -> Result<Jobs, AppError> {
        let mut settings = Settings::load(&self.settings_file)?;
        if !settings.ai && !self.ai.is_working() {
            return Ok(Jobs::default());
        }
        let campaign = self.with_session(|s| s.id()).ok();
        Ok(Jobs {
            asked: campaign.as_ref().and_then(|id| settings.asked.remove(id)),
            ..self.ai.jobs(campaign.as_deref())
        })
    }

    pub fn remember(&self, ask: &JobAsk) -> Result<(), AppError> {
        let campaign = self.with_session(|s| s.id())?;
        let asked = Asked {
            speakers: ask.speakers,
            cutoff: ask.cutoff.round() as i16,
            preset: ask.preset.clone(),
        };
        self.rewrite_settings(|settings| {
            settings.asked.insert(campaign, asked);
            Ok(())
        })?;
        Ok(())
    }

    fn models(&self) -> Result<(Instructions, Box<Models>), AppError> {
        let settings = Settings::load(&self.settings_file)?;
        let own = settings.advanced.then_some(settings.instructions);
        let models = Models {
            engine: settings.engine,
            backend: settings.backend,
            model: settings.model,
        };
        Ok((own.unwrap_or_default(), Box::new(models)))
    }

    fn needs(&self, speakers: usize) -> Result<Vec<PartKind>, AppError> {
        let ai = self.with_ai()?;
        let (_, models) = self.models()?;
        Ok(needs(ai, &models, speakers))
    }

    fn nothing_missing(&self, speakers: usize) -> Result<(), AppError> {
        if self.needs(speakers)?.is_empty() {
            return Ok(());
        }
        Err(refused(
            "Some files this job needs aren't on this computer yet. Download them in Settings first.",
        ))
    }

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
pub fn model_list(state: State<AppState>) -> Result<Vec<TextModel>, AppError> {
    state.with_ai()?;
    models()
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

#[tauri::command(async)]
pub fn job_list(state: State<AppState>) -> Result<Jobs, AppError> {
    state.jobs()
}

#[tauri::command(async)]
pub fn job_needs(state: State<AppState>, speakers: usize) -> Result<Vec<PartKind>, AppError> {
    state.needs(speakers)
}

#[tauri::command(async)]
pub fn job_start(state: State<AppState>, ask: JobAsk) -> Result<(), AppError> {
    state.nothing_missing(ask.speakers)?;
    let (own, models) = state.models()?;
    let plan = state.plan(ask.clone())?;
    state.ai.start_job(plan, own, models)?;
    let _ = state.remember(&ask);
    Ok(())
}

#[tauri::command(async)]
pub fn job_continue(state: State<AppState>, id: String) -> Result<(), AppError> {
    state.with_ai()?;
    let (own, models) = state.models()?;
    let campaign = state.with_session(|s| Ok(s.path.clone()))?;
    state.ai.continue_job(&id, &campaign, own, models)
}

#[tauri::command(async)]
pub fn job_discard(state: State<AppState>, id: String) -> Result<(), AppError> {
    state.ai.discard_job(&id)
}

#[tauri::command(async)]
pub fn job_stop(state: State<AppState>) {
    state.ai.stop_job();
    state.ai.wait_for_job(STOPPING);
}

#[tauri::command(async)]
pub fn notes_start(state: State<AppState>, id: String, preset: String) -> Result<(), AppError> {
    state.with_ai()?;
    let (own, models) = state.models()?;
    let plan = state.notes_plan(&id, &preset)?;
    state.ai.start_job(plan, own, models)
}

#[tauri::command(async)]
pub fn track_preview(
    state: State<AppState>,
    recording: String,
    track: usize,
) -> Result<Response, AppError> {
    if Path::new(&recording).file_name() != Some(recording.as_ref()) {
        return Err(refused("Pick a recording from the list."));
    }
    let file = state.recordings_folder()?.join(recording);
    Ok(Response::new(preview(&file, track)?))
}
