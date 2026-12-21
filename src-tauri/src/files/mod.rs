use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use crate::error::AppError;

pub fn read_text(path: &Path) -> Result<String, AppError> {
    Ok(fs::read_to_string(path)?)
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
