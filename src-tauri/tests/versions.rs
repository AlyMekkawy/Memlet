mod common;

use std::fs;
use std::path::PathBuf;

use common::Campaign;
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::versions::VersionKind;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::search::query;

const FIRST: &str = "-job_2026-12-24T20-00-00.000Z";
const SECOND: &str = "-job_2026-12-25T21-30-00.000Z";

fn file(campaign: &Campaign, stem: &str) -> PathBuf {
    let entries = campaign.path().join("entries");
    entries.join(format!("{stem}.md"))
}

fn two_entries(session: &Session) -> (String, String) {
    let all = session.list_entries().unwrap();
    (all[0].id.clone(), all[1].id.clone())
}

fn names(campaign: &Campaign) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .map(|item| item.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn ver_01_lists_the_transcripts_and_notes_of_one_entry_newest_first() {
    let campaign = Campaign::copy();
    let session = open(&campaign.path()).unwrap();
    let (id, other) = two_entries(&session);
    assert_eq!(session.list_versions(&id).unwrap(), []);
    for stem in [
        format!("{id}{FIRST}.transcript"),
        format!("{id}{FIRST}.notes"),
        format!("{id}{SECOND}.notes"),
        format!("{id}{SECOND}.notes.conflict-2026-12-26T10-00-00.000Z"),
        format!("{id}{SECOND}.other"),
        format!("{other}{FIRST}.notes"),
    ] {
        fs::write(file(&campaign, &stem), "words").unwrap();
    }
    fs::create_dir(file(&campaign, &format!("{id}{SECOND}.transcript"))).unwrap();

    let found: Vec<_> = session
        .list_versions(&id)
        .unwrap()
        .into_iter()
        .map(|v| (v.id, v.kind, v.made))
        .collect();
    let (first, second) = ("2026-12-24T20:00:00.000Z", "2026-12-25T21:30:00.000Z");
    assert_eq!(
        found,
        [
            (
                format!("{id}{SECOND}.notes"),
                VersionKind::Notes,
                second.into()
            ),
            (
                format!("{id}{FIRST}.notes"),
                VersionKind::Notes,
                first.into()
            ),
            (
                format!("{id}{FIRST}.transcript"),
                VersionKind::Transcript,
                first.into()
            ),
        ]
    );
}

#[test]
fn ver_01_trn_05_saving_a_version_changes_only_its_own_file() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _) = two_entries(&session);
    let version = format!("{id}{FIRST}.transcript");
    fs::write(file(&campaign, &version), "draft").unwrap();
    session.reconcile().unwrap();
    assert_eq!(session.unlisted, Vec::<String>::new());

    let own = fs::read(file(&campaign, &id)).unwrap();
    let database = campaign.path().join("campaign.sqlite");
    let rows = fs::read(&database).unwrap();
    let files = names(&campaign);

    let got = session.get_version(&version).unwrap();
    assert_eq!(got.text, "draft");
    let saved = session
        .save_version(&version, "better", got.revision)
        .unwrap();
    assert!(saved.changed && saved.revision > got.revision);
    assert_eq!(session.reconcile().unwrap(), []);
    let again = session
        .save_version(&version, "best", saved.revision)
        .unwrap();
    assert_eq!((saved.conflict_copy, again.conflict_copy), (None, None));
    let same = session
        .save_version(&version, "best", again.revision)
        .unwrap();
    assert!(!same.changed && same.revision == again.revision);

    assert_eq!(
        fs::read_to_string(file(&campaign, &version)).unwrap(),
        "best"
    );
    assert_eq!(names(&campaign), files);
    assert_eq!(fs::read(file(&campaign, &id)).unwrap(), own);
    assert_eq!(fs::read(&database).unwrap(), rows);
    assert_eq!(session.get_version(&version).unwrap().text, "best");
}

#[test]
fn ver_01_a_version_changed_outside_is_noticed_and_never_overwritten() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _) = two_entries(&session);
    let version = format!("{id}{FIRST}.transcript");
    fs::write(file(&campaign, &version), "heard").unwrap();
    let got = session.get_version(&version).unwrap();

    fs::write(file(&campaign, &version), "changed outside").unwrap();
    let changed = session.reconcile().unwrap();
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].0, version);
    assert!(changed[0].1 > got.revision);

    let saved = session
        .save_version(&version, "typed here", got.revision)
        .unwrap();
    let copy = saved.conflict_copy.unwrap();
    assert!(copy.starts_with(&format!("{version}.conflict-")), "{copy}");
    let entries = campaign.path().join("entries");
    assert_eq!(
        fs::read_to_string(entries.join(copy)).unwrap(),
        "changed outside"
    );
    assert_eq!(
        fs::read_to_string(file(&campaign, &version)).unwrap(),
        "typed here"
    );
    session.reconcile().unwrap();
    assert_eq!(session.unlisted, Vec::<String>::new());
    assert_eq!(session.list_versions(&id).unwrap().len(), 1);
}

#[test]
fn ver_01_only_a_versions_name_is_accepted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _) = two_entries(&session);
    let before = names(&campaign);
    for bad in [
        id.clone(),
        format!("{id}{FIRST}"),
        format!("{id}-job_.notes"),
        format!("{id}-job_../../x.notes"),
        format!("{id}-job_a:b.notes"),
        format!("../{id}{FIRST}.notes"),
        format!("urn:uuid:{id}{FIRST}.notes"),
        String::new(),
    ] {
        let read = session.get_version(&bad).unwrap_err().code;
        let saved = session.save_version(&bad, "x", 0).unwrap_err().code;
        assert_eq!(
            (read, saved),
            (ErrorCode::NotFound, ErrorCode::NotFound),
            "{bad}"
        );
    }
    let gone = format!("{id}{FIRST}.notes");
    assert_eq!(
        session.get_version(&gone).unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(names(&campaign), before);
}

fn found(session: &Session, words: &str) -> Vec<String> {
    let hits = query(&session.db, words, None).unwrap();
    hits.into_iter().map(|hit| hit.entry.id).collect()
}

#[test]
fn ver_01_od_09_search_finds_only_the_newest_ai_notes_and_never_a_transcript() {
    let campaign = Campaign::copy();
    let first = format!("{FIRST}.notes");
    let (id, _) = two_entries(&open(&campaign.path()).unwrap());
    fs::write(file(&campaign, &format!("{id}{first}")), "oldquillfish").unwrap();
    fs::write(
        file(&campaign, &format!("{id}{SECOND}.notes")),
        "**newquillfish** [[Zanzibar]]",
    )
    .unwrap();
    fs::write(
        file(&campaign, &format!("{id}{SECOND}.transcript")),
        "spokenquillfish",
    )
    .unwrap();

    let mut session = open(&campaign.path()).unwrap();
    let edited = session.get_entry(&id).unwrap().entry.updated_at;
    assert_eq!(found(&session, "newquillfish"), [id.as_str()]);
    assert!(found(&session, "oldquillfish").is_empty());
    assert!(found(&session, "spokenquillfish").is_empty());
    let links: i64 = session
        .db
        .query_row(
            "SELECT count(*) FROM entry_references WHERE raw = 'Zanzibar'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(links, 0);

    session.rebuild_indexes().unwrap();
    assert_eq!(found(&session, "newquillfish"), [id.as_str()]);
    let patch = EntryPatch {
        text: Some("typedquillfish".into()),
        ..Default::default()
    };
    let revision = session.get_entry(&id).unwrap().revision;
    assert_eq!(session.get_entry(&id).unwrap().entry.updated_at, edited);
    session.save_entry(&id, patch, revision).unwrap();
    assert_eq!(
        found(&session, "typedquillfish newquillfish"),
        [id.as_str()]
    );
}

#[test]
fn ver_01_od_09_search_follows_notes_that_are_saved_edited_outside_or_deleted() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let (id, _) = two_entries(&session);
    let notes = format!("{id}{FIRST}.notes");
    fs::write(file(&campaign, &notes), "madequillfish").unwrap();
    assert_eq!(session.reconcile().unwrap(), []);
    assert_eq!(found(&session, "madequillfish"), [id.as_str()]);

    let shown = session.get_version(&notes).unwrap();
    let own = fs::read(file(&campaign, &id)).unwrap();
    let before = session.get_entry(&id).unwrap().entry;
    session
        .save_version(&notes, "savedquillfish", shown.revision)
        .unwrap();
    assert_eq!(fs::read(file(&campaign, &id)).unwrap(), own);
    assert_eq!(session.get_entry(&id).unwrap().entry, before);
    assert_eq!(found(&session, "savedquillfish"), [id.as_str()]);
    assert!(found(&session, "madequillfish").is_empty());

    fs::write(file(&campaign, &notes), "outsidequillfish").unwrap();
    session.reconcile().unwrap();
    assert_eq!(found(&session, "outsidequillfish"), [id]);
    fs::remove_file(file(&campaign, &notes)).unwrap();
    session.reconcile().unwrap();
    assert!(found(&session, "outsidequillfish").is_empty());
}
