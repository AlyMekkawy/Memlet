mod common;

use std::fs;
use std::path::PathBuf;

use common::{Campaign, png};
use memlet_lib::campaign::images::read_map_file;
use memlet_lib::campaign::map_document::MapDocument;
use memlet_lib::campaign::recovery::Repair;
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use serde_json::{Value, json};

fn setup(campaign: &Campaign) -> (Session, String, PathBuf) {
    let image = campaign.parent().join("Surface.png");
    fs::write(&image, png("surface")).unwrap();
    let mut session = open(&campaign.path()).unwrap();
    let map = session.import_maps(&[image]).unwrap().maps.remove(0).id;
    let file = campaign.path().join(format!("map/{map}.json"));
    (session, map, file)
}

fn sample() -> Value {
    json!({
        "canvas": { "w": 2000.0, "h": 1500.0 },
        "style": "inked",
        "background": { "image": null, "opacity": 1.0 },
        "elements": [
            { "kind": "region", "id": "r1", "name": "Elara's Reach", "terrain": "land", "smooth": true, "blend": false,
              "link": { "entryId": "e1" }, "points": [[260.0, 420.5], [430.0, 250.0], [720.0, 210.0]] },
            { "kind": "line", "id": "l1", "name": "", "line": "river", "smooth": false,
              "link": { "unresolvedKey": "The Ashen Coast" }, "points": [[1.0, 2.0], [3.0, 4.0]] },
            { "kind": "marker", "id": "m1", "name": "Elara", "icon": "city", "x": 620.0, "y": 930.0,
              "image": { "id": "a1", "scale": 1.5 }, "link": { "entryId": "p1" } },
        ],
    })
}

fn document(value: Value) -> MapDocument {
    serde_json::from_value(value).unwrap()
}

#[test]
fn map_07_a_map_nobody_drew_on_has_no_document() {
    let campaign = Campaign::copy();
    let (session, map, file) = setup(&campaign);
    assert_eq!(session.map_document(&map).unwrap(), None);
    assert!(!file.exists());
    assert_eq!(
        session.map_document("gone").unwrap_err().code,
        ErrorCode::NotFound
    );
}

#[test]
fn map_07_a_document_comes_back_exactly_as_it_was_saved() {
    let campaign = Campaign::copy();
    let (mut session, map, file) = setup(&campaign);
    let version = session
        .save_map_document(&map, &document(sample()), None)
        .unwrap();
    let written: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(written, sample());
    drop(session);
    let saved = open(&campaign.path())
        .unwrap()
        .map_document(&map)
        .unwrap()
        .unwrap();
    assert_eq!(saved.version, version);
    assert_eq!(saved.document, document(sample()));
}

#[test]
fn map_07_a_document_changed_by_something_else_is_not_overwritten() {
    let campaign = Campaign::copy();
    let (mut session, map, file) = setup(&campaign);
    let first = session
        .save_map_document(&map, &document(sample()), None)
        .unwrap();
    let mut moved = sample();
    moved["elements"][2]["x"] = json!(5.5);
    let second = session
        .save_map_document(&map, &document(moved), Some(&first))
        .unwrap();
    let now = fs::read(&file).unwrap();
    for old in [None, Some(first.as_str())] {
        let refused = session.save_map_document(&map, &document(sample()), old);
        assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
        assert_eq!(fs::read(&file).unwrap(), now);
    }
    fs::remove_file(&file).unwrap();
    session
        .save_map_document(&map, &document(sample()), Some(&second))
        .unwrap();
    assert!(file.exists());
}

#[test]
fn map_07_a_document_that_makes_no_sense_is_refused_and_changes_nothing() {
    let campaign = Campaign::copy();
    let (mut session, map, file) = setup(&campaign);
    let version = session
        .save_map_document(&map, &document(sample()), None)
        .unwrap();
    let before = fs::read(&file).unwrap();
    let wrong: [(&str, Value); 11] = [
        ("/canvas/w", json!(0.0)),
        ("/canvas/h", json!(1e9)),
        ("/background/opacity", json!(1.5)),
        ("/elements/0/id", json!("")),
        ("/elements/0/id", json!("m1")),
        ("/elements/0/name", json!("x".repeat(121))),
        ("/elements/0/points", json!([[1.0, 2.0], [3.0, 4.0]])),
        ("/elements/0/points/0", json!([1e9, 0.0])),
        ("/elements/1/points", json!([[1.0, 2.0]])),
        ("/elements/2/x", json!(-1e9)),
        ("/elements/2/image/scale", json!(9.0)),
    ];
    for (at, value) in wrong {
        let mut bad = sample();
        *bad.pointer_mut(at).unwrap() = value;
        let refused = session.save_map_document(&map, &document(bad), Some(&version));
        assert_eq!(refused.unwrap_err().code, ErrorCode::Validation, "{at}");
    }
    assert_eq!(fs::read(&file).unwrap(), before);
}

#[test]
fn map_07_a_damaged_document_is_reported_and_kept() {
    let campaign = Campaign::copy();
    let (mut session, map, file) = setup(&campaign);
    let mut newer = sample();
    newer["layers"] = json!([]);
    let mut short = sample();
    short["elements"][0]["points"] = json!([]);
    for text in ["{ \"canvas\"", &newer.to_string(), &short.to_string()] {
        fs::write(&file, text).unwrap();
        let refused = session.map_document(&map).unwrap_err();
        assert_eq!(refused.code, ErrorCode::Validation);
        let refused = session.save_map_document(&map, &document(sample()), None);
        assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
    }
}

#[test]
fn map_07_recovery_keeps_a_picture_that_a_drawing_uses() {
    let campaign = Campaign::copy();
    let (mut session, map, _) = setup(&campaign);
    let image = session.list_maps().unwrap()[0].image_id.clone();
    let stored = session.image_file(&image).unwrap().unwrap();
    let second = stored.with_file_name("second.png");
    fs::copy(&stored, &second).unwrap();
    session
        .db
        .execute(
            "INSERT INTO assets VALUES ('a1', 'assets/maps/second.png', 'image/png', 'uploaded')",
            [],
        )
        .unwrap();
    assert_eq!(session.scan().unwrap().duplicates.len(), 1);
    session
        .save_map_document(&map, &document(sample()), None)
        .unwrap();
    assert!(session.scan().unwrap().duplicates.is_empty());
    assert!(second.exists());
}

#[test]
fn map_15_a_blank_map_is_made_from_its_first_drawing() {
    let campaign = Campaign::copy();
    let (mut session, _, _) = setup(&campaign);
    let made = session
        .create_map(" New Map ", &document(sample()))
        .unwrap();
    assert_eq!(made.map.name, "New Map");
    assert_eq!(session.list_maps().unwrap()[1], made.map);
    let saved = session.map_document(&made.map.id).unwrap().unwrap();
    assert_eq!(saved.version, made.version);
    assert_eq!(saved.document, document(sample()));
    let again = session.create_map("Second", &document(sample())).unwrap();
    assert_eq!(again.map.image_id, made.map.image_id);
    assert!(session.scan().unwrap().images.is_empty());
}

#[test]
fn map_15_a_blank_map_that_cannot_be_saved_leaves_nothing_behind() {
    let campaign = Campaign::copy();
    let (mut session, _, _) = setup(&campaign);
    let mut bad = sample();
    bad["elements"][0]["points"] = json!([]);
    for (name, value) in [("Fine", bad), ("  ", sample())] {
        let refused = session.create_map(name, &document(value)).unwrap_err();
        assert_eq!(refused.code, ErrorCode::Validation);
    }
    fs::remove_dir_all(campaign.path().join("map")).unwrap();
    fs::write(campaign.path().join("map"), "in the way").unwrap();
    assert!(session.create_map("Fine", &document(sample())).is_err());
    assert_eq!(session.list_maps().unwrap().len(), 1);
}

#[test]
fn map_14_port_06_a_picture_is_copied_in_once_and_its_id_is_given() {
    let campaign = Campaign::copy();
    let (mut session, _, _) = setup(&campaign);
    let known = session.list_maps().unwrap()[0].image_id.clone();
    let [same, new, text] = ["same.png", "new.png", "notes.png"].map(|n| campaign.parent().join(n));
    fs::write(&same, png("surface")).unwrap();
    fs::write(&new, png("tower")).unwrap();
    fs::write(&text, "no picture").unwrap();
    assert_eq!(session.add_map_picture(&same).unwrap(), known);
    let id = session.add_map_picture(&new).unwrap();
    assert_eq!(session.add_map_picture(&new).unwrap(), id);
    let stored = session.image_file(&id).unwrap().unwrap();
    assert_eq!(fs::read(stored).unwrap(), png("tower"));
    assert_eq!(
        session.add_map_picture(&text).unwrap_err().code,
        ErrorCode::Validation
    );
}

#[test]
fn map_17_only_a_picture_or_a_sound_svg_can_be_looked_at() {
    let campaign = Campaign::copy();
    let read = |name: &str, bytes: &[u8]| {
        let path = campaign.parent().join(name);
        fs::write(&path, bytes).unwrap();
        read_map_file(&path)
    };
    assert_eq!(read("a.png", &png("x")).unwrap(), png("x"));
    let svg = b"<svg><path d='M0 0h9'/></svg>";
    assert_eq!(read("a.SVG", svg).unwrap(), svg);
    for (name, bytes) in [
        ("a.txt", &b"secret"[..]),
        ("b.svg", b"<html></html>"),
        ("c.svg", b"<svg>\xff</svg>"),
        ("d.png", svg),
    ] {
        assert!(read(name, bytes).is_err(), "{name}");
    }
}

#[test]
fn map_18_a_removed_map_is_listed_in_recovery_and_comes_back_with_its_drawing() {
    let campaign = Campaign::copy();
    let (mut session, map, file) = setup(&campaign);
    let version = session
        .save_map_document(&map, &document(sample()), None)
        .unwrap();
    assert!(session.scan().unwrap().maps.is_empty());
    session.remove_map(&map).unwrap();
    let folder = file.parent().unwrap();
    fs::write(folder.join("broken.json"), "{").unwrap();
    let found = session.scan().unwrap().maps;
    assert_eq!(found.len(), 1);
    assert_eq!((found[0].id.as_str(), found[0].parts), (map.as_str(), 3));
    assert_eq!(found[0].names, ["Elara's Reach", "Elara"]);
    session.take_images_changed();
    let ids = [map.clone(), "broken".into(), "nothing".into()];
    let outcome = session.repair(Repair::Maps, &ids).unwrap();
    assert_eq!((outcome.done, outcome.failed.len()), (1, 2));
    assert!(session.take_images_changed());
    let back = session.list_maps().unwrap().remove(0);
    assert_eq!((back.id, back.name), (map.clone(), "Restored Map".into()));
    let saved = session.map_document(&map).unwrap().unwrap();
    assert_eq!(saved.version, version);
    assert!(session.scan().unwrap().maps.is_empty());
    let again = session.create_map("Second", &document(sample())).unwrap();
    session.remove_map(&again.map.id).unwrap();
    session.repair(Repair::Maps, &[again.map.id]).unwrap();
    assert_eq!(session.list_maps().unwrap()[1].name, "Restored Map 2");
}
