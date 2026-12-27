use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::ErrorKind;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

pub mod images;
pub mod import;
pub mod map_document;
mod reconcile;
pub mod recovery;
mod rename;
pub mod save;
mod svg;
pub mod timing;
pub mod versions;

use reconcile::FileTable;

use crate::error::{AppError, ErrorCode, primary_code};
use crate::files::write_atomic;
use crate::store;

pub const DATA_VERSION: i64 = 3;

const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;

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
    pub unlisted: Vec<String>,
    pub missing: Vec<String>,
    files: FileTable,
    changed: Vec<(String, u64)>,
    images_changed: bool,
    pub upgraded: Option<String>,
    _lock: File,
}

pub fn open(path: &Path) -> Result<Session, AppError> {
    let version = check(path)?;
    let lock = take_lock(path)?;
    let mut upgraded = None;
    if version < DATA_VERSION {
        let backup = back_up(path, version)?;
        store::upgrade::run(path, version).map_err(|e| not_upgraded(e, &backup))?;
        upgraded = Some(backup);
    }
    let mut session = Session {
        path: path.to_path_buf(),
        db: store::open(path)?,
        unlisted: Vec::new(),
        missing: Vec::new(),
        files: FileTable::default(),
        changed: Vec::new(),
        images_changed: false,
        upgraded,
        _lock: lock,
    };
    session.settle_in()?;
    if version == 0 {
        let _ = session.rebuild_indexes();
    }
    Ok(session)
}

impl Session {
    fn settle_in(&mut self) -> Result<Vec<(String, u64)>, AppError> {
        for dir in SUBFOLDERS {
            fs::create_dir_all(self.path.join(dir))?;
        }
        let _ = self.finish_renames();
        match self.reconcile() {
            Err(e) if e.code == ErrorCode::Database => Ok(Vec::new()),
            found => found,
        }
    }

    pub fn reopen(&mut self) -> Result<(), AppError> {
        let outside = self.settle_in()?;
        self.changed.extend(outside);
        Ok(())
    }
}

pub fn create(parent: &Path, name: &str) -> Result<Session, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::new(
            ErrorCode::Validation,
            "Give the campaign a name.",
        ));
    }
    let folder = parent.join(folder_name(name));
    if folder.exists() {
        return Err(AppError::new(
            ErrorCode::TargetExists,
            "A folder with this name already exists there. Choose another name or place.",
        ));
    }
    fs::create_dir(&folder)?;
    let made = (|| {
        let created_at = now()?;
        drop(store::create(
            &folder,
            &uuid::Uuid::new_v4().to_string(),
            name,
            &created_at,
        )?);
        open(&folder)
    })();
    if made.is_err() {
        let _ = fs::remove_dir_all(&folder);
    }
    made
}

pub fn now() -> Result<String, AppError> {
    timestamp(time::OffsetDateTime::now_utc())
}

fn timestamp(at: time::OffsetDateTime) -> Result<String, AppError> {
    at.format(time::macros::format_description!(
        "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
    ))
    .map_err(|e| AppError {
        detail: Some(e.to_string()),
        ..AppError::new(
            ErrorCode::Io,
            "Windows gave a date Memlet can't use. Check your computer's clock, then try again.",
        )
    })
}

pub fn folder_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '-'
            } else {
                c
            }
        })
        .collect();
    let kept = safe.trim_end_matches(['.', ' ']);
    let safe = format!("{kept}{}", "-".repeat(safe.len() - kept.len()));
    let stem = safe.split('.').next().unwrap_or_default();
    let upper = stem.trim_end_matches(' ').to_ascii_uppercase();
    let port = upper
        .strip_prefix("COM")
        .or_else(|| upper.strip_prefix("LPT"))
        .is_some_and(|n| {
            matches!(
                n,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        });
    let reserved =
        port || ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&upper.as_str());
    if reserved {
        format!("{stem}-{}", &safe[stem.len()..])
    } else {
        safe
    }
}

fn take_lock(path: &Path) -> Result<File, AppError> {
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .attributes(FILE_ATTRIBUTE_HIDDEN)
        .open(path.join(".atreya.lock"))
        .map_err(|e| match e.kind() {
            ErrorKind::PermissionDenied => read_only(),
            _ => e.into(),
        })?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(AppError::new(
            ErrorCode::AlreadyOpen,
            "This campaign is already open in Memlet, in another window or another copy of the app. Close it there first.",
        )),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

pub fn check(path: &Path) -> Result<i64, AppError> {
    let db_file = path.join("campaign.sqlite");
    if !db_file.is_file() {
        return Err(not_a_campaign());
    }
    if fs::metadata(&db_file)?.permissions().readonly() {
        return Err(read_only());
    }
    let db = if path.join("campaign.sqlite-journal").exists() {
        store::open(path)?
    } else {
        store::open_read_only(path)?
    };
    let known = db.query_row(
        "SELECT name, created_at, EXISTS (SELECT id, title, type, deleted, created_at, updated_at
         FROM entries WHERE 0) FROM campaigns",
        [],
        |_| Ok(()),
    );
    match known {
        Err(rusqlite::Error::QueryReturnedNoRows) => return Err(not_a_campaign()),
        Err(e) if primary_code(&e) == Some(rusqlite::ErrorCode::Unknown) => {
            return Err(not_a_campaign());
        }
        known => known?,
    }
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version > DATA_VERSION {
        return Err(AppError::new(
            ErrorCode::NewerVersion,
            "This campaign was made by a newer version of Memlet. Update Memlet to open it.",
        ));
    }
    Ok(version)
}

fn back_up(path: &Path, version: i64) -> Result<String, AppError> {
    let name = format!("campaign.sqlite.bak-v{version}");
    for suffix in ["", "-wal", "-journal"] {
        let source = path.join(format!("campaign.sqlite{suffix}"));
        if suffix.is_empty() || source.exists() {
            let copy = path.join(format!("{name}{suffix}"));
            let original = fs::read(&source)?;
            if !copy.exists() {
                write_atomic(&copy, &original)?;
            }
            if fs::read(&copy)? != original {
                return Err(AppError::new(
                    ErrorCode::UpgradeNotAvailable,
                    &format!(
                        "This campaign is from an older version of Memlet, and a different file named {name}{suffix} is already in its folder. Move that file somewhere safe, then try again."
                    ),
                ));
            }
        }
    }
    Ok(name)
}

fn not_upgraded(e: AppError, backup: &str) -> AppError {
    AppError {
        message: format!(
            "This campaign is from an older version of Memlet and couldn't be upgraded. Nothing was changed. {} A backup is in its folder as {backup}.",
            e.message
        ),
        ..e
    }
}

fn read_only() -> AppError {
    AppError::new(
        ErrorCode::ReadOnly,
        "This campaign can't be changed, because its files or folder are read-only. Make them writable in Windows, then try again.",
    )
}

fn not_a_campaign() -> AppError {
    AppError::new(
        ErrorCode::NotACampaign,
        "This folder isn't a Memlet campaign. A campaign folder has a file named campaign.sqlite that Memlet made.",
    )
}
