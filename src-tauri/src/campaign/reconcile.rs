use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use super::Session;
use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    modified: SystemTime,
    size: u64,
    hash: Option<[u8; 32]>,
}

#[derive(Debug, Default)]
pub struct FileTable {
    stamps: HashMap<String, Stamp>,
    revisions: HashMap<String, u64>,
    built: bool,
}

impl Session {
    pub fn reconcile(&mut self) -> Result<Vec<(String, u64)>, AppError> {
        let mut query = self.db.prepare("SELECT id FROM entries ORDER BY id")?;
        let listed: BTreeSet<String> = query
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        drop(query);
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
            let stamp = match old {
                None if !self.files.built => Stamp {
                    modified,
                    size,
                    hash: None,
                },
                Some(old) if old.modified == modified && old.size == size => old.clone(),
                _ => {
                    let hash: [u8; 32] = Sha256::digest(fs::read(item.path())?).into();
                    let differs = old.is_none_or(|old| old.hash != Some(hash));
                    if differs && listed.contains(id) {
                        touched.push(id.to_string());
                    }
                    Stamp {
                        modified,
                        size,
                        hash: Some(hash),
                    }
                }
            };
            stamps.insert(id.to_string(), stamp);
        }
        let on_disk: BTreeSet<String> = stamps.keys().cloned().collect();
        self.files.stamps = stamps;
        self.files.built = true;
        self.missing = listed.difference(&on_disk).cloned().collect();
        self.unlisted = on_disk.difference(&listed).cloned().collect();
        Ok(touched
            .into_iter()
            .map(|id| {
                let revision = self.files.revisions.entry(id.clone()).or_insert(0);
                *revision += 1;
                (id, *revision)
            })
            .collect())
    }
}
