use std::fs;
use std::path::{Path, PathBuf};

use memlet_lib::ai::Places;
use memlet_lib::ai::audio::extract;
use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::speakers::{Listen, Listener, Voice, same_people};
use memlet_lib::error::ErrorCode;

fn voice(seconds: f64, print: [f32; 3]) -> Voice {
    Voice {
        seconds,
        print: print.into(),
    }
}

fn people(voices: &[Voice], people: usize) -> Vec<usize> {
    same_people(&voices.iter().collect::<Vec<_>>(), people)
}

#[test]
fn trn_10_the_same_voice_in_different_parts_is_one_person() {
    let voices = [
        voice(60.0, [1.0, 0.1, 0.0]),
        voice(50.0, [0.0, 1.0, 0.1]),
        voice(40.0, [2.0, 0.0, 0.1]),
        voice(30.0, [0.1, 3.0, 0.0]),
        voice(2.0, [0.2, 0.9, 0.0]),
    ];
    let found = people(&voices, 2);
    assert_eq!(found[0], found[2]);
    assert_eq!(found[1], found[3]);
    assert_eq!(found[1], found[4]);
    assert_ne!(found[0], found[1]);
}

#[test]
fn trn_10_a_short_noise_does_not_take_the_place_of_a_player() {
    let voices = [
        voice(300.0, [1.0, 0.0, 0.0]),
        voice(300.0, [0.6, 0.8, 0.0]),
        voice(9.0, [0.0, 0.0, 1.0]),
    ];
    let found = people(&voices, 2);
    assert_ne!(found[0], found[1]);
}

#[test]
fn trn_10_a_quiet_player_is_kept_apart_from_a_game_master_who_speaks_for_an_hour() {
    let voices = [
        voice(1800.0, [1.0, 0.2, 0.0]),
        voice(1800.0, [1.0, -0.3, 0.0]),
        voice(50.0, [0.5, 0.0, 0.86]),
    ];
    let found = people(&voices, 2);
    assert_eq!(found[0], found[1]);
    assert_ne!(found[0], found[2]);
}

#[test]
fn trn_10_fewer_voices_than_entered_stay_apart() {
    let voices = [voice(3.0, [1.0, 0.0, 0.0]), voice(2.0, [0.9, 0.4, 0.0])];
    let found = people(&voices, 4);
    assert_ne!(found[0], found[1]);
    assert!(people(&[], 3).is_empty());
}

fn places(program: &str) -> Places {
    let storage = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.memlet.app/ai");
    Places {
        root: storage,
        engine: PathBuf::new(),
        program: program.into(),
    }
}

#[test]
fn trn_10_a_voice_program_that_cannot_start_says_so() {
    let temp = std::env::temp_dir().join(format!("memlet-speakers-{}", std::process::id()));
    fs::create_dir_all(&temp).unwrap();
    let none = Places::in_folder(&temp);
    let none = Places {
        program: env!("CARGO_BIN_EXE_memlet").into(),
        ..none
    };
    let mut listener = Listener::start(&none, &temp, &Stop::default()).unwrap();
    let failed = listener.listen(&temp.join("window.wav")).unwrap_err();
    assert_eq!(failed.code, ErrorCode::Helper);
    assert!(failed.detail.is_some());
    drop(listener);
    fs::remove_dir_all(temp).unwrap();
}

#[test]
#[ignore = "needs the downloaded models"]
fn trn_10_the_real_models_tell_two_voices_apart() {
    let temp = std::env::temp_dir().join(format!("memlet-voices-{}", std::process::id()));
    fs::create_dir_all(&temp).unwrap();
    let talk = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/recordings/talk.mkv");
    let (whole, window) = (temp.join("others.wav"), temp.join("window.wav"));
    let made = extract(
        &talk,
        &[(1, whole.as_path())],
        &Stop::default(),
        &mut |_, _| (),
    )
    .unwrap();
    made[0].window(0.0, made[0].seconds(), &window).unwrap();
    let places = places(env!("CARGO_BIN_EXE_memlet"));
    let mut listener = Listener::start(&places, &temp, &Stop::default()).unwrap();
    let heard = listener.listen(&window).unwrap();
    drop(listener);
    fs::remove_dir_all(temp).unwrap();
    eprintln!("{:?}", heard.turns);
    let found = same_people(&heard.voices.iter().collect::<Vec<_>>(), 2);
    let who = |at: f64| {
        let turn = heard.turns.iter().find(|t| t.start <= at && t.end >= at);
        found[turn.unwrap().voice]
    };
    assert_eq!(who(2.0), who(22.0));
    assert_ne!(who(2.0), who(9.0));
}
