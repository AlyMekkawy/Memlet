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
