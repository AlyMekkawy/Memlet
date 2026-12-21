mod common;

use std::fs;

use common::Campaign;
use memlet_lib::campaign::open;
use memlet_lib::error::ErrorCode;

fn make_version_2(campaign: &Campaign) -> Vec<u8> {
    let db = rusqlite::Connection::open(campaign.path().join("campaign.sqlite")).unwrap();
    db.pragma_update(None, "user_version", 2).unwrap();
    drop(db);
    fs::read(campaign.path().join("campaign.sqlite")).unwrap()
}

#[test]
fn data_02_backs_up_an_older_campaign_before_anything_else() {
    let campaign = Campaign::copy();
    let original = make_version_2(&campaign);

    let err = open(&campaign.path()).err().unwrap();

    assert_eq!(err.code, ErrorCode::UpgradeNotAvailable);
    assert!(
        err.message.contains("campaign.sqlite.bak-v2"),
        "{}",
        err.message
    );
    let backup = campaign.path().join("campaign.sqlite.bak-v2");
    assert_eq!(fs::read(&backup).unwrap(), original);
    assert_eq!(
        fs::read(campaign.path().join("campaign.sqlite")).unwrap(),
        original
    );

    assert_eq!(
        open(&campaign.path()).err().unwrap().code,
        ErrorCode::UpgradeNotAvailable
    );
    assert_eq!(fs::read(&backup).unwrap(), original);
}

#[test]
fn data_02_never_overwrites_a_different_existing_backup() {
    let campaign = Campaign::copy();
    make_version_2(&campaign);
    let backup = campaign.path().join("campaign.sqlite.bak-v2");
    fs::write(&backup, b"an older backup").unwrap();

    assert!(open(&campaign.path()).is_err());
    assert_eq!(fs::read(&backup).unwrap(), b"an older backup");
}
