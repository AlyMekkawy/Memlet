mod common;

use common::Campaign;
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{Session, open};
use memlet_lib::store::entries::EntryType;
use memlet_lib::store::index::reindex;

fn add_entity(session: &mut Session, name: &str, key: &str) -> String {
    let entry = session.create_entry(EntryType::Note, name).unwrap().entry;
    session
        .db
        .execute(
            "INSERT INTO entities VALUES (?1, ?2, ?3, 'character', 'silver hair', ?4, 0)",
            (format!("e-{key}"), name, key, &entry.id),
        )
        .unwrap();
    entry.id
}

fn references(session: &Session, id: &str) -> Vec<(i64, String, String, Option<String>)> {
    session
        .db
        .prepare("SELECT position, raw, normalized_key, target_entity_id FROM entry_references WHERE source_entry_id = ?1 ORDER BY position")
        .unwrap()
        .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn ref_01_records_references_by_key_then_unique_name_and_skips_image_embeds() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    add_entity(&mut session, "Elara Moon", "elara");
    add_entity(&mut session, "Twin", "twin-a");
    add_entity(&mut session, "Twin", "twin-b");
    let id = session
        .create_entry(EntryType::Note, "Notes")
        .unwrap()
        .entry
        .id;

    let text =
        "[[ Elara ]] met ![[map.png]] [[elara moon]] [[[twin-a]] [[Twin]] [[nobody]] [[]] [[open";
    reindex(&session.db, &id, text).unwrap();

    let row = |n, raw: &str, key: &str, target: Option<&str>| {
        (n, raw.into(), key.into(), target.map(String::from))
    };
    assert_eq!(
        references(&session, &id),
        [
            row(0, " Elara ", "elara", Some("e-elara")),
            row(1, "elara moon", "elara moon", Some("e-elara")),
            row(2, "twin-a", "twin-a", Some("e-twin-a")),
            row(3, "Twin", "twin", None),
            row(4, "nobody", "nobody", None),
        ]
    );

    reindex(&session.db, &id, "nothing now").unwrap();
    assert!(references(&session, &id).is_empty());
}

#[test]
fn search_row_is_replaced_and_holds_entity_fields() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = add_entity(&mut session, "Elara", "elara-key");
    reindex(&session.db, &id, "old").unwrap();
    reindex(&session.db, &id, "**new**").unwrap();
    let bodies: Vec<String> = session
        .db
        .prepare("SELECT body FROM entry_search WHERE entry_id = ?1")
        .unwrap()
        .query_map([&id], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(bodies, ["  new  \nElara\nelara-key\nsilver hair"]);
}

#[test]
fn ref_01_references_follow_an_entity_page_that_is_renamed_deleted_or_restored() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let page = add_entity(&mut session, "Elara Moon", "elara");
    let source = session
        .create_entry(EntryType::Note, "Notes")
        .unwrap()
        .entry
        .id;
    let words = "[[elara]] [[Elara Moon]] [[Elara Sun]] [[Twin]]";
    reindex(&session.db, &source, words).unwrap();
    let linked = |session: &Session| -> Vec<bool> {
        references(session, &source)
            .into_iter()
            .map(|(.., target)| target.is_some())
            .collect()
    };
    let rename = |session: &mut Session, id: &str, title: &str| {
        let patch = EntryPatch {
            title: Some(title.into()),
            ..Default::default()
        };
        session.save_entry(id, patch, 0).unwrap();
    };
    assert_eq!(linked(&session), [true, true, false, false]);

    rename(&mut session, &page, "Elara Sun");
    assert_eq!(linked(&session), [true, false, true, false]);

    session.delete_entry(&page).unwrap();
    assert_eq!(linked(&session), [false, false, false, false]);
    session.restore_entry(&page, None).unwrap();
    assert_eq!(linked(&session), [true, false, true, false]);

    let twin = add_entity(&mut session, "Other", "other-key");
    rename(&mut session, &twin, "Twin");
    assert_eq!(linked(&session), [true, false, true, true]);
    rename(&mut session, &twin, "elara sun");
    assert_eq!(linked(&session), [true, false, false, false]);
}

#[test]
fn ref_01_ref_07_links_match_the_same_way_in_the_core_and_in_the_editor() {
    let shared: serde_json::Value =
        serde_json::from_str(include_str!("../../src/editor/links.cases.json")).unwrap();
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    for entity in shared["entities"].as_array().unwrap() {
        let (name, key) = (&entity["name"], &entity["key"]);
        let made = session
            .create_entity(name.as_str().unwrap(), key.as_str().unwrap(), "other")
            .unwrap();
        if entity["deleted"] == true {
            session.delete_entry(&made.entry.id).unwrap();
        }
    }
    let note = session
        .create_entry(EntryType::Note, "Note")
        .unwrap()
        .entry
        .id;
    let keys: std::collections::HashMap<String, String> = session
        .list_entities()
        .unwrap()
        .into_iter()
        .map(|e| (e.id, e.key))
        .collect();
    for case in shared["cases"].as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        reindex(&session.db, &note, text).unwrap();
        let found: Vec<serde_json::Value> = references(&session, &note)
            .into_iter()
            .map(|(_, raw, _, target)| serde_json::json!([raw, target.map(|id| &keys[&id])]))
            .collect();
        assert_eq!(serde_json::Value::from(found), case["links"], "{text}");
    }
}
