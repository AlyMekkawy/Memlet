mod common;

use common::{Campaign, snapshot};
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entities::EntitySummary;
use memlet_lib::store::entries::EntryType;

fn entity(session: &mut Session, name: &str, key: &str) -> String {
    session
        .create_entity(name, key, "character")
        .unwrap()
        .entry
        .id
}

fn find(session: &Session, id: &str) -> EntitySummary {
    let all = session.list_entities().unwrap();
    all.into_iter().find(|e| e.entry_id == id).unwrap()
}

fn write(session: &mut Session, text: &str) -> String {
    let id = session
        .create_entry(EntryType::Note, "Notes")
        .unwrap()
        .entry
        .id;
    let patch = EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    };
    session.save_entry(&id, patch, 1).unwrap();
    id
}

fn targets(session: &Session, entry: &str) -> Vec<Option<String>> {
    session
        .db
        .prepare(
            "SELECT n.entry_id FROM entry_references r
             LEFT JOIN entities n ON n.id = r.target_entity_id
             WHERE r.source_entry_id = ?1 ORDER BY r.position",
        )
        .unwrap()
        .query_map([entry], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn ent_01_ent_04_creating_an_entity_makes_it_and_its_page() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let full = session
        .create_entity(" Elara Moon ", "  ELARA ", "character")
        .unwrap();
    assert_eq!(full.entry.title, "Elara Moon");
    assert_eq!(full.entry.entry_type, EntryType::Note);
    assert_eq!(full.text, "");
    let made = find(&session, &full.entry.id);
    assert_eq!(
        (&*made.name, &*made.key, &*made.type_key, &*made.description),
        ("Elara Moon", "elara", "character", "")
    );
    assert!(!made.deleted);
    let file = format!("entries/{}.md", full.entry.id);
    assert!(campaign.path().join(file).is_file());
}

#[test]
fn ent_01_ent_03_a_refused_entity_changes_nothing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    entity(&mut session, "Elara Moon", "élara");
    let before = snapshot(&campaign.path().join("entries"));
    let count = session.list_entries().unwrap().len();
    for (name, key, kind, code) in [
        ("Other", " ÉLARA ", "character", ErrorCode::KeyTaken),
        ("  ", "a", "character", ErrorCode::Validation),
        ("A", "  ", "character", ErrorCode::Validation),
        ("A", "a]b", "character", ErrorCode::Validation),
        ("A", "a[b", "character", ErrorCode::Validation),
        ("A", "a\nb", "character", ErrorCode::Validation),
        ("A", "a", "ghost", ErrorCode::Validation),
    ] {
        let refused = session.create_entity(name, key, kind).err().unwrap();
        assert_eq!(refused.code, code, "{name:?} {key:?} {kind:?}");
    }
    assert_eq!(snapshot(&campaign.path().join("entries")), before);
    assert_eq!(session.list_entries().unwrap().len(), count);
    assert_eq!(session.list_entities().unwrap().len(), 1);
}

#[test]
fn ref_03_ref_04_an_unknown_link_creates_nothing_until_its_entity_exists() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let notes = write(&mut session, "[[ELARA]] and [[Elara Moon]] and [[Tom]]");
    assert!(session.list_entities().unwrap().is_empty());
    assert_eq!(targets(&session, &notes), [None, None, None]);

    let elara = entity(&mut session, "Elara Moon", "elara");
    assert_eq!(
        targets(&session, &notes),
        [Some(elara.clone()), Some(elara), None]
    );
    assert_eq!(
        session.get_entry(&notes).unwrap().text,
        "[[ELARA]] and [[Elara Moon]] and [[Tom]]"
    );
}

#[test]
fn ref_01_a_second_entity_with_the_same_name_makes_the_name_unclear() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let first = entity(&mut session, "Twin", "twin a");
    let notes = write(&mut session, "[[Twin]] [[twin a]]");
    entity(&mut session, "Twin", "twin b");
    assert_eq!(targets(&session, &notes), [None, Some(first)]);
}

#[test]
fn ent_03_ent_05_a_deleted_entitys_key_is_free_and_restoring_asks_for_another() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let old = entity(&mut session, "Elara Moon", "elara");
    let notes = write(&mut session, "[[elara]]");
    session.delete_entry(&old).unwrap();
    assert_eq!(targets(&session, &notes), [None]);

    let new = entity(&mut session, "Elara the Second", "elara");
    assert_eq!(targets(&session, &notes), [Some(new.clone())]);
    assert_eq!(find(&session, &old).key, "elara");

    let refused = session.restore_entry(&old, None).err().unwrap();
    assert_eq!(refused.code, ErrorCode::KeyTaken);
    assert!(find(&session, &old).deleted);
    assert!(
        session
            .list_entries()
            .unwrap()
            .iter()
            .any(|e| e.id == old && e.deleted)
    );

    session.restore_entry(&old, Some(" Elara 2 ")).unwrap();
    let back = find(&session, &old);
    assert_eq!((&*back.key, back.deleted), ("elara 2", false));
    assert_eq!(targets(&session, &notes), [Some(new)]);
    let body: String = session
        .db
        .query_row(
            "SELECT body FROM entry_search WHERE entry_id = ?1",
            [&old],
            |r| r.get(0),
        )
        .unwrap();
    assert!(body.contains("elara 2"));
}

#[test]
fn ent_05_a_restored_entity_gets_its_key_and_links_back_when_free() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let old = entity(&mut session, "Elara Moon", "elara");
    let notes = write(&mut session, "[[elara]]");
    session.delete_entry(&old).unwrap();
    let new = entity(&mut session, "Someone", "elara");
    session.delete_entry(&new).unwrap();

    session.restore_entry(&old, None).unwrap();
    assert_eq!(find(&session, &old).key, "elara");
    assert_eq!(targets(&session, &notes), [Some(old)]);
    assert_eq!(
        session.restore_entry(&new, None).err().unwrap().code,
        ErrorCode::KeyTaken
    );
}

#[test]
fn ent_05_restoring_an_ordinary_entry_needs_no_key() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = write(&mut session, "text");
    session.delete_entry(&id).unwrap();
    session.restore_entry(&id, None).unwrap();
    assert!(
        session
            .list_entries()
            .unwrap()
            .iter()
            .any(|e| e.id == id && !e.deleted)
    );
}
