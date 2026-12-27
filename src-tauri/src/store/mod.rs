pub mod assets;
pub mod entities;
pub mod entries;
pub mod index;
pub mod maps;
pub mod portraits;
pub mod schema;
pub mod search;
pub mod upgrade;

use std::path::Path;

use rusqlite::{Connection, OpenFlags};

use crate::error::AppError;

pub fn open(campaign: &Path) -> Result<Connection, AppError> {
    let db = Connection::open_with_flags(
        campaign.join("campaign.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.pragma_update(None, "foreign_keys", true)?;
    db.execute_batch(
        "CREATE TEMP TABLE newest_notes (entry_id TEXT PRIMARY KEY, text TEXT NOT NULL)",
    )?;
    Ok(db)
}

pub fn open_read_only(campaign: &Path) -> Result<Connection, AppError> {
    Ok(Connection::open_with_flags(
        campaign.join("campaign.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?)
}

pub fn create(
    campaign: &Path,
    id: &str,
    name: &str,
    created_at: &str,
) -> Result<Connection, AppError> {
    let mut db = Connection::open_with_flags(
        campaign.join("campaign.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE
            | OpenFlags::SQLITE_OPEN_CREATE
            | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    let tx = db.transaction()?;
    tx.execute_batch(schema::SCHEMA)?;
    tx.execute(
        "INSERT INTO campaigns (id, name, created_at) VALUES (?1, ?2, ?3)",
        (id, name, created_at),
    )?;
    tx.pragma_update(None, "user_version", crate::campaign::DATA_VERSION)?;
    tx.commit()?;
    Ok(db)
}
