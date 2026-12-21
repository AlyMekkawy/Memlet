mod common;

use std::fs;
use std::path::Path;

use common::Campaign;
use memlet_lib::campaign::{create, folder_name};
use memlet_lib::error::ErrorCode;
use rusqlite::Connection;

type Rows = Vec<(String, String, Option<String>)>;

fn schema(db: &Path) -> Rows {
    let db = Connection::open(db).unwrap();
    let mut q = db
        .prepare("SELECT type, name, sql FROM sqlite_master ORDER BY name")
        .unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

fn entity_types(db: &Path) -> Vec<(String, String, i64, i64)> {
    let db = Connection::open(db).unwrap();
    let mut q = db
        .prepare("SELECT * FROM entity_types ORDER BY key")
        .unwrap();
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn camp_02_creates_a_campaign_identical_in_shape_to_the_prototype() {
    let example = Campaign::copy();
    let session = create(&example.parent(), "Curse of Strahd").unwrap();
    let folder = example.parent().join("Curse of Strahd");
    assert_eq!(session.path, folder);

    let (version, journal, name, created): (i64, String, String, String) = session
        .db
        .query_row(
            "SELECT (SELECT user_version FROM pragma_user_version), \
             (SELECT journal_mode FROM pragma_journal_mode), name, created_at FROM campaigns",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    drop(session);

    assert_eq!(
        (version, journal.as_str(), name.as_str()),
        (3, "delete", "Curse of Strahd")
    );
    assert_eq!(created.len(), 24);
    assert!(
        created.ends_with('Z') && created.as_bytes()[10] == b'T' && created.as_bytes()[19] == b'.'
    );

    let theirs = example.path().join("campaign.sqlite");
    let ours = folder.join("campaign.sqlite");
    assert_eq!(schema(&ours), schema(&theirs));
    assert_eq!(entity_types(&ours), entity_types(&theirs));
    for dir in [
        "entries",
        "assets/portraits",
        "assets/maps",
        "assets/generated",
        "map",
    ] {
        assert!(folder.join(dir).is_dir(), "{dir}");
    }
}

#[test]
fn camp_02_refuses_a_blank_name_and_creates_nothing() {
    let example = Campaign::copy();
    let before = fs::read_dir(example.parent()).unwrap().count();
    assert_eq!(
        create(&example.parent(), "   ").err().unwrap().code,
        ErrorCode::Validation
    );
    assert_eq!(fs::read_dir(example.parent()).unwrap().count(), before);
}

#[test]
fn camp_03_folder_name_replaces_characters_windows_forbids() {
    assert_eq!(folder_name("Curse of Strahd"), "Curse of Strahd");
    assert_eq!(folder_name(r#"a<b>c:d"e/f\g|h?i*j"#), "a-b-c-d-e-f-g-h-i-j");
    assert_eq!(folder_name("tab\there"), "tab-here");
    assert_eq!(folder_name("Strahd.."), "Strahd--");
}

#[test]
fn camp_03_folder_name_avoids_names_windows_reserves() {
    assert_eq!(folder_name("Con"), "Con-");
    assert_eq!(folder_name("aux.notes"), "aux-.notes");
    assert_eq!(folder_name("LPT9"), "LPT9-");
    assert_eq!(folder_name("Console"), "Console");
    assert_eq!(folder_name("COM10"), "COM10");
    assert_eq!(folder_name("com0"), "com0-");
    assert_eq!(folder_name("LPT0"), "LPT0-");
    assert_eq!(folder_name("COM¹"), "COM¹-");
    assert_eq!(folder_name("lpt³"), "lpt³-");
    assert_eq!(folder_name("CONIN$"), "CONIN$-");
    assert_eq!(folder_name("conout$.log"), "conout$-.log");
    assert_eq!(folder_name("nul .old"), "nul -.old");
}

#[test]
fn camp_03_keeps_the_original_name_inside_the_campaign() {
    let example = Campaign::copy();
    let session = create(&example.parent(), "Dragons: Rise/Fall?").unwrap();
    let name: String = session
        .db
        .query_row("SELECT name FROM campaigns", [], |r| r.get(0))
        .unwrap();
    assert_eq!(name, "Dragons: Rise/Fall?");
    assert!(example.parent().join("Dragons- Rise-Fall-").is_dir());
}

#[test]
fn camp_04_refuses_a_folder_that_already_exists() {
    let example = Campaign::copy();
    fs::create_dir(example.parent().join("Taken")).unwrap();
    assert_eq!(
        create(&example.parent(), "Taken").err().unwrap().code,
        ErrorCode::TargetExists
    );
    assert_eq!(
        fs::read_dir(example.parent().join("Taken"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn camp_02_a_failed_create_leaves_no_folder_behind() {
    let campaign = Campaign::copy();
    let parent = campaign.parent();
    let name = "x".repeat(250 - parent.as_os_str().len());
    assert!(memlet_lib::campaign::create(&parent, &name).is_err());
    assert!(!parent.join(&name).exists());
}
