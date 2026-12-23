mod common;

use std::fs::{self, OpenOptions};
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};

use common::{Campaign, png};
use memlet_lib::campaign::{Session, open};
use memlet_lib::error::ErrorCode;
use memlet_lib::store::maps::MapSummary;

const SVG: &str = "\u{feff}<?xml version='1.0' encoding=\"UTF-8\"?>\r\n<!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"http://x/a>b.dtd\">\r\n<!-- <path id='no'/> -->\r\n<svg xmlns=\"http://www.w3.org/2000/svg\"\tviewBox='0 0 10 10'>\n  <style><![CDATA[ a > b { } <rect/> ]]></style>\n  <g id='north'>\n    <path d=\"M0 0h1\"   data-note='a > b \"q\"'/>\n    <rect width = \"1\" height='2' ></rect >\n  </g>\n  <?pi <x ?>\n  <circle r='1' data-entity='Old &amp; Gone' id=\"c\"/>\n</svg>\r\n";
const PATH: usize = 3;
const RECT: usize = 4;
const CIRCLE: usize = 5;

fn file(campaign: &Campaign, name: &str, bytes: impl AsRef<[u8]>) -> PathBuf {
    let path = campaign.parent().join(name);
    fs::write(&path, bytes).unwrap();
    path
}

fn setup(campaign: &Campaign) -> (Session, MapSummary) {
    let mut session = open(&campaign.path()).unwrap();
    let image = file(campaign, "Surface.png", png("surface"));
    let map = session.import_maps(&[image]).unwrap().maps.remove(0);
    (session, map)
}

fn with_overlay(campaign: &Campaign) -> (Session, String, PathBuf) {
    let (mut session, map) = setup(campaign);
    session
        .create_entity("Elara", "o'hara & \"co\" <x>", "character")
        .unwrap();
    session.create_entity("Harbor", "harbor", "place").unwrap();
    let svg = file(campaign, "regions.svg", SVG);
    assert_eq!(session.set_overlay(&map.id, &svg).unwrap(), None);
    let path = campaign.path().join(format!("map/{}.svg", map.id));
    (session, map.id, path)
}

fn files(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(folder)
        .unwrap()
        .map(|item| item.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn version(session: &Session, map: &str) -> String {
    session.overlay(map).unwrap().version
}

fn link(session: &mut Session, map: &str, region: usize, key: Option<&str>) {
    let version = version(session, map);
    session.link_region(map, region, key, &version).unwrap();
}

#[test]
fn map_01_images_become_maps_named_after_their_files() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let paths = [
        file(&campaign, "Surface.png", png("surface")),
        file(&campaign, "notes.txt", "no"),
        file(&campaign, "Under.ground v2.png", png("under")),
    ];
    let made = session.import_maps(&paths).unwrap();
    let names: Vec<&str> = made.maps.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names, ["Surface", "Under.ground v2"]);
    assert_eq!(made.refused.len(), 1);
    assert_eq!(made.refused[0].name, "notes.txt");
    assert_eq!(session.list_maps().unwrap(), made.maps);
    assert!(!made.maps[0].overlay);
    let stored = session.image_file(&made.maps[0].image_id).unwrap().unwrap();
    assert_eq!(fs::read(stored).unwrap(), png("surface"));
    assert_eq!(files(&campaign.path().join("assets/maps")).len(), 2);
}

#[test]
fn port_06_maps_and_pictures_share_one_file() {
    let campaign = Campaign::copy();
    let (mut session, map) = setup(&campaign);
    let same = file(&campaign, "Copy.png", png("surface"));
    let second = session
        .import_maps(std::slice::from_ref(&same))
        .unwrap()
        .maps;
    assert_eq!(second[0].image_id, map.image_id);
    assert_ne!(second[0].id, map.id);
    let elara = session.create_entity("Elara", "elara", "other").unwrap();
    session.add_portraits(&elara.entry.id, &[same]).unwrap();
    let portraits = session.list_portraits().unwrap();
    assert_eq!(portraits[0].id, map.image_id);
    assert_eq!(files(&campaign.path().join("assets/maps")).len(), 1);
    assert_eq!(files(&campaign.path().join("assets/portraits")).len(), 0);
}

#[test]
fn map_01_a_map_that_cant_be_recorded_leaves_no_file() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    session
        .db
        .execute_batch(
            "CREATE TEMP TRIGGER stop BEFORE INSERT ON maps BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
    let image = file(&campaign, "Surface.png", png("surface"));
    let made = session.import_maps(&[image]).unwrap();
    assert_eq!((made.maps.len(), made.refused.len()), (0, 1));
    assert!(files(&campaign.path().join("assets/maps")).is_empty());
}

#[test]
fn map_05_a_map_is_renamed_but_never_to_nothing() {
    let campaign = Campaign::copy();
    let (mut session, map) = setup(&campaign);
    session.rename_map(&map.id, "  The Deep ").unwrap();
    assert_eq!(session.list_maps().unwrap()[0].name, "The Deep");
    assert_eq!(
        session.rename_map(&map.id, " ").err().unwrap().code,
        ErrorCode::Validation
    );
    assert_eq!(
        session.rename_map("gone", "x").err().unwrap().code,
        ErrorCode::NotFound
    );
    assert_eq!(session.list_maps().unwrap()[0].name, "The Deep");
}

#[test]
fn map_01_removing_a_map_keeps_its_files() {
    let campaign = Campaign::copy();
    let (mut session, map, svg) = with_overlay(&campaign);
    let image = session.list_maps().unwrap()[0].image_id.clone();
    session.remove_map(&map).unwrap();
    assert!(session.list_maps().unwrap().is_empty());
    assert!(svg.exists() && session.image_file(&image).unwrap().is_some());
    assert_eq!(
        session.remove_map(&map).err().unwrap().code,
        ErrorCode::NotFound
    );
}

#[test]
fn map_02_an_svg_is_kept_byte_for_byte_and_the_replaced_one_stays() {
    let campaign = Campaign::copy();
    let (mut session, map, path) = with_overlay(&campaign);
    assert_eq!(fs::read_to_string(&path).unwrap(), SVG);
    assert_eq!(session.overlay(&map).unwrap().text, SVG);
    assert!(session.list_maps().unwrap()[0].overlay);
    let same = campaign.parent().join("regions.svg");
    assert_eq!(session.set_overlay(&map, &same).unwrap(), None);

    let new = file(&campaign, "new.svg", "<svg><path/></svg>");
    let kept = session.set_overlay(&map, &new).unwrap().unwrap();
    assert_eq!(session.overlay(&map).unwrap().text, "<svg><path/></svg>");
    let old = campaign.path().join("map").join(kept);
    assert_eq!(fs::read_to_string(old).unwrap(), SVG);
    assert_eq!(files(&campaign.path().join("map")).len(), 2);
}

#[test]
fn map_02_files_that_cant_be_read_safely_are_refused_and_change_nothing() {
    let campaign = Campaign::copy();
    let (mut session, map, path) = with_overlay(&campaign);
    let bad: [(&str, &[u8]); 19] = [
        ("empty", b""),
        ("text", b"hello"),
        ("picture", b"\x89PNG\r\n\x1a\n"),
        ("html", b"<html><body/></html>"),
        ("open", b"<svg><g></svg>"),
        ("crossed", b"<svg><g><a></g></a></svg>"),
        ("two roots", b"<svg/><svg/>"),
        ("text after", b"<svg/>hello"),
        ("no end", b"<svg><path"),
        ("no quote", b"<svg><path id='a/></svg>"),
        ("bare value", b"<svg><path id=a/></svg>"),
        ("no value", b"<svg><path id/></svg>"),
        ("twice", b"<svg><path id='a' id='b'/></svg>"),
        ("glued", b"<svg><path id='a'd='b'/></svg>"),
        ("tag in value", b"<svg><path id='<b>'/></svg>"),
        ("comment", b"<svg><!-- <path/></svg>"),
        ("cdata", b"<svg><![CDATA[ <path/></svg>"),
        (
            "entities",
            b"<!DOCTYPE svg [<!ENTITY a '<path/>'>]><svg>&a;</svg>",
        ),
        ("unknown", b"<svg><!WHAT></svg>"),
    ];
    for (name, bytes) in bad {
        let source = file(&campaign, "bad.svg", bytes);
        assert!(session.set_overlay(&map, &source).is_err(), "{name}");
        assert_eq!(fs::read_to_string(&path).unwrap(), SVG, "{name}");
    }
    assert_eq!(files(&campaign.path().join("map")).len(), 1);
    let gone = session.set_overlay(&map, &campaign.parent().join("gone.svg"));
    assert!(gone.err().unwrap().message.contains("isn't there any more"));
    let good = campaign.parent().join("regions.svg");
    assert_eq!(
        session.set_overlay("gone", &good).err().unwrap().code,
        ErrorCode::NotFound
    );
}

#[test]
fn map_02_a_missing_svg_or_one_outside_the_campaign_is_never_read() {
    let campaign = Campaign::copy();
    let (session, map, path) = with_overlay(&campaign);
    fs::remove_file(&path).unwrap();
    let missing = session.overlay(&map).err().unwrap();
    assert_eq!(missing.code, ErrorCode::NotFound);
    assert!(missing.message.contains("map folder"));
    for outside in ["../regions.svg", "entries/../../regions.svg"] {
        session
            .db
            .execute("UPDATE maps SET overlay_path = ?1", [outside])
            .unwrap();
        assert_eq!(
            session.overlay(&map).err().unwrap().code,
            ErrorCode::NotFound
        );
    }
}

#[test]
fn map_03_linking_a_region_changes_only_its_attribute() {
    let campaign = Campaign::copy();
    let (mut session, map, path) = with_overlay(&campaign);
    let now = || fs::read_to_string(&path).unwrap();

    link(&mut session, &map, RECT, Some("HARBOR "));
    let linked = SVG.replace("<rect ", "<rect data-entity=\"harbor\" ");
    assert_eq!(now(), linked);
    link(&mut session, &map, RECT, Some("o'hara & \"co\" <x>"));
    let escaped = "o&apos;hara &amp; &quot;co&quot; &lt;x&gt;";
    assert_eq!(
        now(),
        linked.replace("\"harbor\"", &format!("\"{escaped}\""))
    );
    link(&mut session, &map, RECT, None);
    assert_eq!(now(), SVG);
    link(&mut session, &map, RECT, None);
    assert_eq!(now(), SVG);

    link(&mut session, &map, CIRCLE, Some("harbor"));
    assert_eq!(now(), SVG.replace("Old &amp; Gone", "harbor"));
    link(&mut session, &map, CIRCLE, None);
    assert_eq!(now(), SVG.replace(" data-entity='Old &amp; Gone'", ""));
    link(&mut session, &map, PATH, Some("harbor"));
    assert!(
        now().contains("<path data-entity=\"harbor\" d=\"M0 0h1\"   data-note='a > b \"q\"'/>")
    );
    assert_eq!(files(&campaign.path().join("map")).len(), 1);
}

#[test]
fn map_03_a_link_refused_for_an_outside_change_reloads_the_map() {
    let campaign = Campaign::copy();
    let (mut session, map, path) = with_overlay(&campaign);
    let seen = version(&session, &map);
    fs::write(&path, SVG.replace("<rect ", "<rect  ")).unwrap();
    session.take_images_changed();
    assert!(session.link_region(&map, RECT, None, &seen).is_err());
    assert!(session.take_images_changed());
    link(&mut session, &map, RECT, Some("harbor"));
}

#[test]
fn map_03_a_link_that_cant_be_made_changes_nothing() {
    let campaign = Campaign::copy();
    let (mut session, map, path) = with_overlay(&campaign);
    let good = version(&session, &map);
    let mut refuse = |region: usize, key: Option<&str>, version: &str| {
        session
            .link_region(&map, region, key, version)
            .err()
            .unwrap()
            .code
    };
    assert_eq!(refuse(RECT, Some("nobody"), &good), ErrorCode::Validation);
    assert_eq!(refuse(RECT, Some(" "), &good), ErrorCode::Validation);
    assert_eq!(refuse(99, Some("harbor"), &good), ErrorCode::Validation);
    assert_eq!(refuse(RECT, Some("harbor"), "old"), ErrorCode::Validation);
    let held = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .unwrap();
    assert_eq!(refuse(RECT, Some("harbor"), &good), ErrorCode::Io);
    drop(held);
    assert_eq!(fs::read_to_string(&path).unwrap(), SVG);
    assert_eq!(files(&campaign.path().join("map")).len(), 1);

    let new = file(&campaign, "new.svg", "<svg/>");
    let held = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&path)
        .unwrap();
    let refused = session.set_overlay(&map, &new).err().unwrap();
    assert_eq!(refused.code, ErrorCode::Io);
    drop(held);
    assert_eq!(files(&campaign.path().join("map")).len(), 1);

    fs::write(&path, "<svg><rect></svg>").unwrap();
    let broken = version(&session, &map);
    assert!(session.link_region(&map, 1, None, &broken).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "<svg><rect></svg>");
}
