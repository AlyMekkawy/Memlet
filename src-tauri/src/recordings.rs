use std::fs::{self, File};
use std::path::Path;

use serde::Serialize;
use symphonia::core::codecs::CodecParameters;
use symphonia::core::formats::probe::Hint;
use symphonia::core::io::MediaSourceStream;
use ts_rs::TS;

use crate::error::AppError;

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
                .then(|| (about.modified().ok(), path, kind))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    Ok(found
        .into_iter()
        .map(|(_, path, kind)| Recording {
            name: path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            tracks: tracks(&path, &kind),
        })
        .collect())
}

fn tracks(path: &Path, kind: &str) -> Option<usize> {
    let source = MediaSourceStream::new(Box::new(File::open(path).ok()?), Default::default());
    let mut hint = Hint::new();
    hint.with_extension(kind);
    let media = symphonia::default::get_probe()
        .probe(&hint, source, Default::default(), Default::default())
        .ok()?;
    let sounds = media
        .tracks()
        .iter()
        .filter(|track| matches!(track.codec_params, Some(CodecParameters::Audio(_))));
    Some(sounds.count())
}
