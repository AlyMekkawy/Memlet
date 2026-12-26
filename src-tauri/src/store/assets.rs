use rusqlite::{Connection, OptionalExtension};

use crate::error::AppError;

pub fn list(db: &Connection) -> Result<Vec<(String, String)>, AppError> {
    let mut query = db.prepare("SELECT id, relative_path FROM assets ORDER BY rowid")?;
    let rows = query
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn path_of(db: &Connection, id: &str) -> Result<Option<String>, AppError> {
    Ok(db
        .query_row(
            "SELECT relative_path FROM assets WHERE id = ?1",
            [id],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn avatars(db: &Connection, removed: bool) -> Result<Vec<String>, AppError> {
    let mut query = db.prepare(
        "SELECT id FROM assets
         WHERE relative_path LIKE 'assets/avatars/%' AND (origin = 'removed') = ?1 ORDER BY rowid",
    )?;
    let rows = query
        .query_map([removed], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn set_removed(db: &Connection, id: &str, removed: bool) -> Result<(), AppError> {
    let origin = if removed { "removed" } else { "uploaded" };
    db.execute("UPDATE assets SET origin = ?1 WHERE id = ?2", (origin, id))?;
    Ok(())
}

pub fn insert(db: &Connection, id: &str, path: &str, mime: &str) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO assets (id, relative_path, mime, origin) VALUES (?1, ?2, ?3, 'uploaded')",
        (id, path, mime),
    )?;
    Ok(())
}
