mod common;

use std::time::{Duration, Instant};

use common::Campaign;
use memlet_lib::commands::campaign::{AppState, CloseGate};
use memlet_lib::error::ErrorCode;

fn state(campaign: &Campaign) -> AppState {
    AppState::new(campaign.parent().join("app-data").join("settings.json"))
}

#[test]
fn camp_15_reopening_after_a_ui_reload_works_but_another_instance_is_refused() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    app.open_campaign(&campaign.path()).unwrap();
    app.open_campaign(&campaign.path()).unwrap();

    let other_instance = state(&campaign);
    assert_eq!(
        other_instance
            .open_campaign(&campaign.path())
            .err()
            .unwrap()
            .code,
        ErrorCode::AlreadyOpen
    );
}

#[test]
fn file_01_focus_reconcile_reports_missing_and_unlisted_files() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    assert!(app.reconcile().is_none());
    app.open_campaign(&campaign.path()).unwrap();

    let entry = std::fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let id = entry.file_stem().unwrap().to_string_lossy().into_owned();
    std::fs::remove_file(&entry).unwrap();
    std::fs::write(campaign.path().join("entries").join("stray.md"), "hi").unwrap();

    let (changed, finished) = app.reconcile().unwrap();
    assert!(changed.is_empty());
    assert_eq!(finished.changed, 0);
    assert_eq!(finished.missing, [id]);
    assert_eq!(finished.unlisted, ["stray"]);
    assert!(finished.error.is_none());
}

#[test]
fn file_01_focus_reconcile_reports_a_failure_instead_of_hiding_it() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    app.open_campaign(&campaign.path()).unwrap();
    std::fs::remove_dir_all(campaign.path().join("entries")).unwrap();

    let (_, finished) = app.reconcile().unwrap();
    assert_eq!(finished.error.unwrap().code, ErrorCode::Io);
}

#[test]
fn camp_15_a_failed_create_or_open_keeps_the_open_campaign_locked() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let created = app
        .create_campaign(&campaign.parent(), "Dragonflight")
        .unwrap();

    assert_eq!(
        app.create_campaign(&campaign.parent(), "Dragonflight")
            .err()
            .unwrap()
            .code,
        ErrorCode::TargetExists
    );
    assert!(
        app.open_campaign(&campaign.parent().join("nowhere"))
            .is_err()
    );

    assert_eq!(
        state(&campaign)
            .open_campaign(&created.path)
            .err()
            .unwrap()
            .code,
        ErrorCode::AlreadyOpen
    );
}

#[test]
fn camp_10_a_recents_save_failure_still_opens_the_campaign_and_says_so() {
    let campaign = Campaign::copy();
    let blocker = campaign.parent().join("not-a-folder");
    std::fs::write(&blocker, "").unwrap();
    let app = AppState::new(blocker.join("settings.json"));

    let info = app
        .create_campaign(&campaign.parent(), "Dragonflight")
        .unwrap();

    assert_eq!(info.recents_error.unwrap().code, ErrorCode::Io);
    assert_eq!(
        state(&campaign)
            .open_campaign(&info.path)
            .err()
            .unwrap()
            .code,
        ErrorCode::AlreadyOpen
    );
}

#[test]
fn entry_10_a_page_that_never_answers_can_be_closed_with_a_second_press() {
    let start = Instant::now();
    let after = |ms| start + Duration::from_millis(ms);
    let mut gate = CloseGate::default();
    assert!(!gate.press(start));
    assert!(!gate.press(after(1999)));
    assert!(gate.press(after(2000)));
}

#[test]
fn entry_10_a_page_that_answered_is_never_cut_off() {
    let start = Instant::now();
    let after = |ms| start + Duration::from_millis(ms);
    let mut gate = CloseGate::default();
    assert!(!gate.press(start));
    gate.heard();
    assert!(!gate.press(after(60_000)));
    gate.heard();
    assert!(!gate.press(after(120_000)));
}

#[test]
fn file_01_closing_never_waits_for_a_file_check_in_progress() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    assert!(!app.has_campaign());
    app.open_campaign(&campaign.path()).unwrap();
    let _checking = app.session.lock().unwrap();
    assert!(app.has_campaign());
}
