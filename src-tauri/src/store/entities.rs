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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntityType {
    pub key: String,
    pub name: String,
    pub built_in: bool,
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

pub fn names(db: &Connection) -> Result<Vec<String>, AppError> {
    let mut query = db.prepare(
        "SELECT display_name FROM entities e WHERE deleted = 0 ORDER BY
        (SELECT count(*) FROM entry_references r WHERE r.target_entity_id = e.id) DESC,
        lower(display_name)",
    )?;
    let rows = query.query_map([], |r| r.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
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

pub fn check_key(db: &Connection, key: &str, owner: Option<&str>) -> Result<(), AppError> {
    holder(db, key, owner).map(|_| ())
}

pub fn claim_key(db: &Connection, key: &str, owner: Option<&str>) -> Result<(), AppError> {
    match holder(db, key, owner)? {
        Some(id) => set_key(db, &id, &freed(key, &id)),
        None => Ok(()),
    }
}

fn holder(db: &Connection, key: &str, owner: Option<&str>) -> Result<Option<String>, AppError> {
    let holder: Option<(String, String, bool)> = db
        .query_row(
            "SELECT id, display_name, deleted FROM entities WHERE lookup_key = ?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match holder {
        Some((id, ..)) if owner == Some(id.as_str()) => Ok(None),
        Some((_, name, false)) => Err(AppError::new(
            ErrorCode::KeyTaken,
            &format!("The lookup key “{key}” already belongs to {name}. Choose another."),
        )),
        Some((id, _, true)) => Ok(Some(id)),
        None => Ok(None),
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

pub fn set_facts(
    db: &Connection,
    id: &str,
    type_key: &str,
    description: &str,
) -> Result<(), AppError> {
    db.execute(
        "UPDATE entities SET type_key = ?2, visual_description = ?3 WHERE id = ?1",
        (id, type_key, description),
    )?;
    Ok(())
}

pub fn types(db: &Connection) -> Result<Vec<EntityType>, AppError> {
    let mut query = db.prepare(
        "SELECT key, name, built_in FROM entity_types WHERE deleted = 0
         ORDER BY built_in DESC, CASE built_in WHEN 1 THEN rowid END, name COLLATE NOCASE",
    )?;
    let rows = query
        .query_map([], |r| {
            Ok(EntityType {
                key: r.get(0)?,
                name: r.get(1)?,
                built_in: r.get(2)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

fn custom_type(db: &Connection, key: &str) -> Result<(), AppError> {
    match types(db)?.into_iter().find(|t| t.key == key) {
        Some(found) if !found.built_in => Ok(()),
        Some(_) => Err(invalid("The built-in types can't be changed.")),
        None => Err(invalid("That entity type doesn't exist any more.")),
    }
}

pub fn save_type(db: &Connection, key: Option<&str>, name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(invalid("Give the type a name."));
    }
    if let Some(key) = key {
        custom_type(db, key)?;
    }
    let live = types(db)?;
    let same = |t: &EntityType| t.name.to_lowercase() == name.to_lowercase();
    if live.iter().any(|t| Some(t.key.as_str()) != key && same(t)) {
        return Err(invalid("There is already a type with this name."));
    }
    let key = key.map(String::from).unwrap_or_else(|| {
        let base = type_key(name);
        let mut key = base.clone();
        let mut n = 2;
        while live.iter().any(|t| t.key == key) {
            key = format!("{base}-{n}");
            n += 1;
        }
        key
    });
    db.execute(
        "INSERT INTO entity_types (key, name) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET name = excluded.name, deleted = 0",
        (&key, name),
    )?;
    Ok(key)
}

fn type_key(name: &str) -> String {
    let words: Vec<&str> = name
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|word| !word.is_empty())
        .collect();
    match words.join("-").to_lowercase() {
        key if key.is_empty() => "type".into(),
        key => key,
    }
}

pub fn delete_type(db: &Connection, key: &str) -> Result<(), AppError> {
    custom_type(db, key)?;
    let users: i64 = db.query_row(
        "SELECT count(*) FROM entities WHERE type_key = ?1 AND deleted = 0",
        [key],
        |r| r.get(0),
    )?;
    if users > 0 {
        let entities = if users == 1 {
            "entity uses"
        } else {
            "entities use"
        };
        return Err(invalid(&format!(
            "{users} {entities} this type. Give them another type first."
        )));
    }
    db.execute("UPDATE entity_types SET deleted = 1 WHERE key = ?1", [key])?;
    Ok(())
}

pub fn revive_type(db: &Connection, key: &str) -> Result<(), AppError> {
    db.execute("UPDATE entity_types SET deleted = 0 WHERE key = ?1", [key])?;
    Ok(())
}
