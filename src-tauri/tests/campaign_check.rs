mod common;

use std::fs;

use common::{Campaign, set_read_only, snapshot};
use memlet_lib::campaign::check;
use memlet_lib::error::ErrorCode;

fn set_version(campaign: &Campaign, version: i64) {
    let db = rusqlite::Connection::open(campaign.path().join("campaign.sqlite")).unwrap();
    db.pragma_update(None, "user_version", version).unwrap();
}

#[test]
fn camp_05_accepts_the_example_copy_and_changes_nothing() {
    let campaign = Campaign::copy();
    let before = snapshot(&campaign.path());
    check(&campaign.path()).unwrap();
    assert_eq!(snapshot(&campaign.path()), before);
}

#[test]
fn camp_05_refuses_an_empty_shell() {
    let campaign = Campaign::copy();
    fs::remove_file(campaign.path().join("campaign.sqlite")).unwrap();
    fs::write(campaign.path().join("atreya.sqlite"), b"").unwrap();
    assert_eq!(
        check(&campaign.path()).unwrap_err().code,
        ErrorCode::NotACampaign
    );
}

#[test]
fn camp_05_refuses_a_missing_folder() {
    let campaign = Campaign::copy();
    assert_eq!(
        check(&campaign.path().join("nope")).unwrap_err().code,
        ErrorCode::NotACampaign
    );
}

#[test]
fn camp_05_refuses_an_empty_database_file() {
    let campaign = Campaign::copy();
    fs::write(campaign.path().join("campaign.sqlite"), b"").unwrap();
    assert_eq!(
        check(&campaign.path()).unwrap_err().code,
        ErrorCode::NotACampaign
    );
}

#[test]
fn camp_06_refuses_a_read_only_campaign() {
    let campaign = Campaign::copy();
    set_read_only(&campaign.path(), true);
    assert_eq!(
        check(&campaign.path()).unwrap_err().code,
        ErrorCode::ReadOnly
    );
}

#[test]
fn camp_07_refuses_a_newer_version() {
    let campaign = Campaign::copy();
    set_version(&campaign, 4);
    assert_eq!(
        check(&campaign.path()).unwrap_err().code,
        ErrorCode::NewerVersion
    );
}

#[test]
fn camp_05_a_campaign_left_mid_write_by_a_crash_still_opens() {
    let campaign = Campaign::copy();
    let db_file = campaign.path().join("campaign.sqlite");
    let journal = campaign.path().join("campaign.sqlite-journal");
    let db = rusqlite::Connection::open(&db_file).unwrap();
    db.pragma_update(None, "cache_size", 1).unwrap();
    db.execute_batch("BEGIN; CREATE TABLE crash_filler(x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000) INSERT INTO crash_filler SELECT randomblob(500) FROM n;")
        .unwrap();
    let main = std::fs::read(&db_file).unwrap();
    let hot = std::fs::read(&journal).unwrap();
    drop(db);
    std::fs::write(&db_file, &main).unwrap();
    std::fs::write(&journal, &hot).unwrap();

    assert_eq!(check(&campaign.path()).unwrap(), 3);
    let session = memlet_lib::campaign::open(&campaign.path()).unwrap();
    let filler: i64 = session
        .db
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE name = 'crash_filler'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(filler, 0);
}
