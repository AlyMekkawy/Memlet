mod common;

use std::fs;

use common::Campaign;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::{EntrySummary, EntryType};

fn find(session: &Session, id: &str) -> EntrySummary {
    session
        .list_entries()
        .unwrap()
        .into_iter()
        .find(|e| e.id == id)
        .unwrap()
}

#[test]
fn entry_01_a_new_entry_has_a_row_an_empty_file_and_opens() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let made = session
        .create_entry(EntryType::Note, "  Harbor rumours ")
        .unwrap();

    assert_eq!(made.entry.title, "Harbor rumours");
    assert_eq!(made.text, "");
    let file = campaign
        .path()
        .join("entries")
        .join(format!("{}.md", made.entry.id));
    assert_eq!(fs::read(file).unwrap(), b"");
    assert_eq!(session.get_entry(&made.entry.id).unwrap().text, "");
}

#[test]
fn entry_02_a_blank_title_creates_nothing() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let files = || {
        fs::read_dir(campaign.path().join("entries"))
            .unwrap()
            .count()
    };
    let before = (session.list_entries().unwrap().len(), files());

    let err = session.create_entry(EntryType::Note, " \t ").err().unwrap();

    assert_eq!(err.code, ErrorCode::Validation);
    assert_eq!((session.list_entries().unwrap().len(), files()), before);
}

#[test]
fn entry_03_entry_04_changing_type_keeps_text_and_details() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let before = session
        .list_entries()
        .unwrap()
        .into_iter()
        .find(|e| e.session_number == Some(4))
        .unwrap();
    let text = session.get_entry(&before.id).unwrap().text;

    session
        .convert_entry(&before.id, EntryType::Theory)
        .unwrap();
    let theory = find(&session, &before.id);
    assert_eq!(theory.entry_type, EntryType::Theory);
    assert_eq!(theory.status.as_deref(), Some("open"));

    session
        .convert_entry(&before.id, EntryType::Session)
        .unwrap();
    let back = session.get_entry(&before.id).unwrap();
    assert_eq!(back.entry.session_number, before.session_number);
    assert_eq!(back.entry.session_date, before.session_date);
    assert_eq!(back.text, text);
}

#[test]
fn entry_06_converting_to_a_session_leaves_number_and_date_empty() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = session
        .create_entry(EntryType::Note, "Later")
        .unwrap()
        .entry
        .id;
    session.convert_entry(&id, EntryType::Session).unwrap();
    let entry = find(&session, &id);
    assert_eq!((entry.session_number, entry.session_date), (None, None));
}

#[test]
fn entry_08_numbers_sessions_from_zero_counting_deleted_and_converted() {
    let campaign = Campaign::copy();
    let fresh = campaign.parent();
    let mut empty = memlet_lib::campaign::create(&fresh, "Fresh").unwrap();
    let number = |s: &mut Session| {
        let made = s.create_entry(EntryType::Session, "Session").unwrap();
        (made.entry.id, made.entry.session_number)
    };
    assert_eq!(number(&mut empty).1, Some(0));
    let (second, n) = number(&mut empty);
    assert_eq!(n, Some(1));
    empty.set_deleted(&second, true).unwrap();
    let (third, n) = number(&mut empty);
    assert_eq!(n, Some(2));
    empty.convert_entry(&third, EntryType::Note).unwrap();
    assert_eq!(number(&mut empty).1, Some(3));
}

#[test]
fn entry_08_numbering_skips_the_largest_number_that_fits() {
    let campaign = Campaign::copy();
    let mut empty = memlet_lib::campaign::create(&campaign.parent(), "Fresh").unwrap();
    let mut number = |used: i64| {
        let made = empty.create_entry(EntryType::Session, "Session").unwrap();
        let id = &made.entry.id;
        empty
            .db
            .execute(
                "UPDATE sessions SET session_number = ?2 WHERE entry_id = ?1",
                (id, used),
            )
            .unwrap();
        made.entry.session_number
    };
    assert_eq!(number(9_007_199_254_740_991), Some(0));
    assert_eq!(number(7), Some(0));
    assert_eq!(number(8), Some(8));
}

#[test]
fn entry_11_deleting_hides_without_erasing_and_restores() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = session.list_entries().unwrap()[0].id.clone();
    let text = session.get_entry(&id).unwrap().text;

    session.set_deleted(&id, true).unwrap();
    assert!(find(&session, &id).deleted);
    assert_eq!(session.get_entry(&id).unwrap().text, text);

    session.set_deleted(&id, false).unwrap();
    assert!(!find(&session, &id).deleted);
}

#[test]
fn entry_11_an_entity_is_deleted_and_restored_with_its_entry() {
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
    let deleted = |s: &Session| -> bool {
        s.db.query_row("SELECT deleted FROM entities", [], |r| r.get(0))
            .unwrap()
    };
    session.set_deleted(&id, true).unwrap();
    assert!(deleted(&session));
    session.set_deleted(&id, false).unwrap();
    assert!(!deleted(&session));
}

#[test]
fn a_missing_entry_or_file_is_an_error_never_an_empty_page() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    assert_eq!(
        session.get_entry("nope").err().unwrap().code,
        ErrorCode::NotFound
    );
    let id = session.list_entries().unwrap()[0].id.clone();
    let file = campaign.path().join("entries").join(format!("{id}.md"));
    fs::remove_file(&file).unwrap();
    assert_eq!(
        session.get_entry(&id).err().unwrap().code,
        ErrorCode::NotFound
    );
    assert!(!file.exists());
}

#[test]
fn entry_01_a_new_entry_is_in_the_search_table() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session.create_entry(EntryType::Note, "Zanzibar").unwrap();
    let hits: i64 = session
        .db
        .query_row(
            "SELECT count(*) FROM entry_search WHERE entry_search MATCH 'zanzibar'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(hits, 1);
}
