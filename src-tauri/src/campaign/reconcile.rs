use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use sha2::{Digest, Sha256};

use super::{Session, timestamp};
use crate::error::AppError;
use crate::store::index::{reindex_row, search_rows};

const CLOCK_SLACK: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    modified: SystemTime,
    size: u64,
    pub hash: Option<[u8; 32]>,
}

pub fn hash(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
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

    fn same_file(&self, other: &Stamp) -> bool {
        self.modified == other.modified && self.size == other.size
    }
}

#[derive(Debug, Default)]
pub struct FileTable {
    pub stamps: HashMap<String, Stamp>,
    revisions: HashMap<String, u64>,
    text_revisions: HashMap<String, u64>,
    pub unfinished: HashMap<String, Option<String>>,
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
        }
        revision
    }

    pub fn edited_outside(&self, id: &str, now: &Stamp) -> bool {
        self.stamps
            .get(id)
            .is_some_and(|known| !known.same_file(now) && known.hash != now.hash)
    }
}

impl Session {
    pub fn reconcile(&mut self) -> Result<Vec<(String, u64)>, AppError> {
        let mut query = self.db.prepare("SELECT id, updated_at FROM entries")?;
        let saved_at: BTreeMap<String, String> = query
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        drop(query);
        let listed: BTreeSet<String> = saved_at.keys().cloned().collect();
        let mut stamps = HashMap::new();
        let mut touched = Vec::new();
        for item in fs::read_dir(self.path.join("entries"))? {
            let item = item?;
            let name = item.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".md").filter(|id| !id.contains('.')) else {
                continue;
            };
            let meta = item.metadata()?;
            let (modified, size) = (meta.modified()?, meta.len());
            let old = self.files.stamps.get(id);
            let mut stamp = Stamp {
                modified,
                size,
                hash: None,
            };
            match old {
                None if !self.files.built => {
                    let edited = timestamp((modified - CLOCK_SLACK).into())?;
                    if saved_at.get(id).is_some_and(|saved| edited > *saved)
                        && let Ok(bytes) = fs::read(item.path())
                    {
                        stamp.hash = Some(hash(&bytes));
                        touched.push((id.to_string(), bytes));
                    }
                }
                Some(old) if old.same_file(&stamp) => stamp.hash = old.hash,
                _ => {
                    let bytes = fs::read(item.path())?;
                    stamp.hash = Some(hash(&bytes));
                    if old.is_none_or(|old| old.hash != stamp.hash) && listed.contains(id) {
                        touched.push((id.to_string(), bytes));
                    }
                }
            }
            stamps.insert(id.to_string(), stamp);
        }
        if !touched.is_empty() {
            let tx = self.db.transaction()?;
            let rows = search_rows(&tx)?;
            for (id, bytes) in &touched {
                if let Ok(text) = std::str::from_utf8(bytes) {
                    reindex_row(&tx, id, text, rows.get(id).copied())?;
                }
            }
            tx.commit()?;
        }
        let on_disk: BTreeSet<String> = stamps.keys().cloned().collect();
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
