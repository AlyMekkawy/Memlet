use rusqlite::Connection;
use serde::Serialize;
use ts_rs::TS;

use super::entities;
use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Portrait {
    pub id: String,
    pub entry_id: String,
    pub primary: bool,
}

pub fn list(db: &Connection) -> Result<Vec<Portrait>, AppError> {
    let mut query = db.prepare(
        "SELECT p.asset_id, coalesce(n.entry_id, p.owner_id) AS entry, p.is_primary
         FROM portraits p
         LEFT JOIN entities n ON p.owner_kind = 'entity' AND n.id = p.owner_id
         ORDER BY entry, p.sort_order, p.rowid",
    )?;
    let mut rows: Vec<Portrait> = query
        .query_map([], |r| {
            Ok(Portrait {
                id: r.get(0)?,
                entry_id: r.get(1)?,
                primary: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    for owned in rows.chunk_by_mut(|a, b| a.entry_id == b.entry_id) {
        let first = owned.iter().position(|p| p.primary).unwrap_or(0);
        for (at, portrait) in owned.iter_mut().enumerate() {
            portrait.primary = at == first;
        }
    }
    Ok(rows)
}

pub fn insert(db: &Connection, id: &str, entry: &str) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO portraits (asset_id, owner_kind, owner_id) VALUES (?1, 'entry', ?2)",
        [id, entry],
    )?;
    Ok(())
}

pub fn delete(db: &Connection, id: &str) -> Result<(), AppError> {
    db.execute("DELETE FROM portraits WHERE asset_id = ?1", [id])?;
    Ok(())
}

pub fn arrange(db: &Connection, owned: &[Portrait]) -> Result<(), AppError> {
    let Some(first) = owned.first() else {
        return Ok(());
    };
    let (kind, owner) = match entities::of_entry(db, &first.entry_id)? {
        Some(entity) => ("entity", entity.id),
        None => ("entry", first.entry_id.clone()),
    };
    for portrait in owned {
        db.execute(
            "UPDATE portraits SET is_primary = 0 WHERE asset_id = ?1",
            [&portrait.id],
        )?;
    }
    for (order, portrait) in owned.iter().enumerate() {
        db.execute(
            "UPDATE portraits SET owner_kind = ?2, owner_id = ?3, sort_order = ?4, is_primary = ?5
             WHERE asset_id = ?1",
            (&portrait.id, kind, &owner, order as i64, portrait.primary),
        )?;
    }
    Ok(())
}
