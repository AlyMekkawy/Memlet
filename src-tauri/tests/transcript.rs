mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::Campaign;
use memlet_lib::ai::audio::{Wav, extract};
use memlet_lib::ai::engine::{Engine, Line, Word};
use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::speakers::{Listen, Turn, Voice, Voices};
use memlet_lib::ai::transcript::{
    Heard, Journal, Part, Plan, Seen, Side, cut, hints, plain, plan_of, script, spans, write,
};
use memlet_lib::campaign::open;
use memlet_lib::campaign::timing::Span;
use memlet_lib::error::{AppError, ErrorCode};

struct Temp(PathBuf);

impl Temp {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("memlet-script-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn plan(speakers: usize) -> Plan {
    Plan {
        id: "2026-12-25T21-30-00.000Z".into(),
        campaign: "C:/Campaign".into(),
        campaign_id: "c".into(),
        entry: "e".into(),
        title: "Session 4".into(),
        recording: "D:/Session 4.mkv".into(),
        seen: Seen {
            size: 5,
            modified: 6,
        },
        mic: Some(0),
        others: 1,
        speakers,
        cutoff: -55.0,
        names: vec!["Orisis".into()],
        preset: "recap".into(),
        script: None,
    }
}

fn wav(path: &Path, seconds: usize, sound: impl Fn(usize) -> i16) -> Wav {
    let count = seconds * 16_000;
    let mut bytes = vec![0; 44];
    bytes.extend((0..count).flat_map(|n| sound(n).to_le_bytes()));
    fs::write(path, bytes).unwrap();
    Wav::open(path).unwrap()
}

fn line(start: f64, words: &[(&str, f64)]) -> Line {
    let mut from = start;
    let words: Vec<Word> = words
        .iter()
        .map(|(text, long)| {
            let word = Word {
                text: (*text).into(),
                start: from,
                end: from + long,
            };
            from += long;
            word
        })
        .collect();
    Line {
        start,
        end: from,
        text: words
            .iter()
            .map(|w| w.text.as_str())
            .collect::<Vec<_>>()
            .join(" "),
        words,
    }
}

fn turn(start: f64, end: f64, voice: usize) -> Turn {
    Turn { start, end, voice }
}

fn voice(print: [f32; 2]) -> Voice {
    Voice {
        seconds: 20.0,
        print: print.into(),
    }
}

fn others(from: f64, lines: Vec<Line>, turns: Vec<Turn>, voices: Vec<Voice>) -> Part {
    Part {
        side: Side::Others,
        from,
        to: from + 100.0,
        lines,
        voices: Some(Voices { turns, voices }),
    }
}

#[test]
fn trn_10_a_line_is_split_where_the_speaker_changes_and_voices_keep_their_number() {
    let first = others(
        0.0,
        vec![line(
            1.0,
            &[
                ("Open", 1.0),
                ("it.", 1.0),
                ("No,", 1.0),
                ("wait", 1.0),
                ("please.", 1.0),
            ],
        )],
        vec![turn(0.5, 3.0, 1), turn(3.0, 6.5, 0)],
        vec![voice([0.0, 1.0]), voice([1.0, 0.0])],
    );
    let second = others(
        100.0,
        vec![line(3700.0, &[("Too", 0.5), ("late.", 0.5)])],
        vec![turn(3699.0, 3702.0, 0)],
        vec![voice([0.99, 0.05])],
    );
    let mic = Part {
        side: Side::Mic,
        from: 0.0,
        to: 100.0,
        lines: vec![line(10.0, &[("I", 0.2), ("listen.", 0.5)])],
        voices: None,
    };
    assert_eq!(
        script(&plan(2), &[mic, first, second]),
        "[0:00:01] **Speaker 1:** Open it.\n\n\
         [0:00:03] **Speaker 2:** No, wait please.\n\n\
         [0:00:10] **Me:** I listen.\n\n\
         [1:01:40] **Speaker 1:** Too late.\n"
    );
}

#[test]
fn trn_22_every_line_keeps_its_exact_times_and_whether_it_is_the_microphone() {
    let part = others(
        0.0,
        vec![
            line(1.0, &[("We", 0.4), ("go.", 0.3)]),
            line(2.5, &[("Now.", 0.5)]),
        ],
        vec![turn(1.0, 3.0, 0)],
        vec![voice([1.0, 0.0])],
    );
    let mic = Part {
        side: Side::Mic,
        from: 0.0,
        to: 100.0,
        lines: vec![line(1.25, &[("Wait.", 0.5)])],
        voices: None,
    };
    let span = |start, end, mic| Span { start, end, mic };
    let found = spans(&plan(1), &[part.clone(), mic]);
    assert_eq!(
        found,
        [
            span(1.0, 1.7, false),
            span(1.25, 1.75, true),
            span(2.5, 3.0, false)
        ]
    );
    assert_eq!(spans(&plan(1), &[part]), [span(1.0, 3.0, false)]);
}

#[test]
fn trn_10_one_stray_word_does_not_break_a_line_and_near_lines_are_joined() {
    let part = others(
        0.0,
        vec![
            line(
                1.0,
                &[
                    ("We", 0.4),
                    ("go", 0.3),
                    ("north", 0.4),
                    ("now", 0.5),
                    ("then.", 0.5),
                ],
            ),
            line(4.0, &[("Together.", 0.5)]),
            line(9.0, &[("Later.", 0.5)]),
        ],
        vec![turn(1.0, 1.4, 0), turn(1.4, 1.7, 1), turn(1.7, 9.5, 0)],
        vec![voice([1.0, 0.0]), voice([0.0, 1.0])],
    );
    assert_eq!(
        script(&plan(2), &[part]),
        "[0:00:01] **Speaker 1:** We go north now then. Together.\n\n\
         [0:00:09] **Speaker 1:** Later.\n"
    );
}

#[test]
fn trn_10_without_voice_models_everyone_else_is_one_speaker() {
    let mut part = others(
        0.0,
        vec![line(1.0, &[("Hello.", 1.0)])],
        Vec::new(),
        Vec::new(),
    );
    part.voices = None;
    assert_eq!(
        script(&plan(1), &[part]),
        "[0:00:01] **Speaker 1:** Hello.\n"
    );
}

#[test]
fn trn_14_long_recordings_are_cut_where_it_is_quiet() {
    let temp = Temp::new("cut");
    let quiet = |n: usize| (570 * 16_000..571 * 16_000).contains(&n);
    let long = wav(
        &temp.0.join("a.wav"),
        700,
        |n| if quiet(n) { 0 } else { 900 },
    );
    let at = cut(&long, 0.0).unwrap();
    assert!(at > 570.0 && at < 571.0, "{at}");
    assert_eq!(cut(&long, at).unwrap(), 700.0);
}

struct Pretend {
    left: usize,
    calls: usize,
}

impl Engine for Pretend {
    fn hear(&mut self, window: &Path, hints: &str) -> Result<Vec<Line>, AppError> {
        assert_eq!(hints, "Orisis");
        if self.left == 0 {
            return Err(AppError::new(ErrorCode::Helper, "gone"));
        }
        self.left -= 1;
        self.calls += 1;
        let long = Wav::open(window)?.seconds();
        let side = window.file_name().unwrap().to_string_lossy().len();
        let mut at = 5.0;
        let mut lines = Vec::new();
        while at + 1.0 < long {
            let word = format!("{side}-{at:.0}-{long:.0}");
            lines.push(line(at, &[(&word, 1.0)]));
            at += 150.0;
        }
        Ok(lines)
    }

    fn using(&self) -> &'static str {
        "pretend"
    }
}

struct Ears;

impl Listen for Ears {
    fn listen(&mut self, _: &Path) -> Result<Voices, AppError> {
        Ok(Voices {
            turns: vec![turn(0.0, 300.0, 0), turn(300.0, 600.0, 1)],
            voices: vec![voice([1.0, 0.0]), voice([0.0, 1.0])],
        })
    }
}

#[test]
fn trn_14_a_job_that_stops_anywhere_continues_without_losing_or_repeating_a_line() {
    let temp = Temp::new("resume");
    let sound = |n: usize| if n % 1_000_000 < 9000 { 0 } else { 3000 };
    let mic = wav(&temp.0.join("mic.wav"), 650, sound);
    let rest = wav(&temp.0.join("others.wav"), 650, sound);
    let heard = Heard {
        mic: Some(&mic),
        others: &rest,
    };
    let go = |journal: &mut Journal, engine: &mut Pretend| {
        let mut reached = 0.0;
        let result = write(
            journal,
            &heard,
            engine,
            Some(&mut Ears),
            &temp.0,
            &Stop::default(),
            &mut |done, _| reached = done,
        );
        (result, reached)
    };
    let whole = temp.0.join("whole.jsonl");
    let mut journal = Journal::create(&whole, plan(2)).unwrap();
    let mut engine = Pretend { left: 99, calls: 0 };
    let (result, reached) = go(&mut journal, &mut engine);
    result.unwrap();
    assert!((reached - 1.0).abs() < 1e-6);
    assert_eq!(engine.calls, 4);
    let wanted = script(&journal.plan, &journal.parts);
    assert_eq!(wanted.matches("**Me:**").count(), 5);
    assert!(wanted.contains("**Speaker 2:**"));

    for calls in 0..4 {
        let path = temp.0.join(format!("{calls}.jsonl"));
        let mut journal = Journal::create(&path, plan(2)).unwrap();
        let mut first = Pretend {
            left: calls,
            calls: 0,
        };
        let stopped = go(&mut journal, &mut first).0.unwrap_err();
        assert_eq!(stopped.code, ErrorCode::Helper);
        drop(journal);
        let mut bytes = fs::read(&path).unwrap();
        bytes.extend(b"{\"side\":\"mic\",\"from\":0.0,\"to\":99");
        fs::write(&path, bytes).unwrap();
        assert_eq!(plan_of(&path).unwrap().0, plan(2));

        let mut journal = Journal::open(&path).unwrap();
        let mut second = Pretend { left: 99, calls: 0 };
        go(&mut journal, &mut second).0.unwrap();
        assert_eq!(first.calls + second.calls, 4, "after {calls}");
        assert_eq!(script(&journal.plan, &journal.parts), wanted);
        drop(journal);
        let mut again = Journal::open(&path).unwrap();
        let mut none = Pretend { left: 0, calls: 0 };
        go(&mut again, &mut none).0.unwrap();
        assert_eq!(script(&again.plan, &again.parts), wanted);
        again.remove().unwrap();
        assert!(!path.exists());
    }
}

struct Fixed(Vec<Line>);

impl Engine for Fixed {
    fn hear(&mut self, _: &Path, _: &str) -> Result<Vec<Line>, AppError> {
        Ok(self.0.clone())
    }

    fn using(&self) -> &'static str {
        "fixed"
    }
}

#[test]
fn trn_17_quiet_leaks_on_the_microphone_are_dropped_and_the_cut_off_decides() {
    let temp = Temp::new("leak");
    let talk = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/recordings/talk.mkv");
    let (a, b) = (temp.0.join("mic.wav"), temp.0.join("others.wav"));
    let tracks = [(0, a.as_path()), (1, b.as_path())];
    let made = extract(&talk, &tracks, &Stop::default(), &mut |_, _| ()).unwrap();
    let heard = Heard {
        mic: Some(&made[0]),
        others: &made[1],
    };
    let mine = |cutoff: f32| {
        let path = temp.0.join(format!("{cutoff}.jsonl"));
        let plan = Plan { cutoff, ..plan(1) };
        let mut journal = Journal::create(&path, plan).unwrap();
        let lines = vec![
            line(0.5, &[("leaked", 5.0)]),
            line(14.2, &[("mine", 5.0)]),
            line(21.0, &[("leaked", 3.0)]),
        ];
        let stop = Stop::default();
        write(
            &mut journal,
            &heard,
            &mut Fixed(lines),
            None,
            &temp.0,
            &stop,
            &mut |_, _| (),
        )
        .unwrap();
        let mic = journal.parts.iter().find(|p| p.side == Side::Mic).unwrap();
        mic.lines.iter().map(|l| l.text.clone()).collect::<Vec<_>>()
    };
    assert_eq!(mine(-55.0), ["mine"]);
    assert_eq!(mine(-90.0), ["leaked", "mine", "leaked"]);
    assert!(mine(0.0).is_empty());
}

#[test]
fn trn_11_names_become_plain_letters_and_only_fit_as_many_as_the_model_reads() {
    assert_eq!(plain("Æthelþryð Ó’Brien"), "Aethelthryd O'Brien");
    assert_eq!(plain("  Vāli\n(the \"Red\") "), "Vali the Red");
    let names: Vec<String> = ["Órisis", "orisis", "???", "龍", "Kelvarra"]
        .map(String::from)
        .into();
    assert_eq!(hints(&names), "Orisis, Kelvarra");
    let many: Vec<String> = (0..500).map(|n| format!("Name{n}")).collect();
    let few = hints(&many);
    assert!(few.starts_with("Name0, Name1, ") && few.len() <= 600);
}

#[test]
fn trn_11_the_names_of_this_campaign_come_with_the_most_mentioned_first() {
    let campaign = Campaign::copy();
    let mut session = open(&campaign.path()).unwrap();
    let before = session.names().unwrap().len();
    session
        .create_entity("Aaa Rare", "aaa-rare", "other")
        .unwrap();
    session.create_entity("Zed Often", "zed", "other").unwrap();
    let gone = session.create_entity("Gone", "gone", "other").unwrap();
    session.delete_entry(&gone.entry.id).unwrap();
    let note = session
        .create_entry(memlet_lib::store::entries::EntryType::Note, "Mentions")
        .unwrap();
    let patch = memlet_lib::campaign::save::EntryPatch {
        text: Some("[[zed]] ".repeat(500)),
        ..Default::default()
    };
    session.save_entry(&note.entry.id, patch, 0).unwrap();
    let names = session.names().unwrap();
    assert_eq!(names.len(), before + 2);
    assert_eq!(names[0], "Zed Often");
    assert!(!names.contains(&"Gone".into()));
}
