use std::fs::{self, File};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use memlet_lib::error::ErrorCode;
use memlet_lib::recordings::list;

struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("memlet-recordings-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Folder(path)
    }

    fn add(&self, name: &str, bytes: &[u8], day: u64) {
        let path = self.0.join(name);
        fs::write(&path, bytes).unwrap();
        let when = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000 + day * 86_400);
        let file = File::options().write(true).open(path).unwrap();
        file.set_modified(when).unwrap();
    }

    fn listed(&self) -> Vec<(String, Option<usize>)> {
        let found = list(&self.0).unwrap();
        found.into_iter().map(|r| (r.name, r.tracks)).collect()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn sound(name: &str) -> Vec<u8> {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/recordings");
    fs::read(folder.join(name)).unwrap()
}

fn row(name: &str, tracks: Option<usize>) -> (String, Option<usize>) {
    (name.into(), tracks)
}

#[test]
fn trn_03_lists_the_five_kinds_newest_first_with_their_audio_tracks() {
    let folder = Folder::new("kinds");
    folder.add("a.mp3", &sound("one.mp3"), 1);
    folder.add("b.m4a", &sound("one.m4a"), 2);
    folder.add("c.ogg", &sound("one.ogg"), 3);
    folder.add("d.mkv", &sound("two.mkv"), 4);
    folder.add("Session 5.MP4", &sound("two.mp4"), 5);
    folder.add("notes.txt", b"text", 6);
    folder.add("cover.wav", &sound("one.mp3"), 7);
    fs::create_dir(folder.0.join("older.mp3")).unwrap();

    assert_eq!(
        folder.listed(),
        [
            row("Session 5.MP4", Some(2)),
            row("d.mkv", Some(2)),
            row("c.ogg", Some(1)),
            row("b.m4a", Some(1)),
            row("a.mp3", Some(1)),
        ]
    );
}

#[test]
fn trn_03_files_added_or_removed_show_the_next_time() {
    let folder = Folder::new("changes");
    assert_eq!(folder.listed(), []);
    folder.add("a.mp3", &sound("one.mp3"), 1);
    folder.add("b.mkv", &sound("two.mkv"), 2);
    assert_eq!(folder.listed().len(), 2);
    fs::remove_file(folder.0.join("b.mkv")).unwrap();
    assert_eq!(folder.listed(), [row("a.mp3", Some(1))]);
}

#[test]
fn trn_03_a_file_that_cannot_be_read_is_listed_without_tracks() {
    let folder = Folder::new("damaged");
    folder.add("cut.mp4", &sound("two.mp4")[..3000], 4);
    folder.add("empty.ogg", b"", 3);
    folder.add("fake.mp3", b"hello", 2);
    folder.add("held.mkv", &sound("two.mkv"), 1);
    let held = File::options()
        .read(true)
        .share_mode(0)
        .open(folder.0.join("held.mkv"))
        .unwrap();

    let names = ["cut.mp4", "empty.ogg", "fake.mp3", "held.mkv"];
    assert_eq!(folder.listed(), names.map(|name| row(name, None)));
    drop(held);
    assert_eq!(folder.listed()[3], row("held.mkv", Some(2)));

    let gone = list(&folder.0.join("gone")).err().unwrap();
    assert_eq!(gone.code, ErrorCode::Io);
}

#[test]
fn trn_01_listing_leaves_every_file_as_it_was() {
    let folder = Folder::new("untouched");
    folder.add("a.mp3", &sound("one.mp3"), 1);
    folder.add("b.mkv", &sound("two.mkv"), 2);
    folder.add("cut.mp4", &sound("two.mp4")[..3000], 3);
    let state = || {
        let mut files: Vec<_> = fs::read_dir(&folder.0)
            .unwrap()
            .map(|file| {
                let path = file.unwrap().path();
                let modified = fs::metadata(&path).unwrap().modified().unwrap();
                (path.clone(), modified, fs::read(&path).unwrap())
            })
            .collect();
        files.sort();
        files
    };
    let before = state();
    folder.listed();
    assert_eq!(state(), before);
}

#[test]
fn trn_04_a_listed_recording_says_how_long_it_is() {
    let folder = Folder::new("long");
    for name in ["one.mp3", "one.m4a", "one.ogg", "two.mkv", "two.mp4"] {
        folder.add(name, &sound(name), 1);
    }
    folder.add("broken.mkv", b"nothing", 2);
    for found in list(&folder.0).unwrap() {
        match found.seconds {
            Some(long) => assert!((0.1..60.0).contains(&long), "{}: {long}", found.name),
            None => assert_eq!(found.name, "broken.mkv"),
        }
    }
}
