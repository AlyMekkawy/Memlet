use std::ffi::OsStr;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Session;
use crate::error::{AppError, ErrorCode};
use crate::store::entries::{EntryType, PageKind, valid_title};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct ImportFile {
    pub path: PathBuf,
    pub name: String,
    pub title: String,
    pub head: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/", optional_fields)]
pub struct ImportItem {
    pub path: PathBuf,
    pub kind: PageKind,
    pub name: Option<String>,
    pub key: Option<String>,
    pub type_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Failed {
    pub id: String,
    pub name: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Outcome {
    pub done: usize,
    pub failed: Vec<Failed>,
}

const HEAD: usize = 300;

fn unreadable(message: &str, detail: String) -> AppError {
    AppError {
        detail: Some(detail),
        ..AppError::new(ErrorCode::Io, message)
    }
}

fn read_source(path: &Path) -> Result<String, AppError> {
    let kind = path.extension().unwrap_or_default();
    if !kind.eq_ignore_ascii_case("md") {
        return Err(AppError::new(
            ErrorCode::Validation,
            "Memlet only imports .md files.",
        ));
    }
    let bytes = fs::read(path).map_err(|e| {
        let message = match e.kind() {
            ErrorKind::NotFound => "Memlet can't find this file any more.",
            _ => "This file couldn't be read. Another program may be using it.",
        };
        unreadable(message, e.to_string())
    })?;
    String::from_utf8(bytes).map_err(|_| {
        AppError::new(
            ErrorCode::Encoding,
            "This file isn't saved as UTF-8 text. Save it as UTF-8 in your editor, then try again.",
        )
    })
}

fn lossy(part: Option<&OsStr>) -> String {
    part.unwrap_or_default().to_string_lossy().into_owned()
}

fn head(text: &str) -> String {
    let text = text.trim_start_matches('\u{feff}').trim();
    match text.char_indices().nth(HEAD) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.into(),
    }
}

pub fn preview(paths: Vec<PathBuf>) -> Vec<ImportFile> {
    let look = |path: PathBuf| {
        let text = read_source(&path);
        ImportFile {
            name: lossy(path.file_name()),
            title: lossy(path.file_stem()),
            head: text.as_deref().map(head).unwrap_or_default(),
            error: text.err().map(|e| e.message),
            path,
        }
    };
    paths.into_iter().map(look).collect()
}

impl Session {
    pub fn import(&mut self, items: Vec<ImportItem>) -> Outcome {
        let mut outcome = Outcome::default();
        for item in items {
            match self.import_file(&item) {
                Ok(id) => {
                    outcome.done += 1;
                    self.changed.push((id.clone(), self.files.revision(&id)));
                }
                Err(e) => outcome.failed.push(Failed {
                    id: item.path.to_string_lossy().into_owned(),
                    name: lossy(item.path.file_name()),
                    message: e.message,
                }),
            }
        }
        outcome
    }

    fn keep_links(&self, key: &str) -> Result<(), AppError> {
        let key = key.trim().to_lowercase();
        let named = self.list_entities()?.into_iter().find(|entity| {
            !entity.deleted && entity.key != key && entity.name.trim().to_lowercase() == key
        });
        match named {
            Some(entity) => Err(AppError::new(
                ErrorCode::KeyTaken,
                &format!(
                    "An entity is already called “{}”, and links to that name would open this file instead. Import it on its own to choose another name and lookup key.",
                    entity.name.trim()
                ),
            )),
            None => Ok(()),
        }
    }

    fn import_file(&mut self, item: &ImportItem) -> Result<String, AppError> {
        let text = read_source(&item.path)?;
        let title = lossy(item.path.file_stem());
        let kind = match item.kind {
            PageKind::Note => EntryType::Note,
            PageKind::Theory => EntryType::Theory,
            PageKind::Session => EntryType::Session,
            PageKind::Entity => {
                let name = item.name.as_ref().unwrap_or(&title);
                let key = item.key.clone().unwrap_or(name.replace(['[', ']'], ""));
                let kind = item.type_key.as_deref().unwrap_or("other");
                if item.key.is_none() {
                    self.keep_links(&key)?;
                }
                return self.add_entity(name, &key, kind, &text);
            }
        };
        self.add_page(kind, valid_title(&title)?, &text, |_, _| Ok(()))
    }
}
