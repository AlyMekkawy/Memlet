use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{ErrorKind, Read};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};

use rusqlite::{Connection, Row};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Session;
use super::import::{Failed, Outcome};
use super::map_document::LostMap;
use super::reconcile::{Stamp, hash};
use crate::error::{AppError, DAMAGED as BROKEN, ErrorCode};
use crate::files::read_text;
use crate::store::entities;
use crate::store::entries::{self, EntrySummary, EntryType};
use crate::store::index::{self, resolve};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct StrayFile {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct LostLink {
    pub key: String,
    pub name: String,
    pub entries: Vec<EntrySummary>,
    pub pages: Vec<EntrySummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct LostFile {
    pub path: String,
    pub uses: Vec<String>,
    pub entry: Option<EntrySummary>,
    pub outside: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct SameImages {
    pub id: String,
    pub uses: Vec<String>,
    pub spare: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Findings {
    pub missing: Vec<EntrySummary>,
    pub unlisted: Vec<StrayFile>,
    pub links: Vec<LostLink>,
    pub images: Vec<LostFile>,
    pub overlays: Vec<LostFile>,
    pub damage: Vec<String>,
    pub duplicates: Vec<SameImages>,
    pub maps: Vec<LostMap>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Rebuilt {
    pub done: usize,
    pub kept: usize,
}

const SHARE_READ: u32 = 1;
const SHARE_DELETE: u32 = 4;
const BAD_SEARCH: &str =
    "The search index is damaged. Press Rebuild Search and Links to repair it.";
const BAD_LINKS: &str =
    "Some links are not up to date. Press Rebuild Search and Links to repair them.";
const PICTURES: [&str; 7] = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp"];

enum Spot {
    Here(PathBuf),
    Lost,
    Outside,
}

fn spot(root: &Path, relative: &str) -> Spot {
    let path = Path::new(relative);
    let plain = !relative.is_empty()
        && !relative.contains(':')
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
    if !plain {
        return Spot::Outside;
    }
    match root.join(path).canonicalize() {
        Ok(real) if !real.starts_with(root) => Spot::Outside,
        Ok(real) if real.is_file() => Spot::Here(real),
        _ => Spot::Lost,
    }
}

fn changed(message: &str) -> AppError {
    AppError::new(ErrorCode::NotFound, message)
}

fn busy(e: std::io::Error, message: &str) -> AppError {
    AppError {
        detail: Some(e.to_string()),
        ..AppError::new(ErrorCode::Io, message)
    }
}

fn move_to(from: &Path, to: &Path) -> Result<(), AppError> {
    if to.exists() {
        return Err(changed("A file with this name is already there."));
    }
    fs::rename(from, to).map_err(|e| {
        busy(
            e,
            "This file is open in another program or read-only. Close it, then try again.",
        )
    })
}

fn decoded(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, after @ ..] = rest {
        let code = match rest {
            [b'%', high, low, ..] => char::from(*high)
                .to_digit(16)
                .zip(char::from(*low).to_digit(16)),
            _ => None,
        };
        bytes.push(code.map_or(*first, |(high, low)| (high * 16 + low) as u8));
        rest = if code.is_some() { &after[2..] } else { after };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn stray_title(stem: &str, text: &str) -> String {
    if uuid::Uuid::parse_str(stem).is_err() && !stem.trim().is_empty() {
        return stem.trim().into();
    }
    let heading = text
        .trim_start_matches('\u{feff}')
        .lines()
        .find_map(|line| {
            let words = line.trim_start_matches('#');
            let marks = line.len() - words.len();
            let heading = (1..=6).contains(&marks) && words.starts_with([' ', '\t']);
            let words = words.trim().trim_end_matches('#').trim_end();
            (heading && !words.is_empty()).then(|| words.to_string())
        });
    heading.unwrap_or_else(|| "Recovered note".into())
}

fn told<T>(
    db: &Connection,
    sql: &str,
    row: impl Fn(&Row) -> rusqlite::Result<T>,
) -> Result<Vec<T>, AppError> {
    let mut query = db.prepare(sql)?;
    let rows = query.query_map([], |r| row(r))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn damage(db: &Connection) -> Result<BTreeSet<String>, AppError> {
    let mut found = BTreeSet::new();
    for line in told(db, "PRAGMA integrity_check", |r| r.get::<_, String>(0))? {
        match line.as_str() {
            "ok" => continue,
            line if line.contains("entry_search") => found.insert(BAD_SEARCH.into()),
            _ => found.insert(BROKEN.into()),
        };
    }
    let broken = told(db, "PRAGMA foreign_key_check", |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, Option<i64>>(1)?))
    })?;
    for (table, row) in broken {
        let name = |column: &str| -> Result<String, AppError> {
            let sql = format!("SELECT {column} FROM {table} WHERE rowid = ?1");
            Ok(db.query_row(&sql, [row], |r| r.get(0))?)
        };
        found.insert(match table.as_str() {
            "entry_references" => BAD_LINKS.into(),
            "maps" => format!(
                "The map “{}” has no picture in the database. Remove it on the Map page, then import its picture again.",
                name("name")?
            ),
            "entities" => format!(
                "The entity “{}” has no page or no type in the database.",
                name("display_name")?
            ),
            "portraits" => "A portrait has no picture in the database.".into(),
            _ => "Some details belong to an entry that isn't in the database any more.".into(),
        });
    }
    Ok(found)
}

struct Use {
    label: String,
    entry: Option<EntrySummary>,
}

fn uses(db: &Connection) -> Result<HashMap<String, Vec<Use>>, AppError> {
    let mut uses: HashMap<String, Vec<Use>> = HashMap::new();
    let portraits = told(
        db,
        "SELECT p.asset_id, coalesce(e.id, n.entry_id) FROM portraits p
         LEFT JOIN entries e ON p.owner_kind = 'entry' AND e.id = p.owner_id
         LEFT JOIN entities n ON p.owner_kind = 'entity' AND n.id = p.owner_id
         ORDER BY p.sort_order",
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
    )?;
    for (asset, page) in portraits {
        let entry = page.and_then(|id| entries::get(db, &id).ok());
        let label = match &entry {
            Some(entry) => format!("Portrait of {}", entry.title),
            None => "Portrait of a page that isn't there any more".into(),
        };
        uses.entry(asset).or_default().push(Use { label, entry });
    }
    let maps = told(
        db,
        "SELECT image_asset_id, name FROM maps ORDER BY created_at, name",
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
    )?;
    for (asset, name) in maps {
        uses.entry(asset).or_default().push(Use {
            label: format!("Map “{name}”"),
            entry: None,
        });
    }
    Ok(uses)
}

struct Picture {
    file: PathBuf,
    asset: Option<String>,
    map: bool,
    needed: bool,
}

struct Group {
    id: String,
    keep: Picture,
    spare: Vec<Picture>,
}

fn files_in(folder: &Path, found: &mut Vec<PathBuf>) -> std::io::Result<()> {
    for item in fs::read_dir(folder)? {
        let item = item?;
        let kind = item.file_type()?;
        if kind.is_dir() {
            files_in(&item.path(), found)?;
        } else if kind.is_file() {
            found.push(item.path());
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum Repair {
    Unlisted,
    Missing,
    Links,
    Images,
    Maps,
}

impl Session {
    fn refresh(&mut self) -> Result<(), AppError> {
        let _ = self.finish_renames();
        let outside = self.reconcile()?;
        self.changed.extend(outside);
        Ok(())
    }

    pub fn scan(&mut self) -> Result<Findings, AppError> {
        let refreshed = match self.refresh() {
            Err(e) if e.code != ErrorCode::Database => return Err(e),
            refreshed => refreshed,
        };
        let damage = damage(&self.db).unwrap_or_else(|_| [BROKEN.to_string()].into());
        if damage.is_empty() {
            refreshed?;
        }
        let mut found = match self.look() {
            Err(_) if !damage.is_empty() => Findings::default(),
            found => found?,
        };
        let stale = std::mem::take(&mut found.damage);
        let damage: BTreeSet<String> = damage.into_iter().chain(stale).collect();
        found.damage = damage.into_iter().collect();
        Ok(found)
    }

    fn look(&self) -> Result<Findings, AppError> {
        let root = self.path.canonicalize()?;
        let missing = self.missing.iter().map(|id| entries::get(&self.db, id));
        let mut found = Findings {
            missing: missing.collect::<Result<_, _>>()?,
            unlisted: self.unlisted.iter().map(|id| self.stray(id)).collect(),
            ..Default::default()
        };
        self.look_at_links(&mut found)?;
        found.maps = self.lost_maps()?;
        let mut uses = uses(&self.db)?;
        let assets = told(
            &self.db,
            "SELECT id, relative_path FROM assets ORDER BY rowid",
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )?;
        for (asset, path) in assets {
            let outside = match spot(&root, &path) {
                Spot::Here(_) => continue,
                Spot::Lost => false,
                Spot::Outside => true,
            };
            let mut used = uses.remove(&asset).unwrap_or_default();
            found.images.push(LostFile {
                path,
                entry: used.iter_mut().find_map(|used| used.entry.take()),
                uses: used.into_iter().map(|used| used.label).collect(),
                outside,
            });
        }
        let overlays = told(
            &self.db,
            "SELECT overlay_path, name FROM maps WHERE overlay_path IS NOT NULL ORDER BY name",
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )?;
        for (path, name) in overlays {
            let outside = match spot(&root, &path) {
                Spot::Here(_) => continue,
                Spot::Lost => false,
                Spot::Outside => true,
            };
            found.overlays.push(LostFile {
                path,
                uses: vec![format!("Map “{name}”")],
                entry: None,
                outside,
            });
        }
        for group in self.same_images(&root)? {
            let pictures = [&group.keep].into_iter().chain(&group.spare);
            let used = pictures.filter_map(|p| uses.remove(p.asset.as_ref()?));
            found.duplicates.push(SameImages {
                uses: used.flatten().map(|used| used.label).collect(),
                spare: group.spare.len(),
                id: group.id,
            });
        }
        Ok(found)
    }

    fn stray(&self, id: &str) -> StrayFile {
        let named = uuid::Uuid::parse_str(id).is_err();
        let text = if named {
            String::new()
        } else {
            read_text(&self.entry_file(id)).unwrap_or_default()
        };
        StrayFile {
            id: id.into(),
            title: stray_title(id, &text),
        }
    }

    fn look_at_links(&self, found: &mut Findings) -> Result<(), AppError> {
        let lost = told(
            &self.db,
            "SELECT r.normalized_key, r.raw, r.source_entry_id FROM entry_references r
             JOIN entries e ON e.id = r.source_entry_id
             WHERE r.target_entity_id IS NULL AND e.deleted = 0
             ORDER BY r.normalized_key, e.updated_at DESC, e.id, r.position",
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )?;
        let entities = entities::list(&self.db)?;
        for (key, raw, source) in lost {
            if PICTURES.iter().any(|kind| key.ends_with(kind)) {
                continue;
            }
            if let Some(link) = found.links.last_mut().filter(|link| link.key == key) {
                if link.entries.last().is_none_or(|last| last.id != source) {
                    link.entries.push(entries::get(&self.db, &source)?);
                }
                continue;
            }
            if resolve(&self.db, &key)?.is_some() {
                found.damage = vec![BAD_LINKS.into()];
                continue;
            }
            let named = entities
                .iter()
                .filter(|e| e.key == key || e.name.trim().to_lowercase() == key);
            let (gone, live): (Vec<_>, Vec<_>) = named.partition(|e| e.deleted);
            let pages = if live.is_empty() { gone } else { live };
            found.links.push(LostLink {
                name: raw.trim().into(),
                entries: vec![entries::get(&self.db, &source)?],
                pages: pages
                    .into_iter()
                    .map(|e| entries::get(&self.db, &e.entry_id))
                    .collect::<Result<_, _>>()?,
                key,
            });
        }
        Ok(())
    }

    fn same_images(&self, root: &Path) -> Result<Vec<Group>, AppError> {
        let assets = told(
            &self.db,
            "SELECT id, relative_path,
               EXISTS (SELECT 1 FROM maps WHERE image_asset_id = assets.id),
               EXISTS (SELECT 1 FROM portraits WHERE asset_id = assets.id)
             FROM assets ORDER BY rowid",
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            },
        )?;
        let overlays: BTreeSet<PathBuf> = told(
            &self.db,
            "SELECT overlay_path FROM maps WHERE overlay_path IS NOT NULL",
            |r| r.get::<_, String>(0),
        )?
        .iter()
        .filter_map(|path| match spot(root, path) {
            Spot::Here(file) => Some(file),
            _ => None,
        })
        .collect();
        let folder = root.join("assets");
        let mut at: HashMap<PathBuf, usize> = HashMap::new();
        let mut pictures: Vec<Picture> = Vec::new();
        for (asset, path, map, portrait) in assets {
            let Spot::Here(file) = spot(root, &path) else {
                continue;
            };
            if let Some(same) = at.get(&file) {
                pictures[*same].needed = true;
                continue;
            }
            at.insert(file.clone(), pictures.len());
            pictures.push(Picture {
                needed: portrait || overlays.contains(&file) || !file.starts_with(&folder),
                file,
                asset: Some(asset),
                map,
            });
        }
        let mut loose = Vec::new();
        let _ = files_in(&folder, &mut loose);
        for file in loose {
            if !at.contains_key(&file) && !overlays.contains(&file) {
                pictures.push(Picture {
                    file,
                    asset: None,
                    map: false,
                    needed: false,
                });
            }
        }

        let mut sizes: BTreeMap<u64, Vec<Picture>> = BTreeMap::new();
        for picture in pictures {
            if let Ok(meta) = fs::metadata(&picture.file) {
                sizes.entry(meta.len()).or_default().push(picture);
            }
        }
        let mut groups: BTreeMap<[u8; 32], Vec<Picture>> = BTreeMap::new();
        for picture in sizes.into_values().filter(|p| p.len() > 1).flatten() {
            if let Ok(bytes) = fs::read(&picture.file) {
                groups.entry(hash(&bytes)).or_default().push(picture);
            }
        }
        groups.retain(|_, pictures| pictures.len() > 1);
        if groups.is_empty() {
            return Ok(Vec::new());
        }
        let texts = self.every_text().ok();
        let drawings = self.drawing_texts().ok();
        let mut same = Vec::new();
        for (hash, mut pictures) in groups {
            for picture in &mut pictures {
                let name = picture.file.file_name().unwrap_or_default();
                let name = index::plain(&name.to_string_lossy()).to_lowercase();
                picture.needed |= texts.as_ref().is_none_or(|texts| texts.contains(&name));
                picture.needed |= picture.asset.as_ref().is_some_and(|id| {
                    drawings
                        .as_ref()
                        .is_none_or(|all| all.iter().any(|text| text.contains(id)))
                });
            }
            let best = (0..pictures.len()).min_by_key(|n| {
                let p = &pictures[*n];
                (p.asset.is_none(), !p.map, !p.needed)
            });
            let keep = pictures.remove(best.unwrap_or_default());
            pictures.retain(|p| !p.needed);
            if keep.asset.is_some() && !pictures.is_empty() {
                same.push(Group {
                    id: hash.iter().map(|byte| format!("{byte:02x}")).collect(),
                    keep,
                    spare: pictures,
                });
            }
        }
        Ok(same)
    }

    fn every_text(&self) -> Result<String, AppError> {
        let mut texts = index::bodies(&self.db)?;
        let mut files = Vec::new();
        files_in(&self.path.join("entries"), &mut files)?;
        for file in files {
            texts.push(String::from_utf8_lossy(&fs::read(file)?).into_owned());
        }
        let text = texts.join("\n");
        Ok(index::plain(&format!("{text}\n{}", decoded(&text))).to_lowercase())
    }

    pub fn repair(&mut self, kind: Repair, ids: &[String]) -> Result<Outcome, AppError> {
        self.refresh()?;
        let mut outcome = Outcome::default();
        let mut found = Findings::default();
        if kind == Repair::Links {
            self.look_at_links(&mut found)?;
        }
        if kind == Repair::Images {
            self.merge_images(ids, &mut outcome)?;
        } else {
            for id in ids {
                let fixed = match kind {
                    Repair::Unlisted => self.adopt(id),
                    Repair::Missing => self.recreate(id),
                    Repair::Maps => self.restore_map(id),
                    _ => self.create_linked(id, &found.links),
                };
                match fixed {
                    Ok(()) => outcome.done += 1,
                    Err(e) => outcome.failed.push(Failed {
                        id: id.clone(),
                        name: match entries::get(&self.db, id) {
                            Ok(entry) => entry.title,
                            Err(_) => id.clone(),
                        },
                        message: e.message,
                    }),
                }
            }
        }
        let _ = self.refresh();
        Ok(outcome)
    }

    fn adopt(&mut self, stem: &str) -> Result<(), AppError> {
        if !self.unlisted.iter().any(|known| known == stem) {
            return Err(changed("This file isn't waiting to be added any more."));
        }
        let old = self.entry_file(stem);
        if !fs::symlink_metadata(&old)?.is_file() {
            return Err(changed(
                "This is a link to a file somewhere else, so it can't be added. Put a copy of the file itself in the entries folder.",
            ));
        }
        let text = read_text(&old)?;
        let known = uuid::Uuid::parse_str(stem)
            .is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == stem);
        let id = if known {
            stem.to_string()
        } else {
            uuid::Uuid::new_v4().to_string()
        };
        let new = self.entry_file(&id);
        let title = stray_title(stem, &text);
        let added = self.insert_page(&id, EntryType::Note, &title, |_, _| {
            if known { Ok(()) } else { move_to(&old, &new) }
        });
        if let Err(e) = added {
            if !known && new.exists() {
                let _ = move_to(&new, &old);
            }
            return Err(e);
        }
        self.changed.push((id.clone(), self.files.revision(&id)));
        Ok(())
    }

    fn recreate(&mut self, id: &str) -> Result<(), AppError> {
        if id.contains(['/', '\\', ':']) || !self.missing.iter().any(|lost| lost == id) {
            return Err(changed("This entry's text file isn't missing any more."));
        }
        let file = self.entry_file(id);
        let tx = self.db.transaction()?;
        index::reindex(&tx, id, "")?;
        fs::File::create_new(&file)
            .and_then(|made| made.sync_all())
            .map_err(|e| match e.kind() {
                ErrorKind::AlreadyExists => changed(
                    "Something with this entry's file name is already in the entries folder, so it was left alone.",
                ),
                _ => e.into(),
            })?;
        let mut stamp = Stamp::of(&file)?;
        stamp.hash = Some(hash(b""));
        tx.commit()?;
        self.files.stamps.insert(id.to_string(), stamp);
        Ok(())
    }

    fn create_linked(&mut self, key: &str, links: &[LostLink]) -> Result<(), AppError> {
        let link = links
            .iter()
            .find(|link| link.key == key && link.pages.is_empty())
            .ok_or_else(|| {
                changed("No entry links to this name any more, or an entity already has it.")
            })?;
        let id = self.add_entity(&link.name, key, "other", "")?;
        self.changed.push((id.clone(), self.files.revision(&id)));
        Ok(())
    }

    fn merge_images(&mut self, ids: &[String], outcome: &mut Outcome) -> Result<(), AppError> {
        if damage(&self.db).map_or(true, |found| found.contains(BROKEN)) {
            return Err(AppError::new(
                ErrorCode::Database,
                "The campaign database is damaged, so no image was deleted.",
            ));
        }
        let root = self.path.canonicalize()?;
        let uses = uses(&self.db)?;
        let mut groups = self.same_images(&root)?;
        for id in ids {
            let Some(at) = groups.iter().position(|group| group.id == *id) else {
                outcome.failed.push(Failed {
                    id: id.clone(),
                    name: "Duplicate images".into(),
                    message: "These images have changed since the scan. Nothing was deleted."
                        .into(),
                });
                continue;
            };
            let Group { keep, spare, .. } = groups.remove(at);
            let used: Vec<&str> = [&keep]
                .into_iter()
                .chain(&spare)
                .filter_map(|picture| uses.get(picture.asset.as_ref()?))
                .flatten()
                .map(|used| used.label.as_str())
                .collect();
            for picture in &spare {
                match self.merge(&keep, picture) {
                    Ok(()) => outcome.done += 1,
                    Err(e) => outcome.failed.push(Failed {
                        id: id.clone(),
                        name: if used.is_empty() {
                            "A picture nothing uses".into()
                        } else {
                            used.join(", ")
                        },
                        message: e.message,
                    }),
                }
            }
        }
        Ok(())
    }

    fn merge(&mut self, keep: &Picture, spare: &Picture) -> Result<(), AppError> {
        let held = |file: &Path, share: u32| -> Result<(fs::File, Vec<u8>), AppError> {
            let mut open = fs::File::options()
                .read(true)
                .share_mode(share)
                .open(file)
                .map_err(|e| busy(e, "This picture is open in another program, so nothing was changed. Close it, then scan again."))?;
            let mut bytes = Vec::new();
            open.read_to_end(&mut bytes)?;
            Ok((open, bytes))
        };
        let kept = held(&keep.file, SHARE_READ)?;
        let extra = held(&spare.file, SHARE_READ | SHARE_DELETE)?;
        if kept.1 != extra.1 {
            return Err(changed(
                "These images have changed since the scan. Nothing was deleted.",
            ));
        }
        if let Some(asset) = &spare.asset {
            let tx = self.db.transaction()?;
            tx.execute(
                "UPDATE maps SET image_asset_id = ?1 WHERE image_asset_id = ?2",
                (&keep.asset, asset),
            )?;
            tx.execute("DELETE FROM assets WHERE id = ?1", [asset])?;
            tx.commit()?;
            self.images_changed = true;
        }
        fs::remove_file(&spare.file).map_err(|e| {
            busy(e, "A spare copy couldn't be deleted, because it's read-only or open in another program. Nothing is lost. Close it, then scan again.")
        })
    }

    pub fn rebuild_indexes(&mut self) -> Result<Rebuilt, AppError> {
        match self.refresh() {
            Err(e) if e.code == ErrorCode::Database => {
                index::repair_search(&self.db)?;
                self.refresh()?;
            }
            refreshed => refreshed?,
        }
        let folder = self.path.join("entries");
        let tx = self.db.transaction()?;
        let (done, kept) =
            index::rebuild(&tx, |id| read_text(&folder.join(format!("{id}.md"))).ok())?;
        tx.commit()?;
        Ok(Rebuilt { done, kept })
    }
}
