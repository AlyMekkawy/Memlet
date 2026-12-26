use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Session;
use super::images::{Refused, each_file, read_image};
use super::versions::{VersionKind, gone, kind_of};
use crate::error::{AppError, ErrorCode};
use crate::files::{failed, write_atomic};
use crate::store::assets;

const FOLDER: &str = "avatars";
const DRAWN: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Span {
    pub start: f64,
    pub end: f64,
    pub mic: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Track {
    pub track: usize,
    pub gain: f32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Timing {
    pub recording: Option<String>,
    #[ts(skip)]
    pub size: u64,
    pub seconds: f64,
    #[ts(skip)]
    pub mic: Option<Track>,
    #[ts(skip)]
    pub others: Option<Track>,
    pub lines: Vec<Span>,
    pub faces: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct AddedAvatars {
    pub added: Vec<String>,
    pub refused: Vec<Refused>,
}

fn drawn(face: &str) -> bool {
    (1..=DRAWN).any(|n| n.to_string() == face)
}

pub fn timing_file(transcript: &Path) -> PathBuf {
    transcript.with_extension("json")
}

pub fn write_timing(transcript: &Path, timing: &Timing) -> Result<(), AppError> {
    let text = serde_json::to_string(timing).map_err(|e| AppError {
        detail: Some(e.to_string()),
        ..AppError::new(
            ErrorCode::Io,
            "The times of this transcript couldn't be saved.",
        )
    })?;
    write_atomic(&timing_file(transcript), text)
}

impl Session {
    fn transcript(&self, id: &str) -> Result<PathBuf, AppError> {
        match kind_of(id) {
            Some(VersionKind::Transcript) => Ok(self.entry_file(id)),
            _ => Err(gone()),
        }
    }

    pub fn timing(&self, id: &str) -> Result<Timing, AppError> {
        let file = timing_file(&self.transcript(id)?);
        match std::fs::read(&file) {
            Ok(bytes) => {
                let mut timing: Timing = serde_json::from_slice(&bytes).unwrap_or_default();
                let own = self.list_avatars()?;
                timing
                    .faces
                    .retain(|_, face| drawn(face) || own.contains(face));
                Ok(timing)
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Timing::default()),
            Err(e) => Err(failed(&file)(e)),
        }
    }

    pub fn set_faces(&mut self, id: &str, faces: BTreeMap<String, String>) -> Result<(), AppError> {
        let transcript = self.transcript(id)?;
        if !transcript.is_file() {
            return Err(gone());
        }
        let own = self.list_avatars()?;
        if !faces.values().all(|face| drawn(face) || own.contains(face)) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This avatar isn't in the campaign any more. Pick another.",
            ));
        }
        let timing = Timing {
            faces,
            ..self.timing(id)?
        };
        write_timing(&transcript, &timing)?;
        self.images_changed = true;
        Ok(())
    }

    pub fn connect(&mut self, id: &str, found: Timing) -> Result<(), AppError> {
        let transcript = self.transcript(id)?;
        if !transcript.is_file() {
            return Err(gone());
        }
        let now = self.timing(id)?;
        if !now.lines.is_empty() {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This transcript already knows its recording.",
            ));
        }
        let timing = Timing {
            faces: now.faces,
            ..found
        };
        write_timing(&transcript, &timing)?;
        self.images_changed = true;
        Ok(())
    }

    pub fn list_avatars(&self) -> Result<Vec<String>, AppError> {
        assets::avatars(&self.db, false)
    }

    pub fn remove_avatar(&mut self, id: &str) -> Result<(), AppError> {
        if !self.list_avatars()?.iter().any(|own| own == id) {
            return Err(AppError::new(
                ErrorCode::NotFound,
                "This avatar was already removed.",
            ));
        }
        assets::set_removed(&self.db, id, true)?;
        self.images_changed = true;
        Ok(())
    }

    pub fn add_avatars(&mut self, paths: &[PathBuf]) -> Result<AddedAvatars, AppError> {
        let (added, refused) = each_file(paths, |path| self.add_avatar(path));
        Ok(AddedAvatars { added, refused })
    }

    fn add_avatar(&mut self, path: &Path) -> Result<String, AppError> {
        let image = read_image(path)?;
        let own = self.list_avatars()?;
        let same = self.identical(&image)?;
        if let Some(known) = same.iter().find(|id| own.contains(id)).cloned() {
            return Ok(known);
        }
        let removed = assets::avatars(&self.db, true)?;
        if let Some(known) = same.into_iter().find(|id| removed.contains(id)) {
            assets::set_removed(&self.db, &known, false)?;
            self.images_changed = true;
            return Ok(known);
        }
        let folder = self.path.join("assets").join(FOLDER);
        std::fs::create_dir_all(&folder).map_err(failed(&folder))?;
        let mut made = String::new();
        self.keep_image(None, &image, FOLDER, |_, id| {
            made = id.into();
            Ok(())
        })?;
        Ok(made)
    }
}
