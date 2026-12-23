mod common;

use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use common::{Campaign, snapshot};
use memlet_lib::campaign::save::{EntryPatch, SessionPatch};
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::{EntryType, Reflection};

fn text(text: &str) -> EntryPatch {
    EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    }
}

fn title(title: &str) -> EntryPatch {
    EntryPatch {
        title: Some(title.into()),
        ..Default::default()
    }
}

fn numbered(number: Option<f64>, date: Option<&str>) -> EntryPatch {
    EntryPatch {
        session: Some(SessionPatch {
            number,
            date: date.map(String::from),
        }),
        ..Default::default()
    }
}

fn first(session: &mut Session) -> (String, String, u64) {
    let id = session.list_entries().unwrap()[0].id.clone();
    let full = session.get_entry(&id).unwrap();
    (id, full.text, full.revision)
}

fn file(campaign: &Campaign, id: &str) -> PathBuf {
    campaign.path().join("entries").join(format!("{id}.md"))
}

fn conflicts(campaign: &Campaign) -> Vec<PathBuf> {
    fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.to_string_lossy().contains(".conflict-"))
        .collect()
}

#[test]
fn entry_09_saves_text_title_and_search_row() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    let patch = EntryPatch {
        title: Some(" The Gilded Eel ".into()),
        ..text("Met a smuggler\r\n")
    };
    let saved = session.save_entry(&id, patch, revision).unwrap();

    assert_eq!(saved.revision, revision + 1);
    assert_eq!(saved.conflict_copy, None);
    assert_eq!(
        fs::read(file(&campaign, &id)).unwrap(),
        b"Met a smuggler\r\n"
    );
    let full = session.get_entry(&id).unwrap();
    assert_eq!(full.entry.title, "The Gilded Eel");
    assert_eq!(full.revision, saved.revision);
    let hits: i64 = session
        .db
        .query_row(
            "SELECT count(*) FROM entry_search WHERE entry_search MATCH 'smuggler AND gilded'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(hits, 1);
    assert!(session.reconcile().unwrap().is_empty());
}

#[test]
fn file_04_saving_everything_unchanged_changes_no_byte_and_no_row() {
    let campaign = Campaign::copy();
    let entries = campaign.path().join("entries");
    let mut session = open(&campaign.path()).unwrap();
    for body in ["\u{feff}# A\r\nb\r\n", "a\r\nb\nc\r", "", "no newline"] {
        let id = session
            .create_entry(EntryType::Note, "Odd")
            .unwrap()
            .entry
            .id;
        fs::write(entries.join(format!("{id}.md")), body).unwrap();
    }
    session.reconcile().unwrap();
    let before = snapshot(&campaign.path().join("entries"));
    let db_before = fs::read(campaign.path().join("campaign.sqlite")).unwrap();

    for entry in session.list_entries().unwrap() {
        let full = session.get_entry(&entry.id).unwrap();
        let patch = EntryPatch {
            title: Some(full.entry.title),
            text: Some(full.text),
            status: full.entry.status,
            session: (entry.entry_type == EntryType::Session).then(|| SessionPatch {
                number: full.entry.session_number.map(|n| n as f64),
                date: full.entry.session_date,
            }),
            reflection: (entry.entry_type == EntryType::Session).then_some(full.reflection),
            entity: None,
        };
        let saved = session.save_entry(&entry.id, patch, full.revision).unwrap();
        assert_eq!(saved.revision, full.revision);
    }

    assert_eq!(snapshot(&campaign.path().join("entries")), before);
    assert!(fs::read(campaign.path().join("campaign.sqlite")).unwrap() == db_before);
}

#[test]
fn entry_02_entry_05_entry_07_a_rejected_save_writes_nothing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, original, revision) = first(&mut session);
    let reflection = |mood| EntryPatch {
        reflection: Some(Reflection {
            mood: Some(mood),
            ..Default::default()
        }),
        ..Default::default()
    };
    let status = EntryPatch {
        status: Some("maybe".into()),
        ..Default::default()
    };
    for bad in [
        title("  "),
        numbered(Some(-1.0), None),
        numbered(Some(1.5), None),
        numbered(Some(f64::NAN), None),
        numbered(None, Some("2026-02-30")),
        numbered(None, Some("2026-2-3")),
        numbered(None, Some("tomorrow")),
        reflection(6),
        status,
    ] {
        let patch = EntryPatch {
            text: Some("must not land".into()),
            ..bad
        };
        let shown = format!("{patch:?}");
        let err = session.save_entry(&id, patch, revision).err();
        assert_eq!(err.expect(&shown).code, ErrorCode::Validation, "{shown}");
    }
    let after = session.get_entry(&id).unwrap();
    assert_eq!((after.text, after.revision), (original, revision));
}

#[test]
fn entry_05_entry_06_details_are_saved_and_can_be_cleared() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    let mut save = |patch| {
        session.save_entry(&id, patch, revision).unwrap();
        session.get_entry(&id).unwrap().entry
    };
    let entry = save(numbered(Some(12.0), Some("2028-02-29")));
    assert_eq!(entry.session_number, Some(12));
    assert_eq!(entry.session_date.as_deref(), Some("2028-02-29"));
    let entry = save(numbered(None, None));
    assert_eq!((entry.session_number, entry.session_date), (None, None));
    let entry = save(EntryPatch {
        status: Some("disproved".into()),
        ..Default::default()
    });
    assert_eq!(entry.status.as_deref(), Some("disproved"));
}

#[test]
fn an_outside_edit_and_unsaved_typing_are_both_kept() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    fs::write(file(&campaign, &id), "from Notepad").unwrap();

    let saved = session.save_entry(&id, text("typed"), revision).unwrap();

    assert_eq!(fs::read(file(&campaign, &id)).unwrap(), b"typed");
    let copies = conflicts(&campaign);
    assert_eq!(copies.len(), 1);
    assert_eq!(fs::read(&copies[0]).unwrap(), b"from Notepad");
    assert_eq!(
        saved.conflict_copy.as_deref(),
        copies[0].file_name().and_then(|n| n.to_str())
    );
    session
        .save_entry(&id, text("typed more"), saved.revision)
        .unwrap();
    assert_eq!(conflicts(&campaign).len(), 1);
    assert!(session.reconcile().unwrap().is_empty());
}

#[test]
fn an_outside_edit_already_reconciled_is_still_kept() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    fs::write(file(&campaign, &id), "from Notepad").unwrap();
    session.reconcile().unwrap();
    session.save_entry(&id, text("typed"), revision).unwrap();
    assert_eq!(fs::read(&conflicts(&campaign)[0]).unwrap(), b"from Notepad");
}

#[test]
fn a_title_change_elsewhere_makes_no_conflict_copy() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    session.save_entry(&id, title("Renamed"), revision).unwrap();
    session.save_entry(&id, text("typed"), revision).unwrap();
    assert!(conflicts(&campaign).is_empty());
}

#[test]
fn renaming_an_entity_page_renames_the_entity() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = session
        .create_entry(EntryType::Note, "Elara")
        .unwrap()
        .entry
        .id;
    session
        .db
        .execute(
            "INSERT INTO entities VALUES ('e1', 'Elara', 'elara', 'character', '', ?1, 0)",
            [&id],
        )
        .unwrap();
    session.save_entry(&id, title("Elara Moon"), 0).unwrap();
    let name: String = session
        .db
        .query_row("SELECT display_name FROM entities", [], |r| r.get(0))
        .unwrap();
    assert_eq!(name, "Elara Moon");
}

#[test]
fn a_failed_database_step_can_simply_be_retried() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    session
        .db
        .execute_batch("CREATE TEMP TRIGGER fail BEFORE UPDATE ON entries BEGIN SELECT raise(ABORT, 'no'); END")
        .unwrap();
    assert!(session.save_entry(&id, text("typed"), revision).is_err());
    session.db.execute_batch("DROP TRIGGER fail").unwrap();

    let saved = session.save_entry(&id, text("typed"), revision).unwrap();
    assert_eq!(saved.conflict_copy, None);
    assert_eq!(session.get_entry(&id).unwrap().text, "typed");
}

const FAIL: &str =
    "CREATE TEMP TRIGGER fail BEFORE UPDATE ON entries BEGIN SELECT raise(ABORT, 'no'); END";

#[test]
fn entry_09_typing_on_after_a_failed_database_step_makes_no_conflict_copy() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    session.db.execute_batch(FAIL).unwrap();
    assert!(session.save_entry(&id, text("abc"), revision).is_err());
    session.db.execute_batch("DROP TRIGGER fail").unwrap();

    let saved = session.save_entry(&id, text("abcd"), revision).unwrap();
    assert_eq!(saved.conflict_copy, None);
    assert!(conflicts(&campaign).is_empty());
}

#[test]
fn entry_09_a_retried_save_still_updates_search_and_names_the_kept_copy() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    fs::write(file(&campaign, &id), "from Notepad").unwrap();
    session.db.execute_batch(FAIL).unwrap();
    let typed = text("quixotic");
    assert!(session.save_entry(&id, typed.clone(), revision).is_err());
    session.db.execute_batch("DROP TRIGGER fail").unwrap();

    let saved = session.save_entry(&id, typed.clone(), revision).unwrap();
    let copies = conflicts(&campaign);
    assert_eq!(copies.len(), 1);
    assert_eq!(
        saved.conflict_copy.as_deref(),
        copies[0].file_name().and_then(|n| n.to_str())
    );
    assert!(saved.changed);
    let hits: i64 = session
        .db
        .query_row(
            "SELECT count(*) FROM entry_search WHERE entry_search MATCH 'quixotic'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(hits, 1);
    let again = session.save_entry(&id, typed, saved.revision).unwrap();
    assert_eq!((again.changed, again.conflict_copy), (false, None));
}

#[test]
fn entry_03_entry_09_title_and_type_can_change_while_the_text_file_is_missing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = session
        .create_entry(EntryType::Note, "Harbor")
        .unwrap()
        .entry
        .id;
    session.save_entry(&id, text("quixotic"), 0).unwrap();
    let kept = file(&campaign, &id).with_extension("bak");
    fs::rename(file(&campaign, &id), &kept).unwrap();

    session.save_entry(&id, title("Zanzibar"), 1).unwrap();
    session.convert_entry(&id, EntryType::Theory).unwrap();
    let row: (String, String) = session
        .db
        .query_row(
            "SELECT title, type FROM entry_search WHERE entry_search MATCH 'quixotic'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(row, ("Zanzibar".into(), "theory".into()));
    assert!(!file(&campaign, &id).exists());

    fs::rename(&kept, file(&campaign, &id)).unwrap();
    let full = session.get_entry(&id).unwrap();
    assert_eq!(
        (full.entry.title, full.text),
        ("Zanzibar".into(), "quixotic".into())
    );
}

#[test]
fn sess_03_sess_05_reflections_are_stored_apart_and_keep_the_old_rating() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id: String = session
        .db
        .query_row(
            "SELECT entry_id FROM session_reflections WHERE rating = 4",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let before = session.get_entry(&id).unwrap();
    let reflection = Reflection {
        mood: Some(2),
        standout: "the storm".into(),
        next_time: String::new(),
        notes: "zephyr".into(),
    };
    let patch = EntryPatch {
        reflection: Some(reflection.clone()),
        ..Default::default()
    };
    session.save_entry(&id, patch, before.revision).unwrap();

    let after = session.get_entry(&id).unwrap();
    assert_eq!(after.reflection, reflection);
    assert_eq!(after.text, before.text);
    assert_eq!(after.entry.updated_at, before.entry.updated_at);
    let (rating, hits): (u8, i64) = session
        .db
        .query_row(
            "SELECT rating, (SELECT count(*) FROM entry_search WHERE entry_search MATCH 'zephyr')
             FROM session_reflections WHERE entry_id = ?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((rating, hits), (4, 1));
}

#[test]
fn a_typical_save_takes_under_fifty_milliseconds() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    let mut times: Vec<_> = (0..11)
        .map(|n| {
            let body = format!("{n} {}", "word ".repeat(1000));
            let started = Instant::now();
            session.save_entry(&id, text(&body), revision + n).unwrap();
            started.elapsed()
        })
        .collect();
    times.sort();
    eprintln!("SAVE median {:?}", times[5]);
    assert!(times[5] < Duration::from_millis(50), "{:?}", times[5]);
}

#[test]
fn killed_mid_save_child() {
    let Ok(path) = std::env::var("MEMLET_KILL_TARGET") else {
        return;
    };
    let mut session = open(&PathBuf::from(path)).unwrap();
    let (id, _, mut revision) = first(&mut session);
    for n in 0..u64::MAX {
        let body = ((b'a' + (n % 26) as u8) as char)
            .to_string()
            .repeat(400_000);
        revision = session
            .save_entry(&id, text(&body), revision)
            .unwrap()
            .revision;
        if n == 0 {
            println!("READY {id}");
        }
    }
}

#[test]
fn file_02_killing_the_app_mid_save_never_leaves_a_partial_entry() {
    use std::io::{BufRead, BufReader};
    let campaign = Campaign::copy();
    for round in 0..8 {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["killed_mid_save_child", "--exact", "--nocapture"])
            .env("MEMLET_KILL_TARGET", campaign.path())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let id = BufReader::new(child.stdout.take().unwrap())
            .lines()
            .map(Result::unwrap)
            .find_map(|l| l.split_once("READY ").map(|(_, id)| id.to_string()))
            .unwrap();
        std::thread::sleep(Duration::from_millis(60 + round * 17));
        child.kill().unwrap();
        child.wait().unwrap();

        let mut session = open(&campaign.path()).unwrap();
        let body = session.get_entry(&id).unwrap().text;
        assert_eq!(body.len(), 400_000);
        assert!(body.bytes().all(|b| b == body.as_bytes()[0]));
        session.save_entry(&id, title("Still saves"), 0).unwrap();
    }
}

#[test]
fn sys_02_a_save_with_a_full_disk_says_so_and_works_once_there_is_room() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _, revision) = first(&mut session);
    let long = "A very long evening. ".repeat(20_000);
    session.db.pragma_update(None, "max_page_count", 1).unwrap();

    let full = session.save_entry(&id, text(&long), revision).unwrap_err();
    assert_eq!(full.code, ErrorCode::Database);
    assert_eq!(
        full.message,
        "The disk is full. Free up some space, then try again."
    );

    session
        .db
        .pragma_update(None, "max_page_count", 1_000_000)
        .unwrap();
    session.save_entry(&id, text(&long), revision).unwrap();
    assert_eq!(session.get_entry(&id).unwrap().text, long);
    assert_eq!(conflicts(&campaign), [] as [PathBuf; 0]);
}
