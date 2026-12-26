use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use super::versions::{DELETED, is_version, notes_of};
use super::{Session, timestamp};
use crate::error::AppError;
use crate::store::entries::touch_outside;
use crate::store::index::{reindex_row, search_rows};

const CLOCK_SLACK: time::Duration = time::Duration::seconds(2);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub modified: SystemTime,
    size: u64,
    pub hash: Option<[u8; 32]>,
}

pub fn hash(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

fn moment(at: SystemTime) -> Option<time::OffsetDateTime> {
    let epoch = time::OffsetDateTime::UNIX_EPOCH;
    match at.duration_since(SystemTime::UNIX_EPOCH) {
        Ok(after) => epoch.checked_add(after.try_into().ok()?),
        Err(before) => epoch.checked_sub(before.duration().try_into().ok()?),
    }
}

impl Stamp {
    pub fn of(file: &Path) -> std::io::Result<Stamp> {
        let meta = fs::metadata(file)?;
        Ok(Stamp {
            modified: meta.modified()?,
            size: meta.len(),
            hash: None,
        })
    }

    pub fn edited_at(&self) -> Option<String> {
        timestamp(moment(self.modified)?).ok()
    }

    fn edited_after(&self, saved: &str) -> bool {
        moment(self.modified)
            .and_then(|at| at.checked_sub(CLOCK_SLACK))
            .and_then(|at| timestamp(at).ok())
            .is_some_and(|edited| *edited > *saved)
    }

    fn same_file(&self, other: &Stamp) -> bool {
        self.modified == other.modified && self.size == other.size
    }
}

#[derive(Debug)]
pub struct Rewrite {
    pub before: u64,
    pub after: u64,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Default)]
pub struct FileTable {
    pub stamps: HashMap<String, Stamp>,
    revisions: HashMap<String, u64>,
    text_revisions: HashMap<String, u64>,
    rewrites: HashMap<String, Vec<Rewrite>>,
    pub unfinished: HashMap<String, Option<String>>,
    pub notes: HashMap<String, (String, Option<SystemTime>)>,
    built: bool,
}

impl FileTable {
    pub fn revision(&self, id: &str) -> u64 {
        self.revisions.get(id).copied().unwrap_or(0)
    }

    pub fn text_revision(&self, id: &str) -> u64 {
        self.text_revisions.get(id).copied().unwrap_or(0)
    }

    pub fn bump(&mut self, id: &str, text_changed: bool) -> u64 {
        let revision = self.revision(id) + 1;
        self.revisions.insert(id.to_string(), revision);
        if text_changed {
            self.text_revisions.insert(id.to_string(), revision);
            self.rewrites.remove(id);
        }
        revision
    }

    pub fn bump_rewritten(&mut self, id: &str, from: &str, to: &str) -> u64 {
        let before = self.text_revision(id);
        let mut rewrites = self.rewrites.remove(id).unwrap_or_default();
        let after = self.bump(id, true);
        rewrites.push(Rewrite {
            before,
            after,
            from: from.into(),
            to: to.into(),
        });
        self.rewrites.insert(id.into(), rewrites);
        after
    }

    pub fn rewrites_since(&self, id: &str, base: u64) -> &[Rewrite] {
        let all = self.rewrites.get(id).map_or(&[][..], Vec::as_slice);
        match all.first() {
            Some(first) if base >= first.before => {
                &all[all.partition_point(|rewrite| rewrite.after <= base)..]
            }
            _ => &[],
        }
    }

    pub fn has_read(&self, id: &str) -> bool {
        self.stamps
            .get(id)
            .is_some_and(|known| known.hash.is_some())
    }

    pub fn edited_outside(&self, id: &str, now: &Stamp) -> bool {
        self.stamps
            .get(id)
            .is_none_or(|known| !known.same_file(now) && known.hash != now.hash)
    }
}

fn text_file(name: &str) -> Option<&str> {
    let (stem, kind) = name.split_at_checked(name.len().checked_sub(3)?)?;
    let copy = stem
        .split_once(".conflict-")
        .is_some_and(|(id, _)| uuid::Uuid::parse_str(id).is_ok() || is_version(id));
    let deleted = stem
        .split_once(DELETED)
        .is_some_and(|(id, _)| is_version(id));
    (kind.eq_ignore_ascii_case(".md") && !copy && !deleted).then_some(stem)
}

impl Session {
    pub fn reconcile(&mut self) -> Result<Vec<(String, u64)>, AppError> {
        let mut query = self.db.prepare("SELECT id, updated_at FROM entries")?;
        let saved_at: BTreeMap<String, String> = query
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        drop(query);
        let listed: BTreeSet<String> = saved_at.keys().cloned().collect();
        let mut on_disk = BTreeSet::new();
        let mut stamps = HashMap::new();
        let mut touched = Vec::new();
        let mut notes: HashMap<String, (String, Option<SystemTime>)> = HashMap::new();
        let folder = fs::read_dir(self.path.join("entries"))
            .map_err(|e| AppError::file(e, "The campaign's entries folder"))?;
        for item in folder {
            let item = item?;
            let name = item.file_name().to_string_lossy().into_owned();
            let meta = item.metadata()?;
            let Some(stem) = text_file(&name).filter(|_| !meta.is_dir()) else {
                continue;
            };
            let own = stem.to_lowercase();
            let id = if listed.contains(&own) { &own } else { stem };
            let version = is_version(id);
            if let Some(entry) = notes_of(id) {
                let newest = notes.entry(entry.to_string()).or_default();
                if newest.0.as_str() < id {
                    *newest = (id.to_string(), meta.modified().ok());
                }
            }
            if !version {
                on_disk.insert(id.to_string());
            } else if !self.files.has_read(id) {
                continue;
            }
            let (modified, size) = (meta.modified()?, meta.len());
            let old = self.files.stamps.get(id);
            let mut stamp = Stamp {
                modified,
                size,
                hash: None,
            };
            match old {
                None if !self.files.built => {
                    if saved_at
                        .get(id)
                        .is_some_and(|saved| stamp.edited_after(saved))
                    {
                        let Ok(bytes) = fs::read(item.path()) else {
                            continue;
                        };
                        stamp.hash = Some(hash(&bytes));
                        touched.push((id.to_string(), bytes));
                    }
                }
                Some(old) if old.same_file(&stamp) => stamp.hash = old.hash,
                _ => {
                    let Ok(bytes) = fs::read(item.path()) else {
                        stamps.extend(old.map(|old| (id.to_string(), old.clone())));
                        continue;
                    };
                    stamp.hash = Some(hash(&bytes));
                    if old.is_none_or(|old| old.hash != stamp.hash)
                        && (version || listed.contains(id))
                    {
                        touched.push((id.to_string(), bytes));
                    }
                }
            }
            stamps.insert(id.to_string(), stamp);
        }
        let known = std::mem::replace(&mut self.files.notes, notes);
        let entries = known.keys().chain(self.files.notes.keys());
        let renoted: BTreeSet<String> = entries
            .filter(|entry| known.get(*entry) != self.files.notes.get(*entry))
            .cloned()
            .collect();
        if let Err(e) = self.index_notes(&renoted.into_iter().collect::<Vec<_>>()) {
            self.files.notes.clear();
            return Err(e);
        }
        if !touched.is_empty() {
            let tx = self.db.transaction()?;
            let rows = search_rows(&tx)?;
            for (id, bytes) in touched.iter().filter(|(id, _)| listed.contains(id)) {
                if let Ok(text) = std::str::from_utf8(bytes) {
                    let reworded = reindex_row(&tx, id, text, rows.get(id).copied())?;
                    if (reworded || self.files.has_read(id))
                        && let Some(edited) = stamps.get(id).and_then(Stamp::edited_at)
                    {
                        touch_outside(&tx, id, &edited)?;
                    }
                }
            }
            tx.commit()?;
        }
        self.files.stamps = stamps;
        self.files.built = true;
        self.missing = listed.difference(&on_disk).cloned().collect();
        self.unlisted = on_disk.difference(&listed).cloned().collect();
        Ok(touched
            .into_iter()
            .map(|(id, _)| {
                let revision = self.files.bump(&id, true);
                (id, revision)
            })
            .collect())
    }
}
