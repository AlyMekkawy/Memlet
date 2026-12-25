use std::fs;
use std::path::{Path, PathBuf};

use memlet_lib::ai::audio::{self, Wav, extract, preview};
use memlet_lib::ai::helper::Stop;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/recordings")
        .join(name)
}

struct Temp(PathBuf);

impl Temp {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("memlet-audio-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn loud(samples: &[i16]) -> Option<(f64, f64)> {
    let first = samples.iter().position(|s| s.abs() > 600)?;
    let last = samples.iter().rposition(|s| s.abs() > 600)?;
    Some((first as f64 / 16_000.0, last as f64 / 16_000.0))
}

fn near(found: Option<(f64, f64)>, from: f64, to: f64) {
    let (a, b) = found.unwrap();
    assert!(
        (a - from).abs() < 0.06 && (b - to).abs() < 0.06,
        "{a} to {b}"
    );
}

#[test]
fn trn_01_trn_17_both_tracks_become_16_khz_files_that_stay_in_step() {
    for name in ["tones.mkv", "tones.mp4", "tones-opus.mkv"] {
        let temp = Temp::new(name);
        let before = fs::read(fixture(name)).unwrap();
        let (a, b) = (temp.0.join("a.wav"), temp.0.join("b.wav"));
        let mut told = 0.0;
        let made = extract(
            &fixture(name),
            &[(0, a.as_path()), (1, b.as_path())],
            &Stop::default(),
            &mut |done, _| told = done,
        )
        .unwrap();
        assert!(told > 4.0, "{name}");
        for wav in &made {
            assert!(
                (wav.seconds() - 5.0).abs() < 0.1,
                "{name} {}",
                wav.seconds()
            );
        }
        near(loud(&made[0].read(0.0, 5.0).unwrap()), 1.0, 2.0);
        near(loud(&made[1].read(0.0, 5.0).unwrap()), 3.0, 4.0);
        near(loud(&made[0].read(0.5, 1.5).unwrap()), 0.5, 1.0);
        assert_eq!(fs::read(fixture(name)).unwrap(), before);
    }
}

#[test]
fn trn_03_every_kind_of_recording_can_be_read() {
    for name in ["tone.mp3", "tone.ogg", "one.m4a"] {
        let temp = Temp::new(name);
        let a = temp.0.join("a.wav");
        let made = extract(
            &fixture(name),
            &[(0, a.as_path())],
            &Stop::default(),
            &mut |_, _| (),
        )
        .unwrap();
        assert!(made[0].seconds() > 0.05, "{name}");
        if name != "one.m4a" {
            near(loud(&made[0].read(0.0, 5.0).unwrap()), 1.0, 2.0);
        }
    }
}

#[test]
fn trn_06_a_recording_that_was_cut_off_is_read_up_to_the_cut() {
    let temp = Temp::new("cut");
    let a = temp.0.join("a.wav");
    let made = extract(
        &fixture("cut.mkv"),
        &[(0, a.as_path())],
        &Stop::default(),
        &mut |_, _| (),
    )
    .unwrap();
    let seconds = made[0].seconds();
    assert!(seconds > 0.5 && seconds < 4.9, "{seconds}");
}

#[test]
fn trn_07_reading_stops_when_the_job_is_stopped() {
    let temp = Temp::new("stop");
    let a = temp.0.join("a.wav");
    let stop = Stop::default();
    stop.now();
    let tracks = [(0, a.as_path())];
    assert!(extract(&fixture("tones.mkv"), &tracks, &stop, &mut |_, _| ()).is_err());
}

#[test]
fn trn_17_quiet_speech_is_made_louder_but_its_level_is_measured_before_that() {
    let temp = Temp::new("level");
    let b = temp.0.join("b.wav");
    let made = extract(
        &fixture("tones.mkv"),
        &[(1, b.as_path())],
        &Stop::default(),
        &mut |_, _| (),
    )
    .unwrap();
    let wav: &Wav = &made[0];
    let level = wav.level(3.1, 3.9).unwrap();
    assert!((level - -29.0).abs() < 1.5, "{level}");
    assert!(wav.level(0.5, 1.5).unwrap() < -80.0);
    assert!(wav.gain() > 1.0 && wav.gain() <= audio::MOST_GAIN);
    let window = temp.0.join("window.wav");
    wav.window(2.0, 5.0, &window).unwrap();
    let loudest = Wav::open(&window).unwrap().read(0.0, 3.0).unwrap();
    let peak = loudest.iter().map(|s| s.unsigned_abs()).max().unwrap();
    assert!(f32::from(peak) > 1638.0 * wav.gain() * 0.8, "{peak}");
}

#[test]
fn trn_17_a_preview_is_a_short_piece_around_the_loudest_part_of_one_track() {
    let wav = preview(&fixture("tones.mkv"), 1).unwrap();
    assert_eq!(&wav[..4], b"RIFF");
    let samples: Vec<i16> = wav[44..]
        .as_chunks()
        .0
        .iter()
        .map(|pair| i16::from_le_bytes(*pair))
        .collect();
    assert!(loud(&samples).is_some());
    assert!(samples.len() <= 21 * 16_000);
    assert!(preview(&fixture("tones.mkv"), 5).is_err());
}
