use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::AppError;
use crate::files::write_atomic;

const MAX_RECENT: usize = 12;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Settings {
    pub recent: Vec<Recent>,
    pub default_folder: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Recent {
    pub path: PathBuf,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct RecentCampaign {
    pub path: PathBuf,
    pub name: String,
    pub missing: bool,
}

impl Settings {
    pub fn load(file: &Path) -> Result<Settings, AppError> {
        let bytes = match fs::read(file) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Settings::default()),
            result => result?,
        };
        match serde_json::from_slice(&bytes) {
            Ok(settings) => Ok(settings),
            Err(_) => {
                fs::rename(file, file.with_extension("json.damaged"))?;
                Ok(Settings::default())
            }
        }
    }

    pub fn save(&self, file: &Path) -> Result<(), AppError> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        let text = serde_json::to_string_pretty(self).map_err(|e| AppError {
            detail: Some(e.to_string()),
            ..AppError::new(crate::error::ErrorCode::Io, "Settings could not be saved.")
        })?;
        write_atomic(file, &text)
    }

    pub fn add_recent(&mut self, path: &Path, name: &str) {
        self.recent.retain(|r| r.path != path);
        self.recent.insert(
            0,
            Recent {
                path: path.to_path_buf(),
                name: name.to_string(),
            },
        );
        self.recent.truncate(MAX_RECENT);
    }

    pub fn recent_campaigns(&self) -> Vec<RecentCampaign> {
        self.recent
            .iter()
            .map(|r| RecentCampaign {
                path: r.path.clone(),
                name: r.name.clone(),
                missing: !r.path.join("campaign.sqlite").is_file(),
            })
            .collect()
    }
}
