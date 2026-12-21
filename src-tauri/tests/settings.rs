mod common;

use std::path::{Path, PathBuf};

use common::Campaign;
use memlet_lib::settings::Settings;

#[test]
fn camp_10_keeps_the_twelve_most_recent_newest_first() {
    let mut settings = Settings::default();
    for i in 0..13 {
        settings.add_recent(&PathBuf::from(format!("C:/c{i}")), &format!("Campaign {i}"));
    }
    settings.add_recent(&PathBuf::from("C:/c5"), "Campaign 5");

    let paths: Vec<_> = settings.recent.iter().map(|r| r.path.clone()).collect();
    assert_eq!(paths.len(), 12);
    assert_eq!(paths[0], PathBuf::from("C:/c5"));
    assert_eq!(paths[1], PathBuf::from("C:/c12"));
    assert!(!paths.contains(&PathBuf::from("C:/c0")));
    assert_eq!(
        paths
            .iter()
            .filter(|p| p.as_path() == Path::new("C:/c5"))
            .count(),
        1
    );
}

#[test]
fn camp_10_marks_campaigns_that_are_gone() {
    let campaign = Campaign::copy();
    let mut settings = Settings::default();
    settings.add_recent(&campaign.parent().join("Deleted"), "Deleted");
    settings.add_recent(&campaign.path(), "Dragonflight");

    let recent = settings.recent_campaigns();
    assert_eq!(
        recent
            .iter()
            .map(|r| (r.name.as_str(), r.missing))
            .collect::<Vec<_>>(),
        [("Dragonflight", false), ("Deleted", true)]
    );
}

#[test]
fn camp_10_camp_14_survive_a_restart() {
    let campaign = Campaign::copy();
    let file = campaign.parent().join("app-data").join("settings.json");
    assert_eq!(Settings::load(&file).unwrap(), Settings::default());

    let mut settings = Settings::default();
    settings.add_recent(&campaign.path(), "Dragonflight");
    settings.default_folder = Some(campaign.parent());
    settings.save(&file).unwrap();

    assert_eq!(Settings::load(&file).unwrap(), settings);
}

#[test]
fn camp_10_a_damaged_settings_file_is_set_aside_not_overwritten() {
    let campaign = Campaign::copy();
    let dir = campaign.parent().join("app-data");
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("settings.json");
    std::fs::write(&file, b"{\"recent\": [trunc").unwrap();

    assert_eq!(Settings::load(&file).unwrap(), Settings::default());
    assert!(!file.exists());
    assert_eq!(
        std::fs::read(dir.join("settings.json.damaged")).unwrap(),
        b"{\"recent\": [trunc"
    );
}
