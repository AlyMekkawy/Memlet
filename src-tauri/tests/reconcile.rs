mod common;

use std::fs;

use common::Campaign;
use memlet_lib::campaign::open;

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
