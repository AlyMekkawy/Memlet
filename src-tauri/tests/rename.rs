mod common;

use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use common::{Campaign, png, snapshot};
use memlet_lib::campaign::save::EntryPatch;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::EntryType;

const LINKS: &str =
    "\u{feff}[[elara]] [[ ELARA ]]\r\n![[elara]] [[Elara Moon]] [[elara x]] elara\r\n";
const REKEYED: &str =
    "\u{feff}[[moon]] [[moon]]\r\n![[elara]] [[Elara Moon]] [[elara x]] elara\r\n";
const RENAMED: &str = "\u{feff}[[elara]] [[ ELARA ]]\r\n![[elara]] [[elara]] [[elara x]] elara\r\n";

fn file(campaign: &Campaign, id: &str) -> PathBuf {
    campaign.path().join("entries").join(format!("{id}.md"))
}

fn write(session: &mut Session, title: &str, text: &str) -> String {
    let full = session.create_entry(EntryType::Note, title).unwrap();
    let patch = EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    };
    session
        .save_entry(&full.entry.id, patch, full.revision)
        .unwrap();
    full.entry.id
}

fn title(title: &str) -> EntryPatch {
    EntryPatch {
        title: Some(title.into()),
        ..Default::default()
    }
}

fn setup(campaign: &Campaign) -> (Session, String, [String; 2]) {
    let mut session = open(&campaign.path()).unwrap();
    let elara = session
        .create_entity("Elara Moon", "elara", "character")
        .unwrap()
        .entry
        .id;
    let one = write(&mut session, "Harbor", LINKS);
    let two = write(&mut session, "Ledger", LINKS);
    (session, elara, [one, two])
}

fn rows(session: &Session) -> Vec<String> {
    let mut found = Vec::new();
    for sql in [
        "SELECT id || '|' || display_name || '|' || lookup_key FROM entities ORDER BY 1",
        "SELECT source_entry_id || position || raw || coalesce(target_entity_id, '-') FROM entry_references ORDER BY 1",
        "SELECT entry_id || title || body FROM entry_search ORDER BY 1",
        "SELECT id || title || updated_at FROM entries ORDER BY 1",
    ] {
        let mut query = session.db.prepare(sql).unwrap();
        found.extend(
            query
                .query_map([], |r| r.get::<_, String>(0))
                .unwrap()
                .map(Result::unwrap),
        );
    }
    found
}

fn key(session: &Session, entry: &str) -> String {
    let all = session.list_entities().unwrap();
    all.into_iter().find(|e| e.entry_id == entry).unwrap().key
}

fn matched(session: &Session, entry: &str) -> i64 {
    session
        .db
        .query_row(
            "SELECT count(*) FROM entry_references WHERE source_entry_id = ?1 AND target_entity_id IS NOT NULL",
            [entry],
            |r| r.get(0),
        )
        .unwrap()
}

fn leftovers(campaign: &Campaign) -> Vec<PathBuf> {
    let scratch = campaign.path().join(".atreya");
    fs::read_dir(campaign.path().join("entries"))
        .unwrap()
        .chain(fs::read_dir(campaign.path().join("map")).unwrap())
        .map(|item| item.unwrap().path())
        .filter(|path| path.to_string_lossy().contains(".tmp"))
        .chain(scratch.exists().then_some(scratch))
        .collect()
}

#[test]
fn ref_05_changing_a_key_updates_every_link_and_nothing_else() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, two]) = setup(&campaign);
    session.delete_entry(&two).unwrap();
    let other = write(&mut session, "Quiet", "no links, just elara");
    let before = fs::metadata(file(&campaign, &other))
        .unwrap()
        .modified()
        .unwrap();

    let mut listed: Vec<String> = session
        .key_users(&elara, "moon")
        .unwrap()
        .into_iter()
        .map(|e| e.title)
        .collect();
    listed.sort();
    assert_eq!(listed, ["Harbor", "Ledger"]);

    session.rename_key(&elara, " MOON ").unwrap();
    let changed = session.take_changed();
    let mut ids: Vec<&String> = changed.iter().map(|(id, _)| id).collect();
    ids.sort();
    let mut expected = [&one, &two, &elara];
    expected.sort();
    assert_eq!(ids, expected);
    for id in [&one, &two] {
        assert_eq!(fs::read_to_string(file(&campaign, id)).unwrap(), REKEYED);
        assert_eq!(session.get_entry(id).unwrap().text, REKEYED);
        assert_eq!(matched(&session, id), 3);
    }
    assert_eq!(key(&session, &elara), "moon");
    assert_eq!(
        fs::metadata(file(&campaign, &other))
            .unwrap()
            .modified()
            .unwrap(),
        before
    );
    assert!(session.reconcile().unwrap().is_empty());
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ref_05_a_bad_or_taken_key_changes_nothing() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    session.create_entity("Tom", "tom", "other").unwrap();
    let (files, table) = (snapshot(&campaign.path().join("entries")), rows(&session));
    for (new, code) in [
        ("tom", ErrorCode::KeyTaken),
        ("", ErrorCode::Validation),
        ("a]", ErrorCode::Validation),
    ] {
        assert_eq!(session.key_users(&elara, new).err().unwrap().code, code);
        assert_eq!(session.rename_key(&elara, new).err().unwrap().code, code);
    }
    session.rename_key(&elara, "ELARA").unwrap();
    assert!(session.take_changed().is_empty());
    assert_eq!(snapshot(&campaign.path().join("entries")), files);
    assert_eq!(rows(&session), table);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ref_05_a_file_that_cant_be_written_stops_everything_and_is_named() {
    let campaign = Campaign::copy();
    let (mut session, elara, [_, two]) = setup(&campaign);
    let path = file(&campaign, &two);
    let (files, table) = (snapshot(&campaign.path().join("entries")), rows(&session));

    let mut perms = fs::metadata(&path).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&path, perms.clone()).unwrap();
    let refused = session.rename_key(&elara, "moon").err().unwrap();
    assert_eq!(refused.code, ErrorCode::RenameBlocked);
    assert!(refused.message.contains("Ledger"));
    let refused = session.save_entry(&elara, title("Queen"), 1).err().unwrap();
    assert_eq!(refused.code, ErrorCode::RenameBlocked);
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    fs::set_permissions(&path, perms).unwrap();

    const READ_AND_WRITE: u32 = 3;
    let held = OpenOptions::new()
        .read(true)
        .share_mode(READ_AND_WRITE)
        .open(&path)
        .unwrap();
    let refused = session.rename_key(&elara, "moon").err().unwrap();
    assert_eq!(refused.code, ErrorCode::RenameBlocked);
    drop(held);

    assert_eq!(snapshot(&campaign.path().join("entries")), files);
    assert_eq!(rows(&session), table);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ent_10_renaming_an_entity_turns_name_links_into_key_links() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, two]) = setup(&campaign);
    let saved = session.save_entry(&elara, title("Queen Elara"), 1).unwrap();
    assert!(saved.changed);
    let told = session.take_changed();
    let mut others: Vec<&String> = told.iter().map(|(id, _)| id).collect();
    others.sort();
    let mut expected = [&one, &two];
    expected.sort();
    assert_eq!(others, expected);
    for id in [&one, &two] {
        assert_eq!(session.get_entry(id).unwrap().text, RENAMED);
        assert_eq!(matched(&session, id), 3);
    }
    let entity = session.list_entities().unwrap().remove(0);
    assert_eq!((&*entity.name, &*entity.key), ("Queen Elara", "elara"));
    assert_eq!(
        session.get_entry(&elara).unwrap().entry.title,
        "Queen Elara"
    );
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ent_10_changing_only_capitals_leaves_the_files_alone() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, _]) = setup(&campaign);
    session.save_entry(&elara, title("ELARA moon"), 1).unwrap();
    assert_eq!(session.get_entry(&one).unwrap().text, LINKS);
    assert_eq!(matched(&session, &one), 3);
}

#[test]
fn ent_10_a_page_that_links_to_itself_is_reloaded_after_a_rename() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let full = session
        .create_entity("Elara Moon", "elara", "other")
        .unwrap();
    let id = full.entry.id;
    let patch = EntryPatch {
        text: Some("I am [[Elara Moon]]".into()),
        ..Default::default()
    };
    let base = session
        .save_entry(&id, patch, full.revision)
        .unwrap()
        .revision;
    let saved = session.save_entry(&id, title("Queen"), base).unwrap();
    assert!(saved.revision > base + 1);
    assert_eq!(session.get_entry(&id).unwrap().text, "I am [[elara]]");
}

fn text(text: &str) -> EntryPatch {
    EntryPatch {
        text: Some(text.into()),
        ..Default::default()
    }
}

fn hold(path: &PathBuf) -> fs::File {
    OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(path)
        .unwrap()
}

#[test]
fn ent_10_a_deleted_entity_can_be_renamed_after_its_key_was_taken() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    session.delete_entry(&elara).unwrap();
    let new = session.create_entity("Elara", "elara", "other").unwrap();
    session.save_entry(&elara, title("Old Elara"), 9).unwrap();
    assert_eq!(session.get_entry(&elara).unwrap().entry.title, "Old Elara");
    assert_eq!(key(&session, &new.entry.id), "elara");
    let refused = session.restore_entry(&elara, None).err().unwrap();
    assert_eq!(refused.code, ErrorCode::KeyTaken);
    session.restore_entry(&elara, Some("elara 2")).unwrap();
    assert_eq!(key(&session, &elara), "elara 2");
}

#[test]
fn ent_10_text_typed_before_a_rename_came_back_gets_the_new_links() {
    for by_key in [false, true] {
        let campaign = Campaign::copy();
        let mut session = open(&campaign.path()).unwrap();
        let full = session
            .create_entity("Elara Moon", "elara", "other")
            .unwrap();
        let id = full.entry.id;
        let link = if by_key {
            "[[elara]]"
        } else {
            "[[Elara Moon]]"
        };
        let base = session
            .save_entry(&id, text(link), full.revision)
            .unwrap()
            .revision;
        if by_key {
            session.rename_key(&id, "moon").unwrap();
            session.rename_key(&id, "sun").unwrap();
        } else {
            session.save_entry(&id, title("Queen"), base).unwrap();
        }
        let typed = format!("{link} typed");
        let saved = session.save_entry(&id, text(&typed), base).unwrap();
        assert_eq!(saved.conflict_copy, None);
        let expected = if by_key {
            "[[sun]] typed"
        } else {
            "[[elara]] typed"
        };
        assert_eq!(session.get_entry(&id).unwrap().text, expected);
        assert_eq!(matched(&session, &id), 1);

        session
            .save_entry(&id, text("other window"), saved.revision)
            .unwrap();
        let late = session.save_entry(&id, text("late"), base).unwrap();
        assert!(late.conflict_copy.is_some());
    }
}

#[test]
fn ent_10_a_name_and_text_saved_together_agree() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let full = session
        .create_entity("Elara Moon", "elara", "other")
        .unwrap();
    let id = full.entry.id;
    let base = session
        .save_entry(&id, text("[[Elara Moon]]"), full.revision)
        .unwrap()
        .revision;
    let patch = EntryPatch {
        title: Some("Queen".into()),
        ..text("[[Elara Moon]] now")
    };
    let saved = session.save_entry(&id, patch, base).unwrap();
    assert_eq!(saved.conflict_copy, None);
    assert_eq!(session.get_entry(&id).unwrap().text, "[[elara]] now");
}

#[test]
fn ref_05_changes_found_before_a_refused_rename_are_still_told() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, two]) = setup(&campaign);
    fs::write(file(&campaign, &one), "from Notepad").unwrap();
    let held = hold(&file(&campaign, &two));
    let refused = session.rename_key(&elara, "moon").err().unwrap();
    assert_eq!(refused.code, ErrorCode::RenameBlocked);
    drop(held);
    let told: Vec<String> = session
        .take_changed()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert_eq!(told, [one]);
    assert!(session.take_changed().is_empty());
}

#[test]
fn ent_10_a_save_that_fails_after_the_rename_still_tells_what_changed() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, two]) = setup(&campaign);
    let held = hold(&file(&campaign, &elara));
    let patch = || EntryPatch {
        title: Some("Queen".into()),
        ..text("new text")
    };
    assert!(session.save_entry(&elara, patch(), 1).is_err());
    drop(held);
    let mut told: Vec<String> = session
        .take_changed()
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    told.sort();
    let mut expected = vec![one, two, elara.clone()];
    expected.sort();
    assert_eq!(told, expected);
    let saved = session.save_entry(&elara, patch(), 1).unwrap();
    assert_eq!(saved.conflict_copy, None);
    let full = session.get_entry(&elara).unwrap();
    assert_eq!((&*full.entry.title, &*full.text), ("Queen", "new text"));
}

#[test]
fn ent_10_renaming_with_a_missing_file_updates_search() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    fs::remove_file(file(&campaign, &elara)).unwrap();
    session.save_entry(&elara, title("Queen"), 1).unwrap();
    let found: String = session
        .db
        .query_row(
            "SELECT title FROM entry_search WHERE entry_id = ?1",
            [&elara],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(found, "Queen");
}

#[test]
fn ref_05_stopping_before_the_database_changes_puts_everything_back() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let (files, table) = (snapshot(&campaign.path().join("entries")), rows(&session));
    session.prepare_key(&elara, "moon").unwrap();
    assert!(!leftovers(&campaign).is_empty());
    drop(session);

    let session = open(&campaign.path()).unwrap();
    assert_eq!(snapshot(&campaign.path().join("entries")), files);
    assert_eq!(rows(&session), table);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ref_05_stopping_after_the_database_changes_finishes_the_job() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, two]) = setup(&campaign);
    let plan = session.prepare_key(&elara, "moon").unwrap();
    session.apply(&plan).unwrap();
    session
        .db
        .execute(
            "UPDATE entries SET updated_at = '2026-01-01T00:00:00.000Z'",
            [],
        )
        .unwrap();
    drop(session);
    fs::write(file(&campaign, &two), "edited since [[Elara]]").unwrap();

    let mut session = open(&campaign.path()).unwrap();
    assert_eq!(key(&session, &elara), "moon");
    assert_eq!(session.get_entry(&one).unwrap().text, REKEYED);
    assert_eq!(
        session.get_entry(&two).unwrap().text,
        "edited since [[moon]]"
    );
    assert_eq!((matched(&session, &one), matched(&session, &two)), (3, 1));
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ref_05_a_file_locked_at_the_last_moment_is_finished_later() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, _]) = setup(&campaign);
    let plan = session.prepare_key(&elara, "moon").unwrap();
    session.apply(&plan).unwrap();
    let held = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(file(&campaign, &one))
        .unwrap();
    assert!(session.finish_renames().is_err());
    drop(held);
    session.finish_renames().unwrap();
    session.reconcile().unwrap();
    assert_eq!(session.get_entry(&one).unwrap().text, REKEYED);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn ref_05_an_unfinished_change_never_reaches_outside_the_entries_folder() {
    let campaign = Campaign::copy();
    let outside = campaign.path().join("note.md.tmp-x");
    fs::write(&outside, "mine").unwrap();
    let folder = campaign.path().join(".atreya/tx");
    fs::create_dir_all(&folder).unwrap();
    fs::write(
        folder.join("x.json"),
        format!(r#"{{"entity":"e","key":"k","name":"n","from":"a","to":"b","files":[["../note",{:?}]]}}"#, [0; 32]),
    )
    .unwrap();
    drop(open(&campaign.path()).unwrap());
    assert_eq!(fs::read_to_string(&outside).unwrap(), "mine");
}

#[test]
fn ref_05_an_empty_folder_left_by_a_killed_rename_is_removed() {
    let campaign = Campaign::copy();
    fs::create_dir(campaign.path().join(".atreya")).unwrap();
    drop(open(&campaign.path()).unwrap());
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

const REGIONS: &str = "<svg>\r\n<!-- data-entity='elara' --><path data-entity=\"elara\"/><g><rect id='elara'  data-entity = ' &#69;lara '/></g><path data-entity='elara x'/></svg>";
const REKEYED_REGIONS: &str = "<svg>\r\n<!-- data-entity='elara' --><path data-entity=\"moon &amp; sun\"/><g><rect id='elara'  data-entity = 'moon &amp; sun'/></g><path data-entity='elara x'/></svg>";

fn map(campaign: &Campaign, session: &mut Session, name: &str, svg: &str) -> PathBuf {
    let image = campaign.parent().join(format!("{name}.png"));
    fs::write(&image, png(name)).unwrap();
    let source = campaign.parent().join("regions.svg");
    fs::write(&source, svg).unwrap();
    let id = session.import_maps(&[image]).unwrap().maps.remove(0).id;
    session.set_overlay(&id, &source).unwrap();
    session.take_images_changed();
    campaign.path().join(format!("map/{id}.svg"))
}

#[test]
fn map_03_changing_a_key_updates_the_regions_that_link_to_it() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, _]) = setup(&campaign);
    let linked = map(&campaign, &mut session, "Surface", REGIONS);
    let other = map(&campaign, &mut session, "Sky", "<svg><path/></svg>");
    let broken = map(&campaign, &mut session, "Deep", "<svg/>");
    let gone = map(&campaign, &mut session, "Lost", REGIONS);
    fs::write(&broken, b"<svg id='caf\xe9' data-entity='x'/>").unwrap();
    fs::remove_file(&gone).unwrap();
    let before = fs::metadata(&other).unwrap().modified().unwrap();

    session.rename_key(&elara, "Moon & Sun").unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), REKEYED_REGIONS);
    assert!(session.take_images_changed());
    assert!(
        session
            .get_entry(&one)
            .unwrap()
            .text
            .contains("[[moon & sun]]")
    );
    assert_eq!(fs::metadata(&other).unwrap().modified().unwrap(), before);
    assert!(!gone.exists());
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn map_03_a_key_used_only_on_a_map_is_updated_too() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let elara = session.create_entity("Elara", "elara", "other").unwrap();
    let linked = map(&campaign, &mut session, "Surface", REGIONS);
    session.rename_key(&elara.entry.id, "moon & sun").unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), REKEYED_REGIONS);
}

#[test]
fn map_03_a_new_name_or_a_deleted_entity_leaves_regions_alone() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let text = "<svg><path data-entity='elara'/><path data-entity='elara moon'/></svg>";
    let linked = map(&campaign, &mut session, "Surface", text);
    session.save_entry(&elara, title("Queen"), 1).unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), text);
    session.delete_entry(&elara).unwrap();
    session.create_entity("Elara", "elara", "other").unwrap();
    session.rename_key(&elara, "old elara").unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), text);
    assert!(!session.take_images_changed());
}

#[test]
fn map_03_an_svg_that_cant_be_changed_stops_everything_and_names_the_map() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let linked = map(&campaign, &mut session, "Surface", REGIONS);
    let (files, table) = (snapshot(&campaign.path().join("entries")), rows(&session));
    let mut refuse = || {
        let refused = session.rename_key(&elara, "moon").err().unwrap();
        assert_eq!(refused.code, ErrorCode::RenameBlocked);
        assert!(refused.message.contains("Surface"));
    };

    let held = hold(&linked);
    refuse();
    drop(held);
    let mut perms = fs::metadata(&linked).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&linked, perms.clone()).unwrap();
    refuse();
    #[allow(clippy::permissions_set_readonly_false)]
    perms.set_readonly(false);
    fs::set_permissions(&linked, perms).unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), REGIONS);
    let broken = REGIONS.replace("</g>", "");
    fs::write(&linked, &broken).unwrap();
    refuse();

    assert_eq!(fs::read_to_string(&linked).unwrap(), broken);
    assert_eq!(snapshot(&campaign.path().join("entries")), files);
    assert_eq!(rows(&session), table);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn map_03_stopping_a_key_change_leaves_regions_all_old_or_all_new() {
    let campaign = Campaign::copy();
    let (mut session, elara, [one, _]) = setup(&campaign);
    let names = ["Surface", "Sky", "Deep", "Lost"];
    let [whole, edited, broken, gone] =
        names.map(|name| map(&campaign, &mut session, name, REGIONS));
    let regions = |path: &PathBuf| fs::read_to_string(path).unwrap();

    session.prepare_key(&elara, "moon & sun").unwrap();
    assert!(leftovers(&campaign).len() > 4);
    drop(session);
    let mut session = open(&campaign.path()).unwrap();
    for path in [&whole, &edited, &broken, &gone] {
        assert_eq!(regions(path), REGIONS);
    }
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);

    let plan = session.prepare_key(&elara, "moon & sun").unwrap();
    session.apply(&plan).unwrap();
    drop(session);
    fs::write(&edited, "<svg><path data-entity='elara' id='new'/></svg>").unwrap();
    fs::write(&broken, "<svg data-entity='elara'>").unwrap();
    fs::remove_file(&gone).unwrap();
    let mut session = open(&campaign.path()).unwrap();
    assert_eq!(regions(&whole), REKEYED_REGIONS);
    assert_eq!(
        regions(&edited),
        "<svg><path data-entity='moon &amp; sun' id='new'/></svg>"
    );
    assert_eq!(regions(&broken), "<svg data-entity='elara'>");
    assert!(!gone.exists());
    assert!(
        session
            .get_entry(&one)
            .unwrap()
            .text
            .contains("[[moon & sun]]")
    );
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn map_03_an_svg_locked_at_the_last_moment_is_finished_later() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let linked = map(&campaign, &mut session, "Surface", REGIONS);
    let plan = session.prepare_key(&elara, "moon & sun").unwrap();
    session.apply(&plan).unwrap();
    let held = hold(&linked);
    assert!(session.finish_renames().is_err());
    drop(held);
    session.finish_renames().unwrap();
    assert_eq!(fs::read_to_string(&linked).unwrap(), REKEYED_REGIONS);
    assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
}

#[test]
fn map_03_a_region_is_only_linked_once_an_earlier_key_change_is_finished() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let linked = map(&campaign, &mut session, "Surface", REGIONS);
    let id = session.list_maps().unwrap()[0].id.clone();
    let before = session.overlay(&id).unwrap().version;
    let plan = session.prepare_key(&elara, "moon & sun").unwrap();
    session.apply(&plan).unwrap();
    session.create_entity("Elara", "elara", "other").unwrap();
    let held = hold(&linked);
    let refused = session.link_region(&id, 3, Some("elara"), &before);
    assert_eq!(refused.err().unwrap().code, ErrorCode::RenameBlocked);
    drop(held);
    let refused = session.link_region(&id, 3, Some("elara"), &before);
    assert_eq!(refused.err().unwrap().code, ErrorCode::Validation);
    assert_eq!(fs::read_to_string(&linked).unwrap(), REKEYED_REGIONS);
}

#[test]
fn map_03_an_unfinished_change_never_reaches_outside_the_map_folder() {
    let campaign = Campaign::copy();
    let outside = [
        campaign.path().join("note.svg.tmp-x"),
        campaign.parent().join("note.svg.tmp-x"),
        campaign.path().join("entries/note.svg.tmp-x"),
    ];
    for path in &outside {
        fs::write(path, "mine").unwrap();
    }
    let folder = campaign.path().join(".atreya/tx");
    fs::create_dir_all(&folder).unwrap();
    let hash = [0; 32];
    fs::write(
        folder.join("x.json"),
        format!(r#"{{"entity":"e","key":"k","name":"n","from":"a","to":"b","files":[],"maps":[["map/../note.svg",{hash:?}],["../note.svg",{hash:?}],["note.svg",{hash:?}],["entries/note.svg",{hash:?}]]}}"#),
    )
    .unwrap();
    drop(open(&campaign.path()).unwrap());
    for path in &outside {
        assert_eq!(fs::read_to_string(path).unwrap(), "mine");
    }
    assert!(!folder.exists());
}

#[test]
fn killed_mid_rename_child() {
    let Ok(folder) = std::env::var("MEMLET_RENAME") else {
        return;
    };
    let mut session = open(folder.as_ref()).unwrap();
    let id = session.list_entities().unwrap()[0].entry_id.clone();
    println!("\nREADY");
    std::io::stdout().flush().unwrap();
    for key in ["moon", "elara"].into_iter().cycle() {
        session.rename_key(&id, key).unwrap();
    }
}

#[test]
fn ref_05_killing_the_app_mid_change_leaves_all_old_or_all_new() {
    let campaign = Campaign::copy();
    let (mut session, elara, _) = setup(&campaign);
    let ids: Vec<String> = (0..12)
        .map(|n| write(&mut session, &format!("Note {n}"), "[[elara]]"))
        .collect();
    let regions = "<svg><path data-entity='elara'/></svg>";
    let linked = map(&campaign, &mut session, "Surface", regions);
    drop(session);
    for round in 0..12 {
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["killed_mid_rename_child", "--exact", "--nocapture"])
            .env("MEMLET_RENAME", campaign.path())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut out = BufReader::new(child.stdout.take().unwrap()).lines();
        assert!(out.any(|line| line.unwrap() == "READY"));
        std::thread::sleep(Duration::from_millis(15 + round * 7));
        child.kill().unwrap();
        child.wait().unwrap();

        let session = open(&campaign.path()).unwrap();
        let link = format!("[[{}]]", key(&session, &elara));
        assert_eq!(
            fs::read_to_string(&linked).unwrap(),
            regions.replace("elara", &key(&session, &elara))
        );
        for id in &ids {
            assert_eq!(fs::read_to_string(file(&campaign, id)).unwrap(), link);
            assert_eq!(matched(&session, id), 1);
        }
        assert_eq!(leftovers(&campaign), [] as [PathBuf; 0]);
    }
}

#[test]
fn ref_05_changing_a_key_used_by_two_hundred_entries_is_quick() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let elara = session
        .create_entity("Elara", "elara", "character")
        .unwrap()
        .entry
        .id;
    for n in 0..200 {
        write(&mut session, &format!("Note {n}"), "[[elara]]");
    }
    let start = Instant::now();
    session.rename_key(&elara, "moon").unwrap();
    assert_eq!(session.take_changed().len(), 201);
    let took = start.elapsed();
    println!("200 entries: {took:?}");
    assert!(took < Duration::from_secs(5), "{took:?}");
}
