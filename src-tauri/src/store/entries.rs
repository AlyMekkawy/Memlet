use rusqlite::{Connection, OptionalExtension, Row, types::FromSql, types::FromSqlError};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppError, ErrorCode};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum EntryType {
    Note,
    Theory,
    Session,
}

impl EntryType {
    pub fn as_str(self) -> &'static str {
        match self {
            EntryType::Note => "note",
            EntryType::Theory => "theory",
            EntryType::Session => "session",
        }
    }
}

impl FromSql for EntryType {
    fn column_result(value: rusqlite::types::ValueRef<'_>) -> Result<Self, FromSqlError> {
        match value.as_str()? {
            "note" => Ok(EntryType::Note),
            "theory" => Ok(EntryType::Theory),
            "session" => Ok(EntryType::Session),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct EntrySummary {
    pub id: String,
    pub title: String,
    #[serde(rename = "type")]
    pub entry_type: EntryType,
    pub deleted: bool,
    pub updated_at: String,
    pub status: Option<String>,
    #[ts(type = "number | null")]
    pub session_number: Option<i64>,
    pub session_date: Option<String>,
    pub mood: Option<u8>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Reflection {
    pub mood: Option<u8>,
    pub standout: String,
    pub next_time: String,
    pub notes: String,
}

const SUMMARY: &str = "SELECT e.id, e.title, e.type, e.deleted, e.updated_at, t.status,
    s.session_number, s.session_date, r.mood
  FROM entries e
  LEFT JOIN theories t ON t.entry_id = e.id
  LEFT JOIN sessions s ON s.entry_id = e.id
  LEFT JOIN session_reflections r ON r.entry_id = e.id";

fn summary(r: &Row) -> rusqlite::Result<EntrySummary> {
    Ok(EntrySummary {
        id: r.get(0)?,
        title: r.get(1)?,
        entry_type: r.get(2)?,
        deleted: r.get(3)?,
        updated_at: r.get(4)?,
        status: r.get(5)?,
        session_number: r.get(6)?,
        session_date: r.get(7)?,
        mood: r.get(8)?,
    })
}

pub fn list(db: &Connection) -> Result<Vec<EntrySummary>, AppError> {
    let mut query = db.prepare(&format!("{SUMMARY} ORDER BY e.updated_at DESC, e.id"))?;
    let rows = query.query_map([], summary)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn get(db: &Connection, id: &str) -> Result<EntrySummary, AppError> {
    db.query_row(&format!("{SUMMARY} WHERE e.id = ?1"), [id], summary)
        .optional()?
        .ok_or_else(|| {
            AppError::new(
                ErrorCode::NotFound,
                "This entry isn't in the campaign any more.",
            )
        })
}

pub fn reflection(db: &Connection, id: &str) -> Result<Reflection, AppError> {
    Ok(db
        .query_row(
            "SELECT mood, standout, next_time, notes FROM session_reflections WHERE entry_id = ?1",
            [id],
            |r| {
                Ok(Reflection {
                    mood: r.get(0)?,
                    standout: r.get(1)?,
                    next_time: r.get(2)?,
                    notes: r.get(3)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

pub fn valid_title(title: &str) -> Result<&str, AppError> {
    match title.trim() {
        "" => Err(AppError::new(
            ErrorCode::Validation,
            "Give the entry a title.",
        )),
        title => Ok(title),
    }
}

pub fn insert(
    db: &Connection,
    id: &str,
    entry_type: EntryType,
    title: &str,
    now: &str,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO entries (id, title, type, deleted, created_at, updated_at)
         VALUES (?1, ?2, ?3, 0, ?4, ?4)",
        (id, title, entry_type.as_str(), now),
    )?;
    if entry_type == EntryType::Session {
        db.execute(
            "INSERT INTO sessions (entry_id, session_number)
             SELECT ?1, coalesce(max(session_number) + 1, 0) FROM sessions",
            [id],
        )?;
    }
    add_details(db, id, entry_type)
}

pub fn set_type(
    db: &Connection,
    id: &str,
    entry_type: EntryType,
    now: &str,
) -> Result<(), AppError> {
    db.execute(
        "UPDATE entries SET type = ?2, updated_at = ?3 WHERE id = ?1",
        (id, entry_type.as_str(), now),
    )?;
    add_details(db, id, entry_type)
}

fn add_details(db: &Connection, id: &str, entry_type: EntryType) -> Result<(), AppError> {
    let table = match entry_type {
        EntryType::Note => return Ok(()),
        EntryType::Theory => "theories",
        EntryType::Session => "sessions",
    };
    db.execute(
        &format!("INSERT OR IGNORE INTO {table} (entry_id) VALUES (?1)"),
        [id],
    )?;
    Ok(())
}

pub fn set_deleted(db: &Connection, id: &str, deleted: bool) -> Result<(), AppError> {
    db.execute(
        "UPDATE entries SET deleted = ?2 WHERE id = ?1",
        (id, deleted),
    )?;
    db.execute(
        "UPDATE entities SET deleted = ?2 WHERE entry_id = ?1",
        (id, deleted),
    )?;
    Ok(())
}
