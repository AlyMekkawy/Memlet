use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use rusqlite::Transaction;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::reconcile::{Stamp, hash};
use super::rename::replace_links;
use super::{Session, now};
use crate::error::{AppError, ErrorCode};
use crate::files::{failed, read_text, write_atomic};
use crate::store::entities::{self, EntitySummary, EntityType};
use crate::store::entries::{self, EntrySummary, EntryType, Reflection};
use crate::store::index::{reindex, relabel, relink};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntryFull {
    pub entry: EntrySummary,
    pub reflection: Reflection,
    pub entity: Option<EntitySummary>,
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
    pub entity: Option<EntityPatch>,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../src/api/bindings/", optional_fields)]
pub struct EntityPatch {
    pub type_key: Option<String>,
    pub description: Option<String>,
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
    pub changed: bool,
    pub conflict_copy: Option<String>,
}

impl Session {
    pub(super) fn entry_file(&self, id: &str) -> PathBuf {
        self.path.join("entries").join(format!("{id}.md"))
    }

    pub fn list_entries(&self) -> Result<Vec<EntrySummary>, AppError> {
        entries::list(&self.db)
    }

    pub fn get_entry(&mut self, id: &str) -> Result<EntryFull, AppError> {
        entries::get(&self.db, id)?;
        let (stamp, text) = self.read_entry(id)?;
        if self.files.edited_outside(id, &stamp) {
            let tx = self.db.transaction()?;
            let edited = reindex(&tx, id, &text)? || self.files.has_read(id);
            if edited && let Some(at) = stamp.edited_at() {
                entries::touch_outside(&tx, id, &at)?;
            }
            tx.commit()?;
            let revision = self.files.bump(id, true);
            if edited {
                self.changed.push((id.to_string(), revision));
            }
        }
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(EntryFull {
            entry: entries::get(&self.db, id)?,
            reflection: entries::reflection(&self.db, id)?,
            entity: entities::of_entry(&self.db, id)?,
            text,
            revision: self.files.revision(id),
        })
    }

    pub(super) fn read_entry(&self, id: &str) -> Result<(Stamp, String), AppError> {
        let file = self.entry_file(id);
        let mut stamp = Stamp::of(&file).map_err(|e| match e.kind() {
            ErrorKind::NotFound => AppError::new(
                ErrorCode::NotFound,
                "This entry's text file is missing from the campaign's entries folder. Put it back, then try again.",
            ),
            _ => failed(&file)(e),
        })?;
        let text = read_text(&file)?;
        stamp.hash = Some(hash(text.as_bytes()));
        Ok((stamp, text))
    }

    pub(super) fn text_if_present(&mut self, id: &str) -> Result<Option<String>, AppError> {
        match self.read_entry(id) {
            Ok((_, text)) => Ok(Some(text)),
            Err(e) if e.code == ErrorCode::NotFound => {
                self.files.stamps.remove(id);
                Ok(None)
            }
            Err(e) => Err(e),
        }
    }

    pub fn create_entry(
        &mut self,
        entry_type: EntryType,
        title: &str,
    ) -> Result<EntryFull, AppError> {
        let id = self.add_page(entry_type, entries::valid_title(title)?, "", |_, _| Ok(()))?;
        self.get_entry(&id)
    }

    pub fn list_entities(&self) -> Result<Vec<EntitySummary>, AppError> {
        entities::list(&self.db)
    }

    pub fn id(&self) -> Result<String, AppError> {
        let read = |r: &rusqlite::Row| r.get(0);
        Ok(self.db.query_row("SELECT id FROM campaigns", [], read)?)
    }

    pub fn names(&self) -> Result<Vec<String>, AppError> {
        entities::names(&self.db)
    }

    pub fn mentions(&self, entry: &str) -> Result<Vec<EntrySummary>, AppError> {
        entries::mentions(&self.db, entry)
    }

    pub fn create_entity(
        &mut self,
        name: &str,
        key: &str,
        type_key: &str,
    ) -> Result<EntryFull, AppError> {
        let id = self.add_entity(name, key, type_key, "")?;
        self.get_entry(&id)
    }

    pub(super) fn add_entity(
        &mut self,
        name: &str,
        key: &str,
        type_key: &str,
        text: &str,
    ) -> Result<String, AppError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::new(
                ErrorCode::Validation,
                "Give the entity a name.",
            ));
        }
        let key = entities::valid_key(key)?;
        entities::valid_type(&self.db, type_key)?;
        self.add_page(EntryType::Note, name, text, |tx, id| {
            entities::claim_key(tx, &key, None)?;
            relink(tx, id, || entities::insert(tx, id, name, &key, type_key))
        })
    }

    pub fn list_entity_types(&self) -> Result<Vec<EntityType>, AppError> {
        entities::types(&self.db)
    }

    pub fn save_entity_type(&self, key: Option<&str>, name: &str) -> Result<String, AppError> {
        entities::save_type(&self.db, key, name)
    }

    pub fn delete_entity_type(&self, key: &str) -> Result<(), AppError> {
        entities::delete_type(&self.db, key)
    }

    pub(super) fn add_page(
        &mut self,
        entry_type: EntryType,
        title: &str,
        text: &str,
        extra: impl FnOnce(&Transaction, &str) -> Result<(), AppError>,
    ) -> Result<String, AppError> {
        let id = uuid::Uuid::new_v4().to_string();
        let file = self.entry_file(&id);
        write_atomic(&file, text)?;
        if let Err(e) = self.insert_page(&id, entry_type, title, extra) {
            let _ = fs::remove_file(&file);
            return Err(e);
        }
        Ok(id)
    }

    pub(super) fn insert_page(
        &mut self,
        id: &str,
        entry_type: EntryType,
        title: &str,
        extra: impl FnOnce(&Transaction, &str) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let now = now()?;
        let file = self.entry_file(id);
        let tx = self.db.transaction()?;
        entries::insert(&tx, id, entry_type, title, &now)?;
        extra(&tx, id)?;
        let mut stamp = Stamp::of(&file)?;
        let text = read_text(&file)?;
        stamp.hash = Some(hash(text.as_bytes()));
        reindex(&tx, id, &text)?;
        tx.commit()?;
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(())
    }

    pub fn convert_entry(&mut self, id: &str, entry_type: EntryType) -> Result<u64, AppError> {
        entries::get(&self.db, id)?;
        let text = self.text_if_present(id)?;
        let now = now()?;
        let tx = self.db.transaction()?;
        entries::set_type(&tx, id, entry_type, &now)?;
        match text {
            Some(text) => _ = reindex(&tx, id, &text)?,
            None => relabel(&tx, id)?,
        }
        tx.commit()?;
        Ok(self.files.bump(id, false))
    }

    pub fn delete_entry(&mut self, id: &str) -> Result<u64, AppError> {
        entries::get(&self.db, id)?;
        let tx = self.db.transaction()?;
        relink(&tx, id, || entries::set_deleted(&tx, id, true))?;
        tx.commit()?;
        Ok(self.files.bump(id, false))
    }

    pub fn restore_entry(&mut self, id: &str, key: Option<&str>) -> Result<u64, AppError> {
        entries::get(&self.db, id)?;
        let entity = entities::of_entry(&self.db, id)?;
        let text = match entity {
            Some(_) => self.text_if_present(id).unwrap_or_default(),
            None => None,
        };
        let tx = self.db.transaction()?;
        relink(&tx, id, || {
            if let Some(entity) = &entity {
                let key = key
                    .map(entities::valid_key)
                    .unwrap_or_else(|| Ok(entity.key.clone()))?;
                entities::claim_key(&tx, &key, Some(&entity.id))?;
                entities::set_key(&tx, &entity.id, &key)?;
                entities::revive_type(&tx, &entity.type_key)?;
            }
            entries::set_deleted(&tx, id, false)
        })?;
        if let Some(text) = &text {
            reindex(&tx, id, text)?;
        }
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

        let entity = entities::of_entry(&self.db, id)?;
        let facts = match (&entity, patch.entity) {
            (_, None) => None,
            (None, Some(_)) => {
                return Err(AppError::new(
                    ErrorCode::Validation,
                    "This entry isn't an entity.",
                ));
            }
            (Some(old), Some(new)) => {
                let kind = new.type_key.unwrap_or_else(|| old.type_key.clone());
                if kind != old.type_key {
                    entities::valid_type(&self.db, &kind)?;
                }
                let description = new.description.unwrap_or_else(|| old.description.clone());
                Some((old.id.clone(), kind, description))
                    .filter(|(_, k, d)| (k, d) != (&old.type_key, &old.description))
            }
        };

        let mut renamed = false;
        let mut title = title;
        if let Some(name) = title
            && let Some(entity) = entity
        {
            self.rename_entity(entity, name)?;
            renamed = true;
            title = None;
        }

        let now = now()?;
        let mut base_revision = base_revision;
        let typed = patch.text.map(|mut text| {
            for rewrite in self.files.rewrites_since(id, base_revision) {
                text = replace_links(&text, &rewrite.from, &rewrite.to).unwrap_or(text);
                base_revision = rewrite.after;
            }
            text
        });
        if let Some(text) = &typed {
            self.write_entry(id, text, base_revision, &now)?;
        }
        let text_changed = self.files.unfinished.contains_key(id);
        let edited = text_changed
            || title.is_some()
            || status.is_some()
            || details.is_some()
            || facts.is_some();
        if !edited && reflection.is_none() {
            self.changed.retain(|(other, _)| other != id);
            return Ok(EntrySaved {
                revision: self.files.revision(id),
                changed: renamed,
                conflict_copy: None,
            });
        }

        let text = match typed {
            Some(text) => Some(text),
            None => self.text_if_present(id)?,
        };
        let tx = self.db.transaction()?;
        if edited {
            entries::touch(&tx, id, &now)?;
        }
        if let Some(title) = title {
            relink(&tx, id, || entries::set_title(&tx, id, title))?;
        }
        if let Some(status) = &status {
            entries::set_status(&tx, id, status)?;
        }
        if let Some((number, date)) = &details {
            entries::set_session(&tx, id, *number, date.as_deref())?;
        }
        if let Some((entity, kind, description)) = &facts {
            entities::set_facts(&tx, entity, kind, description)?;
        }
        if let Some(reflection) = &reflection {
            entries::set_reflection(&tx, id, reflection, &now)?;
        }
        match &text {
            Some(text) => _ = reindex(&tx, id, text)?,
            None => relabel(&tx, id)?,
        }
        tx.commit()?;
        self.changed.retain(|(other, _)| other != id);

        Ok(EntrySaved {
            revision: self.files.bump(id, text_changed),
            changed: true,
            conflict_copy: self.files.unfinished.remove(id).flatten(),
        })
    }

    pub(super) fn write_entry(
        &mut self,
        id: &str,
        text: &str,
        base_revision: u64,
        now: &str,
    ) -> Result<(), AppError> {
        let file = self.entry_file(id);
        let on_disk = match fs::read(&file) {
            Ok(bytes) => Some(hash(&bytes)),
            Err(e) if e.kind() == ErrorKind::NotFound => None,
            Err(e) => return Err(failed(&file)(e)),
        };
        let known = self.files.stamps.get(id).and_then(|stamp| stamp.hash);
        let wanted = Some(hash(text.as_bytes()));
        if on_disk == wanted && on_disk == known {
            return Ok(());
        }
        let mut conflict_copy = None;
        if on_disk != wanted
            && on_disk.is_some()
            && (on_disk != known || base_revision < self.files.text_revision(id))
        {
            let name = format!("{id}.conflict-{}.md", now.replace(':', "-"));
            fs::copy(&file, file.with_file_name(&name)).map_err(failed(&file))?;
            conflict_copy = Some(name);
        }
        if on_disk != wanted {
            write_atomic(&file, text)?;
        }
        let kept = self.files.unfinished.entry(id.to_string()).or_default();
        *kept = conflict_copy.or(kept.take());
        let mut stamp = Stamp::of(&file)?;
        stamp.hash = wanted;
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(())
    }
}
