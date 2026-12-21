use std::path::Path;

use rusqlite::{Connection, OpenFlags};

use crate::error::AppError;

pub fn open(campaign: &Path) -> Result<Connection, AppError> {
    let db = Connection::open_with_flags(
        campaign.join("campaign.sqlite"),
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    db.pragma_update(None, "foreign_keys", true)?;
    Ok(db)
}
