use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::notes::{
    Answer, At, PRESETS, Writer, built_in, choose, instructions, models_in, names_in, pick,
    question, start_llama, write_notes,
};
use memlet_lib::ai::{Ai, Places};
use memlet_lib::error::{AppError, ErrorCode};
use serde_json::json;

struct Pretend {
    room: usize,
    per_token: usize,
    asked: Vec<String>,
    refused: usize,
    silent: bool,
    chatty: usize,
    cut_calls: Vec<usize>,
    cut_writes: bool,
    events: usize,
    questions: Vec<String>,
    most: usize,
}

impl Pretend {
    fn new(room: usize, per_token: usize) -> Self {
        Pretend {
            room,
            per_token,
            asked: Vec::new(),
            refused: 0,
            silent: false,
            chatty: usize::MAX,
            cut_calls: Vec::new(),
            cut_writes: false,
            events: 1,
            questions: Vec::new(),
            most: 0,
        }
    }
}

impl Writer for Pretend {
    fn room(&self) -> usize {
        self.room
    }

    fn write(&mut self, rules: &str, asked: &str, most: usize) -> Result<Answer, AppError> {
        let read = (rules.len() + asked.len()) / self.per_token;
        self.most = most;
        self.questions.push(asked.into());
        if read + most > self.room {
            self.refused += 1;
            if !self.silent {
                return Ok(Answer::TooLong);
            }
            return Ok(Answer::Text {
                text: "cut short".into(),
                read: self.room,
                cut: false,
            });
        }
        if asked.len() > self.chatty
            || self.cut_calls.contains(&self.questions.len())
            || self.cut_writes && asked.contains("once, for the whole session")
        {
            return Ok(Answer::Text {
                text: "half of".into(),
                read,
                cut: true,
            });
        }
        self.asked.push(asked.into());
        let events = if asked.contains("Line number") {
            self.events
        } else {
            1
        };
        Ok(Answer::Text {
            text: vec![format!("notes {}", self.asked.len()); events].join("\n"),
            read,
            cut: false,
        })
    }
}

fn script(lines: usize) -> String {
    (0..lines)
        .map(|n| {
            format!(
                "[0:{:02}:{:02}] **Kira:** Line number {n} was said here by someone.\n\n",
                n / 60,
                n % 60
            )
        })
        .collect()
}

fn go(writer: &mut Pretend, preset: &str, script: &str, names: &[&str]) -> String {
    let names: Vec<String> = names.iter().map(|n| (*n).into()).collect();
    write_notes(
        writer,
        preset,
        "Do it well.",
        script,
        &names,
        &Stop::default(),
        &mut |_: At| (),
    )
    .unwrap()
}

#[test]
fn trn_15_a_short_transcript_is_read_in_one_go_with_the_real_speaker_names() {
    let mut writer = Pretend::new(8192, 3);
    assert_eq!(go(&mut writer, "timeline", &script(5), &[]), "notes 1\n");
    assert_eq!(writer.asked.len(), 1);
    assert!(writer.asked[0].contains("[0:00:04] Kira: Line number 4 was said"));
    assert!(writer.asked[0].starts_with("Do it well."));
}

#[test]
fn trn_15_every_line_is_read_once_whatever_a_token_is_worth() {
    let all = usize::MAX;
    for (per_token, silent, chatty) in [
        (4, false, all),
        (3, false, all),
        (2, false, all),
        (1, false, all),
        (2, true, all),
        (3, false, 3000),
    ] {
        let mut writer = Pretend {
            silent,
            chatty,
            ..Pretend::new(4000, per_token)
        };
        go(&mut writer, "timeline", &script(900), &[]);
        let mut next = 0;
        for asked in &writer.asked {
            let own = asked.split("The transcript of this part:").nth(1);
            for line in own.unwrap().lines().filter(|l| l.contains("Line number")) {
                assert!(line.contains(&format!("Line number {next} ")), "{line}");
                next += 1;
            }
        }
        assert_eq!(next, 900, "{per_token}");
        if per_token == 1 {
            assert!(writer.refused > 0);
        }
    }
}

#[test]
fn trn_15_what_the_user_asked_for_is_used_once_on_what_happened_in_every_part() {
    for lines in [5, 900] {
        let mut writer = Pretend::new(4000, 3);
        let notes = go(&mut writer, "recap", &script(lines), &[]);
        let (last, read) = writer.asked.split_last().unwrap();
        assert!(last.contains("Do it well.") && !last.contains("Line number"));
        for (n, asked) in read.iter().enumerate() {
            assert!(!asked.contains("Do it well.") && asked.contains("Line number"));
            assert!(last.contains(&format!("notes {}", n + 1)));
        }
        assert_eq!(notes, format!("notes {}\n", writer.asked.len()));
    }
}

#[test]
fn trn_15_a_timeline_is_only_put_in_order() {
    let mut writer = Pretend::new(4000, 3);
    let listed = go(&mut writer, "timeline", &script(900), &[]);
    assert!(listed.starts_with("notes 1\nnotes 2\n"));
    assert!(writer.asked.iter().all(|a| a.starts_with("Do it well.")));
    assert!(writer.asked.iter().all(|a| a.contains("Line number")));
}

#[test]
fn trn_15_a_list_that_is_too_long_is_made_shorter_first() {
    let mut writer = Pretend {
        events: 100,
        ..Pretend::new(4000, 3)
    };
    let notes = go(&mut writer, "recap", &script(900), &[]);
    let with = |words: &str| writer.asked.iter().filter(|a| a.contains(words)).count();
    assert!(with("with at most") > 0);
    assert_eq!(with("Do it well."), 1);
    assert_eq!(writer.refused, 0);
    assert!(writer.asked.last().unwrap().contains("Do it well."));
    assert_eq!(notes, format!("notes {}\n", writer.asked.len()));
}

#[test]
fn trn_15_a_long_answer_makes_only_its_own_part_smaller() {
    let mut smooth = Pretend::new(8192, 3);
    go(&mut smooth, "timeline", &script(3000), &[]);
    let mut rough = Pretend {
        cut_calls: vec![2, 3],
        ..Pretend::new(8192, 3)
    };
    go(&mut rough, "timeline", &script(3000), &[]);
    let sizes: Vec<usize> = rough.questions.iter().map(String::len).collect();
    assert!(sizes[2] < sizes[1] && sizes[3] < sizes[2], "{sizes:?}");
    assert!(sizes[4] > sizes[1] * 9 / 10, "{sizes:?}");
    assert!(sizes.len() <= smooth.questions.len() + 3, "{sizes:?}");
}

#[test]
fn trn_15_the_same_question_is_never_asked_twice_and_no_notes_are_lost() {
    for (cut_calls, chatty) in [
        (vec![], usize::MAX),
        (vec![2, 3, 4], usize::MAX),
        (vec![], 0),
    ] {
        let mut writer = Pretend {
            cut_calls,
            chatty,
            cut_writes: true,
            ..Pretend::new(4000, 3)
        };
        let notes = go(&mut writer, "recap", &script(900), &[]);
        let mut different = writer.questions.clone();
        different.sort();
        different.dedup();
        assert_eq!(different.len(), writer.questions.len());
        let read = writer.asked.iter().filter(|a| a.contains("Line number"));
        for n in 1..=read.count() {
            assert!(notes.contains(&format!("notes {n}")), "{n}");
        }
    }
}

#[test]
fn trn_15_an_answer_may_take_three_eighths_of_the_models_room() {
    for (room, most) in [(8192, 3072), (4096, 1536)] {
        let mut writer = Pretend::new(room, 3);
        go(&mut writer, "recap", &script(5), &[]);
        assert_eq!(writer.most, most);
    }
}

#[test]
fn trn_06_the_progress_says_which_part_is_written_and_goes_on_while_joining() {
    let mut writer = Pretend::new(4000, 3);
    let mut told: Vec<At> = Vec::new();
    write_notes(
        &mut writer,
        "recap",
        "Do it well.",
        &script(900),
        &[],
        &Stop::default(),
        &mut |at: At| told.push(at),
    )
    .unwrap();
    assert_eq!(told.len(), writer.questions.len());
    assert!(told.windows(2).all(|two| two[0].done < two[1].done));
    assert!(told.iter().all(|at| at.done < 1.0 && at.part <= at.of));
    let written: Vec<_> = told.iter().filter(|at| !at.joining).collect();
    let parts: Vec<usize> = written.iter().map(|at| at.part).collect();
    assert_eq!(parts, (1..=written.len()).collect::<Vec<_>>());
    assert_eq!(written.last().unwrap().of, written.len());
    assert!(written[2].of.abs_diff(written.len()) <= 1);
    assert!(told.last().unwrap().joining);
}

#[test]
fn trn_15_an_answer_that_never_ends_is_kept_instead_of_failing() {
    let mut writer = Pretend {
        chatty: 0,
        ..Pretend::new(8192, 3)
    };
    assert_eq!(go(&mut writer, "recap", &script(5), &[]), "half of\n");
}

#[test]
fn trn_15_only_names_that_were_said_are_given_to_the_model() {
    let names = ["Órisis the Red", "Kelvarra", "The Black Keep", "Black Rose"];
    let names = names.map(String::from);
    let found = names_in(
        "Then orisis went to the black keep, and the rose died.",
        &names,
    );
    assert_eq!(found, ["Órisis the Red", "The Black Keep"]);
    let mut writer = Pretend::new(8192, 3);
    let said = "[0:00:01] **Me:** Orisis is here.\n";
    go(&mut writer, "recap", said, &["Órisis the Red", "Kelvarra"]);
    assert!(writer.asked[0].contains("Spell these names exactly like this: Órisis the Red."));
    assert!(!writer.asked[0].contains("Kelvarra"));
}

#[test]
fn trn_15_an_empty_transcript_or_a_hopeless_model_is_refused_with_a_reason() {
    let stop = Stop::default();
    let mut writer = Pretend::new(8192, 3);
    let empty = write_notes(
        &mut writer,
        "recap",
        "x",
        "\n\n",
        &[],
        &stop,
        &mut |_: At| (),
    );
    assert_eq!(empty.unwrap_err().code, ErrorCode::Validation);
    let mut tiny = Pretend::new(100, 3);
    let lines = script(50);
    let failed = write_notes(&mut tiny, "recap", "x", &lines, &[], &stop, &mut |_: At| ());
    assert_eq!(failed.unwrap_err().code, ErrorCode::Validation);
    stop.now();
    let stopped = write_notes(
        &mut writer,
        "recap",
        "x",
        &lines,
        &[],
        &stop,
        &mut |_: At| (),
    );
    assert_eq!(stopped.unwrap_err().code, ErrorCode::Stopped);
}

#[test]
fn trn_08_edited_instructions_replace_the_ones_of_their_preset_only() {
    let names: Vec<_> = PRESETS.iter().map(|(_, name, _)| *name).collect();
    assert_eq!(names, ["Session Recap", "Short Summary", "Timeline"]);
    let own = BTreeMap::from([
        ("recap".to_string(), " Only the fights. ".to_string()),
        ("short".to_string(), "  ".to_string()),
    ]);
    assert_eq!(instructions("recap", &own).unwrap(), "Only the fights.");
    assert_eq!(instructions("short", &own).unwrap(), PRESETS[1].2);
    assert_eq!(
        instructions("timeline", &BTreeMap::new()).unwrap(),
        PRESETS[2].2
    );
    assert!(instructions("poem", &own).is_err());
}

#[test]
fn od_17_the_largest_fitting_text_model_of_ollama_is_used() {
    let model = |name: &str, size: u64| json!({ "name": name, "size": size });
    let tags = json!({ "models": [
        model("tiny:1b", 1_000_000_000), model("qwen2.5:7b", 4_683_087_332),
        model("huge:70b", 40_000_000_000u64), model("llava:7b", 5_000_000_000u64),
        { "name": "reader:8b", "size": 6_000_000_000u64, "capabilities": ["embedding"] },
    ]});
    assert_eq!(pick(&tags, "").as_deref(), Some("qwen2.5:7b"));
    assert_eq!(pick(&json!({ "models": [] }), ""), None);
}

#[test]
fn trn_27_a_chosen_model_is_used_whatever_its_size_and_never_replaced_by_another() {
    let model = |name: &str, size: u64| json!({ "name": name, "size": size });
    let far = json!({ "name": "far:120b", "size": 384, "remote_host": "https://ollama.com:443" });
    let tags = json!({ "models": [
        model("small:4b", 3_300_000_000), model("qwen2.5:7b", 4_683_087_332),
        model("huge:70b", 40_000_000_000u64), model("nomic-embed-text:latest", 270_000_000), far,
    ]});
    for name in ["small:4b", "huge:70b"] {
        assert_eq!(pick(&tags, name).as_deref(), Some(name));
    }
    for name in ["gone:7b", "far:120b", "nomic-embed-text:latest"] {
        assert_eq!(pick(&tags, name), None, "{name}");
    }
    let listed = models_in(&tags);
    let names: Vec<&str> = listed.iter().map(|m| m.name.as_str()).collect();
    assert_eq!(names, ["huge:70b", "qwen2.5:7b", "small:4b"]);
    assert_eq!(listed[2].size, 3_300_000_000);
}

#[test]
fn ai_08_a_model_that_ollama_runs_on_the_internet_is_never_used() {
    let host = json!({ "name": "far:120b", "size": 384, "remote_host": "https://ollama.com:443" });
    let model = json!({ "name": "far:20b", "size": 5_000_000_000u64, "remote_model": "far:20b" });
    let near = json!({ "name": "qwen2.5:7b", "size": 4_683_087_332u64, "remote_host": "" });
    assert_eq!(pick(&json!({ "models": [host, model] }), ""), None);
    assert_eq!(
        pick(&json!({ "models": [host, model, near] }), "").as_deref(),
        Some("qwen2.5:7b")
    );
}

#[test]
fn ai_08_without_a_text_model_the_message_says_what_to_do_and_nothing_is_downloaded() {
    let home = std::env::temp_dir().join(format!("memlet-no-model-{}", std::process::id()));
    let ai = Ai::new(Places::in_folder(&home));
    let missing = built_in(&ai, &home, &Stop::default()).err().unwrap();
    assert_eq!(missing.code, ErrorCode::Validation);
    assert_eq!(
        missing.message,
        "There is no text model on this computer yet. Add one to Ollama, or download the notes model in Settings."
    );
    assert!(!home.exists());
}

const TALE: &str = "[0:00:01] **Dana:** The dragon is sleeping on a mountain of gold coins.\n\n[0:00:08] **Me:** Orisis steals the silver crown and runs to the village of Fenwick.\n\n[0:00:15] **Dana:** The dragon wakes up. Who sent you, thief? It burns the bridge.\n";

fn real(mut writer: Box<dyn Writer>) {
    let mut long = script(60);
    long.push_str(TALE);
    let names = ["Orisis".to_string(), "Kelvarra".to_string()];
    for (preset, text) in [("recap", TALE), ("timeline", long.as_str())] {
        let asked = instructions(preset, &BTreeMap::new()).unwrap();
        let stop = Stop::default();
        let from = std::time::Instant::now();
        let notes = write_notes(
            &mut *writer,
            preset,
            &asked,
            text,
            &names,
            &stop,
            &mut |_: At| (),
        )
        .unwrap();
        eprintln!("--- {preset} {:?}\n{notes}", from.elapsed());
        assert!(notes.to_lowercase().contains("dragon") && notes.contains("Orisis"));
        assert!(!notes.contains("Kelvarra"));
    }
}

fn storage() -> PathBuf {
    PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.memlet.app/ai")
}

#[test]
fn trn_15_the_text_model_is_told_not_to_repeat_itself() {
    let ollama = question("qwen2.5:7b", 8192, "rules", "asked", 3072);
    assert_eq!(ollama["options"]["repeat_penalty"], json!(1.1));
    assert_eq!(ollama["options"]["num_predict"], json!(3072));
    let built_in = question("", 8192, "rules", "asked", 3072);
    assert_eq!(built_in["repeat_penalty"], json!(1.1));
    assert_eq!(built_in["max_tokens"], json!(3072));
}

#[test]
#[ignore = "needs Ollama with a text model"]
fn od_17_the_real_ollama_writes_notes() {
    let ai = Ai::new(Places::in_folder(&storage()));
    let temp = std::env::temp_dir();
    real(choose(&ai, "", &temp, &Stop::default()).unwrap());
}

#[test]
#[ignore = "needs the downloaded runner and a model file in MEMLET_TEST_MODEL"]
fn od_17_the_built_in_runner_writes_notes() {
    let model = std::env::var("MEMLET_TEST_MODEL").unwrap();
    let program = storage().join("engines/notes/llama-server.exe");
    let temp = std::env::temp_dir();
    let stop = Stop::default();
    real(start_llama(&program, Path::new(&model), &temp, &stop).unwrap());
}
