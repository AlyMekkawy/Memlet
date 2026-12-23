use std::collections::HashMap;
use std::path::Path;

use rusqlite::config::DbConfig;
use rusqlite::{Connection, TransactionBehavior};

use super::schema::SCHEMA;
use crate::campaign::DATA_VERSION;
use crate::error::{AppError, ErrorCode};

const REBUILD_SESSIONS: &str = r#"CREATE TABLE sessions_v3 (
          entry_id TEXT PRIMARY KEY REFERENCES entries(id),
          session_number INTEGER CHECK(session_number IS NULL OR session_number >= 0),
          session_date TEXT
        );
INSERT INTO sessions_v3 (entry_id, session_number, session_date)
  SELECT entry_id, session_number, session_date FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_v3 RENAME TO sessions;
"#;

pub fn run(campaign: &Path, version: i64) -> Result<(), AppError> {
    let mut db = super::open(campaign)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
    db.pragma_update(None, "cache_spill", false)?;
    db.pragma_update(None, "foreign_keys", false)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (rows, loose) = (row_counts(&tx)?, loose_rows(&tx)?);
    if version < 2 {
        let missing = SCHEMA
            .replace("TABLE ", "TABLE IF NOT EXISTS ")
            .replace("INDEX ", "INDEX IF NOT EXISTS ")
            .replace("INSERT INTO", "INSERT OR IGNORE INTO");
        if version == 0 {
            tx.execute_batch(&missing)?;
        }
        for table in missing
            .lines()
            .filter(|l| l.contains(" session_reflections "))
        {
            tx.execute_batch(table)?;
        }
    }
    tx.execute_batch(REBUILD_SESSIONS)?;
    tx.pragma_update(None, "user_version", DATA_VERSION)?;
    let now = row_counts(&tx)?;
    if rows.iter().any(|(table, n)| now.get(table) < Some(n)) || loose_rows(&tx)? > loose {
        return Err(AppError::new(
            ErrorCode::Database,
            "Some of its content would have been lost.",
        ));
    }
    if !is_sound(&tx)? {
        return Err(AppError::new(
            ErrorCode::Database,
            "Its database is damaged.",
        ));
    }
    tx.commit()?;
    let _ = db.pragma_update(None, "journal_mode", "DELETE");
    Ok(())
}

fn row_counts(db: &Connection) -> Result<HashMap<String, i64>, AppError> {
    let mut query = db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL %'",
    )?;
    let tables: Vec<String> = query
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let count = |table: String| {
        let sql = format!("SELECT count(*) FROM \"{}\"", table.replace('"', "\"\""));
        Ok((table, db.query_row(&sql, [], |r| r.get(0))?))
    };
    tables.into_iter().map(count).collect()
}

fn loose_rows(db: &Connection) -> Result<i64, AppError> {
    Ok(
        db.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
            r.get(0)
        })?,
    )
}

fn is_sound(db: &Connection) -> Result<bool, AppError> {
    let mut query = db.prepare("PRAGMA quick_check")?;
    let found: Vec<String> = query
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(found
        .iter()
        .all(|line| line == "ok" || line.contains("entry_search")))
}
