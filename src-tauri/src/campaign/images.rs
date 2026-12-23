use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};

use rusqlite::Transaction;
use serde::Serialize;
use ts_rs::TS;

use super::Session;
use crate::error::{AppError, ErrorCode};
use crate::files::write_atomic;
use crate::store::portraits::{self, Portrait};
use crate::store::{assets, entries};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Refused {
    pub name: String,
    pub reason: String,
}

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
}
