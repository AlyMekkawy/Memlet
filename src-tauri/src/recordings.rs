use std::fs::{self, File};
use std::path::Path;

use serde::Serialize;
use symphonia::core::codecs::CodecParameters;
use symphonia::core::formats::FormatReader;
use symphonia::core::formats::probe::Hint;
use symphonia::core::io::MediaSourceStream;
use ts_rs::TS;

use crate::error::{AppError, ErrorCode};

const KINDS: [&str; 5] = ["mp3", "m4a", "ogg", "mkv", "mp4"];

#[derive(Debug, Clone, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Recording {
    pub name: String,
    pub tracks: Option<usize>,
}

pub fn list(folder: &Path) -> Result<Vec<Recording>, AppError> {
    let mut found: Vec<_> = fs::read_dir(folder)
        .map_err(|e| AppError::file(e, "The recordings folder"))?
        .flatten()
        .filter_map(|file| {
            let path = file.path();
            let kind = path.extension()?.to_str()?.to_lowercase();
            let about = fs::metadata(&path).ok()?;
            (about.is_file() && KINDS.contains(&kind.as_str()))
                .then(|| (about.modified().ok(), path))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    Ok(found
        .into_iter()
        .map(|(_, path)| Recording {
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            tracks: tracks(&path),
        })
        .collect())
}

pub fn open(path: &Path) -> Result<Box<dyn FormatReader>, AppError> {
    let file = File::open(path).map_err(|e| AppError::file(e, "The recording"))?;
    let source = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    hint.with_extension(
        &path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase(),
    );
    symphonia::default::get_probe()
        .probe(&hint, source, Default::default(), Default::default())
        .map_err(|e| AppError {
            detail: Some(e.to_string()),
            ..AppError::new(
                ErrorCode::Validation,
                "Memlet can't read this recording. It may be damaged, or still being recorded.",
            )
        })
}

pub fn tracks(path: &Path) -> Option<usize> {
    let media = open(path).ok()?;
    let sounds = media
        .tracks()
        .iter()
        .filter(|track| matches!(track.codec_params, Some(CodecParameters::Audio(_))));
    Some(sounds.count())
}
