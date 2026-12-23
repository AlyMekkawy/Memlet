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

pub fn write_synced(path: &Path, content: impl AsRef<[u8]>) -> std::io::Result<()> {
    let mut file = File::create(path)?;
    file.write_all(content.as_ref())?;
    file.sync_all()
}

pub fn write_atomic(path: &Path, content: impl AsRef<[u8]>) -> Result<(), AppError> {
    let mut temp = path.as_os_str().to_owned();
    temp.push(".tmp");
    let result = write_synced(Path::new(&temp), content).and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    Ok(result?)
}
