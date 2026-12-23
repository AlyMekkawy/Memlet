use std::fs::{self, OpenOptions};
use std::io::ErrorKind;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::images::inside;
use super::reconcile::hash;
use super::{Session, now, svg};
use crate::error::{AppError, ErrorCode};
use crate::files::{read_text, write_atomic, write_synced};
use crate::store::entities::{self, EntitySummary};
use crate::store::entries::{self, EntrySummary};
use crate::store::index::{links, reindex_row, relabel, relink, search_rows};
use crate::store::maps;

const WRITE_AND_REPLACE: u32 = 0x4000_0000 | 0x0001_0000;

#[derive(Serialize, Deserialize)]
pub struct Rename {
    #[serde(skip)]
    entry: String,
    entity: String,
    key: String,
    name: String,
    from: String,
    to: String,
    files: Vec<(String, [u8; 32])>,
    #[serde(default)]
    maps: Vec<(String, [u8; 32])>,
}

pub(super) fn replace_links(text: &str, from: &str, to: &str) -> Option<String> {
    let mut out = String::new();
    let mut kept = 0;
    for link in links(text) {
        if text[link.clone()].trim().to_lowercase() == from {
            out.push_str(&text[kept..link.start]);
            out.push_str(to);
            kept = link.end;
        }
    }
    (kept > 0).then(|| out + &text[kept..])
}

fn blocked(title: &str, detail: String) -> AppError {
    AppError {
        detail: Some(detail),
        ..AppError::new(
            ErrorCode::RenameBlocked,
            &format!(
                "“{title}” links here, but its file is read-only, open in another program or not readable. Nothing was changed."
            ),
        )
    }
}

fn unfinished(e: AppError) -> AppError {
    AppError {
        detail: e.detail,
        ..AppError::new(
            ErrorCode::RenameBlocked,
            "Some links still have to be updated, because a file is read-only or open in another program. Memlet tries again when you come back to its window.",
        )
    }
}

fn writable(file: &Path) -> std::io::Result<()> {
    OpenOptions::new()
        .access_mode(WRITE_AND_REPLACE)
        .open(file)
        .map(|_| ())
}

fn with_suffix(file: &Path, suffix: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

impl Session {
    fn renames(&self) -> PathBuf {
        self.path.join(".atreya").join("tx")
    }

    fn overlay_target(&self, relative: &str) -> Option<PathBuf> {
        let path = Path::new(relative);
        let folder = inside(&self.path, path.parent()?.to_str()?)?;
        Some(folder.join(path.file_name()?))
    }

    fn entity(&self, entry: &str) -> Result<EntitySummary, AppError> {
        entities::of_entry(&self.db, entry)?.ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "This entity isn't in the campaign any more.",
            )
        })
    }

    pub fn key_users(&self, entry: &str, key: &str) -> Result<Vec<EntrySummary>, AppError> {
        let entity = self.entity(entry)?;
        entities::check_key(&self.db, &entities::valid_key(key)?, Some(&entity.id))?;
        self.linking(&entity.id, &entity.key)
    }

    fn linking(&self, entity: &str, key: &str) -> Result<Vec<EntrySummary>, AppError> {
        let mut query = self.db.prepare(
            "SELECT DISTINCT source_entry_id FROM entry_references
             WHERE target_entity_id = ?1 AND normalized_key = ?2",
        )?;
        let ids = query
            .query_map([entity, key], |r| r.get(0))?
            .collect::<Result<Vec<String>, _>>()?;
        ids.iter().map(|id| entries::get(&self.db, id)).collect()
    }

    pub fn take_changed(&mut self) -> Vec<(String, u64)> {
        std::mem::take(&mut self.changed)
    }

    pub fn rename_key(&mut self, entry: &str, key: &str) -> Result<(), AppError> {
        if entities::valid_key(key)? == self.entity(entry)?.key {
            return Ok(());
        }
        let plan = self.prepare_key(entry, key)?;
        self.run(plan)
    }

    pub fn prepare_key(&mut self, entry: &str, key: &str) -> Result<Rename, AppError> {
        let key = entities::valid_key(key)?;
        let old = self.entity(entry)?;
        entities::check_key(&self.db, &key, Some(&old.id))?;
        self.prepare(Rename {
            entry: entry.into(),
            entity: old.id,
            key: key.clone(),
            name: old.name,
            from: old.key,
            to: key,
            files: Vec::new(),
            maps: Vec::new(),
        })
    }

    pub fn rename_entity(&mut self, entity: EntitySummary, name: &str) -> Result<(), AppError> {
        let from = entity.name.trim().to_lowercase();
        let same = from == entity.key || from == name.to_lowercase();
        let plan = Rename {
            entry: entity.entry_id,
            entity: entity.id,
            from: if same { String::new() } else { from },
            to: entity.key.clone(),
            key: entity.key,
            name: name.into(),
            files: Vec::new(),
            maps: Vec::new(),
        };
        let plan = self.prepare(plan)?;
        self.run(plan)
    }

    pub(super) fn settle(&mut self) -> Result<(), AppError> {
        self.finish_renames()?;
        let outside = self.reconcile()?;
        self.changed.extend(outside);
        Ok(())
    }

    fn prepare(&mut self, mut plan: Rename) -> Result<Rename, AppError> {
        self.settle()?;
        let mut texts = Vec::new();
        for entry in self.linking(&plan.entity, &plan.from)? {
            let file = self.entry_file(&entry.id);
            let refused = |detail: String| blocked(&entry.title, detail);
            if !file.exists() {
                continue;
            }
            let text = read_text(&file).map_err(|e| refused(e.message))?;
            let Some(new) = replace_links(&text, &plan.from, &plan.to) else {
                continue;
            };
            writable(&file).map_err(|e| refused(e.to_string()))?;
            plan.files.push((entry.id, hash(text.as_bytes())));
            texts.push((file, new));
        }
        let entity = self.entity(&plan.entry)?;
        if !entity.deleted && entity.key != plan.key {
            for (name, path) in maps::overlays(&self.db)? {
                let refused = |detail: String| blocked(&name, detail);
                let Some(file) = self.overlay_target(&path) else {
                    continue;
                };
                if inside(&self.path, &path).is_none() {
                    continue;
                }
                let text = match read_text(&file) {
                    Err(e) if e.code == ErrorCode::Encoding => continue,
                    text => text.map_err(|e| refused(e.message))?,
                };
                let Some(new) = svg::replace_links(&text, &plan.from, &plan.to)
                    .map_err(|e| refused(e.message))?
                else {
                    continue;
                };
                writable(&file).map_err(|e| refused(e.to_string()))?;
                plan.maps.push((path, hash(text.as_bytes())));
                texts.push((file, new));
            }
        }
        if texts.is_empty() {
            return Ok(plan);
        }
        let folder = self.renames();
        fs::create_dir_all(&folder)?;
        let id = uuid::Uuid::new_v4().to_string();
        let manifest = serde_json::to_string(&plan).map_err(std::io::Error::from)?;
        write_atomic(&folder.join(format!("{id}.json")), &manifest)?;
        let suffix = format!(".tmp-{id}");
        for (file, text) in &texts {
            if let Err(e) = write_synced(&with_suffix(file, &suffix), text) {
                let _ = self.finish_renames();
                return Err(e.into());
            }
        }
        Ok(plan)
    }

    pub fn apply(&mut self, plan: &Rename) -> Result<(), AppError> {
        let mut texts = Vec::new();
        for (id, _) in &plan.files {
            let text = read_text(&self.entry_file(id))?;
            let new = replace_links(&text, &plan.from, &plan.to).unwrap_or(text);
            texts.push((id.clone(), new));
        }
        if !texts.iter().any(|(id, _)| *id == plan.entry)
            && let Ok(Some(text)) = self.text_if_present(&plan.entry)
        {
            texts.push((plan.entry.clone(), text));
        }
        let has_text = texts.iter().any(|(id, _)| *id == plan.entry);
        let new_key = self.entity(&plan.entry)?.key != plan.key;
        let now = now()?;
        let tx = self.db.transaction()?;
        relink(&tx, &plan.entry, || {
            if new_key {
                entities::claim_key(&tx, &plan.key, Some(&plan.entity))?;
                entities::set_key(&tx, &plan.entity, &plan.key)?;
            }
            entries::set_title(&tx, &plan.entry, &plan.name)
        })?;
        entries::touch(&tx, &plan.entry, &now)?;
        let rows = search_rows(&tx)?;
        for (id, text) in &texts {
            reindex_row(&tx, id, text, rows.get(id).copied())?;
        }
        if !has_text {
            relabel(&tx, &plan.entry)?;
        }
        Ok(tx.commit()?)
    }

    fn run(&mut self, plan: Rename) -> Result<(), AppError> {
        let applied = self.apply(&plan);
        let finished = self.finish_renames();
        applied?;
        self.images_changed |= !plan.maps.is_empty();
        if finished.is_ok() {
            for (id, _) in &plan.files {
                if let Ok((stamp, _)) = self.read_entry(id) {
                    self.files.stamps.insert(id.clone(), stamp);
                }
            }
        }
        for (id, _) in plan.files {
            let revision = self.files.bump_rewritten(&id, &plan.from, &plan.to);
            if id != plan.entry {
                self.changed.push((id, revision));
            }
        }
        let revision = self.files.bump(&plan.entry, false);
        self.changed.push((plan.entry, revision));
        Ok(())
    }

    pub fn finish_renames(&self) -> Result<(), AppError> {
        let folder = self.renames();
        let found = match fs::read_dir(&folder) {
            Err(e) if e.kind() == ErrorKind::NotFound => {
                let _ = fs::remove_dir(self.path.join(".atreya"));
                return Ok(());
            }
            found => found?,
        };
        let mut problem = None;
        for item in found {
            let path = item?.path();
            if path.extension().is_none_or(|kind| kind != "json") {
                let _ = fs::remove_file(&path);
                continue;
            }
            if let Err(e) = self.finish(&path) {
                problem = Some(unfinished(e));
            }
        }
        if problem.is_none() {
            let _ = fs::remove_dir(&folder);
            let _ = fs::remove_dir(self.path.join(".atreya"));
        }
        problem.map_or(Ok(()), Err)
    }

    fn finish(&self, path: &Path) -> Result<(), AppError> {
        let plan: Rename = serde_json::from_str(&read_text(path)?).map_err(std::io::Error::from)?;
        let done: bool = self.db.query_row(
            "SELECT EXISTS (SELECT 1 FROM entities
             WHERE id = ?1 AND lookup_key = ?2 AND display_name = ?3)",
            [&plan.entity, &plan.key, &plan.name],
            |r| r.get(0),
        )?;
        let id = path.file_stem().unwrap_or_default().to_string_lossy();
        let mut problem = None;
        let entries = plan
            .files
            .iter()
            .filter(|(entry, _)| !entry.contains(['/', '\\', ':']))
            .map(|(entry, before)| (self.entry_file(entry), before, false));
        let maps = plan
            .maps
            .iter()
            .filter_map(|(path, before)| Some((self.overlay_target(path)?, before, true)));
        for (file, before, map) in entries.chain(maps) {
            let temp = with_suffix(&file, &format!(".tmp-{id}"));
            if !temp.exists() {
                continue;
            }
            let swapped = if done && file.exists() {
                self.swap(&file, &temp, before, &plan, map)
            } else {
                Ok(())
            };
            match swapped {
                Ok(()) => _ = fs::remove_file(&temp),
                Err(e) => problem = Some(e),
            }
        }
        match problem {
            Some(e) => Err(e),
            None => Ok(fs::remove_file(path)?),
        }
    }

    fn swap(
        &self,
        file: &Path,
        temp: &Path,
        before: &[u8; 32],
        plan: &Rename,
        map: bool,
    ) -> Result<(), AppError> {
        if hash(&fs::read(file)?) == *before {
            return Ok(fs::rename(temp, file)?);
        }
        let new = match read_text(file) {
            Err(e) if map && e.code == ErrorCode::Encoding => None,
            text if map => svg::replace_links(&text?, &plan.from, &plan.to).unwrap_or(None),
            text => replace_links(&text?, &plan.from, &plan.to),
        };
        match new {
            Some(text) => write_atomic(file, &text),
            None => Ok(()),
        }
    }
}
