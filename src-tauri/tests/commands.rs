mod common;

use std::sync::Mutex;
use std::time::{Duration, Instant};

use common::{Campaign, snapshot};
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::commands::campaign::{Answer, AppState, CloseGate, SettingsPatch};
use memlet_lib::commands::windows::browser_args;
use memlet_lib::error::ErrorCode;
use memlet_lib::settings::Settings;
use memlet_lib::store::entries::EntryType;
use tauri::utils::config::{Config, NSISInstallerMode, WebviewInstallMode};

fn config() -> Config {
    serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
}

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
fn trn_02_each_campaign_remembers_its_own_recordings_folder() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let choose = |id: &str, folder: &std::path::Path| {
        let mut settings = Settings::load(&app.settings_file).unwrap();
        settings
            .apply(SettingsPatch {
                recordings: Some([(id.to_string(), folder.to_path_buf())].into()),
                ..Default::default()
            })
            .unwrap();
        assert!(!settings.ai);
        settings.save(&app.settings_file).unwrap();
    };
    let refused = || app.recordings_folder().unwrap_err().code;
    let audio = campaign.parent().join("Audio");
    let other_audio = campaign.parent().join("Other audio");
    for folder in [&audio, &other_audio] {
        std::fs::create_dir(folder).unwrap();
        std::fs::write(folder.join("Session 1.mkv"), "sound").unwrap();
    }
    assert_eq!(refused(), ErrorCode::Validation);

    let first = app.open_campaign(&campaign.path()).unwrap();
    let other = app.create_campaign(&campaign.parent(), "Other").unwrap();
    assert_ne!(first.id, other.id);
    let before = snapshot(&campaign.path());
    choose(&other.id, &other_audio);
    app.open_campaign(&campaign.path()).unwrap();

    assert_eq!(refused(), ErrorCode::Validation);
    choose(&first.id, &audio);
    assert_eq!(app.recordings_folder().unwrap(), audio);
    app.open_campaign(&other.path).unwrap();
    assert_eq!(app.recordings_folder().unwrap(), other_audio);

    assert_eq!(snapshot(&campaign.path()), before);
    for folder in [&audio, &other_audio] {
        assert_eq!(snapshot(folder).len(), 1);
        assert_eq!(
            std::fs::read(folder.join("Session 1.mkv")).unwrap(),
            b"sound"
        );
    }

    std::fs::remove_dir_all(&other_audio).unwrap();
    assert_eq!(refused(), ErrorCode::Io);
}

#[test]
fn trn_09_nothing_that_needs_a_model_answers_while_ai_is_off() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    assert_eq!(app.with_ai().err().unwrap().code, ErrorCode::Validation);
    let mut settings = Settings::default();
    settings
        .apply(SettingsPatch {
            ai: Some(true),
            ..Default::default()
        })
        .unwrap();
    settings.save(&app.settings_file).unwrap();
    assert_eq!(
        app.with_ai().unwrap().places.root,
        campaign.parent().join("app-data").join("ai")
    );
}

#[test]
fn camp_08_an_upgrade_is_told_once() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    rusqlite::Connection::open(campaign.path().join("campaign.sqlite"))
        .unwrap()
        .pragma_update(None, "user_version", 2)
        .unwrap();

    let info = app.open_campaign(&campaign.path()).unwrap();
    assert_eq!(info.upgraded.as_deref(), Some("campaign.sqlite.bak-v2"));
    let info = app.open_campaign(&campaign.path()).unwrap();
    assert_eq!(info.upgraded, None);
}

#[test]
fn pop_01_a_window_left_open_through_a_ui_reload_still_notices_newer_text() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    app.open_campaign(&campaign.path()).unwrap();
    let save = |id: &str, text: &str, base: u64| {
        let patch = EntryPatch {
            text: Some(text.into()),
            ..Default::default()
        };
        app.with_session(|s| s.save_entry(id, patch, base)).unwrap()
    };
    let made = app
        .with_session(|s| s.create_entry(EntryType::Note, "Two windows"))
        .unwrap();
    let id = made.entry.id;
    let first = save(&id, "one", made.revision).revision;
    let seen = save(&id, "two", first).revision;

    app.open_campaign(&campaign.path()).unwrap();

    let reloaded = app.with_session(|s| s.get_entry(&id)).unwrap();
    assert_eq!((reloaded.revision, reloaded.text.as_str()), (seen, "two"));
    let newer = save(&id, "from the main window", seen);
    assert!(newer.revision > seen && newer.conflict_copy.is_none());
    let copy = save(&id, "from the other window", seen).conflict_copy;
    let kept = campaign.path().join("entries").join(copy.unwrap());
    assert_eq!(
        std::fs::read_to_string(kept).unwrap(),
        "from the main window"
    );
}

#[test]
fn camp_15_only_the_open_campaign_keeps_its_windows() {
    let (campaign, other) = (Campaign::copy(), Campaign::copy());
    let app = state(&campaign);
    assert!(!app.is_open(&campaign.path()));
    app.open_campaign(&campaign.path()).unwrap();
    assert!(app.is_open(&campaign.path().join(".")));
    assert!(!app.is_open(&other.path()));
    assert!(!app.is_open(&campaign.parent().join("nowhere")));
}

#[test]
fn camp_09_reopening_after_a_ui_reload_recreates_missing_subfolders() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    app.open_campaign(&campaign.path()).unwrap();
    std::fs::remove_dir_all(campaign.path().join("map")).unwrap();
    app.open_campaign(&campaign.path()).unwrap();
    assert!(campaign.path().join("map").is_dir());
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

#[test]
fn pop_03_a_window_that_refuses_or_never_answers_stops_the_others_from_closing() {
    let start = Instant::now();
    let after = |ms| start + Duration::from_millis(ms);
    let mut gate = CloseGate::default();
    gate.press(start);
    assert_eq!(gate.answer(after(1999)), Answer::Waiting);
    assert_eq!(gate.answer(after(2000)), Answer::Silent);
    gate.heard();
    assert_eq!(gate.answer(after(60_000)), Answer::Waiting);
    gate.refuse();
    assert_eq!(gate.answer(after(60_000)), Answer::Refused);
    assert!(!gate.press(after(61_000)));
    assert_eq!(gate.answer(after(61_000)), Answer::Waiting);
}

#[test]
fn pop_03_a_frozen_window_being_closed_no_longer_holds_up_the_rest() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let start = Instant::now();
    let later = start + Duration::from_secs(3);
    assert!(app.ask_to_close("popout-a", start));
    assert!(app.ask_to_close("popout-b", later));
    assert_eq!(app.close_answer("popout-a", later), Some(Answer::Silent));
    assert!(!app.ask_to_close("popout-a", later));
    assert_eq!(app.close_answer("popout-a", later), None);
    assert_eq!(app.close_answer("popout-b", later), Some(Answer::Waiting));
}

#[test]
fn entry_09_the_main_window_ignores_browser_keys_like_f5() {
    assert!(!config().app.windows[0].browser_accelerator_keys);
}

#[test]
fn sys_01_pop_01_every_window_keeps_the_browser_offline_with_the_same_flags() {
    let config = config();
    let flags = browser_args(&config);
    for flag in [
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection",
        "--disable-background-networking",
        "--disable-component-update",
        "--no-proxy-server",
    ] {
        assert!(flags.split(' ').any(|given| given == flag), "{flag}");
    }
    for window in &config.app.windows {
        assert_eq!(window.additional_browser_args.as_deref(), Some(flags));
    }
}

#[test]
fn sys_01_pages_may_only_load_from_the_app_itself() {
    let policy = config().app.security.csp.unwrap().to_string();
    assert!(policy.starts_with("default-src 'self';"));
    for source in policy.split([' ', ';']).filter(|s| s.contains([':', '*'])) {
        assert!(["data:", "http://atreya-asset.localhost"].contains(&source));
    }
}

#[test]
fn sys_04_sys_06_the_installer_is_named_memlet_and_needs_no_administrator() {
    let config = config();
    assert_eq!(config.product_name.as_deref(), Some("Memlet"));
    assert_eq!(config.main_binary_name.as_deref(), Some("Memlet"));
    assert_eq!(config.bundle.publisher.as_deref(), Some("Memlet"));
    assert_eq!(config.app.windows[0].title, "Memlet");
    let windows = config.bundle.windows;
    let mode = windows.nsis.unwrap_or_default().install_mode;
    assert_eq!(mode, NSISInstallerMode::CurrentUser);
    assert_eq!(
        windows.webview_install_mode,
        WebviewInstallMode::DownloadBootstrapper { silent: true }
    );
}

#[test]
fn pop_03_a_window_that_opens_while_the_others_close_is_asked_too() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let open = Mutex::new(vec!["popout-a"]);
    let asked = Mutex::new(Vec::new());
    let result = app.close_all(
        || {
            let open = open.lock().unwrap();
            open.iter().map(|w| (w.to_string(), *w)).collect()
        },
        |window| {
            asked.lock().unwrap().push(*window);
            app.closing().get_mut(*window).unwrap().heard();
            let mut open = open.lock().unwrap();
            open.retain(|w| w != window);
            if *window == "popout-a" {
                open.push("popout-late");
            }
            true
        },
        |window| panic!("{window} was closed without saving"),
    );
    assert_eq!(result, Ok(()));
    assert_eq!(*asked.lock().unwrap(), ["popout-a", "popout-late"]);
}

#[test]
fn pop_03_closing_stops_at_a_window_that_refuses_and_drops_one_that_cannot_be_asked() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let refused = app.close_all(
        || vec![("popout-a".to_string(), "popout-a")],
        |window| {
            app.closing().get_mut(*window).unwrap().refuse();
            true
        },
        |_| panic!("closed without saving"),
    );
    assert_eq!(refused, Err(("popout-a", Answer::Refused)));

    let open = Mutex::new(vec![("popout-b".to_string(), "popout-b")]);
    let gone = app.close_all(
        || open.lock().unwrap().clone(),
        |_| false,
        |_| open.lock().unwrap().clear(),
    );
    assert_eq!(gone, Ok(()));
}

#[test]
fn pop_02_two_quick_clicks_open_one_window() {
    let campaign = Campaign::copy();
    let app = state(&campaign);
    let (open, made) = (Mutex::new(false), Mutex::new(0));
    std::thread::scope(|threads| {
        for _ in 0..2 {
            threads.spawn(|| {
                app.one_at_a_time(|| {
                    if *open.lock().unwrap() {
                        return;
                    }
                    std::thread::sleep(Duration::from_millis(50));
                    *made.lock().unwrap() += 1;
                    *open.lock().unwrap() = true;
                });
            });
        }
    });
    assert_eq!(*made.lock().unwrap(), 1);
}
