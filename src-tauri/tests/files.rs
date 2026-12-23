mod common;

use std::fs;

use common::Campaign;
use memlet_lib::error::{AppError, ErrorCode};
use memlet_lib::files::{read_text, write_atomic};

#[test]
fn file_02_replaces_the_file_in_one_step_and_leaves_no_temp_file() {
    let campaign = Campaign::copy();
    let entries = campaign.path().join("entries");
    let target = fs::read_dir(&entries)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();

    write_atomic(&target, "new text").unwrap();

    assert_eq!(fs::read_to_string(&target).unwrap(), "new text");
    let names: Vec<_> = fs::read_dir(&entries)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert!(
        names.iter().all(|n| n.to_string_lossy().ends_with(".md")),
        "{names:?}"
    );
}

#[test]
fn file_02_a_failed_write_leaves_the_old_text() {
    let campaign = Campaign::copy();
    let target = campaign
        .path()
        .join("entries")
        .join("missing-dir")
        .join("x.md");
    assert!(write_atomic(&target, "text").is_err());
    assert!(!target.exists());
}

#[test]
fn sys_02_the_old_text_stays_until_the_new_file_is_written_and_in_place() {
    use std::os::windows::fs::OpenOptionsExt;
    let campaign = Campaign::copy();
    let entries = campaign.path().join("entries");
    let target = entries.join("held.md");
    let temp = entries.join("held.md.tmp");
    fs::write(&target, "old text").unwrap();

    fs::create_dir(&temp).unwrap();
    assert!(write_atomic(&target, "new text").is_err());
    assert_eq!(fs::read_to_string(&target).unwrap(), "old text");
    fs::remove_dir(&temp).unwrap();

    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&target)
        .unwrap();
    assert!(write_atomic(&target, "new text").is_err());
    assert_eq!(fs::read_to_string(&target).unwrap(), "old text");
    assert!(!temp.exists());
    drop(held);

    write_atomic(&target, "new text").unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), "new text");
}

#[test]
fn file_03_an_empty_file_reads_as_empty_text() {
    let campaign = Campaign::copy();
    let target = campaign.path().join("entries").join("empty.md");
    fs::write(&target, b"").unwrap();
    assert_eq!(read_text(&target).unwrap(), "");
}

#[test]
fn file_04_text_round_trips_byte_for_byte() {
    let campaign = Campaign::copy();
    let target = campaign.path().join("entries").join("odd.md");
    let original = "\u{feff}# Title\r\n\r\nLine with [[elara]]  \r\nno trailing newline";
    fs::write(&target, original).unwrap();

    let text = read_text(&target).unwrap();
    write_atomic(&target, &text).unwrap();

    assert_eq!(fs::read(&target).unwrap(), original.as_bytes());
}

#[test]
fn file_04_every_example_entry_round_trips_unchanged() {
    let campaign = Campaign::copy();
    for entry in fs::read_dir(campaign.path().join("entries")).unwrap() {
        let path = entry.unwrap().path();
        let before = fs::read(&path).unwrap();
        write_atomic(&path, read_text(&path).unwrap()).unwrap();
        assert_eq!(fs::read(&path).unwrap(), before, "{path:?}");
    }
}

#[test]
fn file_04_refuses_text_that_is_not_utf8_and_leaves_it_alone() {
    let campaign = Campaign::copy();
    let target = campaign.path().join("entries").join("latin1.md");
    fs::write(&target, b"caf\xE9").unwrap();

    let err = read_text(&target).err().unwrap();

    assert_eq!(err.code, memlet_lib::error::ErrorCode::Encoding);
    assert!(err.message.contains("UTF-8"), "{}", err.message);
    assert_eq!(fs::read(&target).unwrap(), b"caf\xE9");
}

fn told(e: std::io::Error) -> String {
    let told = AppError::from(e);
    assert_eq!(told.code, ErrorCode::Io);
    assert!(told.detail.is_some());
    told.message
}

#[test]
fn sys_02_a_file_error_says_what_is_wrong() {
    for (codes, words) in [
        (&[39, 112, 1295][..], "The disk is full. Free up some space"),
        (&[32, 33, 1224], "is open in another program"),
        (
            &[5, 19],
            "is read-only, protected by Windows or open in another program",
        ),
        (
            &[2, 3, 15, 21, 53, 55, 59, 64, 67, 433, 1167, 1231],
            "can't be found",
        ),
        (&[1], "couldn't be read or written"),
    ] {
        for code in codes {
            let message = told(std::io::Error::from_raw_os_error(*code));
            assert!(message.contains(words), "{code}: {message}");
            assert!(message.contains("try again"), "{code}: {message}");
        }
    }
}

#[test]
fn sys_02_a_file_error_names_the_file() {
    use std::os::windows::fs::OpenOptionsExt;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("note.md");
    std::fs::write(&file, "old").unwrap();
    let held = std::fs::File::options()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();

    let read = read_text(&file).unwrap_err().message;
    assert!(
        read.starts_with("The file note.md is open in another program"),
        "{read}"
    );
    let written = write_atomic(&file, "new").unwrap_err().message;
    assert!(
        written.starts_with("The file note.md") && written.contains("open in another program"),
        "{written}"
    );
    drop(held);
    assert_eq!(read_text(&file).unwrap(), "old");
    let gone = read_text(&campaign.parent().join("lost.md")).unwrap_err();
    assert!(gone.message.contains("lost.md can't be found"));
}

#[test]
fn sys_02_a_database_error_says_what_is_wrong() {
    use rusqlite::ffi;
    for (code, words) in [
        (ffi::SQLITE_FULL, "The disk is full. Free up some space"),
        (ffi::SQLITE_BUSY, "in use by another program"),
        (ffi::SQLITE_LOCKED, "in use by another program"),
        (ffi::SQLITE_READONLY, "read-only"),
        (ffi::SQLITE_PERM, "read-only"),
        (ffi::SQLITE_CANTOPEN, "can't be reached"),
        (ffi::SQLITE_IOERR_READ, "can't be reached"),
        (ffi::SQLITE_CORRUPT, "database is damaged"),
        (ffi::SQLITE_NOTADB, "database is damaged"),
        (ffi::SQLITE_CORRUPT_VTAB, "search index is damaged"),
        (ffi::SQLITE_ERROR, "couldn't be read or changed"),
    ] {
        let e = rusqlite::Error::SqliteFailure(ffi::Error::new(code), Some("raw words".into()));
        let told = AppError::from(e);
        assert_eq!(told.code, ErrorCode::Database);
        assert!(told.message.contains(words), "{code}: {}", told.message);
        assert!(!told.message.contains("raw words"));
        assert_eq!(told.detail.as_deref(), Some("raw words"));
    }
}
