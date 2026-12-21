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

#[test]
fn data_02_backs_up_unsaved_changes_left_in_a_wal_file_without_touching_them() {
    let campaign = Campaign::copy();
    make_version_2(&campaign);
    let (main, wal) = leave_a_crash_wal(&campaign);
    let db_file = campaign.path().join("campaign.sqlite");
    let wal_file = campaign.path().join("campaign.sqlite-wal");

    let err = open(&campaign.path()).err().unwrap();

    assert_eq!(err.code, ErrorCode::UpgradeNotAvailable, "{}", err.message);
    assert_eq!(fs::read(&db_file).unwrap(), main);
    assert_eq!(fs::read(&wal_file).unwrap(), wal);
    let backup = campaign.path().join("campaign.sqlite.bak-v2");
    assert_eq!(fs::read(&backup).unwrap(), main);
    assert_eq!(
        fs::read(campaign.path().join("campaign.sqlite.bak-v2-wal")).unwrap(),
        wal
    );
}

fn leave_a_crash_wal(campaign: &Campaign) -> (Vec<u8>, Vec<u8>) {
    let db_file = campaign.path().join("campaign.sqlite");
    let wal_file = campaign.path().join("campaign.sqlite-wal");
    let db = rusqlite::Connection::open(&db_file).unwrap();
    db.pragma_update(None, "journal_mode", "WAL").unwrap();
    db.pragma_update(None, "wal_autocheckpoint", 0).unwrap();
    db.execute("UPDATE campaigns SET name = 'Changed before a crash'", [])
        .unwrap();
    let main = fs::read(&db_file).unwrap();
    let wal = fs::read(&wal_file).unwrap();
    drop(db);
    fs::write(&db_file, &main).unwrap();
    fs::write(&wal_file, &wal).unwrap();
    let _ = fs::remove_file(campaign.path().join("campaign.sqlite-shm"));
    (main, wal)
}

#[test]
fn data_02_names_the_sidecar_backup_that_differs() {
    let campaign = Campaign::copy();
    make_version_2(&campaign);
    leave_a_crash_wal(&campaign);
    let stale = campaign.path().join("campaign.sqlite.bak-v2-wal");
    fs::write(&stale, b"from an earlier attempt").unwrap();

    let err = open(&campaign.path()).err().unwrap();

    assert!(
        err.message.contains("campaign.sqlite.bak-v2-wal"),
        "{}",
        err.message
    );
    assert_eq!(fs::read(&stale).unwrap(), b"from an earlier attempt");
}
