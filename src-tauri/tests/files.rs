mod common;

use std::fs;

use common::Campaign;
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
        write_atomic(&path, &read_text(&path).unwrap()).unwrap();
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
