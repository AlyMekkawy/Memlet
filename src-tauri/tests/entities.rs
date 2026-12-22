mod common;

use common::{Campaign, snapshot};
use memlet_lib::campaign::save::{EntityPatch, EntryPatch};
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
    assert!(full.entry.is_entity);
    let pages = session.list_entries().unwrap();
    assert_eq!(pages.iter().filter(|e| e.is_entity).count(), 1);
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

fn types(session: &Session) -> Vec<(String, String, bool)> {
    session
        .list_entity_types()
        .unwrap()
        .into_iter()
        .map(|t| (t.key, t.name, t.built_in))
        .collect()
}

fn row(key: &str, name: &str, built_in: bool) -> (String, String, bool) {
    (key.into(), name.into(), built_in)
}

#[test]
fn ent_02_ent_11_ent_13_types_can_be_added_and_renamed() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let built_in = [
        row("character", "Character", true),
        row("place", "Place", true),
        row("item", "Item", true),
        row("faction", "Faction", true),
        row("other", "Other", true),
    ];
    assert_eq!(types(&session), built_in);

    let ship = session.save_entity_type(None, " Air Ship! ").unwrap();
    assert_eq!(ship, "air-ship");
    assert_eq!(session.save_entity_type(None, "Бог").unwrap(), "бог");
    assert_eq!(session.save_entity_type(None, "!!!").unwrap(), "type");
    assert_eq!(
        session.save_entity_type(None, "Air-Ship").unwrap(),
        "air-ship-2"
    );
    session
        .save_entity_type(Some("air-ship"), "Sky Ship")
        .unwrap();
    session
        .save_entity_type(Some("air-ship"), "SKY Ship")
        .unwrap();
    assert_eq!(
        types(&session)[5..],
        [
            row("type", "!!!", false),
            row("air-ship-2", "Air-Ship", false),
            row("air-ship", "SKY Ship", false),
            row("бог", "Бог", false),
        ]
    );
    session.create_entity("Swift", "swift", "air-ship").unwrap();
}

#[test]
fn ent_11_built_in_types_and_repeated_names_are_refused() {
    let campaign = Campaign::copy();
    let session = open(&campaign.path()).unwrap();
    session.save_entity_type(None, "Ship").unwrap();
    let before = types(&session);
    for refused in [
        session.save_entity_type(None, " "),
        session.save_entity_type(None, " SHIP "),
        session.save_entity_type(None, "place"),
        session.save_entity_type(Some("ship"), "Place"),
        session.save_entity_type(Some("place"), "Town"),
        session.save_entity_type(Some("ghost"), "Ghost"),
        session.delete_entity_type("place").map(|()| String::new()),
        session.delete_entity_type("ghost").map(|()| String::new()),
    ] {
        assert_eq!(refused.err().unwrap().code, ErrorCode::Validation);
    }
    assert_eq!(types(&session), before);
}

#[test]
fn ent_12_a_type_in_use_stays_and_a_deleted_one_can_come_back() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.save_entity_type(None, "Ship").unwrap();
    let swift = session
        .create_entity("Swift", "swift", "ship")
        .unwrap()
        .entry
        .id;
    let refused = session.delete_entity_type("ship").err().unwrap();
    assert_eq!(refused.code, ErrorCode::Validation);
    assert!(refused.message.contains("1 entity"), "{}", refused.message);

    session.delete_entry(&swift).unwrap();
    session.delete_entity_type("ship").unwrap();
    assert_eq!(types(&session).len(), 5);
    assert!(session.create_entity("Gull", "gull", "ship").is_err());

    session.restore_entry(&swift, None).unwrap();
    assert_eq!(types(&session)[5], row("ship", "Ship", false));

    session.delete_entry(&swift).unwrap();
    session.delete_entity_type("ship").unwrap();
    assert_eq!(session.save_entity_type(None, "SHIP").unwrap(), "ship");
    assert_eq!(types(&session)[5], row("ship", "SHIP", false));
}

fn facts(type_key: Option<&str>, description: Option<&str>) -> EntryPatch {
    EntryPatch {
        entity: Some(EntityPatch {
            type_key: type_key.map(String::from),
            description: description.map(String::from),
        }),
        ..Default::default()
    }
}

#[test]
fn ent_08_ent_09_type_and_description_are_saved_and_searchable() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = entity(&mut session, "Elara", "elara");
    let saved = session
        .save_entry(&id, facts(None, Some("silver hair")), 1)
        .unwrap();
    assert!(saved.changed);
    let again = facts(Some("character"), Some("silver hair"));
    assert!(!session.save_entry(&id, again, 1).unwrap().changed);
    session
        .save_entry(&id, facts(Some("place"), None), 1)
        .unwrap();

    let entity = session.get_entry(&id).unwrap().entity.unwrap();
    assert_eq!(
        (&*entity.type_key, &*entity.description),
        ("place", "silver hair")
    );
    let body: String = session
        .db
        .query_row(
            "SELECT body FROM entry_search WHERE entry_id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(body.contains("silver hair"));

    let bad = session
        .save_entry(&id, facts(Some("ghost"), Some("x")), 1)
        .err()
        .unwrap();
    assert_eq!(bad.code, ErrorCode::Validation);
    assert_eq!(find(&session, &id).description, "silver hair");
    let note = write(&mut session, "x");
    assert!(session.get_entry(&note).unwrap().entity.is_none());
    assert!(
        session
            .save_entry(&note, facts(None, Some("x")), 2)
            .is_err()
    );
}

#[test]
fn ref_02_mentions_are_the_entries_that_link_here_except_deleted_ones() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let elara = entity(&mut session, "Elara", "elara");
    let one = write(&mut session, "[[elara]] [[Elara]]");
    let gone = write(&mut session, "[[elara]]");
    write(&mut session, "elara, no link");
    session.delete_entry(&gone).unwrap();
    let ids: Vec<String> = session
        .mentions(&elara)
        .unwrap()
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(ids, [one]);
}
