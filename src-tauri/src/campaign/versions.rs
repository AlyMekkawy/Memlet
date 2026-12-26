use std::fs;
use std::io::ErrorKind;

use serde::Serialize;
use ts_rs::TS;

use super::reconcile::Stamp;
use super::save::EntrySaved;
use super::timing::timing_file;
use super::{Session, now};
use crate::error::{AppError, ErrorCode};
use crate::files::{failed, read_text};
use crate::store;
use crate::store::index::{reindex, set_notes};

const JOB: &str = "-job_";
pub(super) const DELETED: &str = ".deleted-";
const ID_LENGTH: usize = 36;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum VersionKind {
    Transcript,
    Notes,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Version {
    pub id: String,
    pub kind: VersionKind,
    pub made: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct VersionText {
    pub text: String,
    #[ts(type = "number")]
    pub revision: u64,
}

fn parts(id: &str) -> Option<(&str, &str, VersionKind)> {
    let (rest, kind) = match id.strip_suffix(".transcript") {
        Some(rest) => (rest, VersionKind::Transcript),
        None => (id.strip_suffix(".notes")?, VersionKind::Notes),
    };
    let (entry, job) = rest.split_once(JOB)?;
    let safe = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '.';
    (entry.len() == ID_LENGTH
        && uuid::Uuid::parse_str(entry).is_ok()
        && !job.is_empty()
        && job.chars().all(safe))
    .then_some((entry, job, kind))
}

pub fn version_file(entry: &str, job: &str, kind: VersionKind) -> String {
    let kind = match kind {
        VersionKind::Transcript => "transcript",
        VersionKind::Notes => "notes",
    };
    format!("{entry}{JOB}{job}.{kind}.md")
}

pub fn entry_of(id: &str) -> Option<&str> {
    parts(id).map(|(entry, ..)| entry)
}

pub(super) fn is_version(id: &str) -> bool {
    parts(id).is_some()
}

pub(super) fn notes_of(id: &str) -> Option<&str> {
    parts(id)
        .filter(|(.., kind)| *kind == VersionKind::Notes)
        .map(|(entry, ..)| entry)
}

pub(super) fn kind_of(id: &str) -> Option<VersionKind> {
    parts(id).map(|(.., kind)| kind)
}

pub(super) fn gone() -> AppError {
    AppError::new(
        ErrorCode::NotFound,
        "This text isn't in the campaign's entries folder any more.",
    )
}

fn known(id: &str) -> Result<(), AppError> {
    parts(id).map(|_| ()).ok_or_else(gone)
}

fn time_of(job: &str) -> String {
    match job.split_once('T') {
        Some((day, time)) => format!("{day}T{}", time.replace('-', ":")),
        None => job.into(),
    }
}

impl Session {
    pub(super) fn index_notes(&mut self, entries: &[String]) -> Result<(), AppError> {
        let read = |id: &str| read_text(&self.entry_file(id)).ok();
        let tx = self.db.unchecked_transaction()?;
        for entry in entries {
            let notes = self.files.notes.get(entry).and_then(|(id, _)| read(id));
            set_notes(&tx, entry, notes.as_deref())?;
            if let (Ok(_), Some(text)) = (store::entries::get(&tx, entry), read(entry)) {
                reindex(&tx, entry, &text)?;
            }
        }
        Ok(tx.commit()?)
    }

    pub fn list_versions(&self, entry: &str) -> Result<Vec<Version>, AppError> {
        let folder = fs::read_dir(self.path.join("entries"))
            .map_err(|e| AppError::file(e, "The campaign's entries folder"))?;
        let mut found = Vec::new();
        for item in folder {
            let item = item?;
            let name = item.file_name().to_string_lossy().into_owned();
            if let Some(id) = name.strip_suffix(".md")
                && let Some((owner, job, kind)) = parts(id)
                && owner == entry
                && !item.metadata()?.is_dir()
            {
                found.push(Version {
                    id: id.into(),
                    kind,
                    made: time_of(job),
                });
            }
        }
        found.sort_by(|a, b| b.made.cmp(&a.made).then_with(|| a.id.cmp(&b.id)));
        Ok(found)
    }

    pub fn get_version(&mut self, id: &str) -> Result<VersionText, AppError> {
        known(id)?;
        let (stamp, text) = self.read_entry(id)?;
        if self.files.has_read(id) && self.files.edited_outside(id, &stamp) {
            let revision = self.files.bump(id, true);
            self.changed.push((id.to_string(), revision));
        }
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(VersionText {
            text,
            revision: self.files.revision(id),
        })
    }

    pub fn delete_version(&mut self, id: &str) -> Result<(), AppError> {
        known(id)?;
        let file = self.entry_file(id);
        let kept = self.entry_file(&format!("{id}{DELETED}{}", now()?.replace(':', "-")));
        fs::rename(&file, &kept).map_err(|e| match e.kind() {
            ErrorKind::NotFound => gone(),
            _ => failed(&file)(e),
        })?;
        let _ = fs::rename(timing_file(&file), timing_file(&kept));
        Ok(())
    }

    pub fn save_version(
        &mut self,
        id: &str,
        text: &str,
        base_revision: u64,
    ) -> Result<EntrySaved, AppError> {
        known(id)?;
        self.write_entry(id, text, base_revision, &now()?)?;
        if let Some(entry) = notes_of(id) {
            let entry = entry.to_string();
            let modified = Stamp::of(&self.entry_file(id))?.modified;
            let newest = self.files.notes.entry(entry.clone()).or_default();
            if newest.0.as_str() <= id {
                *newest = (id.into(), Some(modified));
                self.index_notes(&[entry])?;
            }
        }
        let Some(conflict_copy) = self.files.unfinished.remove(id) else {
            return Ok(EntrySaved {
                revision: self.files.revision(id),
                changed: false,
                conflict_copy: None,
            });
        };
        Ok(EntrySaved {
            revision: self.files.bump(id, true),
            changed: true,
            conflict_copy,
        })
    }
}
