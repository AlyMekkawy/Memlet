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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum PageKind {
    Note,
    Theory,
    Session,
    Entity,
}

impl PageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PageKind::Note => "note",
            PageKind::Theory => "theory",
            PageKind::Session => "session",
            PageKind::Entity => "entity",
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
    pub is_entity: bool,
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
    s.session_number, s.session_date, r.mood,
    EXISTS (SELECT 1 FROM entities n WHERE n.entry_id = e.id)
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
        is_entity: r.get(9)?,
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

pub fn mentions(db: &Connection, entity_entry: &str) -> Result<Vec<EntrySummary>, AppError> {
    let mut query = db.prepare(&format!(
        "{SUMMARY} WHERE e.deleted = 0 AND e.id IN (
           SELECT source_entry_id FROM entry_references f
           JOIN entities n ON n.id = f.target_entity_id WHERE n.entry_id = ?1)
         ORDER BY e.updated_at DESC, e.id"
    ))?;
    let rows = query
        .query_map([entity_entry], summary)?
        .collect::<Result<_, _>>()?;
    Ok(rows)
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
        "" => Err(invalid("Give the entry a title.")),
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
             SELECT ?1, coalesce(max(session_number) + 1, 0) FROM sessions WHERE session_number < ?2",
            (id, MAX_NUMBER),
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

fn invalid(message: &str) -> AppError {
    AppError::new(ErrorCode::Validation, message)
}

pub fn valid_status(status: &str) -> Result<(), AppError> {
    if ["open", "supported", "disproved", "uncertain"].contains(&status) {
        Ok(())
    } else {
        Err(invalid("That isn't a theory status."))
    }
}

const MAX_NUMBER: i64 = 9_007_199_254_740_991;

pub fn valid_number(number: f64) -> Result<i64, AppError> {
    if number.fract() == 0.0 && (0.0..=MAX_NUMBER as f64).contains(&number) {
        Ok(number as i64)
    } else {
        Err(invalid("A session number is a whole number, 0 or more."))
    }
}

pub fn valid_date(date: &str) -> Result<(), AppError> {
    let shaped = date.len() == 10
        && date.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        });
    shaped
        .then(|| {
            let month = time::Month::try_from(date[5..7].parse::<u8>().ok()?).ok()?;
            let (year, day) = (date[..4].parse().ok()?, date[8..].parse().ok()?);
            time::Date::from_calendar_date(year, month, day).ok()
        })
        .flatten()
        .map(|_| ())
        .ok_or_else(|| invalid("That date doesn't exist."))
}

pub fn touch(db: &Connection, id: &str, now: &str) -> Result<(), AppError> {
    db.execute(
        "UPDATE entries SET updated_at = ?2 WHERE id = ?1",
        (id, now),
    )?;
    Ok(())
}

pub fn touch_outside(db: &Connection, id: &str, edited: &str) -> Result<(), AppError> {
    db.execute(
        "UPDATE entries SET updated_at = ?2 WHERE id = ?1 AND updated_at < ?2",
        (id, edited),
    )?;
    Ok(())
}

pub fn set_title(db: &Connection, id: &str, title: &str) -> Result<(), AppError> {
    db.execute("UPDATE entries SET title = ?2 WHERE id = ?1", (id, title))?;
    db.execute(
        "UPDATE entities SET display_name = ?2 WHERE entry_id = ?1",
        (id, title),
    )?;
    Ok(())
}

pub fn set_status(db: &Connection, id: &str, status: &str) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO theories (entry_id, status) VALUES (?1, ?2)
         ON CONFLICT(entry_id) DO UPDATE SET status = excluded.status",
        (id, status),
    )?;
    Ok(())
}

pub fn set_session(
    db: &Connection,
    id: &str,
    number: Option<i64>,
    date: Option<&str>,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO sessions (entry_id, session_number, session_date) VALUES (?1, ?2, ?3)
         ON CONFLICT(entry_id) DO UPDATE
         SET session_number = excluded.session_number, session_date = excluded.session_date",
        (id, number, date),
    )?;
    Ok(())
}

pub fn set_reflection(
    db: &Connection,
    id: &str,
    reflection: &Reflection,
    now: &str,
) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO session_reflections (entry_id, mood, standout, next_time, notes, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(entry_id) DO UPDATE SET mood = excluded.mood, standout = excluded.standout,
           next_time = excluded.next_time, notes = excluded.notes, updated_at = excluded.updated_at",
        (
            id,
            reflection.mood,
            &reflection.standout,
            &reflection.next_time,
            &reflection.notes,
            now,
        ),
    )?;
    Ok(())
}
