mod common;

use std::fs;
use std::time::{Duration, SystemTime};

use common::Campaign;
use memlet_lib::campaign::open;
use memlet_lib::store::entries::EntryType;

fn first_entry(campaign: &Campaign) -> (String, std::path::PathBuf) {
    let path = fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    (
        path.file_stem().unwrap().to_string_lossy().into_owned(),
        path,
    )
}

#[test]
fn file_01_nothing_changed_means_nothing_reported() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    assert!(session.reconcile().unwrap().is_empty());
    assert!(session.unlisted.is_empty() && session.missing.is_empty());
}

#[test]
fn file_01_an_outside_edit_is_detected_once() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();

    fs::write(&path, "edited in Notepad").unwrap();
    assert_eq!(session.reconcile().unwrap(), [(id.clone(), 1)]);
    assert!(session.reconcile().unwrap().is_empty());

    fs::write(&path, "edited again!").unwrap();
    assert_eq!(session.reconcile().unwrap(), [(id, 2)]);
}

#[test]
fn file_01_added_and_deleted_files_are_recorded_not_fixed() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();

    fs::remove_file(&path).unwrap();
    let stray = "00000000-0000-4000-8000-000000000000";
    fs::write(
        campaign.path().join("entries").join(format!("{stray}.md")),
        "x",
    )
    .unwrap();
    session.reconcile().unwrap();

    assert_eq!(session.missing, [id]);
    assert_eq!(session.unlisted, [stray]);
    assert!(!path.exists());
}

fn entry_files(campaign: &Campaign) -> Vec<std::path::PathBuf> {
    let mut paths: Vec<_> = fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    paths.sort();
    paths
}

fn stem(path: &std::path::Path) -> String {
    path.file_stem().unwrap().to_string_lossy().into_owned()
}

#[test]
fn file_01_one_locked_file_does_not_hold_back_the_others() {
    use std::os::windows::fs::OpenOptionsExt;
    let campaign = Campaign::copy();
    let paths = entry_files(&campaign);
    let (first, last) = (&paths[0], &paths[paths.len() - 1]);
    let mut session = open(&campaign.path()).unwrap();

    fs::write(first, "edited in Notepad").unwrap();
    fs::write(last, "edited elsewhere").unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(last)
        .unwrap();
    assert_eq!(session.reconcile().unwrap(), [(stem(first), 1)]);
    assert!(session.missing.is_empty());
    drop(held);

    assert_eq!(session.reconcile().unwrap(), [(stem(last), 1)]);
}

#[test]
fn file_01_an_entry_file_that_comes_back_with_new_text_is_reported() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();

    fs::remove_file(&path).unwrap();
    session.reconcile().unwrap();
    assert_eq!(session.missing, std::slice::from_ref(&id));

    fs::write(&path, "put back with different text").unwrap();
    assert_eq!(session.reconcile().unwrap(), [(id, 1)]);
    assert!(session.missing.is_empty());
}

fn searchable(session: &memlet_lib::campaign::Session, word: &str) -> i64 {
    session
        .db
        .query_row(
            "SELECT count(*) FROM entry_search WHERE entry_search MATCH ?1",
            [word],
            |r| r.get(0),
        )
        .unwrap()
}

#[test]
fn file_01_an_outside_edit_updates_search_and_references() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();
    fs::write(&path, "quixotic [[elara]]").unwrap();
    session.reconcile().unwrap();
    assert_eq!(searchable(&session, "quixotic"), 1);
    let key: String = session
        .db
        .query_row(
            "SELECT normalized_key FROM entry_references WHERE source_entry_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(key, "elara");
}

#[test]
fn file_01_edits_made_while_closed_are_picked_up_at_open() {
    let campaign = Campaign::copy();
    let (_, path) = first_entry(&campaign);
    fs::write(&path, "quixotic").unwrap();
    let session = open(&campaign.path()).unwrap();
    assert_eq!(searchable(&session, "quixotic"), 1);
}

#[test]
fn file_01_a_file_locked_or_not_utf8_at_open_does_not_block_the_campaign() {
    use std::os::windows::fs::OpenOptionsExt;
    let campaign = Campaign::copy();
    let paths = entry_files(&campaign);
    fs::write(&paths[0], b"caf\xE9").unwrap();
    fs::write(&paths[1], "held").unwrap();
    let _held = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&paths[1])
        .unwrap();
    open(&campaign.path()).unwrap();
}

#[test]
fn file_01_a_file_locked_at_open_is_read_once_it_is_free() {
    use std::os::windows::fs::OpenOptionsExt;
    for reopened_by_click in [false, true] {
        let campaign = Campaign::copy();
        let (id, path) = first_entry(&campaign);
        fs::write(&path, "quixotic").unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .unwrap();
        let mut session = open(&campaign.path()).unwrap();
        assert!(session.missing.is_empty());
        drop(held);

        if reopened_by_click {
            session.get_entry(&id).unwrap();
        } else {
            assert_eq!(session.reconcile().unwrap(), [(id, 1)]);
        }
        assert_eq!(searchable(&session, "quixotic"), 1);
        assert!(session.reconcile().unwrap().is_empty());
    }
}

fn updated_at(session: &memlet_lib::campaign::Session, id: &str) -> String {
    session
        .list_entries()
        .unwrap()
        .into_iter()
        .find(|e| e.id == id)
        .unwrap()
        .updated_at
}

fn set_modified(path: &std::path::Path, at: SystemTime) {
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(at).unwrap();
}

fn at(seconds: u64) -> SystemTime {
    SystemTime::UNIX_EPOCH + Duration::from_secs(seconds)
}

const IN_2030: u64 = 1_893_456_000;

#[test]
fn entry_13_an_outside_edit_counts_as_a_recent_edit() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();

    fs::write(&path, "found on focus").unwrap();
    set_modified(&path, at(IN_2030));
    session.reconcile().unwrap();
    assert_eq!(updated_at(&session, &id), "2030-01-01T00:00:00.000Z");

    fs::write(&path, "found on click").unwrap();
    set_modified(&path, at(IN_2030 + 60));
    let full = session.get_entry(&id).unwrap();
    assert_eq!(full.entry.updated_at, "2030-01-01T00:01:00.000Z");
    drop(session);

    fs::write(&path, "found at open").unwrap();
    set_modified(&path, at(IN_2030 + 120));
    let session = open(&campaign.path()).unwrap();
    assert_eq!(updated_at(&session, &id), "2030-01-01T00:02:00.000Z");
}

#[test]
fn entry_13_new_file_dates_without_new_text_keep_the_order() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let before = updated_at(&open(&campaign.path()).unwrap(), &id);
    set_modified(&path, at(IN_2030));
    let mut session = open(&campaign.path()).unwrap();
    assert_eq!(updated_at(&session, &id), before);

    fs::write(&path, "an old file put back").unwrap();
    set_modified(&path, at(60));
    session.reconcile().unwrap();
    assert_eq!(updated_at(&session, &id), before);
}

#[test]
fn file_01_impossible_file_dates_do_not_stop_a_campaign_opening() {
    let year_1601 = SystemTime::UNIX_EPOCH - Duration::from_secs(11_644_473_600 - 1);
    for date in [year_1601, at(253_402_300_800 + 86_400)] {
        let campaign = Campaign::copy();
        let (_, path) = first_entry(&campaign);
        set_modified(&path, date);
        let mut session = open(&campaign.path()).unwrap();
        fs::write(&path, "changed").unwrap();
        set_modified(&path, date);
        assert_eq!(session.reconcile().unwrap().len(), 1);
    }
}

fn grow(campaign: &Campaign, count: usize) {
    let mut db = rusqlite::Connection::open(campaign.path().join("campaign.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    for n in 0..count {
        let id = format!("00000000-0000-4000-8000-{n:012}");
        let body = format!("entry {n} {}", "lorem ipsum ".repeat(200));
        tx.execute("INSERT INTO entries VALUES (?1, ?2, 'note', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')", [&id, &format!("Entry {n}")]).unwrap();
        tx.execute(
            "INSERT INTO entry_search (entry_id, title, body, type) VALUES (?1, ?2, ?3, 'note')",
            [&id, &format!("Entry {n}"), &body],
        )
        .unwrap();
        fs::write(
            campaign.path().join("entries").join(format!("{id}.md")),
            &body,
        )
        .unwrap();
    }
    tx.commit().unwrap();
}

#[test]
fn budgets_for_big_campaigns_hold() {
    let campaign = Campaign::copy();
    grow(&campaign, 2000);
    let started = std::time::Instant::now();
    let mut session = open(&campaign.path()).unwrap();
    let opened = started.elapsed();
    let started = std::time::Instant::now();
    assert!(session.reconcile().unwrap().is_empty());
    let idle = started.elapsed();
    eprintln!("OPEN 2000 {opened:?} RECONCILE 2000 {idle:?}");
    assert!(opened.as_millis() < 2000, "open took {opened:?}");
    assert!(idle.as_millis() < 200, "reconcile took {idle:?}");
}

#[test]
fn file_01_an_outside_edit_found_by_opening_the_entry_is_reported_to_every_window() {
    let campaign = Campaign::copy();
    let (id, path) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();
    session.get_entry(&id).unwrap();
    session.take_changed();

    fs::write(&path, "edited by a sync tool").unwrap();
    let found = session.get_entry(&id).unwrap();
    assert_eq!(session.take_changed(), [(id.clone(), found.revision)]);
    session.get_entry(&id).unwrap();
    assert!(session.take_changed().is_empty());

    session.create_entry(EntryType::Note, "New").unwrap();
    assert!(session.take_changed().is_empty());
}

#[test]
fn file_01_opening_an_unchanged_entry_reports_nothing() {
    let campaign = Campaign::copy();
    let (id, _) = first_entry(&campaign);
    let mut session = open(&campaign.path()).unwrap();
    session.get_entry(&id).unwrap();
    assert!(session.take_changed().is_empty());
}
