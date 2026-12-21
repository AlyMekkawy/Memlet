use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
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
