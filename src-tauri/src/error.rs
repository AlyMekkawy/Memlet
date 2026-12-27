use std::io::ErrorKind;

use serde::Serialize;
use ts_rs::TS;

pub const DAMAGED: &str = "The campaign database is damaged. Copy the whole campaign folder to a safe place before you change anything else.";
const DISK_FULL: &str = "The disk is full. Free up some space, then try again.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum ErrorCode {
    NotACampaign,
    ReadOnly,
    NewerVersion,
    AlreadyOpen,
    TargetExists,
    Validation,
    UpgradeNotAvailable,
    Database,
    Io,
    Encoding,
    NotFound,
    KeyTaken,
    RenameBlocked,
    Helper,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct AppError {
    pub code: ErrorCode,
    pub message: String,
    pub detail: Option<String>,
}

impl AppError {
    pub fn new(code: ErrorCode, message: &str) -> Self {
        AppError {
            code,
            message: message.to_string(),
            detail: None,
        }
    }

    pub fn file(e: std::io::Error, what: &str) -> Self {
        let message = match (e.kind(), e.raw_os_error()) {
            (ErrorKind::StorageFull | ErrorKind::QuotaExceeded, _) | (_, Some(39 | 112 | 1295)) => {
                DISK_FULL.into()
            }
            (_, Some(32 | 33 | 1224)) => {
                format!("{what} is open in another program. Close it there, then try again.")
            }
            (ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem, _) => format!(
                "{what} is read-only, protected by Windows or open in another program. Fix that, then try again."
            ),
            (ErrorKind::NotFound, _)
            | (_, Some(15 | 21 | 53 | 55 | 59 | 64 | 67 | 433 | 1167 | 1231)) => format!(
                "{what} can't be found. Check that its drive is connected and its folder hasn't been moved, then try again."
            ),
            _ => format!(
                "{what} couldn't be read or written. Check that its drive is connected, then try again."
            ),
        };
        AppError {
            detail: Some(e.to_string()),
            ..AppError::new(ErrorCode::Io, &message)
        }
    }
}

pub fn primary_code(e: &rusqlite::Error) -> Option<rusqlite::ErrorCode> {
    match e {
        rusqlite::Error::SqlInputError { error, .. } => Some(error.code),
        e => e.sqlite_error_code(),
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode as Cause;
        let message = match primary_code(&e) {
            _ if e.sqlite_extended_error_code() == Some(rusqlite::ffi::SQLITE_CORRUPT_VTAB) => {
                "The search index is damaged. Open Recovery and press Rebuild Search and Links to repair it."
            }
            Some(Cause::DiskFull) => DISK_FULL,
            Some(
                Cause::DatabaseBusy | Cause::DatabaseLocked | Cause::FileLockingProtocolFailed,
            ) => {
                "The campaign database is in use by another program. Close that program, then try again."
            }
            Some(Cause::ReadOnly | Cause::PermissionDenied) => {
                "The campaign database is read-only. Make sure campaign.sqlite and its folder can be changed, then try again."
            }
            Some(Cause::CannotOpen | Cause::SystemIoFailure) => {
                "The campaign database can't be reached. Check that its drive is connected and its folder hasn't been moved, then try again."
            }
            Some(Cause::DatabaseCorrupt | Cause::NotADatabase) => DAMAGED,
            _ => {
                "The campaign database couldn't be read or changed. Try again. If it keeps happening, open Recovery to check the campaign."
            }
        };
        AppError {
            detail: Some(e.to_string()),
            ..AppError::new(ErrorCode::Database, message)
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError::file(e, "A file Memlet needs")
    }
}
