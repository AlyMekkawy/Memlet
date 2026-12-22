use rusqlite::{Connection, OptionalExtension};
use serde::Serialize;
use ts_rs::TS;

use crate::error::{AppError, ErrorCode};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntitySummary {
    pub id: String,
    pub entry_id: String,
    pub name: String,
    pub key: String,
    pub type_key: String,
    pub description: String,
    pub deleted: bool,
}

const SUMMARY: &str = "SELECT id, entry_id, display_name, lookup_key, type_key,
    visual_description, deleted FROM entities";

fn summary(r: &rusqlite::Row) -> rusqlite::Result<EntitySummary> {
    let (id, key): (String, String) = (r.get(0)?, r.get(3)?);
    let key = key
        .strip_suffix(&freed("", &id))
        .map(String::from)
        .unwrap_or(key);
    Ok(EntitySummary {
        id,
        entry_id: r.get(1)?,
        name: r.get(2)?,
        key,
        type_key: r.get(4)?,
        description: r.get(5)?,
        deleted: r.get(6)?,
    })
}

fn freed(key: &str, id: &str) -> String {
    format!("{key}#{id}")
}

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::Validation, message)
}

pub fn list(db: &Connection) -> Result<Vec<EntitySummary>, AppError> {
    let mut query = db.prepare(SUMMARY)?;
    let rows = query.query_map([], summary)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn of_entry(db: &Connection, entry: &str) -> Result<Option<EntitySummary>, AppError> {
    Ok(db
        .query_row(&format!("{SUMMARY} WHERE entry_id = ?1"), [entry], summary)
        .optional()?)
}

pub fn valid_key(key: &str) -> Result<String, AppError> {
    let key = key.trim().to_lowercase();
    if key.is_empty() {
        return Err(invalid("Give the entity a lookup key."));
    }
    if key.contains(['[', ']', '\n', '\r']) {
        return Err(invalid("A lookup key can't contain [ or ]."));
    }
    Ok(key)
}

pub fn valid_type(db: &Connection, key: &str) -> Result<(), AppError> {
    let known: bool = db.query_row(
        "SELECT EXISTS (SELECT 1 FROM entity_types WHERE key = ?1 AND deleted = 0)",
        [key],
        |r| r.get(0),
    )?;
    known
        .then_some(())
        .ok_or_else(|| invalid("Pick one of the listed entity types."))
}

pub fn claim_key(db: &Connection, key: &str, owner: Option<&str>) -> Result<(), AppError> {
    let holder: Option<(String, String, bool)> = db
        .query_row(
            "SELECT id, display_name, deleted FROM entities WHERE lookup_key = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match holder {
        Some((id, ..)) if owner == Some(id.as_str()) => Ok(()),
        Some((_, name, false)) => Err(AppError::new(
            ErrorCode::KeyTaken,
            &format!("The lookup key “{key}” already belongs to {name}. Choose another."),
        )),
        Some((id, _, true)) => set_key(db, &id, &freed(key, &id)),
        None => Ok(()),
    }
}

pub fn set_key(db: &Connection, id: &str, key: &str) -> Result<(), AppError> {
    db.execute(
        "UPDATE entities SET lookup_key = ?2 WHERE id = ?1",
        (id, key),
    )?;
    Ok(())
}

pub fn insert(
    db: &Connection,
    entry: &str,
    name: &str,
    key: &str,
    type_key: &str,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO entities (id, display_name, lookup_key, type_key, entry_id)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        (uuid::Uuid::new_v4().to_string(), name, key, type_key, entry),
    )?;
    Ok(())
}
