use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

use crate::ai::engine::{BACKENDS, ENGINES};
use crate::ai::notes::PRESETS;
use crate::commands::campaign::SettingsPatch;
use crate::error::{AppError, ErrorCode};
use crate::files::{failed, write_atomic};

pub type Shortcuts = BTreeMap<String, Option<String>>;
pub type Recordings = BTreeMap<String, PathBuf>;
pub type Instructions = BTreeMap<String, String>;

const MAX_RECENT: usize = 12;
const MOST_INSTRUCTIONS: usize = 4000;
const MOST_PEOPLE: usize = 40;
const LONGEST_NAME: usize = 200;

const SHORTCUT_PAGES: [&str; 9] = [
    "Home", "Journal", "Entities", "Sessions", "Settings", "Map", "Search", "Import", "Recovery",
];

const MIN_WIDTH: u32 = 400;
const MIN_HEIGHT: u32 = 300;
const REACHABLE: i64 = 80;
const EDGE: i64 = 16;

const ZOOMS: [u16; 5] = [90, 100, 110, 125, 150];

const THEMES: [&str; 4] = ["book", "inkblot", "stub", "threads"];

const EDITOR_FONTS: [&str; 4] = ["alegreya", "atkinson", "georgia", "consolas"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Settings {
    pub recent: Vec<Recent>,
    pub default_folder: Option<PathBuf>,
    pub reflections: bool,
    pub zoom: u16,
    pub collapsed_groups: Vec<String>,
    pub editor: EditorAppearance,
    pub shortcuts: Shortcuts,
    pub theme: String,
    pub ai: bool,
    pub recordings: Recordings,
    pub engine: String,
    pub backend: String,
    pub advanced: bool,
    pub instructions: Instructions,
    pub people: Vec<String>,
    pub timeline: bool,
    pub model: String,
    #[ts(skip)]
    pub asked: BTreeMap<String, Asked>,
    #[ts(skip)]
    pub window: Option<WindowPlace>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            recent: Vec::new(),
            default_folder: None,
            reflections: true,
            zoom: 100,
            collapsed_groups: Vec::new(),
            editor: EditorAppearance::default(),
            shortcuts: Shortcuts::new(),
            theme: THEMES[0].into(),
            ai: false,
            recordings: Recordings::new(),
            engine: ENGINES[0].into(),
            backend: BACKENDS[0].into(),
            advanced: false,
            instructions: Instructions::new(),
            people: Vec::new(),
            timeline: true,
            model: String::new(),
            asked: BTreeMap::new(),
            window: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Asked {
    pub speakers: usize,
    pub cutoff: i16,
    pub preset: String,
}

fn parse(bytes: &[u8]) -> serde_json::Result<Settings> {
    let mut saved: Value = serde_json::from_slice(bytes)?;
    if let Some(all) = saved.as_object_mut()
        && all
            .get("theme")
            .is_some_and(|t| !THEMES.iter().any(|k| t == k))
    {
        all.remove("theme");
    }
    serde_json::from_value(saved)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowPlace {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

impl WindowPlace {
    fn moved_to(self, (x, y, width, height): (i32, i32, u32, u32)) -> WindowPlace {
        let middle = |at: i32, size: u32| i64::from(at) + i64::from(size / 2);
        let within = |point: i64, at: i32, size: u32| {
            (i64::from(at)..i64::from(at) + i64::from(size)).contains(&point)
        };
        if within(middle(self.x, self.width), x, width)
            && within(middle(self.y, self.height), y, height)
        {
            return self;
        }
        let (wide, high) = (self.width.min(width), self.height.min(height));
        WindowPlace {
            x: x + ((width - wide) / 2) as i32,
            y: y + ((height - high) / 2) as i32,
            width: wide,
            height: high,
            ..self
        }
    }

    pub fn is_on(&self, screens: &[(i32, i32, u32, u32)]) -> bool {
        let (left, top) = (i64::from(self.x), i64::from(self.y));
        let right = left + i64::from(self.width);
        self.width >= MIN_WIDTH
            && self.height >= MIN_HEIGHT
            && screens.iter().any(|&(x, y, width, height)| {
                let (x, y) = (i64::from(x), i64::from(y));
                right.min(x + i64::from(width)) - left.max(x) >= REACHABLE
                    && top >= y - EDGE
                    && top <= y + i64::from(height) - REACHABLE
            })
    }
}

#[derive(Debug, Default)]
pub struct NormalPlace {
    now: Option<WindowPlace>,
    before: Option<WindowPlace>,
}

impl NormalPlace {
    pub fn saw(&mut self, place: WindowPlace) {
        if !place.maximized {
            if self.now != Some(place) {
                self.before = self.now.replace(place);
            }
        } else if self
            .now
            .is_some_and(|now| (now.width, now.height) == (place.width, place.height))
        {
            self.now = self.before;
        }
    }

    pub fn to_keep(&self, place: WindowPlace, screen: Option<(i32, i32, u32, u32)>) -> WindowPlace {
        if !place.maximized {
            return place;
        }
        let normal = self.now.unwrap_or(place);
        WindowPlace {
            maximized: true,
            ..screen.map_or(normal, |screen| normal.moved_to(screen))
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EditorAppearance {
    pub text: Option<String>,
    pub background: Option<String>,
    pub accent: Option<String>,
    pub font: Option<String>,
    pub size: Option<u8>,
}

impl EditorAppearance {
    fn is_valid(&self) -> bool {
        let colour = |c: &Option<String>| {
            c.as_ref().is_none_or(|c| {
                c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
            })
        };
        colour(&self.text)
            && colour(&self.background)
            && colour(&self.accent)
            && self
                .font
                .as_deref()
                .is_none_or(|f| EDITOR_FONTS.contains(&f))
            && self.size.is_none_or(|s| (12..=28).contains(&s))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Recent {
    pub path: PathBuf,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct RecentCampaign {
    pub path: PathBuf,
    pub name: String,
    pub missing: bool,
}

fn is_shortcut(keys: &str) -> bool {
    let (held, key) = keys.rsplit_once('+').unwrap_or(("", keys));
    let function = key
        .strip_prefix('F')
        .and_then(|n| n.parse::<u8>().ok())
        .is_some_and(|n| (1..=12).contains(&n));
    match held {
        "" | "Shift" => function,
        "Ctrl" | "Alt" | "Ctrl+Shift" | "Alt+Shift" => function || key.chars().count() == 1,
        _ => false,
    }
}

fn damaged(file: &Path) -> PathBuf {
    file.with_extension("json.damaged")
}

fn set_aside(kept: &Path) -> AppError {
    AppError::new(
        ErrorCode::Io,
        &format!(
            "Memlet's settings were damaged, so the default ones are used now. Your campaigns are not affected. Use Open Campaign to find them again. The damaged file is kept as {}.",
            kept.display()
        ),
    )
}

impl Settings {
    pub fn load(file: &Path) -> Result<Settings, AppError> {
        let bytes = match fs::read(file) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Settings::default()),
            result => result.map_err(failed(file))?,
        };
        match parse(&bytes) {
            Ok(settings) => Ok(settings),
            Err(_) => {
                let kept = damaged(file);
                fs::rename(file, &kept).map_err(failed(file))?;
                Err(set_aside(&kept))
            }
        }
    }

    pub fn apply(&mut self, patch: SettingsPatch) -> Result<(), AppError> {
        if patch.editor.as_ref().is_some_and(|e| !e.is_valid()) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That editor appearance can't be used.",
            ));
        }
        if patch.shortcuts.iter().flatten().any(|(page, keys)| {
            !SHORTCUT_PAGES.contains(&page.as_str())
                || keys.as_deref().is_some_and(|keys| !is_shortcut(keys))
        }) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That shortcut can't be used.",
            ));
        }
        if patch.zoom.is_some_and(|zoom| !ZOOMS.contains(&zoom)) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That interface size can't be used.",
            ));
        }
        if patch
            .theme
            .as_ref()
            .is_some_and(|theme| !THEMES.contains(&theme.as_str()))
        {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That theme can't be used.",
            ));
        }
        let unknown = |chosen: &Option<String>, known: &[&str]| {
            chosen
                .as_ref()
                .is_some_and(|c| !known.contains(&c.as_str()))
        };
        if unknown(&patch.engine, &ENGINES) || unknown(&patch.backend, &BACKENDS) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That speech engine or graphics backend can't be used.",
            ));
        }
        if patch.instructions.iter().flatten().any(|(preset, text)| {
            text.chars().count() > MOST_INSTRUCTIONS || !PRESETS.iter().any(|(id, ..)| id == preset)
        }) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "These instructions can't be used. Keep them under 4,000 characters.",
            ));
        }
        if patch
            .people
            .iter()
            .flatten()
            .any(|name| name.chars().count() > LONGEST_NAME)
        {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That name is too long. Keep it under 200 characters.",
            ));
        }
        if patch
            .model
            .as_ref()
            .is_some_and(|name| name.chars().count() > LONGEST_NAME)
        {
            return Err(AppError::new(
                ErrorCode::Validation,
                "That text model can't be used.",
            ));
        }
        if patch.default_folder.is_some() {
            self.default_folder = patch.default_folder;
        }
        if let Some(reflections) = patch.reflections {
            self.reflections = reflections;
        }
        if let Some(zoom) = patch.zoom {
            self.zoom = zoom;
        }
        if let Some(groups) = patch.collapsed_groups {
            self.collapsed_groups = groups;
        }
        if let Some(editor) = patch.editor {
            self.editor = editor;
        }
        if let Some(shortcuts) = patch.shortcuts {
            self.shortcuts = shortcuts;
        }
        if let Some(theme) = patch.theme {
            self.theme = theme;
        }
        if let Some(ai) = patch.ai {
            self.ai = ai;
        }
        if let Some(engine) = patch.engine {
            self.engine = engine;
        }
        if let Some(backend) = patch.backend {
            self.backend = backend;
        }
        if let Some(timeline) = patch.timeline {
            self.timeline = timeline;
        }
        if let Some(model) = patch.model {
            self.model = model;
        }
        if let Some(advanced) = patch.advanced {
            self.advanced = advanced;
        }
        for (preset, text) in patch.instructions.into_iter().flatten() {
            let default = PRESETS
                .iter()
                .any(|(id, _, own)| *id == preset && *own == text);
            if default || text.trim().is_empty() {
                self.instructions.remove(&preset);
            } else {
                self.instructions.insert(preset, text);
            }
        }
        if let Some(mut people) = patch.people {
            self.people.retain(|name| !people.contains(name));
            people.append(&mut self.people);
            people.truncate(MOST_PEOPLE);
            self.people = people;
        }
        if let Some(recordings) = patch.recordings {
            self.recordings.extend(recordings);
        }
        Ok(())
    }

    pub fn save(&self, file: &Path) -> Result<(), AppError> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)
                .map_err(|e| AppError::file(e, "The folder for Memlet's settings"))?;
        }
        let text = serde_json::to_string_pretty(self).map_err(|e| AppError {
            detail: Some(e.to_string()),
            ..AppError::new(ErrorCode::Io, "Settings could not be saved.")
        })?;
        write_atomic(file, &text)
    }

    pub fn add_recent(&mut self, path: &Path, name: &str) {
        self.recent.retain(|r| r.path != path);
        self.recent.insert(
            0,
            Recent {
                path: path.to_path_buf(),
                name: name.to_string(),
            },
        );
        self.recent.truncate(MAX_RECENT);
    }

    pub fn recents(file: &Path) -> Result<Vec<RecentCampaign>, AppError> {
        let settings = Settings::load(file)?;
        if !file.exists() && damaged(file).exists() {
            return Err(set_aside(&damaged(file)));
        }
        Ok(settings
            .recent
            .iter()
            .map(|r| RecentCampaign {
                path: r.path.clone(),
                name: r.name.clone(),
                missing: !r.path.join("campaign.sqlite").is_file(),
            })
            .collect())
    }
}
