use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use serde::Serialize;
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
}
