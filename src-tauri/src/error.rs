use serde::Serialize;
use ts_rs::TS;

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
}

pub fn primary_code(e: &rusqlite::Error) -> Option<rusqlite::ErrorCode> {
    match e {
        rusqlite::Error::SqlInputError { error, .. } => Some(error.code),
        e => e.sqlite_error_code(),
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(e: rusqlite::Error) -> Self {
        AppError {
            detail: Some(e.to_string()),
            ..AppError::new(
                ErrorCode::Database,
                "The campaign database could not be read.",
            )
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        AppError {
            detail: Some(e.to_string()),
            ..AppError::new(
                ErrorCode::Io,
                "A campaign file could not be read or written.",
            )
        }
    }
}
