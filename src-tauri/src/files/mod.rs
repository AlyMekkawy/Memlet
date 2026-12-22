use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use crate::error::{AppError, ErrorCode};

pub fn read_text(path: &Path) -> Result<String, AppError> {
    String::from_utf8(fs::read(path)?).map_err(|_| {
        AppError::new(
            ErrorCode::Encoding,
            "This file isn't saved as UTF-8 text, so Memlet won't open it. Save it as UTF-8 in your editor, then try again.",
        )
    })
}

pub fn write_atomic(path: &Path, text: &str) -> Result<(), AppError> {
    let mut temp = path.as_os_str().to_owned();
    temp.push(".tmp");
    let result = File::create(&temp)
        .and_then(|mut f| {
            f.write_all(text.as_bytes())?;
            f.sync_all()
        })
        .and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(result?)
}
