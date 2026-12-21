use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use crate::error::{AppError, ErrorCode};
use crate::store;

pub const DATA_VERSION: i64 = 3;

const SUBFOLDERS: [&str; 5] = [
    "entries",
    "assets/portraits",
    "assets/maps",
    "assets/generated",
    "map",
];

pub struct Session {
    pub path: PathBuf,
    pub db: Connection,
}

pub fn open(path: &Path) -> Result<Session, AppError> {
    check(path)?;
    for dir in SUBFOLDERS {
        fs::create_dir_all(path.join(dir))?;
    }
    Ok(Session {
        path: path.to_path_buf(),
        db: store::open(path)?,
    })
}

pub fn check(path: &Path) -> Result<(), AppError> {
    let db_file = path.join("campaign.sqlite");
    if !db_file.is_file() {
        return Err(not_a_campaign());
    }
    if fs::metadata(&db_file)?.permissions().readonly() {
        return Err(AppError::new(
            ErrorCode::ReadOnly,
            "This campaign can't be changed because its files are read-only.",
        ));
    }
    let db = store::open(path)?;
    let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))?;
    if tables == 0 {
        return Err(not_a_campaign());
    }
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > DATA_VERSION {
        return Err(AppError::new(
            ErrorCode::NewerVersion,
            "This campaign was made by a newer version of Memlet. Update Memlet to open it.",
        ));
    }
    Ok(())
}

fn not_a_campaign() -> AppError {
    AppError::new(
        ErrorCode::NotACampaign,
        "This folder is not a Memlet campaign. A campaign folder contains a file named campaign.sqlite.",
    )
}
