use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use ts_rs::TS;

use crate::error::{AppError, ErrorCode};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct MapSummary {
    pub id: String,
    pub name: String,
    pub image_id: String,
    pub overlay: bool,
}

fn gone() -> AppError {
    AppError::new(
        ErrorCode::NotFound,
        "This map isn't in the campaign any more.",
    )
}

pub fn list(db: &Connection) -> Result<Vec<MapSummary>, AppError> {
    let mut query = db.prepare(
        "SELECT id, name, image_asset_id, overlay_path IS NOT NULL FROM maps
         ORDER BY created_at, rowid",
    )?;
    let rows = query
        .query_map([], |r| {
            Ok(MapSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                image_id: r.get(2)?,
                overlay: r.get(3)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn overlays(db: &Connection) -> Result<Vec<(String, String)>, AppError> {
    let mut query = db.prepare(
        "SELECT min(name), overlay_path FROM maps WHERE overlay_path IS NOT NULL
         GROUP BY overlay_path",
    )?;
    let rows = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn overlay_path(db: &Connection, id: &str) -> Result<Option<String>, AppError> {
    db.query_row("SELECT overlay_path FROM maps WHERE id = ?1", [id], |r| {
        r.get(0)
    })
    .optional()?
    .ok_or_else(gone)
}

pub fn insert(
    db: &Connection,
    id: &str,
    name: &str,
    image: &str,
    created_at: &str,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO maps (id, name, image_asset_id, created_at) VALUES (?1, ?2, ?3, ?4)",
        (id, name, image, created_at),
    )?;
    Ok(())
}

fn one(changed: usize) -> Result<(), AppError> {
    (changed > 0).then_some(()).ok_or_else(gone)
}

pub fn rename(db: &Connection, id: &str, name: &str) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::new(ErrorCode::Validation, "Give the map a name."));
    }
    one(db.execute("UPDATE maps SET name = ?2 WHERE id = ?1", [id, name])?)
}

pub fn set_overlay(db: &Connection, id: &str, path: &str) -> Result<(), AppError> {
    one(db.execute(
        "UPDATE maps SET overlay_path = ?2 WHERE id = ?1",
        [id, path],
    )?)
}

pub fn delete(db: &Connection, id: &str) -> Result<(), AppError> {
    one(db.execute("DELETE FROM maps WHERE id = ?1", [id])?)
}
