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
}

impl Session {
    pub fn reconcile(&mut self) -> Result<Vec<(String, u64)>, AppError> {
        let entries = self.path.join("entries");
        let mut on_disk = BTreeSet::new();
        let mut changed = Vec::new();
        for item in fs::read_dir(&entries)? {
            let item = item?;
            let name = item.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_suffix(".md").filter(|id| !id.contains('.')) else {
                continue;
            };
            let meta = item.metadata()?;
            let (modified, size) = (meta.modified()?, meta.len());
            on_disk.insert(id.to_string());
            let table = &mut self.files;
            match table.stamps.get(id) {
                None => {
                    table.stamps.insert(
                        id.to_string(),
                        Stamp {
                            modified,
                            size,
                            hash: None,
                        },
                    );
                }
                Some(old) if old.modified == modified && old.size == size => {}
                Some(old) => {
                    let hash: [u8; 32] = Sha256::digest(fs::read(item.path())?).into();
                    let same = old.hash == Some(hash);
                    table.stamps.insert(
                        id.to_string(),
                        Stamp {
                            modified,
                            size,
                            hash: Some(hash),
                        },
                    );
                    if !same {
                        let revision = table.revisions.entry(id.to_string()).or_insert(0);
                        *revision += 1;
                        changed.push((id.to_string(), *revision));
                    }
                }
            }
        }
        let mut query = self.db.prepare("SELECT id FROM entries ORDER BY id")?;
        let listed: BTreeSet<String> = query
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        self.files.stamps.retain(|id, _| on_disk.contains(id));
        self.missing = listed.difference(&on_disk).cloned().collect();
        self.unlisted = on_disk.difference(&listed).cloned().collect();
        Ok(changed)
    }
}
