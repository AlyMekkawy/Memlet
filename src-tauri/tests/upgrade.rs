mod common;

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::time::{Duration, SystemTime};

use common::{Campaign, set_read_only, snapshot};
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{create, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::search;
use rusqlite::Connection;
use rusqlite::types::Value;

fn make_version_2(campaign: &Campaign) -> Vec<u8> {
    let db = rusqlite::Connection::open(campaign.path().join("campaign.sqlite")).unwrap();
    db.pragma_update(None, "user_version", 2).unwrap();
    drop(db);
    fs::read(campaign.path().join("campaign.sqlite")).unwrap()
}

#[test]
fn data_02_backs_up_an_older_campaign_then_upgrades_it_and_says_so_once() {
    let campaign = Campaign::copy();
    let original = make_version_2(&campaign);

    let session = open(&campaign.path()).unwrap();

    assert_eq!(session.upgraded.as_deref(), Some("campaign.sqlite.bak-v2"));
    assert_eq!(version(&session.db), 3);
    let backup = campaign.path().join("campaign.sqlite.bak-v2");
    assert_eq!(fs::read(&backup).unwrap(), original);
    drop(session);

    assert_eq!(open(&campaign.path()).unwrap().upgraded, None);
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
fn data_02_keeps_unsaved_changes_left_in_a_wal_file() {
    let campaign = Campaign::copy();
    make_version_2(&campaign);
    let (main, wal) = leave_a_crash_wal(&campaign);
    let session = open(&campaign.path()).unwrap();

    assert_eq!(version(&session.db), 3);
    assert_eq!(
        text(&session.db, "SELECT name FROM campaigns"),
        "Changed before a crash"
    );
    assert_eq!(text(&session.db, "PRAGMA journal_mode"), "delete");
    drop(session);
    assert!(!campaign.path().join("campaign.sqlite-wal").exists());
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

const VERSION_1: &str = "
CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('note','theory','session')), deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS theories (entry_id TEXT PRIMARY KEY REFERENCES entries(id), status TEXT NOT NULL DEFAULT 'open');
CREATE TABLE IF NOT EXISTS sessions (entry_id TEXT PRIMARY KEY REFERENCES entries(id), session_number INTEGER CHECK(session_number IS NULL OR session_number > 0), session_date TEXT);
CREATE TABLE IF NOT EXISTS entity_types (key TEXT PRIMARY KEY, name TEXT NOT NULL, built_in INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS entities (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, lookup_key TEXT NOT NULL UNIQUE, type_key TEXT NOT NULL REFERENCES entity_types(key), visual_description TEXT NOT NULL DEFAULT '', entry_id TEXT NOT NULL UNIQUE REFERENCES entries(id), deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, relative_path TEXT NOT NULL UNIQUE, mime TEXT NOT NULL, origin TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS portraits (asset_id TEXT PRIMARY KEY REFERENCES assets(id), owner_kind TEXT NOT NULL CHECK(owner_kind IN ('entry','entity')), owner_id TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, is_primary INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS one_primary_portrait ON portraits(owner_kind, owner_id) WHERE is_primary = 1;
CREATE TABLE IF NOT EXISTS entry_references (source_entry_id TEXT NOT NULL REFERENCES entries(id), position INTEGER NOT NULL, raw TEXT NOT NULL, normalized_key TEXT NOT NULL, target_entity_id TEXT REFERENCES entities(id), PRIMARY KEY(source_entry_id, position));
CREATE INDEX IF NOT EXISTS references_target ON entry_references(target_entity_id);
CREATE TABLE IF NOT EXISTS maps (id TEXT PRIMARY KEY, name TEXT NOT NULL, image_asset_id TEXT NOT NULL REFERENCES assets(id), overlay_path TEXT, created_at TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS entry_search USING fts5(entry_id UNINDEXED, title, body, type UNINDEXED);
INSERT INTO entity_types (key, name, built_in) VALUES ('character', 'Character', 1), ('place', 'Place', 1), ('item', 'Item', 1), ('faction', 'Faction', 1), ('other', 'Other', 1);
";

const VERSION_2: &str = "
CREATE TABLE IF NOT EXISTS session_reflections (entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE, mood INTEGER CHECK(mood IS NULL OR mood BETWEEN 0 AND 5), rating INTEGER CHECK(rating IS NULL OR rating BETWEEN 0 AND 5), standout TEXT NOT NULL DEFAULT '', next_time TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
INSERT INTO session_reflections VALUES ('5e551010-0000-4000-8000-000000000003', 4, 3, '', '', '', '2026-01-01T00:00:00.000Z');
";

const CONTENT: &str = "
INSERT INTO campaigns VALUES ('c', 'First Realm', '2025-01-01T00:00:00.000Z');
INSERT INTO entity_types (key, name) VALUES ('god', 'God');
INSERT INTO sessions VALUES ('5e551010-0000-4000-8000-000000000003', 3, '2025-02-03'), ('5e551010-0000-4000-8000-000000000004', NULL, NULL);
INSERT INTO theories VALUES ('7e000000-0000-4000-8000-000000000002', 'supported');
INSERT INTO entities VALUES ('e1', 'Elara', 'elara', 'god', 'Tall', 'e1a2a000-0000-4000-8000-000000000005', 0);
INSERT INTO entry_references VALUES ('0e000000-0000-4000-8000-000000000001', 0, 'Elara', 'elara', 'e1');
INSERT INTO assets VALUES ('a1', 'assets/maps/a1.png', 'image/png', 'uploaded'), ('a2', 'assets/portraits/a2.png', 'image/png', 'generated');
INSERT INTO portraits VALUES ('a2', 'entity', 'e1', 0, 1);
INSERT INTO maps VALUES ('m1', 'The Coast', 'a1', 'map/m1.svg', '2025-01-01T00:00:00.000Z');
";

const NOTE: &str = "0e000000-0000-4000-8000-000000000001";
const NUMBERED: &str = "5e551010-0000-4000-8000-000000000003";
const PAGES: [(&str, &str, &str, i64, &str, &str); 6] = [
    (
        NOTE,
        "Dragon omen",
        "note",
        0,
        "A red dragon near [[Elara]]",
        "A red dragon near   Elara  ",
    ),
    (
        "7e000000-0000-4000-8000-000000000002",
        "Who lied",
        "theory",
        0,
        "The mayor",
        "The mayor",
    ),
    (NUMBERED, "Session 3", "session", 0, "We fled", "We fled"),
    (
        "5e551010-0000-4000-8000-000000000004",
        "A lost evening",
        "session",
        0,
        "",
        "",
    ),
    (
        "e1a2a000-0000-4000-8000-000000000005",
        "Elara",
        "note",
        0,
        "Queen",
        "Queen\nElara\nelara\nTall",
    ),
    (
        "de000000-0000-4000-8000-000000000006",
        "Old scrap",
        "note",
        1,
        "Gone",
        "Gone",
    ),
];

fn database(campaign: &Campaign) -> Connection {
    Connection::open(campaign.path().join("campaign.sqlite")).unwrap()
}

fn old(version: i64) -> Campaign {
    let campaign = Campaign::copy();
    let entries = campaign.path().join("entries");
    fs::remove_file(campaign.path().join("campaign.sqlite")).unwrap();
    fs::remove_dir_all(&entries).unwrap();
    fs::create_dir(&entries).unwrap();
    let db = database(&campaign);
    db.execute_batch(VERSION_1).unwrap();
    for (id, title, kind, deleted, text, body) in PAGES {
        db.execute(
            "INSERT INTO entries VALUES (?1, ?2, ?3, ?4, '2025-01-01T00:00:00.000Z', '2025-01-02T00:00:00.000Z')",
            (id, title, kind, deleted),
        )
        .unwrap();
        db.execute(
            "INSERT INTO entry_search VALUES (?1, ?2, ?3, ?4)",
            (id, title, body, kind),
        )
        .unwrap();
        let file = entries.join(format!("{id}.md"));
        fs::write(&file, text).unwrap();
        let long_ago = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        let file = File::options().write(true).open(file).unwrap();
        file.set_modified(long_ago).unwrap();
    }
    db.execute_batch(CONTENT).unwrap();
    if version == 2 {
        db.execute_batch(VERSION_2).unwrap();
    }
    db.pragma_update(None, "user_version", version).unwrap();
    campaign
}

fn version(db: &Connection) -> i64 {
    db.query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap()
}

fn text(db: &Connection, sql: &str) -> String {
    db.query_row(sql, [], |r| r.get(0)).unwrap()
}

fn schema(db: &Connection) -> Vec<(String, Option<String>)> {
    let mut query = db
        .prepare("SELECT name, sql FROM sqlite_master ORDER BY name")
        .unwrap();
    let rows = query.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    rows.map(Result::unwrap).collect()
}

fn contents(db: &Connection) -> BTreeMap<String, Vec<String>> {
    let tables = schema(db).into_iter().filter(|(name, sql)| {
        sql.as_ref().is_some_and(|sql| sql.contains(" TABLE "))
            && !name.starts_with("entry_search_")
    });
    tables
        .map(|(table, _)| {
            let mut query = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
            let columns = query.column_count();
            let rows = query.query_map([], |r| {
                let row = (0..columns).map(|n| r.get::<_, Value>(n));
                Ok(format!("{:?}", row.collect::<Result<Vec<_>, _>>()?))
            });
            let mut rows: Vec<String> = rows.unwrap().map(Result::unwrap).collect();
            rows.sort();
            (table, rows)
        })
        .collect()
}

#[test]
fn camp_08_every_older_version_is_upgraded_with_all_its_content() {
    for from in [0, 1, 2] {
        let campaign = old(from);
        let made = create(&campaign.parent(), "New").unwrap();
        let before = contents(&database(&campaign));
        let texts = snapshot(&campaign.path().join("entries"));

        let mut session = open(&campaign.path()).unwrap();

        assert_eq!(version(&session.db), 3);
        assert_eq!(schema(&session.db), schema(&made.db), "from {from}");
        let after = contents(&session.db);
        for (table, rows) in &before {
            assert_eq!(&after[table], rows, "{table} from {from}");
        }
        assert_eq!(snapshot(&campaign.path().join("entries")), texts);
        assert!(session.missing.is_empty() && session.unlisted.is_empty());

        let opened = session.get_entry(NUMBERED).unwrap();
        assert_eq!(opened.entry.session_number, Some(3));
        assert_eq!(opened.reflection.mood, (from == 2).then_some(4));
        let patch = EntryPatch {
            text: Some("The basilisk woke".into()),
            session: Some(memlet_lib::campaign::save::SessionPatch {
                number: Some(0.0),
                date: None,
            }),
            ..Default::default()
        };
        session
            .save_entry(NUMBERED, patch, opened.revision)
            .unwrap();
        for (words, found) in [("basil", NUMBERED), ("dragon", NOTE)] {
            let hits = search::query(&session.db, words, None).unwrap();
            assert_eq!(hits.len(), 1, "{words} from {from}");
            assert_eq!(hits[0].entry.id, found);
        }
    }
}

#[test]
fn camp_08_version_0_gets_its_missing_tables_and_its_entries_can_be_found() {
    let campaign = old(0);
    let db = database(&campaign);
    db.execute_batch("DROP TABLE maps; DROP TABLE entry_search; DROP INDEX references_target;")
        .unwrap();
    drop(db);

    let session = open(&campaign.path()).unwrap();

    assert!(session.list_maps().unwrap().is_empty());
    assert_eq!(session.list_entries().unwrap().len(), PAGES.len());
    let hits = search::query(&session.db, "dragon", None).unwrap();
    assert_eq!(hits.len(), 1);
}

#[test]
fn camp_08_a_failed_upgrade_changes_nothing_and_names_the_backup() {
    for wal in [false, true] {
        let campaign = old(1);
        database(&campaign)
            .execute_batch("CREATE TABLE sessions_v3 (entry_id TEXT)")
            .unwrap();
        if wal {
            leave_a_crash_wal(&campaign);
        }
        let files = ["campaign.sqlite", "campaign.sqlite-wal"];
        let read = || files.map(|name| fs::read(campaign.path().join(name)).ok());
        let before = read();

        for _ in 0..2 {
            let err = open(&campaign.path()).err().unwrap();
            assert!(
                err.message.contains("Nothing was changed"),
                "{}",
                err.message
            );
            assert!(
                err.message.contains("campaign.sqlite.bak-v1"),
                "{}",
                err.message
            );
            assert!(!err.message.contains("sessions_v3"), "{}", err.message);
            assert!(read() == before, "wal: {wal}");
        }
        let backup = fs::read(campaign.path().join("campaign.sqlite.bak-v1")).ok();
        assert_eq!(backup, before[0]);
    }
}

#[test]
fn camp_08_a_damaged_campaign_is_left_as_it_was() {
    let campaign = old(2);
    let db = database(&campaign);
    db.pragma_update(None, "ignore_check_constraints", true)
        .unwrap();
    db.execute("UPDATE entries SET type = 'poem' WHERE id = ?1", [NOTE])
        .unwrap();
    drop(db);
    let before = fs::read(campaign.path().join("campaign.sqlite")).unwrap();

    let err = open(&campaign.path()).err().unwrap();

    assert!(err.message.contains("damaged"), "{}", err.message);
    let after = fs::read(campaign.path().join("campaign.sqlite")).unwrap();
    assert!(after == before);
}

#[test]
fn camp_08_an_upgrade_stopped_by_a_crash_runs_again() {
    let campaign = old(2);
    let db_file = campaign.path().join("campaign.sqlite");
    let journal = campaign.path().join("campaign.sqlite-journal");
    let backup = campaign.path().join("campaign.sqlite.bak-v2");
    let original = fs::read(&db_file).unwrap();
    fs::write(&backup, &original).unwrap();
    let db = Connection::open(&db_file).unwrap();
    db.pragma_update(None, "cache_size", 1).unwrap();
    db.execute_batch(
        "BEGIN; DROP TABLE sessions; PRAGMA user_version = 3; CREATE TABLE filler (x);
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
         INSERT INTO filler SELECT randomblob(500) FROM n;",
    )
    .unwrap();
    let (half, hot) = (fs::read(&db_file).unwrap(), fs::read(&journal).unwrap());
    drop(db);
    assert_ne!(half, original);
    fs::write(&db_file, &half).unwrap();
    fs::write(&journal, &hot).unwrap();

    let session = open(&campaign.path()).unwrap();

    assert_eq!(version(&session.db), 3);
    assert_eq!(contents(&session.db)["sessions"].len(), 2);
    assert_eq!(fs::read(&backup).unwrap(), original);
}

#[test]
fn camp_08_a_loose_session_row_from_before_does_not_stop_the_upgrade() {
    let campaign = old(2);
    let db = database(&campaign);
    db.pragma_update(None, "foreign_keys", false).unwrap();
    db.execute("INSERT INTO sessions VALUES ('nobody', 9, NULL)", [])
        .unwrap();
    drop(db);

    let session = open(&campaign.path()).unwrap();

    assert_eq!(contents(&session.db)["sessions"].len(), 3);
}

#[test]
fn camp_08_a_read_only_campaign_is_refused_before_anything_is_written() {
    let campaign = old(2);
    set_read_only(&campaign.path(), true);
    let before = snapshot(&campaign.path());

    let err = open(&campaign.path()).err().unwrap();

    assert_eq!(err.code, ErrorCode::ReadOnly);
    assert_eq!(snapshot(&campaign.path()), before);
}

#[test]
fn camp_05_another_program_s_database_is_never_upgraded() {
    for sql in [
        "CREATE TABLE notes (id TEXT)",
        "CREATE TABLE campaigns (id TEXT, clicks INTEGER); CREATE TABLE entries (id TEXT)",
        VERSION_1,
    ] {
        let campaign = Campaign::copy();
        let file = campaign.path().join("campaign.sqlite");
        fs::remove_file(&file).unwrap();
        database(&campaign).execute_batch(sql).unwrap();
        let before = snapshot(&campaign.path());

        let err = open(&campaign.path()).err().unwrap();

        assert_eq!(err.code, ErrorCode::NotACampaign, "{}", err.message);
        assert_eq!(snapshot(&campaign.path()), before);
    }
}
