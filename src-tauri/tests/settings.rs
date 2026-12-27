mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::Campaign;
use memlet_lib::ai::notes::PRESETS;
use memlet_lib::commands::campaign::SettingsPatch;
use memlet_lib::settings::{NormalPlace, Settings, WindowPlace};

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

    let file = campaign.parent().join("settings.json");
    settings.save(&file).unwrap();
    let recent = Settings::recents(&file).unwrap();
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

    let told = Settings::load(&file).unwrap_err().message;
    assert!(told.contains("settings.json.damaged"), "{told}");
    assert!(!file.exists());
    let kept = dir.join("settings.json.damaged");
    assert_eq!(std::fs::read(&kept).unwrap(), b"{\"recent\": [trunc");

    assert_eq!(Settings::load(&file).unwrap(), Settings::default());
    assert_eq!(Settings::recents(&file).unwrap_err().message, told);

    Settings::default().save(&file).unwrap();
    assert_eq!(Settings::recents(&file).unwrap(), []);
    assert!(kept.exists());
}

#[test]
fn camp_10_a_settings_file_in_use_is_reported_and_left_alone() {
    use std::os::windows::fs::OpenOptionsExt;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    std::fs::write(&file, r#"{"zoom": 125}"#).unwrap();
    let held = std::fs::File::options()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();

    let told = Settings::load(&file).unwrap_err().message;
    assert!(
        told.starts_with("The file settings.json is open in another program"),
        "{told}"
    );
    drop(held);
    assert_eq!(Settings::load(&file).unwrap().zoom, 125);
}

#[test]
fn entry_14_sess_08_edit_06_choices_survive_a_restart_and_old_files_still_load() {
    use memlet_lib::commands::campaign::SettingsPatch;
    use memlet_lib::settings::EditorAppearance;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    std::fs::write(&file, r#"{"recent": [], "defaultFolder": "C:/Games"}"#).unwrap();
    let mut settings = Settings::load(&file).unwrap();
    assert!(settings.reflections);
    assert!(settings.collapsed_groups.is_empty());
    assert_eq!(settings.editor, EditorAppearance::default());

    let editor = EditorAppearance {
        text: Some("#112233".into()),
        font: Some("georgia".into()),
        size: Some(20),
        ..Default::default()
    };
    settings
        .apply(SettingsPatch {
            reflections: Some(false),
            collapsed_groups: Some(vec!["note".into()]),
            editor: Some(editor.clone()),
            ..Default::default()
        })
        .unwrap();
    settings.save(&file).unwrap();

    let again = Settings::load(&file).unwrap();
    assert_eq!(again.default_folder, Some(PathBuf::from("C:/Games")));
    assert!(!again.reflections);
    assert_eq!(again.collapsed_groups, ["note"]);
    assert_eq!(again.editor, editor);
}

#[test]
fn edit_06_refuses_a_bad_colour_font_or_size() {
    use memlet_lib::commands::campaign::SettingsPatch;
    use memlet_lib::settings::EditorAppearance;
    let none = EditorAppearance::default;
    for editor in [
        EditorAppearance {
            text: Some("red; }".into()),
            ..none()
        },
        EditorAppearance {
            font: Some("papyrus".into()),
            ..none()
        },
        EditorAppearance {
            size: Some(11),
            ..none()
        },
        EditorAppearance {
            size: Some(29),
            ..none()
        },
    ] {
        let mut settings = Settings::default();
        let patch = SettingsPatch {
            editor: Some(editor),
            ..Default::default()
        };
        assert!(settings.apply(patch).is_err());
        assert_eq!(settings, Settings::default());
    }
}

const PLACE: WindowPlace = WindowPlace {
    x: 100,
    y: 50,
    width: 1000,
    height: 700,
    maximized: false,
};

#[test]
fn set_04_the_window_place_survives_a_restart() {
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    let mut settings = Settings::default();
    assert_eq!(settings.window, None);
    settings.window = Some(PLACE);
    settings.save(&file).unwrap();
    assert_eq!(Settings::load(&file).unwrap().window, Some(PLACE));
}

#[test]
fn set_04_a_place_is_only_used_while_its_title_bar_is_on_a_screen() {
    let one = [(0, 0, 1920, 1080)];
    let two = [(0, 0, 1920, 1080), (-1920, 0, 1920, 1080)];
    let at = |x, y| WindowPlace { x, y, ..PLACE };
    assert!(PLACE.is_on(&one));
    assert!(at(-8, 0).is_on(&one));
    assert!(at(-1800, 100).is_on(&two));
    for lost in [at(-1800, 100), at(1900, 10), at(100, 1075), at(100, -500)] {
        assert!(!lost.is_on(&one), "{lost:?}");
    }
    assert!(!WindowPlace { width: 10, ..PLACE }.is_on(&one));
    assert!(!PLACE.is_on(&[]));
}

#[test]
fn nav_03_changed_and_cleared_shortcuts_survive_a_restart_and_nonsense_is_refused() {
    use memlet_lib::commands::campaign::SettingsPatch;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    let patch = |page: &str, keys: Option<&str>| SettingsPatch {
        shortcuts: Some([(page.to_string(), keys.map(String::from))].into()),
        ..Default::default()
    };
    let mut settings = Settings::default();
    for keys in [
        None,
        Some("Ctrl+,"),
        Some("Alt+Shift+Q"),
        Some("F12"),
        Some("Shift+F1"),
    ] {
        settings.apply(patch("Journal", keys)).unwrap();
        settings.save(&file).unwrap();
        assert_eq!(Settings::load(&file).unwrap(), settings);
    }
    for (page, keys) in [
        ("Nowhere", "Ctrl+J"),
        ("Journal", "J"),
        ("Journal", "F13"),
        ("Journal", "Ctrl+Alt+J"),
        ("Journal", "Ctrl+Enter"),
        ("Journal", ""),
    ] {
        assert!(
            settings.apply(patch(page, Some(keys))).is_err(),
            "{page} {keys}"
        );
    }
    assert_eq!(settings.shortcuts["Journal"].as_deref(), Some("Shift+F1"));
}

const FULL: WindowPlace = WindowPlace {
    x: 1912,
    y: -8,
    width: 1920,
    height: 1040,
    maximized: true,
};
const LEFT: (i32, i32, u32, u32) = (0, 0, 1920, 1080);
const RIGHT: (i32, i32, u32, u32) = (1920, 0, 1920, 1080);

#[test]
fn set_04_a_maximised_window_comes_back_on_its_own_screen_with_its_old_size() {
    let mut normal = NormalPlace::default();
    let beside = WindowPlace { x: 2000, ..PLACE };
    normal.saw(PLACE);
    normal.saw(beside);
    normal.saw(WindowPlace {
        maximized: false,
        ..FULL
    });
    normal.saw(FULL);
    let max = |place| WindowPlace {
        maximized: true,
        ..place
    };
    assert_eq!(normal.to_keep(FULL, Some(RIGHT)), max(beside));
    assert_eq!(normal.to_keep(FULL, None), max(beside));
    assert_eq!(normal.to_keep(PLACE, Some(LEFT)), PLACE);

    let mut elsewhere = NormalPlace::default();
    elsewhere.saw(PLACE);
    let kept = elsewhere.to_keep(FULL, Some(RIGHT));
    assert_eq!(
        kept,
        max(WindowPlace {
            x: 2380,
            y: 190,
            ..PLACE
        })
    );
    let small = elsewhere.to_keep(FULL, Some((1920, 0, 800, 600)));
    assert_eq!(
        (small.width, small.height, small.x, small.y),
        (800, 600, 1920, 0)
    );
}

#[test]
fn set_04_a_window_restored_from_maximised_is_remembered_as_it_is_now() {
    let mut normal = NormalPlace::default();
    normal.saw(PLACE);
    normal.saw(FULL);
    let back = WindowPlace { x: 300, ..PLACE };
    normal.saw(WindowPlace {
        maximized: true,
        ..back
    });
    normal.saw(back);
    normal.saw(FULL);
    assert_eq!(normal.to_keep(FULL, None).x, 300);
}

#[test]
fn set_04_the_interface_size_survives_a_restart_and_other_sizes_are_refused() {
    use memlet_lib::commands::campaign::SettingsPatch;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    let patch = |zoom| SettingsPatch {
        zoom: Some(zoom),
        ..Default::default()
    };
    fs::write(&file, "{}").unwrap();
    let mut settings = Settings::load(&file).unwrap();
    assert_eq!(settings.zoom, 100);
    for zoom in [90, 110, 125, 150] {
        settings.apply(patch(zoom)).unwrap();
        settings.save(&file).unwrap();
        assert_eq!(Settings::load(&file).unwrap().zoom, zoom);
    }
    for zoom in [0, 89, 151, 1000] {
        assert!(settings.apply(patch(zoom)).is_err(), "{zoom}");
    }
    assert_eq!(settings.zoom, 150);
}

#[test]
fn set_01_the_theme_survives_a_restart_and_an_unknown_one_becomes_the_book() {
    use memlet_lib::commands::campaign::SettingsPatch;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    let patch = |theme: &str| SettingsPatch {
        theme: Some(theme.into()),
        ..Default::default()
    };
    for old in [
        "{}",
        r#"{"theme": "ember-vault"}"#,
        r#"{"theme": 7}"#,
        r#"{"theme": null}"#,
    ] {
        fs::write(&file, old).unwrap();
        assert_eq!(Settings::load(&file).unwrap().theme, "book", "{old}");
    }
    let mut settings = Settings::default();
    for theme in ["inkblot", "stub", "threads", "book"] {
        settings.apply(patch(theme)).unwrap();
        settings.save(&file).unwrap();
        assert_eq!(Settings::load(&file).unwrap().theme, theme);
    }
    assert!(settings.apply(patch("ember-vault")).is_err());
    assert_eq!(settings.theme, "book");
}

#[test]
fn trn_09_ai_is_off_until_turned_on_and_the_choice_survives_a_restart() {
    use memlet_lib::commands::campaign::SettingsPatch;
    let campaign = Campaign::copy();
    let file = campaign.parent().join("settings.json");
    fs::write(&file, r#"{"zoom": 125}"#).unwrap();
    let mut settings = Settings::load(&file).unwrap();
    assert!(!settings.ai);
    assert!(!Settings::default().ai);
    for ai in [true, false] {
        settings
            .apply(SettingsPatch {
                ai: Some(ai),
                ..Default::default()
            })
            .unwrap();
        settings.apply(SettingsPatch::default()).unwrap();
        settings.save(&file).unwrap();
        assert_eq!(Settings::load(&file).unwrap().ai, ai);
    }
}

#[test]
fn set_04_every_window_may_change_its_size() {
    for file in [
        include_str!("../capabilities/default.json"),
        include_str!("../capabilities/popout.json"),
    ] {
        assert!(file.contains("\"core:webview:allow-set-webview-zoom\""));
    }
}

#[test]
fn trn_27_the_model_for_the_notes_is_kept_and_starts_as_automatic() {
    let mut settings = Settings::default();
    assert_eq!(settings.model, "");
    let choose = |model: String| SettingsPatch {
        model: Some(model),
        ..Default::default()
    };
    settings.apply(choose("qwen2.5:7b".into())).unwrap();
    assert_eq!(settings.model, "qwen2.5:7b");
    assert!(settings.apply(choose("x".repeat(201))).is_err());
    assert_eq!(settings.model, "qwen2.5:7b");
    settings.apply(choose(String::new())).unwrap();
    assert_eq!(settings.model, "");
}

#[test]
fn trn_18_trn_19_only_known_engines_and_backends_can_be_chosen() {
    let mut settings = Settings::default();
    assert_eq!(
        (settings.engine.as_str(), settings.backend.as_str()),
        ("builtin", "auto")
    );
    let choose = |engine: &str, backend: &str| SettingsPatch {
        engine: Some(engine.into()),
        backend: Some(backend.into()),
        ..Default::default()
    };
    assert!(settings.apply(choose("names", "metal")).is_err());
    assert!(settings.apply(choose("other", "cpu")).is_err());
    assert_eq!(settings, Settings::default());
    settings.apply(choose("names", "cpu")).unwrap();
    assert_eq!(
        (settings.engine.as_str(), settings.backend.as_str()),
        ("names", "cpu")
    );
}

#[test]
fn trn_08_edited_instructions_are_kept_until_the_default_is_restored() {
    let mut settings = Settings::default();
    assert!(!settings.advanced && settings.instructions.is_empty());
    assert!(settings.timeline);
    let off = SettingsPatch {
        timeline: Some(false),
        ..Default::default()
    };
    settings.apply(off).unwrap();
    assert!(!settings.timeline);
    let own = |preset: &str, text: &str| SettingsPatch {
        instructions: Some([(preset.to_string(), text.to_string())].into()),
        ..Default::default()
    };
    settings.apply(own("recap", "Only the fights.")).unwrap();
    settings.apply(own("short", "One line.")).unwrap();
    assert_eq!(settings.instructions.len(), 2);
    settings.apply(own("recap", PRESETS[0].2)).unwrap();
    settings.apply(own("short", "")).unwrap();
    assert!(settings.instructions.is_empty());
    assert!(settings.apply(own("poem", "Rhyme.")).is_err());
    assert!(settings.apply(own("recap", &"a".repeat(4001))).is_err());
}

#[test]
fn trn_13_names_typed_for_speakers_are_remembered_newest_first() {
    let mut settings = Settings::default();
    let people = |names: &[&str]| SettingsPatch {
        people: Some(names.iter().map(|name| name.to_string()).collect()),
        ..Default::default()
    };
    settings.apply(people(&["Dana", "Ilse"])).unwrap();
    settings.apply(people(&["Noor", "Dana"])).unwrap();
    assert_eq!(settings.people, ["Noor", "Dana", "Ilse"]);
    let many: Vec<String> = (0..60).map(|n| n.to_string()).collect();
    settings
        .apply(people(&many.iter().map(String::as_str).collect::<Vec<_>>()))
        .unwrap();
    assert_eq!(settings.people.len(), 40);
    assert_eq!(settings.people[0], "0");
    assert!(settings.apply(people(&["a".repeat(201).as_str()])).is_err());
}
