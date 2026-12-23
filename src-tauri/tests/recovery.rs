mod common;

use std::fs;
use std::os::windows::fs::OpenOptionsExt;
use std::path::PathBuf;

use common::{Campaign, snapshot};
use memlet_lib::campaign::import::Outcome;
use memlet_lib::campaign::recovery::{Findings, Rebuilt, Repair};
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::EntryType;
use memlet_lib::store::search::query;

const STRAY: &str = "0b6d6c1e-6d1f-4c52-9d0f-3d9f2a7f1c11";

fn note(session: &mut Session, title: &str, text: &str) -> String {
    let id = session
        .create_entry(EntryType::Note, title)
        .unwrap()
        .entry
        .id;
    let patch = EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    };
    session.save_entry(&id, patch, 1).unwrap();
    session.take_changed();
    id
}

fn file(campaign: &Campaign, id: &str) -> PathBuf {
    campaign.path().join("entries").join(format!("{id}.md"))
}

fn asset(session: &Session, id: &str, path: &str, bytes: Option<&[u8]>) {
    if let Some(bytes) = bytes {
        fs::write(session.path.join(path), bytes).unwrap();
    }
    session
        .db
        .execute(
            "INSERT INTO assets VALUES (?1, ?2, 'image/png', 'uploaded')",
            (id, path),
        )
        .unwrap();
}

fn map(session: &Session, name: &str, asset: &str, overlay: Option<&str>) {
    session
        .db
        .execute(
            "INSERT INTO maps VALUES (?1, ?1, ?2, ?3, '2026-01-01T00:00:00.000Z')",
            (name, asset, overlay),
        )
        .unwrap();
}

fn portrait(session: &Session, asset: &str, kind: &str, owner: &str) {
    session
        .db
        .execute(
            "INSERT INTO portraits VALUES (?1, ?2, ?3, 0, 0)",
            (asset, kind, owner),
        )
        .unwrap();
}

fn map_image(session: &Session, name: &str) -> String {
    session
        .db
        .query_row(
            "SELECT image_asset_id FROM maps WHERE name = ?1",
            [name],
            |r| r.get(0),
        )
        .unwrap()
}

fn count(session: &Session, table: &str) -> i64 {
    session
        .db
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[test]
fn recv_01_a_healthy_campaign_has_nothing_to_report() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entity("Elara", "elara", "other").unwrap();
    let id = note(&mut session, "Empty", "");
    note(
        &mut session,
        "Diary",
        "met [[elara]] ![[picture.png]] [[Pasted image 2.PNG]]",
    );
    fs::write(
        campaign
            .path()
            .join(format!("entries/{id}.conflict-2026-01-01T00-00-00.000Z.md")),
        "older",
    )
    .unwrap();
    asset(&session, "one", "assets/maps/one.png", Some(b"one"));
    fs::write(campaign.path().join("map/world.svg"), "<svg/>").unwrap();
    map(&session, "World", "one", Some("map/world.svg"));
    map(&session, "Plain", "one", None);
    let files = || ["entries", "assets", "map"].map(|dir| snapshot(&campaign.path().join(dir)));
    let before = files();
    assert_eq!(session.scan().unwrap(), Findings::default());
    assert_eq!(files(), before);
}

#[test]
fn recv_01_missing_and_unlisted_text_files_are_shown_by_title() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Lost page", "gone");
    fs::remove_file(file(&campaign, &id)).unwrap();
    fs::write(file(&campaign, "Old Harbour v1.5"), "tar").unwrap();
    fs::write(campaign.path().join("entries/SHOUT.MD"), "loud").unwrap();
    fs::write(file(&campaign, STRAY), "\u{feff}intro\n## The Docks ##\n").unwrap();
    fs::create_dir(campaign.path().join("entries/folder.md")).unwrap();
    let found = session.scan().unwrap();
    assert_eq!(found.missing.len(), 1);
    assert_eq!(found.missing[0].title, "Lost page");
    let shown: Vec<_> = found.unlisted.iter().map(|f| (&*f.id, &*f.title)).collect();
    assert_eq!(
        shown,
        [
            (STRAY, "The Docks"),
            ("Old Harbour v1.5", "Old Harbour v1.5"),
            ("SHOUT", "SHOUT")
        ]
    );
}

#[test]
fn recv_01_a_file_name_in_capitals_still_belongs_to_its_entry() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Page", "text");
    let shout = campaign
        .path()
        .join(format!("entries/{}.MD", id.to_uppercase()));
    fs::rename(file(&campaign, &id), shout).unwrap();
    assert_eq!(session.scan().unwrap(), Findings::default());
}

#[test]
fn recv_01_links_without_an_entity_are_grouped_and_unclear_ones_kept_apart() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entity("Twin", "twin-a", "other").unwrap();
    session.create_entity("Twin", "twin-b", "other").unwrap();
    let old = session.create_entity("Old Tom", "tom", "other").unwrap();
    session.delete_entry(&old.entry.id).unwrap();
    note(
        &mut session,
        "Diary",
        "[[ Bridge ]] [[bridge]] [[Twin]] [[tom]]",
    );
    note(&mut session, "Second", "[[BRIDGE]]");
    let gone = note(&mut session, "Deleted", "[[nobody]]");
    session.delete_entry(&gone).unwrap();
    let found = session.scan().unwrap();
    let titles = |entries: &[memlet_lib::store::entries::EntrySummary]| {
        let mut titles: Vec<String> = entries.iter().map(|e| e.title.clone()).collect();
        titles.sort();
        titles
    };
    let shown: Vec<_> = found
        .links
        .iter()
        .map(|l| (&*l.key, titles(&l.entries), titles(&l.pages)))
        .collect();
    let list = |titles: &[&str]| -> Vec<String> { titles.iter().map(|t| t.to_string()).collect() };
    assert_eq!(
        shown,
        [
            ("bridge", list(&["Diary", "Second"]), list(&[])),
            ("tom", list(&["Diary"]), list(&["Old Tom"])),
            ("twin", list(&["Diary"]), list(&["Twin", "Twin"])),
        ]
    );
    assert_eq!(found.links[0].name.to_lowercase(), "bridge");
}

#[test]
fn recv_01_missing_images_and_overlays_say_what_uses_them() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let elara = session.create_entity("Elara", "elara", "other").unwrap();
    let diary = note(&mut session, "Diary", "");
    asset(&session, "a", "assets/portraits/a.png", None);
    asset(&session, "b", "assets/portraits/b.png", None);
    asset(&session, "c", "assets/maps/c.png", None);
    asset(&session, "d", "assets/maps/d.png", Some(b"d"));
    portrait(&session, "a", "entity", &elara.entity.unwrap().id);
    portrait(&session, "b", "entry", &diary);
    map(&session, "World", "c", Some("map/world.svg"));
    let found = session.scan().unwrap();
    let shown: Vec<_> = found
        .images
        .iter()
        .map(|f| (f.uses.join(", "), f.entry.as_ref().map(|e| e.title.clone())))
        .collect();
    assert_eq!(
        shown,
        [
            ("Portrait of Elara".to_string(), Some("Elara".to_string())),
            ("Portrait of Diary".to_string(), Some("Diary".to_string())),
            ("Map “World”".to_string(), None),
        ]
    );
    assert!(found.images.iter().all(|f| !f.outside));
    assert_eq!(found.overlays.len(), 1);
    assert_eq!(found.overlays[0].uses, ["Map “World”"]);
}

#[test]
fn recv_01_paths_that_leave_the_campaign_are_reported_and_never_read() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let secret = campaign.parent().join("secret.png");
    fs::write(&secret, "same").unwrap();
    asset(&session, "in", "assets/maps/in.png", Some(b"same"));
    let full = secret.to_string_lossy().into_owned();
    let paths = [
        "../secret.png",
        &full,
        "assets/../../secret.png",
        "",
        "assets/maps/in.png:stream",
        "\\secret.png",
    ];
    for (n, path) in paths.iter().enumerate() {
        asset(&session, &format!("out{n}"), path, None);
    }
    map(&session, "World", "in", Some("../secret.png"));
    let found = session.scan().unwrap();
    assert_eq!(found.images.len(), paths.len());
    assert!(found.images.iter().all(|f| f.outside));
    assert!(found.overlays[0].outside);
    assert!(found.duplicates.is_empty());
}

#[test]
fn recv_01_database_damage_is_told_in_plain_words() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session
        .db
        .execute_batch(
            "PRAGMA foreign_keys = OFF;
             INSERT INTO maps VALUES ('m', 'World', 'nothing', NULL, '');
             INSERT INTO theories VALUES ('ghost', 'open');
             INSERT INTO entry_references VALUES ('ghost', 0, 'a', 'a', NULL);
             UPDATE entry_search_data SET block = x'00010203' WHERE id > 10;
             PRAGMA foreign_keys = ON;",
        )
        .unwrap();
    let damage = session.scan().unwrap().damage;
    for words in ["“World”", "entry that isn't", "Some links", "search index"] {
        assert!(damage.iter().any(|d| d.contains(words)), "{damage:?}");
    }
    assert_eq!(damage.len(), 4, "{damage:?}");
    assert!(!damage.iter().any(|d| d.contains("fts5")));

    session.rebuild_indexes().unwrap();
    let damage = session.scan().unwrap().damage;
    assert_eq!(damage.len(), 2, "{damage:?}");
}

#[test]
fn recv_03_identical_images_are_found_but_not_what_another_portrait_needs() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (a, b) = (note(&mut session, "A", ""), note(&mut session, "B", ""));
    for (id, bytes) in [
        ("p1", "face"),
        ("p2", "face"),
        ("m1", "world"),
        ("m2", "world"),
        ("m3", "wOrld"),
        ("solo", "alone"),
        ("u1", "alone"),
    ] {
        asset(
            &session,
            id,
            &format!("assets/maps/{id}.png"),
            Some(bytes.as_bytes()),
        );
    }
    portrait(&session, "p1", "entry", &a);
    portrait(&session, "p2", "entry", &b);
    map(&session, "World", "m1", None);
    map(&session, "World again", "m2", None);
    map(&session, "Other", "m3", None);
    portrait(&session, "solo", "entry", &b);
    fs::write(campaign.path().join("assets/generated/loose.png"), "world").unwrap();
    fs::write(campaign.path().join("assets/generated/x.png"), "loose").unwrap();
    fs::write(campaign.path().join("assets/generated/y.png"), "loose").unwrap();
    let mut found: Vec<_> = session
        .scan()
        .unwrap()
        .duplicates
        .into_iter()
        .map(|d| (d.uses, d.spare))
        .collect();
    found.sort();
    assert_eq!(
        found,
        [
            (
                vec!["Map “World”".to_string(), "Map “World again”".to_string()],
                2
            ),
            (vec!["Portrait of B".to_string()], 1),
        ]
    );
}

#[test]
fn recv_02_both_indexes_are_built_again_from_the_files() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entity("Elara", "elara", "other").unwrap();
    let diary = note(&mut session, "Diary", "quillfish [[elara]] [[nobody]]");
    let lost = note(&mut session, "Lost", "zanzibar [[elara]]");
    fs::remove_file(file(&campaign, &lost)).unwrap();
    let rows = |session: &Session| -> Vec<String> {
        let mut query = session
            .db
            .prepare(
                "SELECT entry_id || title || body || type FROM entry_search UNION ALL
                 SELECT source_entry_id || position || raw || normalized_key || coalesce(target_entity_id, '-')
                 FROM entry_references ORDER BY 1",
            )
            .unwrap();
        query
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(Result::unwrap)
            .collect()
    };
    let mine = |rows: Vec<String>| -> Vec<String> {
        let ids = [&diary, &lost];
        let rows = rows.into_iter();
        rows.filter(|row| ids.iter().any(|id| row.starts_with(*id)))
            .collect()
    };
    let saved = mine(rows(&session));
    session.rebuild_indexes().unwrap();
    let healthy = rows(&session);
    assert_eq!(saved.len(), 5);
    assert_eq!(mine(healthy.clone()), saved);
    session
        .db
        .execute_batch(&format!(
            "DELETE FROM entry_search WHERE entry_id = '{diary}';
             INSERT INTO entry_search VALUES ('ghost', 'Ghost', 'quillfish', 'note');
             UPDATE entry_references SET target_entity_id = NULL;
             DELETE FROM entry_references WHERE normalized_key = 'nobody';"
        ))
        .unwrap();
    let before = snapshot(&campaign.path().join("entries"));
    let total = session.list_entries().unwrap().len();
    let rebuilt = session.rebuild_indexes().unwrap();
    assert_eq!(
        rebuilt,
        Rebuilt {
            done: total - 1,
            kept: 1
        }
    );
    assert_eq!(rows(&session), healthy);
    assert_eq!(query(&session.db, "zanzibar", None).unwrap().len(), 1);
    assert_eq!(snapshot(&campaign.path().join("entries")), before);
    assert!(session.take_changed().is_empty());
}

fn break_search(session: &Session) {
    session
        .db
        .execute_batch("DELETE FROM entry_search_data WHERE id = 10")
        .unwrap();
}

#[test]
fn recv_02_a_broken_search_index_and_an_outside_change_can_still_be_repaired() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Diary", "before");
    break_search(&session);
    fs::write(file(&campaign, &id), "quillfish").unwrap();
    for _ in 0..2 {
        let damage = session.scan().unwrap().damage;
        assert_eq!(damage.len(), 1, "{damage:?}");
        assert!(damage[0].contains("search index"), "{damage:?}");
    }
    session.rebuild_indexes().unwrap();
    assert_eq!(session.scan().unwrap(), Findings::default());
    assert_eq!(query(&session.db, "quillfish", None).unwrap().len(), 1);
    let told = session.take_changed();
    assert_eq!(told.len(), 1);
    assert_eq!(told[0].0, id);
}

#[test]
fn recv_02_a_campaign_with_a_broken_search_index_still_opens_for_the_repair() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Diary", "before");
    break_search(&session);
    drop(session);
    let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
    fs::write(file(&campaign, &id), "quillfish").unwrap();
    let text = fs::File::options().write(true).open(file(&campaign, &id));
    text.unwrap().set_modified(later).unwrap();
    let mut session = open(&campaign.path()).unwrap();
    assert!(session.scan().unwrap().damage[0].contains("search index"));
    session.rebuild_indexes().unwrap();
    assert_eq!(session.scan().unwrap(), Findings::default());
    assert_eq!(query(&session.db, "quillfish", None).unwrap().len(), 1);
}

#[test]
fn recv_02_a_rebuild_that_fails_halfway_changes_nothing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(&mut session, "Diary", "quillfish [[elara]]");
    session
        .db
        .execute_batch(
            "DELETE FROM entry_references;
             CREATE TRIGGER refuse BEFORE INSERT ON entry_references
             BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
    let before = (
        count(&session, "entry_search"),
        count(&session, "entry_references"),
    );
    let error = session.rebuild_indexes().unwrap_err();
    assert_eq!(error.code, ErrorCode::Database);
    let after = (
        count(&session, "entry_search"),
        count(&session, "entry_references"),
    );
    assert_eq!(after, before);
    assert_eq!(query(&session.db, "quillfish", None).unwrap().len(), 1);
}

#[test]
fn recv_01_an_outside_change_found_by_a_scan_reaches_the_windows() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Diary", "one");
    fs::write(file(&campaign, &id), "two [[nobody]]").unwrap();
    assert_eq!(session.scan().unwrap().links.len(), 1);
    assert_eq!(session.take_changed().len(), 1);
}

#[test]
fn recv_01_a_scan_that_cannot_look_says_why() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    fs::remove_dir_all(campaign.path().join("entries")).unwrap();
    assert_eq!(session.scan().unwrap_err().code, ErrorCode::Io);
}

fn fix(session: &mut Session, kind: Repair, ids: &[&str]) -> Outcome {
    let ids: Vec<String> = ids.iter().map(|id| id.to_string()).collect();
    session.repair(kind, &ids).unwrap()
}

fn all_links_work(session: &Session) -> bool {
    session
        .db
        .query_row(
            "SELECT NOT EXISTS (SELECT 1 FROM entry_references WHERE target_entity_id IS NULL)",
            [],
            |r| r.get(0),
        )
        .unwrap()
}

#[test]
fn q21_unlisted_files_become_notes_with_their_bytes_unchanged() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entity("Elara", "elara", "other").unwrap();
    let text = "\u{feff}# The Docks\r\nquillfish [[elara]]";
    fs::write(file(&campaign, STRAY), text).unwrap();
    fs::write(file(&campaign, "Old Harbour v1.5"), "tar\r\n").unwrap();
    let shout = "0B6D6C1E-6D1F-4C52-9D0F-3D9F2A7F1C12";
    fs::write(campaign.path().join(format!("entries/{shout}.MD")), "loud").unwrap();
    let before = session.list_entries().unwrap().len();
    let outcome = fix(
        &mut session,
        Repair::Unlisted,
        &[STRAY, "Old Harbour v1.5", shout],
    );
    assert_eq!(
        outcome,
        Outcome {
            done: 3,
            failed: vec![]
        }
    );
    let entries = session.list_entries().unwrap();
    assert_eq!(entries.len(), before + 3);
    let find = |title: &str| entries.iter().find(|e| e.title == title).unwrap();
    assert_eq!(find("The Docks").id, STRAY);
    let harbour = find("Old Harbour v1.5");
    assert_eq!(harbour.entry_type, EntryType::Note);
    let id = uuid::Uuid::parse_str(&harbour.id).unwrap();
    assert_eq!(
        (id.get_version_num(), id.to_string()),
        (4, harbour.id.clone())
    );
    assert_ne!(find("Recovered note").id, shout.to_lowercase());
    assert_eq!(fs::read(file(&campaign, STRAY)).unwrap(), text.as_bytes());
    assert_eq!(fs::read(file(&campaign, &harbour.id)).unwrap(), b"tar\r\n");
    assert!(!file(&campaign, "Old Harbour v1.5").exists());
    assert_eq!(query(&session.db, "quillfish", None).unwrap().len(), 1);
    assert!(all_links_work(&session));
    assert!(session.unlisted.is_empty() && session.missing.is_empty());
    let told: Vec<String> = session
        .take_changed()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert_eq!(told.len(), 3);
    assert!(session.reconcile().unwrap().is_empty());
}

#[test]
fn q21_a_file_that_cannot_be_added_keeps_its_name_and_bytes() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    fs::write(file(&campaign, "latin"), b"caf\xe9").unwrap();
    fs::write(file(&campaign, "linked"), "[[a]]").unwrap();
    fs::write(file(&campaign, "busy"), "text").unwrap();
    session
        .db
        .execute_batch(
            "CREATE TRIGGER refuse BEFORE INSERT ON entry_references
             BEGIN SELECT RAISE(ABORT, 'secret'); END",
        )
        .unwrap();
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(file(&campaign, "busy"))
        .unwrap();
    let before = snapshot(&campaign.path().join("entries"));
    let count = session.list_entries().unwrap().len();
    let ids = ["latin", "linked", "busy", "gone", "../campaign"];
    let outcome = fix(&mut session, Repair::Unlisted, &ids);
    assert_eq!(outcome.done, 0);
    let named: Vec<&str> = outcome.failed.iter().map(|f| &*f.name).collect();
    assert_eq!(named, ids);
    assert!(outcome.failed[0].message.contains("UTF-8"));
    assert!(!outcome.failed[1].message.contains("secret"));
    assert!(outcome.failed[2].message.contains("another program"));
    assert_eq!(snapshot(&campaign.path().join("entries")), before);
    assert_eq!(session.list_entries().unwrap().len(), count);
    assert_eq!(session.unlisted, ["busy", "latin", "linked"]);
    drop(held);
    assert_eq!(fix(&mut session, Repair::Unlisted, &["busy"]).done, 1);
}

#[test]
fn q21_a_missing_text_file_is_made_again_but_never_replaced() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let lost = note(&mut session, "Lost", "zanzibar");
    let safe = note(&mut session, "Safe", "precious");
    fs::remove_file(file(&campaign, &lost)).unwrap();
    let outcome = fix(&mut session, Repair::Missing, &[&lost, &safe, "../x"]);
    assert_eq!(outcome.done, 1);
    assert_eq!(outcome.failed.len(), 2);
    assert_eq!(outcome.failed[0].name, "Safe");
    assert_eq!(fs::read(file(&campaign, &lost)).unwrap(), b"");
    assert_eq!(fs::read(file(&campaign, &safe)).unwrap(), b"precious");
    assert!(!campaign.path().join("x.md").exists());
    assert!(query(&session.db, "zanzibar", None).unwrap().is_empty());
    assert_eq!(session.get_entry(&lost).unwrap().text, "");
    assert!(session.missing.is_empty());
    assert!(session.reconcile().unwrap().is_empty());
}

#[test]
fn q21_a_window_that_still_holds_the_lost_text_keeps_it_and_saves_it_without_a_copy() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Lost", "still on screen");
    let revision = session.get_entry(&id).unwrap().revision;
    fs::remove_file(file(&campaign, &id)).unwrap();
    assert_eq!(fix(&mut session, Repair::Missing, &[&id]).done, 1);
    assert!(session.take_changed().is_empty());
    let patch = EntryPatch {
        text: Some("still on screen, and more".into()),
        ..Default::default()
    };
    let saved = session.save_entry(&id, patch, revision).unwrap();
    assert_eq!(saved.conflict_copy, None);
    assert_eq!(
        fs::read(file(&campaign, &id)).unwrap(),
        b"still on screen, and more"
    );
}

#[test]
fn q21_each_unknown_link_becomes_one_entity_and_unclear_ones_none() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entity("Twin", "twin-a", "other").unwrap();
    session.create_entity("Twin", "twin-b", "other").unwrap();
    note(
        &mut session,
        "Diary",
        "[[ Old Bridge ]] [[old bridge]] [[Дракон]] [[twin]]",
    );
    let outcome = fix(
        &mut session,
        Repair::Links,
        &["old bridge", "дракон", "twin", "nobody"],
    );
    assert_eq!(outcome.done, 2);
    let named: Vec<&str> = outcome.failed.iter().map(|f| &*f.name).collect();
    assert_eq!(named, ["twin", "nobody"]);
    let mut made: Vec<_> = session
        .list_entities()
        .unwrap()
        .into_iter()
        .filter(|e| e.name != "Twin")
        .map(|e| (e.name.to_lowercase(), e.key, e.type_key))
        .collect();
    made.sort();
    let row = |key: &str| (key.to_string(), key.to_string(), "other".to_string());
    assert_eq!(made, [row("old bridge"), row("дракон")]);
    assert_eq!(session.take_changed().len(), 2);
    let left = session.scan().unwrap().links;
    assert_eq!(left.len(), 1);
    assert_eq!(left[0].key, "twin");
}

fn two_maps(session: &mut Session) -> String {
    for id in ["m1", "m2"] {
        asset(
            session,
            id,
            &format!("assets/maps/{id}.png"),
            Some(b"world"),
        );
    }
    map(session, "World", "m1", None);
    map(session, "World again", "m2", None);
    session.scan().unwrap().duplicates[0].id.clone()
}

fn every_map_and_portrait_has_its_picture(session: &Session) {
    let mut query = session
        .db
        .prepare(
            "SELECT relative_path FROM assets JOIN (
               SELECT image_asset_id AS used FROM maps UNION SELECT asset_id FROM portraits
             ) ON used = assets.id",
        )
        .unwrap();
    let paths: Vec<String> = query
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(!paths.is_empty());
    for path in paths {
        assert!(session.path.join(&path).is_file(), "{path}");
    }
}

#[test]
fn recv_03_maps_with_the_same_image_share_one_file_and_spares_are_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let owner = note(&mut session, "Owner", "");
    asset(&session, "u1", "assets/maps/u1.png", Some(b"world"));
    fs::write(campaign.path().join("assets/generated/loose.png"), "world").unwrap();
    asset(&session, "p1", "assets/portraits/p1.png", Some(b"world"));
    portrait(&session, "p1", "entry", &owner);
    asset(&session, "other", "assets/maps/other.png", Some(b"wOrld"));
    map(&session, "Other", "other", None);
    let id = two_maps(&mut session);
    let entries = snapshot(&campaign.path().join("entries"));
    let outcome = fix(&mut session, Repair::Images, &[&id]);
    assert_eq!(
        outcome,
        Outcome {
            done: 3,
            failed: vec![]
        }
    );
    assert_eq!(map_image(&session, "World"), "m1");
    assert_eq!(map_image(&session, "World again"), "m1");
    assert_eq!(map_image(&session, "Other"), "other");
    let mut left: Vec<String> = snapshot(&campaign.path().join("assets"))
        .into_keys()
        .filter(|path| path.extension().is_some())
        .map(|path| path.to_string_lossy().replace('\\', "/"))
        .collect();
    left.sort();
    assert_eq!(left, ["maps/m1.png", "maps/other.png", "portraits/p1.png"]);
    assert_eq!(count(&session, "assets"), 3);
    assert_eq!(count(&session, "portraits"), 1);
    assert_eq!(snapshot(&campaign.path().join("entries")), entries);
    every_map_and_portrait_has_its_picture(&session);
    assert_eq!(session.scan().unwrap(), Findings::default());
}

#[test]
fn recv_03_an_image_that_changed_after_the_scan_is_never_merged() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = two_maps(&mut session);
    fs::write(campaign.path().join("assets/maps/m2.png"), "newer").unwrap();
    let outcome = fix(&mut session, Repair::Images, &[&id]);
    assert_eq!(outcome.done, 0);
    assert_eq!(outcome.failed.len(), 1);
    assert_eq!(map_image(&session, "World again"), "m2");
    assert!(campaign.path().join("assets/maps/m2.png").exists());
}

#[test]
fn recv_03_a_spare_that_cannot_be_deleted_loses_nothing_and_can_be_tried_again() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = two_maps(&mut session);
    let spare = campaign.path().join("assets/maps/m2.png");
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&spare)
        .unwrap();
    let outcome = fix(&mut session, Repair::Images, &[&id]);
    assert_eq!(outcome.done, 0);
    assert_eq!(outcome.failed.len(), 1);
    assert!(outcome.failed[0].message.contains("another program"));
    assert!(outcome.failed[0].name.contains("World"));
    assert!(spare.exists());
    every_map_and_portrait_has_its_picture(&session);
    drop(held);
    drop(session);
    let mut session = open(&campaign.path()).unwrap();
    every_map_and_portrait_has_its_picture(&session);
    let again = session.scan().unwrap().duplicates;
    assert_eq!(again.len(), 1);
    assert_eq!(fix(&mut session, Repair::Images, &[&again[0].id]).done, 1);
    assert!(!spare.exists());
    every_map_and_portrait_has_its_picture(&session);
}

#[test]
fn recv_03_a_merge_the_database_refuses_deletes_nothing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = two_maps(&mut session);
    session
        .db
        .execute_batch(
            "CREATE TRIGGER refuse BEFORE DELETE ON assets
             BEGIN SELECT RAISE(ABORT, 'secret'); END",
        )
        .unwrap();
    let before = snapshot(&campaign.path().join("assets"));
    let outcome = fix(&mut session, Repair::Images, &[&id]);
    assert_eq!((outcome.done, outcome.failed.len()), (0, 1));
    assert_eq!(snapshot(&campaign.path().join("assets")), before);
    assert_eq!(map_image(&session, "World again"), "m2");
}

#[test]
fn recv_03_a_file_that_two_rows_or_an_overlay_use_is_never_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    asset(&session, "a", "assets/maps/a.png", Some(b"world"));
    asset(&session, "b", "assets/maps/A.PNG", None);
    asset(&session, "c", "assets/maps/c.png", Some(b"world"));
    map(&session, "World", "a", None);
    map(&session, "Same file", "b", None);
    fs::write(campaign.path().join("assets/maps/drawn.svg"), "world").unwrap();
    map(&session, "Third", "c", Some("assets/maps/drawn.svg"));
    let found = session.scan().unwrap().duplicates;
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].spare, 1);
    assert_eq!(fix(&mut session, Repair::Images, &[&found[0].id]).done, 1);
    assert!(campaign.path().join("assets/maps/a.png").exists());
    assert!(campaign.path().join("assets/maps/drawn.svg").exists());
    assert!(!campaign.path().join("assets/maps/c.png").exists());
    every_map_and_portrait_has_its_picture(&session);
}

#[test]
fn recv_03_a_picture_named_in_an_entry_is_never_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = two_maps(&mut session);
    let named = ["Old_Harbour 1.png", "In a link 2.png", "m2.png"];
    for name in &named[..2] {
        fs::write(campaign.path().join("assets/maps").join(name), "world").unwrap();
    }
    fs::write(campaign.path().join("assets/maps/spare.png"), "world").unwrap();
    note(
        &mut session,
        "Trip",
        "![[Old_Harbour 1.png]] ![map](../assets/maps/In%20a%20link%202.png) ![](m2.png)",
    );
    assert_eq!(session.scan().unwrap().duplicates[0].spare, 2);
    assert_eq!(fix(&mut session, Repair::Images, &[&id]).done, 2);
    for name in named {
        assert!(
            campaign.path().join("assets/maps").join(name).exists(),
            "{name}"
        );
    }
    assert!(!campaign.path().join("assets/maps/spare.png").exists());
    assert_eq!(map_image(&session, "World"), "m2");
    every_map_and_portrait_has_its_picture(&session);
}

#[test]
fn recv_03_a_picture_named_in_other_capitals_or_an_unlisted_file_is_never_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    asset(&session, "m1", "assets/maps/m1.png", Some(b"world"));
    map(&session, "World", "m1", None);
    for name in ["Harbour.png", "Straße Ü.png", "Loose_note.png", "spare.png"] {
        fs::write(campaign.path().join("assets/maps").join(name), "world").unwrap();
    }
    note(
        &mut session,
        "Diary",
        "![[harbour.PNG]] ![](stra\u{df}e%20\u{fc}.png)",
    );
    fs::write(file(&campaign, "Stray"), "![[loose_note.png]]").unwrap();
    let found = session.scan().unwrap();
    assert_eq!(found.duplicates[0].spare, 1);
    let held = fs::File::options()
        .read(true)
        .share_mode(0)
        .open(file(&campaign, "Stray"));
    assert!(session.scan().unwrap().duplicates.is_empty());
    drop(held);
    let outcome = fix(&mut session, Repair::Images, &[&found.duplicates[0].id]);
    assert_eq!((outcome.done, outcome.failed.len()), (1, 0));
    let maps = campaign.path().join("assets/maps");
    for name in ["m1.png", "Harbour.png", "Straße Ü.png", "Loose_note.png"] {
        assert!(maps.join(name).exists(), "{name}");
    }
    assert!(!maps.join("spare.png").exists());
}

#[test]
fn recv_03_port_06_each_owner_keeps_its_copy_and_a_merge_tells_the_pages() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let picture = campaign.parent().join("face.png");
    fs::write(&picture, common::png("face")).unwrap();
    let paths = [picture];
    let owners = ["Elara", "Tom"].map(|name| note(&mut session, name, ""));
    for owner in &owners {
        assert!(session.add_portraits(owner, &paths).unwrap().is_empty());
    }
    let map = session.import_maps(&paths).unwrap().maps.remove(0);
    assert!(session.scan().unwrap().duplicates.is_empty());
    let portraits = session.list_portraits().unwrap();
    let spare = portraits.iter().find(|p| p.id != map.image_id).unwrap();
    session.remove_portrait(&spare.id).unwrap();
    session.take_images_changed();
    let found = session.scan().unwrap().duplicates.remove(0);
    assert_eq!(found.spare, 1);
    assert_eq!(fix(&mut session, Repair::Images, &[&found.id]).done, 1);
    assert!(session.take_images_changed());
    assert_eq!(session.list_portraits().unwrap().len(), 1);
    assert_eq!(session.list_maps().unwrap()[0].image_id, map.image_id);
    assert!(session.image_file(&map.image_id).unwrap().is_some());
    assert!(session.image_file(&spare.id).unwrap().is_none());
}

#[test]
fn recv_03_a_picture_named_with_percent_codes_is_never_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    asset(&session, "m1", "assets/maps/m1.png", Some(b"world"));
    map(&session, "World", "m1", None);
    let named = ["Café.png", "Old (1).png", "50% #2.png", "a%20b.png"];
    for name in named.iter().chain(&["spare.png"]) {
        fs::write(campaign.path().join("assets/maps").join(name), "world").unwrap();
    }
    note(
        &mut session,
        "Diary",
        "![](Caf%c3%A9.png) ![](Old%20%281%29.png) ![](50%25%20%232.png) ![[a%20b.png]] 100% %é %",
    );
    let found = session.scan().unwrap().duplicates.remove(0);
    assert_eq!(found.spare, 1);
    assert_eq!(fix(&mut session, Repair::Images, &[&found.id]).done, 1);
    let maps = campaign.path().join("assets/maps");
    for name in named {
        assert!(maps.join(name).exists(), "{name}");
    }
    assert!(!maps.join("spare.png").exists());
}

#[test]
fn recv_03_images_outside_the_assets_folder_are_never_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    fs::write(campaign.parent().join("m9.png"), "world").unwrap();
    asset(&session, "o1", "../m9.png", None);
    asset(&session, "o2", "map/m8.png", Some(b"world"));
    map(&session, "Outside", "o1", None);
    map(&session, "In map", "o2", None);
    let id = two_maps(&mut session);
    fix(&mut session, Repair::Images, &[&id]);
    assert!(campaign.parent().join("m9.png").exists());
    assert!(campaign.path().join("map/m8.png").exists());
    assert_eq!(map_image(&session, "Outside"), "o1");
    every_map_and_portrait_has_its_picture(&session);
}

#[test]
fn recv_03_no_image_is_deleted_while_the_database_itself_is_damaged() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(&mut session, "Diary", "[[a]] [[b]]");
    let id = two_maps(&mut session);
    session
        .db
        .execute_batch(
            "PRAGMA writable_schema = ON;
             UPDATE sqlite_schema SET sql = 'CREATE INDEX references_target ON entry_references(raw)'
             WHERE name = 'references_target';
             PRAGMA writable_schema = OFF;",
        )
        .unwrap();
    drop(session);
    let mut session = open(&campaign.path()).unwrap();
    let damage = session.scan().unwrap().damage;
    assert!(damage[0].contains("database is damaged"), "{damage:?}");
    let before = snapshot(&campaign.path().join("assets"));
    let error = session.repair(Repair::Images, &[id]).unwrap_err();
    assert!(error.message.contains("damaged"));
    assert_eq!(snapshot(&campaign.path().join("assets")), before);
}
