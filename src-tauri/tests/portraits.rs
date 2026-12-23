mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::{Campaign, png};
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::entries::EntryType;

fn picture(campaign: &Campaign, name: &str, bytes: &[u8]) -> PathBuf {
    let path = campaign.parent().join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn note(session: &mut Session, title: &str) -> String {
    let made = session.create_entry(EntryType::Note, title).unwrap();
    made.entry.id
}

fn entity(session: &mut Session, key: &str) -> String {
    let made = session.create_entity(key, key, "character").unwrap();
    made.entry.id
}

fn add(session: &mut Session, entry: &str, paths: &[&Path]) -> Vec<(String, String)> {
    let paths: Vec<PathBuf> = paths.iter().map(|p| p.to_path_buf()).collect();
    let refused = session.add_portraits(entry, &paths).unwrap();
    refused.into_iter().map(|r| (r.name, r.reason)).collect()
}

fn of(session: &Session, entry: &str) -> Vec<(String, bool)> {
    let all = session.list_portraits().unwrap();
    all.into_iter()
        .filter(|p| p.entry_id == entry)
        .map(|p| (p.id, p.primary))
        .collect()
}

fn files(campaign: &Campaign) -> usize {
    ["portraits", "maps"]
        .iter()
        .map(|kind| {
            let folder = campaign.path().join("assets").join(kind);
            fs::read_dir(folder).unwrap().count()
        })
        .sum()
}

fn assets(session: &Session) -> i64 {
    session
        .db
        .query_row("SELECT count(*) FROM assets", [], |r| r.get(0))
        .unwrap()
}

fn three(campaign: &Campaign) -> (Session, String, [String; 3]) {
    let mut session = open(&campaign.path()).unwrap();
    let elara = entity(&mut session, "elara");
    for tag in ["a", "b", "c"] {
        let path = picture(campaign, &format!("{tag}.png"), &png(tag));
        assert!(add(&mut session, &elara, &[&path]).is_empty());
    }
    let ids: Vec<String> = of(&session, &elara).into_iter().map(|p| p.0).collect();
    (session, elara, ids.try_into().unwrap())
}

#[test]
fn port_01_every_kind_is_copied_and_the_original_is_left_alone() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let entry = note(&mut session, "Harbor");
    let kinds: [(&str, &[u8], &str, &str); 5] = [
        ("one.PNG", b"\x89PNG\r\n\x1a\nrest", "png", "image/png"),
        ("two.jpeg", b"\xff\xd8\xff\xe0rest", "jpg", "image/jpeg"),
        (
            "three.webp",
            b"RIFF\x04\0\0\0WEBPrest",
            "webp",
            "image/webp",
        ),
        ("four.gif", b"GIF87arest", "gif", "image/gif"),
        ("wrong name.txt", b"GIF89arest", "gif", "image/gif"),
    ];
    let paths: Vec<PathBuf> = kinds
        .iter()
        .map(|(name, bytes, ..)| picture(&campaign, name, bytes))
        .collect();
    assert!(session.add_portraits(&entry, &paths).unwrap().is_empty());

    let found = of(&session, &entry);
    assert_eq!(found.len(), 5);
    for ((id, _), (path, (_, bytes, ext, mime))) in found.iter().zip(paths.iter().zip(kinds)) {
        let row: (String, String, String) = session
            .db
            .query_row(
                "SELECT relative_path, mime, origin FROM assets WHERE id = ?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        let expected = format!("assets/portraits/{id}.{ext}");
        assert_eq!(row, (expected, mime.into(), "uploaded".into()));
        assert_eq!(fs::read(campaign.path().join(row.0)).unwrap(), bytes);
        assert_eq!(fs::read(path).unwrap(), bytes);
    }
    assert_eq!(files(&campaign), 5);
}

#[test]
fn port_01_a_wrong_file_is_named_with_the_reason_and_the_others_are_added() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let entry = note(&mut session, "Harbor");
    let good = picture(&campaign, "good.png", &png("good"));
    let text = picture(&campaign, "notes.png", b"just text");
    let riff = picture(&campaign, "sound.webp", b"RIFF\x04\0\0\0WAVErest");
    let empty = picture(&campaign, "empty.png", b"");
    let gone = campaign.parent().join("gone.png");

    let refused = add(&mut session, &entry, &[&text, &riff, &empty, &gone, &good]);
    let names: Vec<&str> = refused.iter().map(|r| r.0.as_str()).collect();
    assert_eq!(names, ["notes.png", "sound.webp", "empty.png", "gone.png"]);
    assert!(refused[0].1.contains("PNG, JPG, WebP or GIF"));
    assert!(refused[3].1.contains("isn't there any more"));
    assert_eq!(of(&session, &entry).len(), 1);
    assert_eq!((files(&campaign), assets(&session)), (1, 1));
}

#[test]
fn port_01_pictures_for_an_entry_that_is_gone_are_refused() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let path = picture(&campaign, "a.png", &png("a"));
    let refused = session.add_portraits("nobody", &[path]).err().unwrap();
    assert_eq!(refused.code, ErrorCode::NotFound);
    assert_eq!(files(&campaign), 0);
}

#[test]
fn port_01_a_failed_copy_leaves_neither_a_file_nor_a_row() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let entry = note(&mut session, "Harbor");
    let path = picture(&campaign, "a.png", &png("a"));

    session
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER stop BEFORE INSERT ON portraits BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
    assert_eq!(add(&mut session, &entry, &[&path]).len(), 1);
    assert_eq!((files(&campaign), assets(&session)), (0, 0));
    session.db.execute_batch("DROP TRIGGER stop").unwrap();

    let folder = campaign.path().join("assets/portraits");
    fs::remove_dir(&folder).unwrap();
    fs::write(&folder, "in the way").unwrap();
    assert_eq!(add(&mut session, &entry, &[&path]).len(), 1);
    assert_eq!(assets(&session), 0);
    fs::remove_file(&folder).unwrap();
    fs::create_dir(&folder).unwrap();
    assert!(add(&mut session, &entry, &[&path]).is_empty());
    assert_eq!((files(&campaign), assets(&session)), (1, 1));
}

#[test]
fn port_02_the_first_picture_is_primary_until_another_is_chosen() {
    let campaign = Campaign::copy();
    let (mut session, elara, [a, b, c]) = three(&campaign);
    let now = |primary: &String| [&a, &b, &c].map(|id| (id.clone(), id == primary)).to_vec();
    assert_eq!(of(&session, &elara), now(&a));
    session.set_primary_portrait(&c).unwrap();
    assert_eq!(of(&session, &elara), now(&c));
    session.set_primary_portrait(&c).unwrap();
    assert_eq!(of(&session, &elara), now(&c));
    let refused = session.set_primary_portrait("nothing").err().unwrap();
    assert_eq!(refused.code, ErrorCode::NotFound);
}

#[test]
fn port_03_removing_the_primary_picks_the_next_and_keeps_the_file() {
    let campaign = Campaign::copy();
    let (mut session, elara, [a, b, c]) = three(&campaign);
    session.set_primary_portrait(&b).unwrap();
    session.remove_portrait(&b).unwrap();
    assert_eq!(
        of(&session, &elara),
        [(a.clone(), false), (c.clone(), true)]
    );
    session.remove_portrait(&c).unwrap();
    assert_eq!(of(&session, &elara), [(a.clone(), true)]);
    session.remove_portrait(&a).unwrap();
    assert_eq!(of(&session, &elara), []);
    assert_eq!((files(&campaign), assets(&session)), (3, 3));
    let refused = session.remove_portrait(&a).err().unwrap();
    assert_eq!(refused.code, ErrorCode::NotFound);

    let again = picture(&campaign, "again.png", &png("b"));
    assert!(add(&mut session, &elara, &[&again]).is_empty());
    assert_eq!(of(&session, &elara), [(b, true)]);
    assert_eq!((files(&campaign), assets(&session)), (3, 3));
}

#[test]
fn port_04_pictures_move_earlier_and_later_and_stop_at_the_ends() {
    let campaign = Campaign::copy();
    let (mut session, elara, [a, b, c]) = three(&campaign);
    let order = |session: &Session| -> Vec<String> {
        of(session, &elara).into_iter().map(|p| p.0).collect()
    };
    session.move_portrait(&a, true).unwrap();
    assert_eq!(order(&session), [b.clone(), a.clone(), c.clone()]);
    session.move_portrait(&c, false).unwrap();
    session.move_portrait(&c, false).unwrap();
    assert_eq!(order(&session), [c.clone(), b.clone(), a.clone()]);
    session.move_portrait(&c, false).unwrap();
    session.move_portrait(&a, true).unwrap();
    assert_eq!(order(&session), [c, b, a.clone()]);
    assert!(of(&session, &elara).contains(&(a, true)));
    assert_eq!(
        session.move_portrait("nothing", true).err().unwrap().code,
        ErrorCode::NotFound
    );
}

#[test]
fn port_05_an_entity_and_its_page_are_one_owner() {
    let campaign = Campaign::copy();
    let (mut session, elara, [a, b, c]) = three(&campaign);
    let entity = session.list_entities().unwrap().remove(0).id;
    let stored = |session: &Session| -> i64 {
        session
            .db
            .query_row(
                "SELECT count(*) FROM portraits WHERE owner_kind = 'entity' AND owner_id = ?1",
                [&entity],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(stored(&session), 3);

    session
        .db
        .execute(
            "UPDATE portraits SET owner_kind = 'entry', owner_id = ?1, is_primary = 1 WHERE asset_id = ?2",
            [&elara, &c],
        )
        .unwrap();
    let found = of(&session, &elara);
    assert_eq!(found.len(), 3);
    assert_eq!(found.iter().filter(|p| p.1).count(), 1);
    session.set_primary_portrait(&b).unwrap();
    assert_eq!(stored(&session), 3);
    assert_eq!(
        of(&session, &elara)
            .into_iter()
            .filter(|p| p.1)
            .collect::<Vec<_>>(),
        [(b, true)]
    );
    session.delete_entry(&elara).unwrap();
    session.restore_entry(&elara, None).unwrap();
    assert!(of(&session, &elara).iter().any(|p| p.0 == a));
}

#[test]
fn port_06_the_same_picture_twice_is_one_file_and_another_owner_gets_a_copy() {
    let campaign = Campaign::copy();
    let (mut session, elara, [a, ..]) = three(&campaign);
    let same = picture(&campaign, "same.png", &png("a"));
    assert!(add(&mut session, &elara, &[&same, &same]).is_empty());
    assert_eq!(of(&session, &elara).len(), 3);
    assert_eq!((files(&campaign), assets(&session)), (3, 3));

    let tom = note(&mut session, "Tom");
    assert!(add(&mut session, &tom, &[&same, &same]).is_empty());
    let toms = of(&session, &tom);
    assert_eq!(toms.len(), 1);
    assert!(toms[0].1 && toms[0].0 != a);
    assert_eq!(of(&session, &elara).len(), 3);
    assert_eq!((files(&campaign), assets(&session)), (4, 4));
}

#[test]
fn port_02_a_change_that_fails_halfway_changes_nothing() {
    let campaign = Campaign::copy();
    let (mut session, elara, [_, b, c]) = three(&campaign);
    let before = of(&session, &elara);
    session
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER stop BEFORE UPDATE OF is_primary ON portraits WHEN NEW.is_primary = 1 BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
    assert!(session.set_primary_portrait(&b).is_err());
    assert!(session.move_portrait(&c, false).is_err());
    assert!(session.remove_portrait(&b).is_err());
    session.db.execute_batch("DROP TRIGGER stop").unwrap();
    assert_eq!(of(&session, &elara), before);
}
