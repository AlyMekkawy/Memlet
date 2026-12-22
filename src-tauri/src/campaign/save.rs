use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::reconcile::{Stamp, hash};
use super::{Session, now};
use crate::error::{AppError, ErrorCode};
use crate::files::{read_text, write_atomic};
use crate::store::entries::{self, EntrySummary, EntryType, Reflection};
use crate::store::index::reindex;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntryFull {
    pub entry: EntrySummary,
    pub reflection: Reflection,
    pub text: String,
    #[ts(type = "number")]
    pub revision: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../src/api/bindings/", optional_fields)]
pub struct EntryPatch {
    pub title: Option<String>,
    pub text: Option<String>,
    pub status: Option<String>,
    pub session: Option<SessionPatch>,
    pub reflection: Option<Reflection>,
}

#[derive(Debug, Clone, PartialEq, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct SessionPatch {
    pub number: Option<f64>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntrySaved {
    #[ts(type = "number")]
    pub revision: u64,
    pub conflict_copy: Option<String>,
}

impl Session {
    fn entry_file(&self, id: &str) -> PathBuf {
        self.path.join("entries").join(format!("{id}.md"))
    }

    pub fn list_entries(&self) -> Result<Vec<EntrySummary>, AppError> {
        entries::list(&self.db)
    }

    pub fn get_entry(&mut self, id: &str) -> Result<EntryFull, AppError> {
        let entry = entries::get(&self.db, id)?;
        let (stamp, text) = self.read_entry(id)?;
        if self.files.edited_outside(id, &stamp) {
            reindex(&self.db, id, &text)?;
            self.files.bump(id, true);
        }
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(EntryFull {
            entry,
            reflection: entries::reflection(&self.db, id)?,
            text,
            revision: self.files.revision(id),
        })
    }

    fn read_entry(&self, id: &str) -> Result<(Stamp, String), AppError> {
        let file = self.entry_file(id);
        let mut stamp = Stamp::of(&file).map_err(|e| match e.kind() {
            ErrorKind::NotFound => AppError::new(
                ErrorCode::NotFound,
                "This entry's text file is missing from the campaign's entries folder. Put it back, then try again.",
            ),
            _ => e.into(),
        })?;
        let text = read_text(&file)?;
        stamp.hash = Some(hash(text.as_bytes()));
        Ok((stamp, text))
    }

    pub fn create_entry(
        &mut self,
        entry_type: EntryType,
        title: &str,
    ) -> Result<EntryFull, AppError> {
        let title = entries::valid_title(title)?;
        let id = uuid::Uuid::new_v4().to_string();
        let now = now()?;
        let file = self.entry_file(&id);
        write_atomic(&file, "")?;
        let added = (|| {
            let tx = self.db.transaction()?;
            entries::insert(&tx, &id, entry_type, title, &now)?;
            reindex(&tx, &id, "")?;
            Ok::<_, AppError>(tx.commit()?)
        })();
        if let Err(e) = added {
            let _ = fs::remove_file(&file);
            return Err(e);
        }
        self.get_entry(&id)
    }

    pub fn convert_entry(&mut self, id: &str, entry_type: EntryType) -> Result<u64, AppError> {
        entries::get(&self.db, id)?;
        let (_, text) = self.read_entry(id)?;
        let now = now()?;
        let tx = self.db.transaction()?;
        entries::set_type(&tx, id, entry_type, &now)?;
        reindex(&tx, id, &text)?;
        tx.commit()?;
        Ok(self.files.bump(id, false))
    }

    pub fn set_deleted(&mut self, id: &str, deleted: bool) -> Result<u64, AppError> {
        entries::get(&self.db, id)?;
        let tx = self.db.transaction()?;
        entries::set_deleted(&tx, id, deleted)?;
        tx.commit()?;
        Ok(self.files.bump(id, false))
    }

    pub fn save_entry(
        &mut self,
        id: &str,
        patch: EntryPatch,
        base_revision: u64,
    ) -> Result<EntrySaved, AppError> {
        let old = entries::get(&self.db, id)?;
        let title = patch
            .title
            .as_deref()
            .map(entries::valid_title)
            .transpose()?
            .filter(|title| *title != old.title);
        let status = patch.status.filter(|s| Some(s) != old.status.as_ref());
        if let Some(status) = &status {
            entries::valid_status(status)?;
        }
        let details = match patch.session {
            Some(SessionPatch { number, date }) => {
                let number = number.map(entries::valid_number).transpose()?;
                date.as_deref().map(entries::valid_date).transpose()?;
                Some((number, date))
                    .filter(|(n, d)| (n, d) != (&old.session_number, &old.session_date))
            }
            None => None,
        };
        let stored = entries::reflection(&self.db, id)?;
        let reflection = patch.reflection.filter(|r| *r != stored);
        if reflection.as_ref().is_some_and(|r| r.mood > Some(5)) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "Pick a mood from 1 to 5.",
            ));
        }

        let now = now()?;
        let mut conflict_copy = None;
        let text_changed = match &patch.text {
            Some(text) => self.write_entry(id, text, base_revision, &now, &mut conflict_copy)?,
            None => false,
        };
        let edited = text_changed || title.is_some() || status.is_some() || details.is_some();
        if !edited && reflection.is_none() {
            return Ok(EntrySaved {
                revision: self.files.revision(id),
                conflict_copy,
            });
        }

        let text = match patch.text {
            Some(text) => text,
            None => self.read_entry(id)?.1,
        };
        let tx = self.db.transaction()?;
        if edited {
            entries::touch(&tx, id, &now)?;
        }
        if let Some(title) = title {
            entries::set_title(&tx, id, title)?;
        }
        if let Some(status) = &status {
            entries::set_status(&tx, id, status)?;
        }
        if let Some((number, date)) = &details {
            entries::set_session(&tx, id, *number, date.as_deref())?;
        }
        if let Some(reflection) = &reflection {
            entries::set_reflection(&tx, id, reflection, &now)?;
        }
        reindex(&tx, id, &text)?;
        tx.commit()?;

        if text_changed {
            let mut stamp = Stamp::of(&self.entry_file(id))?;
            stamp.hash = Some(hash(text.as_bytes()));
            self.files.stamps.insert(id.to_string(), stamp);
        }
        Ok(EntrySaved {
            revision: self.files.bump(id, text_changed),
            conflict_copy,
        })
    }

    fn write_entry(
        &self,
        id: &str,
        text: &str,
        base_revision: u64,
        now: &str,
        conflict_copy: &mut Option<String>,
    ) -> Result<bool, AppError> {
        let file = self.entry_file(id);
        let on_disk = match fs::read(&file) {
            Ok(bytes) => Some(hash(&bytes)),
            Err(e) if e.kind() == ErrorKind::NotFound => None,
            Err(e) => return Err(e.into()),
        };
        let known = self.files.stamps.get(id).and_then(|stamp| stamp.hash);
        if on_disk == Some(hash(text.as_bytes())) {
            return Ok(on_disk != known);
        }
        if on_disk.is_some() && (on_disk != known || base_revision < self.files.text_revision(id)) {
            let name = format!("{id}.conflict-{}.md", now.replace(':', "-"));
            fs::copy(&file, file.with_file_name(&name))?;
            *conflict_copy = Some(name);
        }
        write_atomic(&file, text)?;
        Ok(true)
    }
}
