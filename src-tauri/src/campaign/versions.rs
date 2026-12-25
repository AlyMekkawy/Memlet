use std::fs;

use serde::Serialize;
use ts_rs::TS;

use super::save::EntrySaved;
use super::{Session, now};
use crate::error::{AppError, ErrorCode};

const JOB: &str = "-job_";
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

pub(super) fn is_version(id: &str) -> bool {
    parts(id).is_some()
}

fn known(id: &str) -> Result<(), AppError> {
    parts(id).map(|_| ()).ok_or_else(|| {
        AppError::new(
            ErrorCode::NotFound,
            "This text isn't in the campaign's entries folder any more.",
        )
    })
}

fn time_of(job: &str) -> String {
    match job.split_once('T') {
        Some((day, time)) => format!("{day}T{}", time.replace('-', ":")),
        None => job.into(),
    }
}

impl Session {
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

    pub fn save_version(
        &mut self,
        id: &str,
        text: &str,
        base_revision: u64,
    ) -> Result<EntrySaved, AppError> {
        known(id)?;
        self.write_entry(id, text, base_revision, &now()?)?;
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
