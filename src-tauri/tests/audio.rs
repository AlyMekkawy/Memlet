use std::fs;
use std::path::{Path, PathBuf};

use memlet_lib::ai::audio::{self, Part, Wav, extract, mix, preview};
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

fn sound(wav: &[u8]) -> Vec<i16> {
    assert_eq!(&wav[..4], b"RIFF");
    let pairs = wav[44..].as_chunks().0.iter();
    pairs.map(|pair| i16::from_le_bytes(*pair)).collect()
}

fn both(from: f64, to: f64) -> [Part; 2] {
    [(0, 1.0, vec![(from, to)]), (1, 1.0, vec![(from, to)])]
}

#[test]
fn trn_23_pieces_of_a_recording_fit_together_and_stay_in_step() {
    for name in ["tones.mkv", "tones.mp4", "tones-opus.mkv"] {
        let piece = |from, to| sound(&mix(&fixture(name), &both(from, to), from, to).unwrap());
        let whole = piece(0.0, 5.0);
        assert_eq!(whole.len(), 5 * 16_000, "{name}");
        near(loud(&whole[..40_000]), 1.0, 2.0);
        near(loud(&whole[40_000..]), 0.5, 1.5);
        let mut joined = Vec::new();
        for (from, to) in [(0.0, 1.3), (1.3, 1.7), (1.7, 3.4), (3.4, 5.0)] {
            joined.extend(piece(from, to));
        }
        assert_eq!(joined.len(), whole.len(), "{name}");
        let apart = |(a, b): (&i16, &i16)| (i32::from(*a) - i32::from(*b)).abs();
        let most = whole.iter().zip(&joined).map(apart).max().unwrap();
        let peak = whole.iter().map(|s| s.unsigned_abs()).max().unwrap();
        assert!(most * 20 < i32::from(peak), "{name} {most} of {peak}");
    }
}

#[test]
fn trn_23_only_the_asked_times_of_each_track_are_heard() {
    let parts: [Part; 2] = [
        (0, 1.0, vec![(1.5, 1.8)]),
        (1, 2.0, vec![(3.0, 3.2), (3.6, 9.0)]),
    ];
    let made = sound(&mix(&fixture("tones.mkv"), &parts, 1.0, 4.5).unwrap());
    let level = |from: f64, to: f64| {
        let at = |s: f64| ((s - 1.0) * 16_000.0) as usize;
        made[at(from)..at(to)]
            .iter()
            .map(|s| s.unsigned_abs())
            .max()
    };
    assert_eq!(level(1.0, 1.45), Some(0));
    assert!(level(1.5, 1.8) > Some(600));
    assert_eq!(level(1.85, 2.9), Some(0));
    assert_eq!(level(3.25, 3.55), Some(0));
    let louder = f32::from(level(3.65, 3.95).unwrap());
    let plain = sound(&mix(&fixture("tones.mkv"), &both(3.0, 4.0), 3.0, 4.0).unwrap());
    let plain = plain[4_000..12_000].iter().map(|s| s.unsigned_abs()).max();
    let times = louder / f32::from(plain.unwrap());
    assert!((times - 2.0).abs() < 0.1, "{times}");
}

#[test]
fn trn_23_a_piece_stops_where_the_recording_ends() {
    let made = sound(&mix(&fixture("tones.mkv"), &both(4.0, 9.0), 4.0, 9.0).unwrap());
    assert!((made.len() as f64 / 16_000.0 - 1.0).abs() < 0.1);
    let after = mix(&fixture("tones.mkv"), &both(60.0, 65.0), 60.0, 65.0).unwrap();
    assert_eq!(sound(&after).len(), 0);
    assert!(
        mix(
            &fixture("tones.mkv"),
            &[(7, 1.0, vec![(0.0, 1.0)])],
            0.0,
            1.0
        )
        .is_err()
    );
}
