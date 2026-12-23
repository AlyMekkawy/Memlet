mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{Campaign, snapshot};
use memlet_lib::campaign::import::{ImportItem, Outcome, preview};
use memlet_lib::campaign::{Session, open};
use memlet_lib::store::entries::{EntrySummary, EntryType, PageKind};
use memlet_lib::store::search::query;

fn source(campaign: &Campaign, name: &str, bytes: &[u8]) -> PathBuf {
    let folder = campaign.parent().join("Mine");
    fs::create_dir_all(&folder).unwrap();
    let path = folder.join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn item(path: &Path, kind: PageKind) -> ImportItem {
    ImportItem {
        path: path.to_path_buf(),
        kind,
        name: None,
        key: None,
        type_key: None,
    }
}

fn find(session: &Session, title: &str) -> EntrySummary {
    let all = session.list_entries().unwrap();
    all.into_iter()
        .find(|e| e.title == title)
        .unwrap_or_else(|| panic!("no entry called {title:?}"))
}

fn bytes(campaign: &Campaign, id: &str) -> Vec<u8> {
    fs::read(campaign.path().join("entries").join(format!("{id}.md"))).unwrap()
}

fn done(outcome: &Outcome) -> usize {
    assert_eq!(outcome.failed, [], "nothing should fail here");
    outcome.done
}

fn reasons(outcome: &Outcome) -> Vec<(&str, &str)> {
    let failed = outcome.failed.iter();
    failed.map(|f| (&*f.name, &*f.message)).collect()
}

#[test]
fn imp_01_the_preview_shows_the_name_and_the_start_of_each_file() {
    let campaign = Campaign::copy();
    let long = "word ".repeat(500);
    let files = [
        source(
            &campaign,
            "The Docks.md",
            "\u{feff}# Docks\nSmells of tar.".as_bytes(),
        ),
        source(&campaign, "LONG.MD", long.as_bytes()),
        source(&campaign, "empty.md", b""),
        source(&campaign, "latin.md", b"caf\xe9"),
        source(&campaign, "picture.png", b"x"),
        campaign.parent().join("Mine").join("gone.md"),
    ];
    let shown = preview(files.to_vec());
    assert_eq!(shown.len(), 6);
    assert_eq!(shown[0].path, files[0]);
    assert_eq!(shown[0].name, "The Docks.md");
    assert_eq!(shown[0].title, "The Docks");
    assert_eq!(shown[0].head, "# Docks\nSmells of tar.");
    assert_eq!(shown[1].title, "LONG");
    assert!(shown[1].head.len() < 400 && shown[1].head.ends_with('…'));
    assert_eq!((&*shown[2].head, &shown[2].error), ("", &None));
    for (n, word) in [(3, "UTF-8"), (4, ".md"), (5, "find")] {
        let error = shown[n].error.as_ref().unwrap();
        assert!(error.contains(word), "{error}");
    }
}

#[test]
fn imp_02_imp_03_a_file_is_copied_byte_for_byte_and_the_original_is_left_alone() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let text = "\u{feff}# Docks\r\nquillfish\n\n  \t\u{2}end".as_bytes();
    let files = [
        (source(&campaign, "Docks.md", text), PageKind::Note),
        (
            source(&campaign, "Who did it.v2.MD", text),
            PageKind::Theory,
        ),
        (source(&campaign, "Night.Md", b""), PageKind::Session),
    ];
    let mine = campaign.parent().join("Mine");
    let before = snapshot(&mine);
    let edited = fs::metadata(&files[0].0).unwrap().modified().unwrap();
    let items = files.iter().map(|(path, kind)| item(path, *kind)).collect();
    assert_eq!(done(&session.import(items)), 3);
    assert_eq!(snapshot(&mine), before);
    assert_eq!(
        fs::metadata(&files[0].0).unwrap().modified().unwrap(),
        edited
    );
    let docks = find(&session, "Docks");
    assert_eq!(docks.entry_type, EntryType::Note);
    assert_eq!(bytes(&campaign, &docks.id), text);
    let theory = find(&session, "Who did it.v2");
    assert_eq!(theory.entry_type, EntryType::Theory);
    assert_eq!(theory.status.as_deref(), Some("open"));
    let night = find(&session, "Night");
    assert_eq!(night.entry_type, EntryType::Session);
    assert_eq!(night.session_number, Some(5));
    assert_eq!(query(&session.db, "quillfish", None).unwrap().len(), 2);
    assert!(session.reconcile().unwrap().is_empty());
}

#[test]
fn imp_04_one_entity_gets_the_name_key_and_type_that_were_asked_for() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let path = source(&campaign, "elara.md", b"Silver hair.");
    let asked = ImportItem {
        name: Some("Elara Moon".into()),
        key: Some("Moon".into()),
        type_key: Some("character".into()),
        ..item(&path, PageKind::Entity)
    };
    assert_eq!(done(&session.import(vec![asked])), 1);
    let made = &session.list_entities().unwrap()[0];
    assert_eq!(
        (&*made.name, &*made.key, &*made.type_key),
        ("Elara Moon", "moon", "character")
    );
    assert_eq!(bytes(&campaign, &made.entry_id), b"Silver hair.");
}

#[test]
fn imp_05_entities_take_their_name_and_key_from_the_file_in_any_alphabet() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let names = ["Old Tom", "التنين", "Дракон", "[Harbour] !", "❦"];
    let items = names
        .iter()
        .map(|name| {
            item(
                &source(&campaign, &format!("{name}.md"), b""),
                PageKind::Entity,
            )
        })
        .collect();
    assert_eq!(done(&session.import(items)), 5);
    let mut made: Vec<_> = session
        .list_entities()
        .unwrap()
        .into_iter()
        .map(|e| (e.name, e.key, e.type_key))
        .collect();
    made.sort();
    let mut expected: Vec<_> = [
        ("Old Tom", "old tom"),
        ("التنين", "التنين"),
        ("Дракон", "дракон"),
        ("[Harbour] !", "harbour !"),
        ("❦", "❦"),
    ]
    .map(|(name, key)| (name.to_string(), key.to_string(), "other".to_string()))
    .to_vec();
    expected.sort();
    assert_eq!(made, expected);
}

#[test]
fn imp_05_a_file_never_takes_links_from_an_entity_that_has_its_name() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let tom = session.create_entity("Tom", "tomas", "other").unwrap();
    let diary = source(&campaign, "Diary.md", b"met [[Tom]]");
    let twin = source(&campaign, "TOM.md", b"someone else");
    assert_eq!(done(&session.import(vec![item(&diary, PageKind::Note)])), 1);
    let outcome = session.import(vec![item(&twin, PageKind::Entity)]);
    assert_eq!(outcome.done, 0);
    let reason = reasons(&outcome)[0].1.to_string();
    assert!(reason.contains("already called “Tom”"), "{reason}");
    assert_eq!(session.mentions(&tom.entry.id).unwrap().len(), 1);

    let asked = ImportItem {
        key: Some("tom".into()),
        ..item(&twin, PageKind::Entity)
    };
    assert_eq!(done(&session.import(vec![asked])), 1);

    session.create_entity("Zed", "zeta", "other").unwrap();
    let zed = find(&session, "Zed").id;
    session.delete_entry(&zed).unwrap();
    let new = source(&campaign, "Zed.md", b"");
    assert_eq!(done(&session.import(vec![item(&new, PageKind::Entity)])), 1);
}

#[test]
fn imp_06_each_file_fails_alone_with_its_reason_and_leaves_nothing_behind() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let entries = session.list_entries().unwrap().len();
    let good = source(&campaign, "Tom.md", b"one");
    let folder = campaign.parent().join("Mine").join("Other");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("TOM.md"), "two").unwrap();
    let twin = folder.join("TOM.md");
    let bad = source(&campaign, "latin.md", b"caf\xe9");
    let gone = campaign.parent().join("Mine").join("gone.md");
    let last = source(&campaign, "Zed.md", b"");
    let paths = [&good, &twin, &bad, &gone, &last];
    let outcome = session.import(
        paths
            .iter()
            .map(|path| item(path, PageKind::Entity))
            .collect(),
    );
    assert_eq!(outcome.done, 2);
    let failed = reasons(&outcome);
    assert_eq!(failed.len(), 3);
    assert_eq!(failed[0].0, "TOM.md");
    assert!(failed[0].1.contains("“tom” already belongs to Tom"));
    assert!(failed[1].1.contains("UTF-8"));
    assert!(failed[2].1.contains("find"));
    assert_eq!(outcome.failed[0].id, twin.to_string_lossy());
    assert_eq!(session.list_entries().unwrap().len(), entries + 2);
    let files = fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .count();
    assert_eq!(files, entries + 2);

    fs::write(&bad, "café").unwrap();
    assert_eq!(done(&session.import(vec![item(&bad, PageKind::Entity)])), 1);
}

#[test]
fn imp_06_a_file_the_database_refuses_leaves_no_file_and_no_row() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session
        .db
        .execute_batch(
            "CREATE TRIGGER refuse BEFORE INSERT ON theories
             BEGIN SELECT RAISE(ABORT, 'secret words'); END",
        )
        .unwrap();
    let before = snapshot(&campaign.path().join("entries"));
    let count = session.list_entries().unwrap().len();
    let path = source(&campaign, "Guess.md", b"text");
    let outcome = session.import(vec![item(&path, PageKind::Theory)]);
    assert_eq!(outcome.done, 0);
    assert!(!outcome.failed[0].message.contains("secret"));
    assert_eq!(snapshot(&campaign.path().join("entries")), before);
    assert_eq!(session.list_entries().unwrap().len(), count);
    assert!(session.take_changed().is_empty());
}

#[test]
fn imp_02_links_come_alive_in_both_directions_and_every_window_is_told() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let first = source(&campaign, "Diary.md", b"met [[Elara]] and [[Tom]]");
    let second = source(&campaign, "Elara.md", b"knows [[tom]]");
    session.create_entity("Tom", "tom", "other").unwrap();
    session.import(vec![item(&first, PageKind::Note)]);
    session.import(vec![item(&second, PageKind::Entity)]);
    let elara = find(&session, "Elara").id;
    let diary = find(&session, "Diary").id;
    let titles = |id: &str| -> Vec<String> {
        let found = session.mentions(id).unwrap();
        found.into_iter().map(|e| e.title).collect()
    };
    assert_eq!(titles(&elara), ["Diary"]);
    assert_eq!(titles(&find(&session, "Tom").id).len(), 2);
    let told: Vec<String> = session
        .take_changed()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert_eq!(told, [diary, elara]);
}
