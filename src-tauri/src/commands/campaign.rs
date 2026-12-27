use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, EventTarget, Manager, State, Window};
use ts_rs::TS;

use super::windows::popouts_close;
use crate::ai::{Ai, Places, Told};
use crate::campaign::{self, Session};
use crate::error::{AppError, ErrorCode};
use crate::recordings::{self, Recording};
use crate::settings::{
    EditorAppearance, Instructions, NormalPlace, RecentCampaign, Recordings, Settings, Shortcuts,
};

pub const CLOSE_WAIT: Duration = Duration::from_secs(2);

#[derive(Default)]
pub struct CloseGate {
    unheard: Option<Instant>,
    refused: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Answer {
    Waiting,
    Refused,
    Silent,
}

impl CloseGate {
    pub fn press(&mut self, now: Instant) -> bool {
        self.refused = false;
        now.duration_since(*self.unheard.get_or_insert(now)) >= CLOSE_WAIT
    }

    pub fn refuse(&mut self) {
        self.refused = true;
    }

    pub fn answer(&self, now: Instant) -> Answer {
        match self.unheard {
            _ if self.refused => Answer::Refused,
            Some(since) if now.duration_since(since) >= CLOSE_WAIT => Answer::Silent,
            _ => Answer::Waiting,
        }
    }

    pub fn heard(&mut self) {
        self.unheard = None;
    }
}

pub struct AppState {
    pub session: Mutex<Option<Session>>,
    pub settings_file: PathBuf,
    pub ai: Ai,
    closing: Mutex<HashMap<String, CloseGate>>,
    normal: Mutex<NormalPlace>,
    opening: Mutex<()>,
    saving: Mutex<()>,
}

impl AppState {
    pub fn new(settings_file: PathBuf) -> Self {
        let ai = Ai::new(Places::in_folder(&settings_file.with_file_name("ai")));
        AppState::with(settings_file, ai)
    }

    pub fn with(settings_file: PathBuf, ai: Ai) -> Self {
        AppState {
            ai,
            session: Mutex::new(None),
            settings_file,
            closing: Mutex::default(),
            normal: Mutex::default(),
            opening: Mutex::default(),
            saving: Mutex::default(),
        }
    }

    fn session(&self) -> MutexGuard<'_, Option<Session>> {
        self.session.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn closing(&self) -> MutexGuard<'_, HashMap<String, CloseGate>> {
        self.closing.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn normal(&self) -> MutexGuard<'_, NormalPlace> {
        self.normal.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn ask_to_close(&self, label: &str, now: Instant) -> bool {
        let mut gates = self.closing();
        let give_up = gates.entry(label.into()).or_default().press(now);
        if give_up {
            gates.remove(label);
        }
        !give_up
    }

    pub fn close_answer(&self, label: &str, now: Instant) -> Option<Answer> {
        self.closing().get(label).map(|gate| gate.answer(now))
    }

    pub fn close_all<W>(
        &self,
        open: impl Fn() -> Vec<(String, W)>,
        ask: impl Fn(&W) -> bool,
        destroy: impl Fn(&W),
    ) -> Result<(), (W, Answer)> {
        let mut asked = HashSet::new();
        loop {
            let open = open();
            if open.is_empty() {
                return Ok(());
            }
            for (label, window) in open {
                let now = Instant::now();
                if !asked.contains(&label) {
                    if !(self.ask_to_close(&label, now) && ask(&window)) {
                        destroy(&window);
                    }
                    asked.insert(label);
                    continue;
                }
                if let Some(answer @ (Answer::Refused | Answer::Silent)) =
                    self.close_answer(&label, now)
                {
                    return Err((window, answer));
                }
            }
            sleep(Duration::from_millis(20));
        }
    }

    pub fn one_at_a_time<T>(&self, run: impl FnOnce() -> T) -> T {
        let _held = self.opening.lock().unwrap_or_else(|e| e.into_inner());
        run()
    }

    pub fn with_session<T>(
        &self,
        run: impl FnOnce(&mut Session) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut guard = self.session();
        let session = guard.as_mut().ok_or_else(|| {
            AppError::new(
                ErrorCode::Validation,
                "No campaign is open. Open one first.",
            )
        })?;
        run(session)
    }

    pub fn changing<T>(
        &self,
        app: &AppHandle,
        run: impl FnOnce(&mut Session) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let (result, changed, images) =
            self.with_session(|s| Ok((run(s), s.take_changed(), s.take_images_changed())))?;
        if images {
            let _ = app.emit("images-changed", ());
        }
        for (id, revision) in changed {
            super::entries::changed(app, id, revision);
        }
        result
    }

    pub fn has_campaign(&self) -> bool {
        !matches!(self.session.try_lock(), Ok(open) if open.is_none())
    }

    pub fn is_open(&self, path: &Path) -> bool {
        let target = std::fs::canonicalize(path).ok();
        let held = self.session();
        let open = held.as_ref().map(|s| std::fs::canonicalize(&s.path).ok());
        target.is_some() && open == Some(target)
    }

    pub fn open_campaign(&self, path: &Path) -> Result<CampaignInfo, AppError> {
        if self.is_open(path)
            && let Some(session) = self.session().as_mut()
        {
            session.reopen()?;
            return self.describe(session);
        }
        let session = campaign::open(path)?;
        self.start(session)
    }

    pub fn create_campaign(&self, parent: &Path, name: &str) -> Result<CampaignInfo, AppError> {
        let session = campaign::create(parent, name)?;
        self.start(session)
    }

    pub fn recordings_folder(&self) -> Result<PathBuf, AppError> {
        let settings = Settings::load(&self.settings_file)?;
        let id = self.with_session(|s| s.id())?;
        let folder = settings.recordings.get(&id).ok_or_else(|| {
            AppError::new(
                ErrorCode::Validation,
                "This campaign has no recordings folder yet. Choose one in Settings first.",
            )
        })?;
        if !folder.is_dir() {
            return Err(AppError::new(
                ErrorCode::Io,
                "The recordings folder can't be found. Check that its drive is connected, or choose the folder again.",
            ));
        }
        Ok(folder.clone())
    }

    pub fn reconcile(&self) -> Option<(Vec<EntryChanged>, ReconcileFinished)> {
        let mut guard = self.session();
        let session = guard.as_mut()?;
        let unfinished = session.finish_renames().err();
        let (changed, error) = match session.reconcile() {
            Ok(changed) => (changed, unfinished),
            Err(e) => (Vec::new(), Some(e)),
        };
        let finished = ReconcileFinished {
            changed: changed.len(),
            missing: session.missing.clone(),
            unlisted: session.unlisted.clone(),
            error,
        };
        let changed = changed
            .into_iter()
            .map(|(id, revision)| EntryChanged { id, revision })
            .collect();
        Some((changed, finished))
    }

    fn start(&self, mut session: Session) -> Result<CampaignInfo, AppError> {
        let info = self.describe(&mut session)?;
        *self.session() = Some(session);
        self.ai.tell(Told::Jobs);
        Ok(info)
    }

    pub fn rewrite_settings<T>(
        &self,
        change: impl FnOnce(&mut Settings) -> Result<T, AppError>,
    ) -> Result<(Settings, T), AppError> {
        let _held = self.saving.lock().unwrap_or_else(|e| e.into_inner());
        let mut settings = Settings::load(&self.settings_file)?;
        let told = change(&mut settings)?;
        settings.save(&self.settings_file)?;
        Ok((settings, told))
    }

    pub fn change_settings(&self, patch: SettingsPatch) -> Result<Settings, AppError> {
        let (settings, before) = self.rewrite_settings(|settings| {
            let before = settings.ai;
            settings.apply(patch)?;
            Ok(before)
        })?;
        if !settings.ai {
            self.ai.stop_everything();
        }
        if settings.ai != before {
            self.ai.tell(Told::Jobs);
        }
        Ok(settings)
    }

    fn describe(&self, session: &mut Session) -> Result<CampaignInfo, AppError> {
        let (id, name): (String, String) =
            session
                .db
                .query_row("SELECT id, name FROM campaigns", [], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
        let recents_error = self
            .rewrite_settings(|settings| {
                settings.add_recent(&session.path, &name);
                Ok(())
            })
            .err();
        Ok(CampaignInfo {
            id,
            path: session.path.clone(),
            name,
            recents_error,
            upgraded: session.upgraded.take(),
        })
    }
}

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct CampaignInfo {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    pub recents_error: Option<AppError>,
    pub upgraded: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../src/api/bindings/", optional_fields)]
pub struct SettingsPatch {
    pub default_folder: Option<PathBuf>,
    pub reflections: Option<bool>,
    pub zoom: Option<u16>,
    pub collapsed_groups: Option<Vec<String>>,
    pub editor: Option<EditorAppearance>,
    pub shortcuts: Option<Shortcuts>,
    pub theme: Option<String>,
    pub ai: Option<bool>,
    pub recordings: Option<Recordings>,
    pub engine: Option<String>,
    pub backend: Option<String>,
    pub advanced: Option<bool>,
    pub instructions: Option<Instructions>,
    pub people: Option<Vec<String>>,
    pub timeline: Option<bool>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntryChanged {
    pub id: String,
    #[ts(type = "number")]
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct ReconcileFinished {
    pub changed: usize,
    pub missing: Vec<String>,
    pub unlisted: Vec<String>,
    pub error: Option<AppError>,
}

#[tauri::command(async)]
pub fn campaign_check(path: PathBuf) -> Result<(), AppError> {
    campaign::check(&path).map(|_| ())
}

#[tauri::command(async)]
pub fn campaign_open(
    app: AppHandle,
    state: State<AppState>,
    path: PathBuf,
) -> Result<CampaignInfo, AppError> {
    if !state.is_open(&path) {
        popouts_close(app, state.clone())?;
    }
    state.open_campaign(&path)
}

#[tauri::command(async)]
pub fn campaign_create(
    app: AppHandle,
    state: State<AppState>,
    parent: PathBuf,
    name: String,
) -> Result<CampaignInfo, AppError> {
    popouts_close(app, state.clone())?;
    state.create_campaign(&parent, &name)
}

#[tauri::command(async)]
pub fn campaign_close(state: State<AppState>) {
    *state.session() = None;
    state.ai.tell(Told::Jobs);
}

#[tauri::command]
pub fn campaign_recent(state: State<AppState>) -> Result<Vec<RecentCampaign>, AppError> {
    Settings::recents(&state.settings_file)
}

#[tauri::command(async)]
pub fn campaign_reveal_folder(state: State<AppState>) -> Result<(), AppError> {
    reveal(state.with_session(|s| Ok(s.path.clone()))?, "campaign")
}

#[tauri::command(async)]
pub fn recordings_reveal_folder(state: State<AppState>) -> Result<(), AppError> {
    reveal(state.recordings_folder()?, "recordings")
}

#[tauri::command(async)]
pub fn recording_list(state: State<AppState>) -> Result<Vec<Recording>, AppError> {
    recordings::list(&state.recordings_folder()?)
}

pub fn reveal(path: PathBuf, name: &str) -> Result<(), AppError> {
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|e| AppError {
        detail: Some(e.to_string()),
        ..AppError::new(
            ErrorCode::Io,
            &format!("The {name} folder couldn't be shown. Check that its drive is connected, then try again."),
        )
    })
}

#[tauri::command]
pub fn settings_get(state: State<AppState>) -> Result<Settings, AppError> {
    Settings::load(&state.settings_file)
}

#[tauri::command]
pub fn settings_set(
    window: Window,
    state: State<AppState>,
    patch: SettingsPatch,
) -> Result<Settings, AppError> {
    let settings = state.change_settings(patch)?;
    let _ = window.emit_filter(
        "settings-changed",
        &settings,
        |target| !matches!(target, EventTarget::WebviewWindow { label } if label == window.label()),
    );
    Ok(settings)
}

pub fn reconcile_on_focus(window: &Window) {
    let window = window.clone();
    std::thread::spawn(move || reconcile_and_tell(&window));
}

pub fn reconcile_and_tell(window: &(impl Manager<tauri::Wry> + Emitter<tauri::Wry>)) {
    let Some(state) = window.try_state::<AppState>() else {
        return;
    };
    let Some((changed, finished)) = state.reconcile() else {
        return;
    };
    for entry in changed {
        let _ = window.emit("entry-changed", entry);
    }
    let _ = window.emit("reconcile-finished", finished);
}
