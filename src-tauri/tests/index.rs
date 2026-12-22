mod common;

use common::Campaign;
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
