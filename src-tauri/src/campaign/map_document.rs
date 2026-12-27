use std::collections::HashSet;
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::Session;
use super::reconcile::hash;
use crate::error::{AppError, ErrorCode};
use crate::files::{read_text, write_atomic};
use crate::store::maps;

const FARTHEST: f64 = 50_000.0;
const LONGEST_NAME: usize = 120;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Canvas {
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum MapStyle {
    Inked,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Background {
    pub image: Option<String>,
    pub opacity: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum Terrain {
    Land,
    Water,
    Forest,
    Mountain,
    Desert,
    Urban,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum LineKind {
    River,
    Road,
    Coast,
    Border,
    Path,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum MarkerIcon {
    City,
    Town,
    Fort,
    Dungeon,
    Ruin,
    Camp,
    Landmark,
    Danger,
    Port,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum MapLink {
    EntryId(String),
    UnresolvedKey(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct MarkerImage {
    pub id: String,
    pub scale: f64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct LostMap {
    pub id: String,
    pub names: Vec<String>,
    pub parts: usize,
}

type Point = (f64, f64);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum MapElement {
    Region {
        id: String,
        name: String,
        terrain: Terrain,
        smooth: bool,
        blend: bool,
        link: Option<MapLink>,
        points: Vec<Point>,
    },
    Line {
        id: String,
        name: String,
        line: LineKind,
        smooth: bool,
        link: Option<MapLink>,
        points: Vec<Point>,
    },
    Marker {
        id: String,
        name: String,
        icon: MarkerIcon,
        x: f64,
        y: f64,
        image: Option<MarkerImage>,
        link: Option<MapLink>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct MapDocument {
    pub canvas: Canvas,
    pub style: MapStyle,
    pub background: Background,
    pub elements: Vec<MapElement>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct SavedMap {
    pub document: MapDocument,
    pub version: String,
}

fn near(n: f64) -> bool {
    n.abs() <= FARTHEST
}

impl MapElement {
    fn name(&self) -> &str {
        match self {
            Self::Region { name, .. } | Self::Line { name, .. } | Self::Marker { name, .. } => name,
        }
    }

    fn valid<'a>(&'a self, ids: &mut HashSet<&'a str>) -> bool {
        let (id, name, fits) = match self {
            Self::Region {
                id, name, points, ..
            } => (id, name, points.len() >= 3 && all_near(points)),
            Self::Line {
                id, name, points, ..
            } => (id, name, points.len() >= 2 && all_near(points)),
            Self::Marker {
                id,
                name,
                x,
                y,
                image,
                ..
            } => {
                let sized = image
                    .as_ref()
                    .is_none_or(|i| (0.4..=4.0).contains(&i.scale));
                (id, name, near(*x) && near(*y) && sized)
            }
        };
        fits && name.chars().count() <= LONGEST_NAME && !id.is_empty() && ids.insert(id)
    }
}

fn all_near(points: &[Point]) -> bool {
    points.iter().all(|(x, y)| near(*x) && near(*y))
}

impl MapDocument {
    fn valid(&self) -> bool {
        let size = |n: f64| (1.0..=FARTHEST).contains(&n);
        let mut ids = HashSet::new();
        size(self.canvas.w)
            && size(self.canvas.h)
            && (0.0..=1.0).contains(&self.background.opacity)
            && self.elements.iter().all(|e| e.valid(&mut ids))
    }
}

fn version_of(text: &str) -> String {
    hash(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

impl Session {
    fn document_file(&self, map: &str) -> Result<PathBuf, AppError> {
        maps::overlay_path(&self.db, map)?;
        if map.contains(['/', '\\', ':']) {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This map can't be drawn on, because its id isn't valid.",
            ));
        }
        Ok(self.path.join(format!("map/{map}.json")))
    }

    fn document_text(&self, map: &str) -> Result<Option<String>, AppError> {
        let file = self.document_file(map)?;
        match fs::exists(&file) {
            Ok(false) => Ok(None),
            _ => read_text(&file).map(Some),
        }
    }

    pub fn map_document(&self, map: &str) -> Result<Option<SavedMap>, AppError> {
        let Some(text) = self.document_text(map)? else {
            return Ok(None);
        };
        let damaged = |detail: Option<String>| AppError {
            detail,
            ..AppError::new(
                ErrorCode::Validation,
                "This map's drawing is damaged, or was made by a newer Memlet. Its file in the campaign's map folder was left as it is.",
            )
        };
        let document: MapDocument =
            serde_json::from_str(&text).map_err(|e| damaged(Some(e.to_string())))?;
        if !document.valid() {
            return Err(damaged(None));
        }
        Ok(Some(SavedMap {
            document,
            version: version_of(&text),
        }))
    }

    pub fn save_map_document(
        &mut self,
        map: &str,
        document: &MapDocument,
        version: Option<&str>,
    ) -> Result<String, AppError> {
        if !document.valid() {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This drawing has a part that can't be saved. Undo the last change, then try again.",
            ));
        }
        let now = self.document_text(map)?.map(|text| version_of(&text));
        if now.is_some() && now.as_deref() != version {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This map was changed somewhere else in the meantime. Open it again to see the newer one.",
            ));
        }
        let text = serde_json::to_string(document).map_err(|e| AppError {
            detail: Some(e.to_string()),
            ..AppError::new(ErrorCode::Io, "This map couldn't be saved.")
        })?;
        write_atomic(&self.document_file(map)?, &text)?;
        Ok(version_of(&text))
    }

    pub(super) fn lost_maps(&self) -> Result<Vec<LostMap>, AppError> {
        let known: HashSet<String> = maps::list(&self.db)?.into_iter().map(|m| m.id).collect();
        let mut lost = Vec::new();
        for (id, text) in self.drawings()? {
            let drawing = serde_json::from_str::<MapDocument>(&text).ok();
            let Some(drawing) = drawing.filter(|d| d.valid() && !known.contains(&id)) else {
                continue;
            };
            let names = drawing.elements.iter().map(MapElement::name);
            lost.push(LostMap {
                id,
                names: names.filter(|n| !n.is_empty()).map(Into::into).collect(),
                parts: drawing.elements.len(),
            });
        }
        lost.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(lost)
    }

    pub(super) fn drawing_texts(&self) -> std::io::Result<Vec<String>> {
        Ok(self.drawings()?.into_iter().map(|(_, text)| text).collect())
    }

    fn drawings(&self) -> std::io::Result<Vec<(String, String)>> {
        let mut texts = Vec::new();
        let folder = match fs::read_dir(self.path.join("map")) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(texts),
            folder => folder?,
        };
        for item in folder {
            let path = item?.path();
            if path.extension().is_some_and(|ext| ext == "json") {
                let id = path.file_stem().unwrap_or_default().to_string_lossy();
                let text = String::from_utf8_lossy(&fs::read(&path)?).into_owned();
                texts.push((id.into_owned(), text));
            }
        }
        Ok(texts)
    }
}
