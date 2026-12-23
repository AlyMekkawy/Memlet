mod common;

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

use common::{Campaign, ENTRIES, WIDELY_USED, copy_dir, grow};
use memlet_lib::campaign::recovery::Findings;
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{Session, open};
use memlet_lib::store::search::query;

fn big() -> Campaign {
    let campaign = Campaign::copy();
    grow(&campaign);
    campaign
}

fn within<T>(budget: u64, what: &str, run: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let done = run();
    let took = start.elapsed();
    println!("{what}: {took:?}");
    assert!(took < Duration::from_millis(budget), "{what}: {took:?}");
    done
}

fn count(session: &Session, rows: &str) -> i64 {
    let sql = format!("SELECT count(*) FROM {rows}");
    session.db.query_row(&sql, [], |r| r.get(0)).unwrap()
}

#[test]
fn sys_05_the_big_campaign_is_a_healthy_one() {
    let campaign = big();
    let mut session = open(&campaign.path()).unwrap();
    assert!(session.missing.is_empty() && session.unlisted.is_empty());
    assert_eq!(session.scan().unwrap(), Findings::default());
    assert!(session.take_changed().is_empty());

    assert_eq!(count(&session, "entries"), ENTRIES as i64);
    assert_eq!(count(&session, "entry_search"), ENTRIES as i64);
    assert_eq!(count(&session, "sessions"), 205);
    assert_eq!(count(&session, "theories"), 201);
    assert_eq!(count(&session, "entities"), 200);
    assert!(count(&session, "entry_references") > 4000);
    assert!(count(&session, "session_reflections") > 50);
    assert_eq!(count(&session, "portraits"), 40);
    assert_eq!(count(&session, "maps WHERE overlay_path IS NOT NULL"), 1);
}

#[test]
fn sys_05_budgets_for_a_big_campaign_hold() {
    let campaign = big();
    let mut session = within(2000, "open", || open(&campaign.path()).unwrap());
    let nothing = within(200, "reconcile", || session.reconcile().unwrap());
    assert!(nothing.is_empty());

    let entries = within(200, "entry_list", || session.list_entries().unwrap());
    assert_eq!(entries.len(), ENTRIES);
    within(200, "entity_list", || session.list_entities().unwrap());
    for words in ["d", "the", "harbor lan", "session 199"] {
        let found = within(200, &format!("search {words}"), || {
            query(&session.db, words, None).unwrap()
        });
        assert!(!found.is_empty());
    }

    let page = entries.iter().find(|e| e.title == "Session 100").unwrap();
    let full = within(100, "entry_get", || session.get_entry(&page.id).unwrap());
    let (mut text, mut revision) = (full.text, full.revision);
    let mut times: Vec<Duration> = (0..11)
        .map(|_| {
            text.push_str(" typed");
            let patch = EntryPatch {
                text: Some(text.clone()),
                ..Default::default()
            };
            let start = Instant::now();
            revision = session
                .save_entry(&page.id, patch, revision)
                .unwrap()
                .revision;
            start.elapsed()
        })
        .collect();
    times.sort();
    println!("save: median {:?}, slowest {:?}", times[5], times[10]);
    assert!(times[5] < Duration::from_millis(100), "{times:?}");

    let scan = within(5000, "recovery scan", || session.scan().unwrap());
    assert_eq!(scan, Findings::default());
}

#[test]
fn ref_05_changing_a_key_used_by_hundreds_of_entries_is_quick() {
    let campaign = big();
    let mut session = open(&campaign.path()).unwrap();
    let entity = session.list_entities().unwrap();
    let entity = entity.iter().find(|e| e.key == WIDELY_USED).unwrap();
    let users = session.key_users(&entity.entry_id, "sun").unwrap().len();
    assert!(users > 400, "{users}");
    within(15_000, &format!("change a key in {users} entries"), || {
        session.rename_key(&entity.entry_id, "sun").unwrap()
    });
    assert_eq!(
        session.key_users(&entity.entry_id, "moon").unwrap().len(),
        users
    );
    let map = fs::read_dir(campaign.path().join("map"))
        .unwrap()
        .next()
        .unwrap();
    let map = fs::read_to_string(map.unwrap().path()).unwrap();
    assert!(map.contains("data-entity=\"sun\"") && !map.contains(WIDELY_USED));
    assert_eq!(session.scan().unwrap(), Findings::default());
}

#[test]
fn file_01_opening_a_big_campaign_whose_files_all_look_new_is_quick() {
    let campaign = big();
    for item in fs::read_dir(campaign.path().join("entries")).unwrap() {
        let file = fs::File::options().write(true).open(item.unwrap().path());
        file.unwrap().set_modified(SystemTime::now()).unwrap();
    }
    let mut session = within(6000, "open with new file dates", || {
        open(&campaign.path()).unwrap()
    });
    assert_eq!(session.scan().unwrap(), Findings::default());
}

#[test]
#[ignore]
fn write_the_big_campaign() {
    let folder = PathBuf::from(std::env::var("MEMLET_BIG_DIR").unwrap());
    let taken = folder.exists() && fs::read_dir(&folder).unwrap().next().is_some();
    assert!(!taken, "{} is not empty", folder.display());
    copy_dir(&big().path(), &folder);
}
