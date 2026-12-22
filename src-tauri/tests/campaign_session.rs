mod common;

use std::fs;

use common::{Campaign, snapshot};
use memlet_lib::campaign::open;

#[test]
fn camp_09_recreates_missing_subfolders_and_touches_no_file() {
    let campaign = Campaign::copy();
    let before = snapshot(&campaign.path());
    fs::remove_dir_all(campaign.path().join("assets")).unwrap();
    fs::remove_dir_all(campaign.path().join("map")).unwrap();

    let session = open(&campaign.path()).unwrap();
    drop(session);

    let mut after = snapshot(&campaign.path());
    after.remove(&std::path::PathBuf::from(".atreya.lock"));
    assert_eq!(after, before);
}

#[test]
fn camp_15_refuses_a_second_open_until_the_first_closes() {
    let campaign = Campaign::copy();
    let first = open(&campaign.path()).unwrap();

    let second = open(&campaign.path()).err().unwrap();
    assert_eq!(second.code, memlet_lib::error::ErrorCode::AlreadyOpen);
    assert!(second.message.contains("already open"));

    drop(first);
    open(&campaign.path()).unwrap();
}

#[test]
fn camp_13_a_copied_campaign_opens_with_its_content_intact() {
    let campaign = Campaign::copy();
    let moved = campaign.parent().join("Moved");
    common::copy_dir(&campaign.path(), &moved);
    let before = snapshot(&campaign.path());

    let session = open(&moved).unwrap();
    let entries: i64 = session
        .db
        .query_row("SELECT count(*) FROM entries", [], |r| r.get(0))
        .unwrap();
    let files = fs::read_dir(moved.join("entries")).unwrap().count() as i64;
    drop(session);

    assert_eq!(entries, files);
    let mut after = snapshot(&moved);
    after.remove(&std::path::PathBuf::from(".atreya.lock"));
    assert_eq!(after, before);
}

#[test]
fn m1_budget_a_campaign_opens_in_under_one_second() {
    let campaign = Campaign::copy();
    let started = std::time::Instant::now();
    let session = open(&campaign.path()).unwrap();
    let elapsed = started.elapsed();
    drop(session);
    println!("open took {} ms", elapsed.as_millis());
    assert!(elapsed.as_secs_f64() < 1.0, "{elapsed:?}");
}
