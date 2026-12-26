use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};

use rusqlite::Transaction;
use serde::Serialize;
use ts_rs::TS;

use super::map_document::MapDocument;
use super::reconcile::hash;
use super::{Session, now, svg};
use crate::error::{AppError, ErrorCode};
use crate::files::{read_text, write_atomic};
use crate::store::maps::{self, MapSummary};
use crate::store::portraits::{self, Portrait};
use crate::store::{assets, entities, entries};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Refused {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct ImportedMaps {
    pub maps: Vec<MapSummary>,
    pub refused: Vec<Refused>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct MapOverlay {
    pub text: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct MadeMap {
    pub map: MapSummary,
    pub version: String,
}

const BLANK: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\x01\0\0\0\x01\x08\x06\0\0\0\x1f\x15\xc4\x89\0\0\0\x0bIDATx\xdac`\0\x02\0\0\x05\0\x01\xe9\xfa\xdc\xd8\0\0\0\0IEND\xaeB`\x82";

pub struct Image {
    pub bytes: Vec<u8>,
    ext: &'static str,
    pub mime: &'static str,
}

fn kind_of(start: &[u8]) -> Option<(&'static str, &'static str)> {
    if start.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("png", "image/png"))
    } else if start.starts_with(b"\xff\xd8\xff") {
        Some(("jpg", "image/jpeg"))
    } else if start.starts_with(b"GIF87a") || start.starts_with(b"GIF89a") {
        Some(("gif", "image/gif"))
    } else if start.starts_with(b"RIFF") && start.get(8..12) == Some(b"WEBP") {
        Some(("webp", "image/webp"))
    } else {
        None
    }
}

pub(super) fn unreadable(e: std::io::Error) -> AppError {
    let message = match e.kind() {
        ErrorKind::NotFound => "It isn't there any more.",
        _ => "It couldn't be read. Another program may be using it.",
    };
    AppError {
        detail: Some(e.to_string()),
        ..AppError::new(ErrorCode::Io, message)
    }
}

fn locked(e: AppError) -> AppError {
    AppError {
        message: format!("{} Nothing was changed.", e.message),
        ..e
    }
}

pub fn read_image(path: &Path) -> Result<Image, AppError> {
    let mut file = File::open(path).map_err(unreadable)?;
    let mut bytes = Vec::new();
    file.by_ref()
        .take(12)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    let (ext, mime) = kind_of(&bytes).ok_or_else(|| {
        AppError::new(
            ErrorCode::Validation,
            "It isn't a PNG, JPG, WebP or GIF picture.",
        )
    })?;
    file.read_to_end(&mut bytes).map_err(unreadable)?;
    Ok(Image { bytes, ext, mime })
}

pub fn read_map_file(path: &Path) -> Result<Vec<u8>, AppError> {
    let svg = path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("svg"));
    if !svg {
        return Ok(read_image(path)?.bytes);
    }
    let text = svg_text(path)?;
    svg::check(&text)?;
    Ok(text.into_bytes())
}

fn svg_text(path: &Path) -> Result<String, AppError> {
    String::from_utf8(fs::read(path).map_err(unreadable)?).map_err(|_| {
        AppError::new(
            ErrorCode::Encoding,
            "This file isn't an SVG saved as UTF-8 text. Save it as a plain SVG in your drawing program, then add it again.",
        )
    })
}

pub fn inside(campaign: &Path, relative: &str) -> Option<PathBuf> {
    let plain = Path::new(relative)
        .components()
        .all(|part| matches!(part, Component::Normal(_)));
    if !plain {
        return None;
    }
    let root = fs::canonicalize(campaign).ok()?;
    let file = fs::canonicalize(root.join(relative)).ok()?;
    ["assets", "map"]
        .iter()
        .any(|folder| file.starts_with(root.join(folder)))
        .then_some(file)
}

pub(super) fn each_file<T>(
    paths: &[PathBuf],
    mut add: impl FnMut(&Path) -> Result<T, AppError>,
) -> (Vec<T>, Vec<Refused>) {
    let mut added = Vec::new();
    let mut refused = Vec::new();
    for path in paths {
        match add(path) {
            Ok(one) => added.push(one),
            Err(e) => refused.push(Refused {
                name: path
                    .file_name()
                    .unwrap_or(path.as_os_str())
                    .to_string_lossy()
                    .into_owned(),
                reason: e.message,
            }),
        }
    }
    (added, refused)
}

impl Session {
    pub fn take_images_changed(&mut self) -> bool {
        std::mem::take(&mut self.images_changed)
    }

    pub fn image_file(&self, id: &str) -> Result<Option<PathBuf>, AppError> {
        let path = assets::path_of(&self.db, id)?;
        Ok(path.and_then(|path| inside(&self.path, &path)))
    }

    pub(super) fn identical(&self, image: &Image) -> Result<Vec<String>, AppError> {
        let same = |path: &String| {
            inside(&self.path, path).is_some_and(|file| {
                fs::metadata(&file).is_ok_and(|meta| meta.len() == image.bytes.len() as u64)
                    && fs::read(&file).is_ok_and(|bytes| bytes == image.bytes)
            })
        };
        Ok(assets::list(&self.db)?
            .into_iter()
            .filter(|(_, path)| same(path))
            .map(|(id, _)| id)
            .collect())
    }

    pub(super) fn keep_image(
        &mut self,
        known: Option<String>,
        image: &Image,
        folder: &str,
        add: impl FnOnce(&Transaction, &str) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let new = known.is_none();
        let id = known.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let relative = format!("assets/{folder}/{id}.{}", image.ext);
        let file = self.path.join(&relative);
        if new {
            write_atomic(&file, &image.bytes)?;
        }
        let added = (|| {
            let tx = self.db.transaction()?;
            if new {
                assets::insert(&tx, &id, &relative, image.mime)?;
            }
            add(&tx, &id)?;
            Ok(tx.commit()?)
        })();
        if new && added.is_err() {
            let _ = fs::remove_file(&file);
        }
        self.images_changed |= added.is_ok();
        added
    }

    pub fn list_portraits(&self) -> Result<Vec<Portrait>, AppError> {
        portraits::list(&self.db)
    }

    pub fn add_portraits(
        &mut self,
        entry: &str,
        paths: &[PathBuf],
    ) -> Result<Vec<Refused>, AppError> {
        entries::get(&self.db, entry)?;
        Ok(each_file(paths, |path| self.add_portrait(entry, path)).1)
    }

    fn add_portrait(&mut self, entry: &str, path: &Path) -> Result<(), AppError> {
        let image = read_image(path)?;
        let same = self.identical(&image)?;
        let all = self.list_portraits()?;
        if all
            .iter()
            .any(|p| p.entry_id == entry && same.contains(&p.id))
        {
            return Ok(());
        }
        let free = same.into_iter().find(|id| all.iter().all(|p| p.id != *id));
        self.keep_image(free, &image, "portraits", |tx, id| {
            let mut owned = portraits::list(tx)?;
            owned.retain(|p| p.entry_id == entry);
            owned.push(Portrait {
                id: id.into(),
                entry_id: entry.into(),
                primary: owned.is_empty(),
            });
            portraits::insert(tx, id, entry)?;
            portraits::arrange(tx, &owned)
        })
    }

    fn arrange_portraits(
        &mut self,
        id: &str,
        change: impl FnOnce(&Transaction, &mut Vec<Portrait>, usize) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let tx = self.db.transaction()?;
        let mut owned = portraits::list(&tx)?;
        let entry = owned
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.entry_id.clone());
        owned.retain(|p| Some(&p.entry_id) == entry.as_ref());
        let at = owned.iter().position(|p| p.id == id).ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "This picture isn't on the page any more.",
            )
        })?;
        change(&tx, &mut owned, at)?;
        portraits::arrange(&tx, &owned)?;
        tx.commit()?;
        self.images_changed = true;
        Ok(())
    }

    pub fn set_primary_portrait(&mut self, id: &str) -> Result<(), AppError> {
        self.arrange_portraits(id, |_, owned, at| {
            for (n, portrait) in owned.iter_mut().enumerate() {
                portrait.primary = n == at;
            }
            Ok(())
        })
    }

    pub fn move_portrait(&mut self, id: &str, later: bool) -> Result<(), AppError> {
        self.arrange_portraits(id, |_, owned, at| {
            let to = if later { at + 1 } else { at.wrapping_sub(1) };
            if to < owned.len() {
                owned.swap(at, to);
            }
            Ok(())
        })
    }

    pub fn remove_portrait(&mut self, id: &str) -> Result<(), AppError> {
        self.arrange_portraits(id, |tx, owned, at| {
            portraits::delete(tx, id)?;
            let gone = owned.remove(at);
            let next = if at < owned.len() { at } else { 0 };
            if gone.primary
                && let Some(portrait) = owned.get_mut(next)
            {
                portrait.primary = true;
            }
            Ok(())
        })
    }

    pub fn list_maps(&self) -> Result<Vec<MapSummary>, AppError> {
        maps::list(&self.db)
    }

    pub fn import_maps(&mut self, paths: &[PathBuf]) -> Result<ImportedMaps, AppError> {
        let (ids, refused) = each_file(paths, |path| self.import_map(path));
        let mut maps = self.list_maps()?;
        maps.retain(|map| ids.contains(&map.id));
        Ok(ImportedMaps { maps, refused })
    }

    pub fn add_map_picture(&mut self, path: &Path) -> Result<String, AppError> {
        let image = read_image(path)?;
        let known = self.identical(&image)?.into_iter().next();
        let mut id = String::new();
        self.keep_image(known, &image, "maps", |_, image| {
            id = image.into();
            Ok(())
        })?;
        Ok(id)
    }

    fn add_drawn_map(&mut self, id: &str, name: &str) -> Result<(), AppError> {
        let image = Image {
            bytes: BLANK.into(),
            ext: "png",
            mime: "image/png",
        };
        let known = self.identical(&image)?.into_iter().next();
        let now = now()?;
        self.keep_image(known, &image, "maps", |tx, image| {
            maps::insert(tx, id, name, image, &now)?;
            maps::rename(tx, id, name)
        })
    }

    pub(super) fn restore_map(&mut self, id: &str) -> Result<(), AppError> {
        if !self.lost_maps()?.iter().any(|map| map.id == id) {
            return Err(AppError::new(
                ErrorCode::NotFound,
                "This map isn't waiting to be brought back any more.",
            ));
        }
        let taken: Vec<String> = self.list_maps()?.into_iter().map(|m| m.name).collect();
        let name = std::iter::once("Restored Map".to_string())
            .chain((2..).map(|n| format!("Restored Map {n}")))
            .find(|name| !taken.contains(name))
            .unwrap_or_default();
        self.add_drawn_map(id, &name)
    }

    pub fn create_map(&mut self, name: &str, document: &MapDocument) -> Result<MadeMap, AppError> {
        let id = uuid::Uuid::new_v4().to_string();
        self.add_drawn_map(&id, name)?;
        let version = self.save_map_document(&id, document, None);
        if version.is_err() {
            maps::delete(&self.db, &id)?;
        }
        let mut all = self.list_maps()?;
        all.retain(|map| map.id == id);
        Ok(MadeMap {
            version: version?,
            map: all.remove(0),
        })
    }

    fn import_map(&mut self, path: &Path) -> Result<String, AppError> {
        let image = read_image(path)?;
        let known = self.identical(&image)?.into_iter().next();
        let id = uuid::Uuid::new_v4().to_string();
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let name = Some(stem.trim())
            .filter(|name| !name.is_empty())
            .unwrap_or("Map");
        let now = now()?;
        self.keep_image(known, &image, "maps", |tx, image| {
            maps::insert(tx, &id, name, image, &now)
        })?;
        Ok(id)
    }

    pub fn rename_map(&mut self, id: &str, name: &str) -> Result<(), AppError> {
        maps::rename(&self.db, id, name)?;
        self.images_changed = true;
        Ok(())
    }

    pub fn remove_map(&mut self, id: &str) -> Result<(), AppError> {
        maps::delete(&self.db, id)?;
        self.images_changed = true;
        Ok(())
    }

    fn overlay_file(&self, map: &str) -> Result<PathBuf, AppError> {
        maps::overlay_path(&self.db, map)?
            .and_then(|path| inside(&self.path, &path))
            .ok_or_else(|| {
                AppError::new(
                    ErrorCode::NotFound,
                    "This map's SVG file is missing from the campaign's map folder. Put it back, or add an SVG again.",
                )
            })
    }

    pub fn overlay(&self, map: &str) -> Result<MapOverlay, AppError> {
        let text = read_text(&self.overlay_file(map)?)?;
        let version = hash(text.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Ok(MapOverlay { text, version })
    }

    pub fn set_overlay(&mut self, map: &str, path: &Path) -> Result<Option<String>, AppError> {
        let known = maps::overlay_path(&self.db, map)?;
        let text = svg_text(path)?;
        svg::check(&text)?;
        if map.contains(['/', '\\', ':']) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This map can't have an SVG, because its id isn't valid.",
            ));
        }
        let relative = format!("map/{map}.svg");
        let file = self.path.join(&relative);
        let old = match fs::read(&file) {
            Err(e) if e.kind() == ErrorKind::NotFound => None,
            old => Some(old?),
        };
        let mut kept = None;
        if let Some(old) = &old
            && *old != text.as_bytes()
        {
            let name = format!("{map}.replaced-{}.svg", now()?.replace(':', "-"));
            write_atomic(&file.with_file_name(&name), old)?;
            kept = Some(name);
        }
        if let Err(e) = write_atomic(&file, &text) {
            if let Some(name) = kept {
                let _ = fs::remove_file(file.with_file_name(name));
            }
            return Err(locked(e));
        }
        if known.as_ref() != Some(&relative)
            && let Err(e) = maps::set_overlay(&self.db, map, &relative)
        {
            if old.is_none() {
                let _ = fs::remove_file(&file);
            }
            return Err(e);
        }
        self.images_changed = true;
        Ok(kept)
    }

    pub fn link_region(
        &mut self,
        map: &str,
        region: usize,
        key: Option<&str>,
        version: &str,
    ) -> Result<(), AppError> {
        let key = key.map(entities::valid_key).transpose()?;
        if let Some(key) = &key
            && !self
                .list_entities()?
                .iter()
                .any(|e| !e.deleted && e.key == *key)
        {
            return Err(AppError::new(
                ErrorCode::Validation,
                "No entity has this lookup key any more. Pick another.",
            ));
        }
        self.settle()?;
        let now = self.overlay(map)?;
        if now.version != version {
            self.images_changed = true;
            return Err(AppError::new(
                ErrorCode::Validation,
                "This map's SVG file was changed in the meantime. Check the region, then try again.",
            ));
        }
        let text = svg::set_link(&now.text, region, key.as_deref())?;
        if text != now.text {
            write_atomic(&self.overlay_file(map)?, &text).map_err(locked)?;
            self.images_changed = true;
        }
        Ok(())
    }
}
