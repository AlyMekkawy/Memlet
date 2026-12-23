mod common;

use std::time::{Duration, Instant};

use common::Campaign;
use memlet_lib::campaign::save::{EntityPatch, EntryPatch};
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::{EntryType, Reflection};
use memlet_lib::store::search::{Piece, SearchHit, SearchKind, query};

fn write(session: &mut Session, kind: EntryType, title: &str, text: &str) -> String {
    let id = session.create_entry(kind, title).unwrap().entry.id;
    let patch = EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    };
    session.save_entry(&id, patch, 1).unwrap();
    id
}

fn note(session: &mut Session, title: &str, text: &str) -> String {
    write(session, EntryType::Note, title, text)
}

fn found(session: &Session, words: &str) -> Vec<String> {
    titles(&query(&session.db, words, None).unwrap())
}

fn titles(hits: &[SearchHit]) -> Vec<String> {
    hits.iter().map(|hit| hit.entry.title.clone()).collect()
}

fn hits(pieces: &[Piece]) -> Vec<&str> {
    let hits = pieces.iter().filter(|piece| piece.hit);
    hits.map(|piece| piece.text.as_str()).collect()
}

fn whole(pieces: &[Piece]) -> String {
    pieces.iter().map(|piece| piece.text.as_str()).collect()
}

#[test]
fn srch_01_every_word_must_start_a_word_in_the_title_or_the_text() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(
        &mut session,
        "Zanzibar docks",
        "A quillfish swam past the lantern.",
    );
    note(&mut session, "Zanzibar alone", "Nothing else.");
    assert_eq!(found(&session, "quill zanz"), ["Zanzibar docks"]);
    assert_eq!(found(&session, "  LANTERN\tQuillfish "), ["Zanzibar docks"]);
    assert_eq!(found(&session, "zanzi").len(), 2);
    assert!(found(&session, "illfish").is_empty());
    assert!(found(&session, "quillfish missingword").is_empty());
}

#[test]
fn srch_01_deleted_entries_are_left_out_until_they_are_restored() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let id = note(&mut session, "Zanzibar", "");
    session.delete_entry(&id).unwrap();
    assert!(found(&session, "zanzibar").is_empty());
    session.restore_entry(&id, None).unwrap();
    assert_eq!(found(&session, "zanzibar"), ["Zanzibar"]);
}

#[test]
fn srch_01_entity_names_keys_descriptions_and_reflections_are_found() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let elara = session
        .create_entity("Quorra Moon", "zyxkey", "character")
        .unwrap();
    let patch = EntryPatch {
        entity: Some(EntityPatch {
            description: Some("Vermilion cloak".into()),
            ..Default::default()
        }),
        ..Default::default()
    };
    session.save_entry(&elara.entry.id, patch, 1).unwrap();
    let night = write(&mut session, EntryType::Session, "Night", "");
    let patch = EntryPatch {
        reflection: Some(Reflection {
            mood: None,
            standout: "The heptagon".into(),
            next_time: "Bring marmalade".into(),
            notes: "Ask about ziggurats".into(),
        }),
        ..Default::default()
    };
    session.save_entry(&night, patch, 1).unwrap();
    for words in ["quorra", "zyxkey", "vermil cloak"] {
        assert_eq!(found(&session, words), ["Quorra Moon"], "{words}");
    }
    for words in ["heptagon", "marmalade", "ziggur"] {
        assert_eq!(found(&session, words), ["Night"], "{words}");
    }
}

#[test]
fn srch_01_signs_are_never_search_commands() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(
        &mut session,
        "Zanzibar",
        "O'Brien and the half-elf said stop",
    );
    for words in [
        "",
        "\u{64e}",
        "   ",
        "\"",
        "\"\"",
        "*",
        "-",
        "()",
        "[[",
        "^",
        ":",
        "…",
        "'",
        "\0",
        "* - ( \" )",
    ] {
        assert!(found(&session, words).is_empty(), "{words:?}");
    }
    for words in [
        "\"zanzibar",
        "zanzibar\"",
        "zanzibar*",
        "-zanzibar",
        "[[zanzibar]]",
        "(zanzibar",
        "title:zanzibar\0",
        "zanzibar - *",
        "o'brien",
        "half-el",
        "zanz\0ibar",
    ] {
        let expected = !matches!(words, "title:zanzibar\0" | "zanz\0ibar");
        assert_eq!(!found(&session, words).is_empty(), expected, "{words:?}");
    }
    assert_eq!(found(&session, "zanzibar AND stop"), ["Zanzibar"]);
    assert!(found(&session, "zanzibar OR nothing").is_empty());
    assert!(found(&session, "zanzibar NOT stop").is_empty());
    assert!(found(&session, "NEAR(zanzibar stop)").is_empty());
}

#[test]
fn srch_01_other_alphabets_and_accents_work() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(&mut session, "التنين الأحمر", "وصل إلى القلعة");
    note(&mut session, "Дракон", "Пришёл в Замок");
    note(&mut session, "Café Élan", "naïve");
    assert_eq!(found(&session, "القلع"), ["التنين الأحمر"]);
    assert_eq!(found(&session, "ДРАК замок"), ["Дракон"]);
    assert_eq!(found(&session, "cafe elan"), ["Café Élan"]);
    assert_eq!(found(&session, "CAFÉ naive"), ["Café Élan"]);
}

#[test]
fn srch_02_title_matches_come_first_and_matching_words_are_marked() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let filler = "word ".repeat(200);
    note(
        &mut session,
        "Harbour",
        &format!("{filler}zanzibar zanzibar zanzibar <b>zanzi</b> {filler}"),
    );
    note(&mut session, "On Zanzibar", &filler);
    let hits_found = query(&session.db, "zanzi", None).unwrap();
    assert_eq!(titles(&hits_found), ["On Zanzibar", "Harbour"]);
    assert_eq!(whole(&hits_found[0].title), "On Zanzibar");
    assert_eq!(hits(&hits_found[0].title), ["Zanzibar"]);
    assert!(hits(&hits_found[0].excerpt).is_empty());
    let excerpt = &hits_found[1].excerpt;
    assert!(hits(excerpt).contains(&"zanzibar"), "{excerpt:?}");
    assert!(whole(excerpt).starts_with('…') && whole(excerpt).ends_with('…'));
    assert!(whole(excerpt).len() < 400);
    assert!(whole(excerpt).contains("<b"));
}

#[test]
fn srch_02_at_most_fifty_results_are_shown() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    for n in 0..60 {
        note(&mut session, &format!("Zanzibar {n}"), "");
    }
    assert_eq!(found(&session, "zanzibar").len(), 50);
}

#[test]
fn srch_03_one_type_at_a_time_and_an_entity_page_counts_as_an_entity() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    note(&mut session, "Zanzibar note", "");
    write(&mut session, EntryType::Theory, "Zanzibar theory", "");
    write(&mut session, EntryType::Session, "Zanzibar session", "");
    session
        .create_entity("Zanzibar entity", "zanzibar", "place")
        .unwrap();
    for (kind, title) in [
        (SearchKind::Note, "Zanzibar note"),
        (SearchKind::Theory, "Zanzibar theory"),
        (SearchKind::Session, "Zanzibar session"),
        (SearchKind::Entity, "Zanzibar entity"),
    ] {
        let hits = query(&session.db, "zanzibar", Some(kind)).unwrap();
        assert_eq!(titles(&hits), [title]);
    }
    assert_eq!(found(&session, "zanzibar").len(), 4);
}

#[test]
fn srch_01_a_broken_index_gives_a_plain_error() {
    let campaign = Campaign::copy();
    let session = open(&campaign.path()).unwrap();
    session.db.execute("DROP TABLE entry_search", []).unwrap();
    let error = query(&session.db, "zanzibar", None).unwrap_err();
    assert_eq!(error.code, ErrorCode::Database);
    assert!(!error.message.contains("entry_search"));
}

#[test]
fn srch_01_two_thousand_entries_are_searched_in_under_100_ms() {
    let campaign = Campaign::copy();
    let session = open(&campaign.path()).unwrap();
    let text = "the dragon walked over the bridge and met an old friend ".repeat(40);
    session.db.execute_batch("BEGIN").unwrap();
    for n in 0..2000 {
        let id = format!("bulk-{n}");
        session
            .db
            .execute(
                "INSERT INTO entries VALUES (?1, ?2, 'note', 0, '2026-01-01', '2026-01-01')",
                (&id, format!("Dragon {n}")),
            )
            .unwrap();
        session
            .db
            .execute(
                "INSERT INTO entry_search VALUES (?1, ?2, ?3, 'note')",
                (&id, format!("Dragon {n}"), format!("{text} chapter{n}")),
            )
            .unwrap();
    }
    session.db.execute_batch("COMMIT").unwrap();
    for words in ["d", "dragon bri", "chapter1999", "the"] {
        let fastest = (0..5)
            .map(|_| {
                let start = Instant::now();
                assert!(!query(&session.db, words, None).unwrap().is_empty());
                start.elapsed()
            })
            .min()
            .unwrap();
        println!("{words}: {fastest:?}");
        assert!(fastest < Duration::from_millis(100), "{words}: {fastest:?}");
    }
}
