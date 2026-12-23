#![allow(dead_code)]

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

static NEXT: AtomicU32 = AtomicU32::new(0);

pub struct Campaign {
    root: PathBuf,
}

impl Campaign {
    pub fn copy() -> Self {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../example/Campaign");
        assert!(
            source.join("campaign.sqlite").exists(),
            "example/Campaign is missing: tests need the local campaign copy"
        );
        let root = std::env::temp_dir().join(format!(
            "memlet-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        copy_dir(&source, &root.join("Campaign"));
        let long_ago = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        for entry in fs::read_dir(root.join("Campaign/entries")).unwrap() {
            let file = File::options().write(true).open(entry.unwrap().path());
            file.unwrap().set_modified(long_ago).unwrap();
        }
        Campaign { root }
    }

    pub fn path(&self) -> PathBuf {
        self.root.join("Campaign")
    }

    pub fn parent(&self) -> PathBuf {
        self.root.clone()
    }
}

impl Drop for Campaign {
    fn drop(&mut self) {
        set_read_only(&self.root, false);
        let _ = fs::remove_dir_all(&self.root);
    }
}

pub fn png(tag: &str) -> Vec<u8> {
    let start: &[u8] = b"\x89PNG\r\n\x1a\n";
    [start, tag.as_bytes()].concat()
}

pub fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

pub fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut files = BTreeMap::new();
    collect(dir, dir, &mut files);
    files
}

fn collect(root: &Path, dir: &Path, files: &mut BTreeMap<PathBuf, Vec<u8>>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.insert(path.strip_prefix(root).unwrap().to_path_buf(), Vec::new());
            collect(root, &path, files);
        } else {
            files.insert(
                path.strip_prefix(root).unwrap().to_path_buf(),
                fs::read(&path).unwrap(),
            );
        }
    }
}

pub fn set_read_only(dir: &Path, read_only: bool) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            set_read_only(&path, read_only);
        } else if let Ok(meta) = fs::metadata(&path) {
            let mut perms = meta.permissions();
            perms.set_readonly(read_only);
            let _ = fs::set_permissions(&path, perms);
        }
    }
}
