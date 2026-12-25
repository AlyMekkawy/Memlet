use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use memlet_lib::ai::audio::extract;
use memlet_lib::ai::engine::{Backend, Line, choose, needed, order, read_server, tidy};
use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::parts::{PartKind, gets};
use memlet_lib::ai::{Ai, Places};
use memlet_lib::error::ErrorCode;

struct Temp(PathBuf);

impl Temp {
    fn new(name: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("memlet-engine-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 0.01, "{a} is not {b}");
}

#[test]
fn trn_19_auto_uses_cuda_only_when_its_files_are_there_and_ends_on_the_processor() {
    use Backend::*;
    assert_eq!(order("auto", false), [Vulkan, Cpu]);
    assert_eq!(order("auto", true), [Cuda, Vulkan, Cpu]);
    assert_eq!(order("vulkan", true), [Vulkan, Cpu]);
    assert_eq!(order("cuda", true), [Cuda]);
    assert_eq!(order("cpu", true), [Cpu]);
    assert_eq!(needed("builtin", "auto"), [PartKind::Whisper]);
    assert_eq!(
        needed("builtin", "cuda"),
        [PartKind::Whisper, PartKind::Cuda]
    );
    assert_eq!(needed("names", "auto"), [PartKind::Names]);
}

#[test]
fn trn_10_word_times_are_moved_back_to_where_they_were_before_silence_was_cut_out() {
    let answer = r#"{"segments":[
        {"start":2.0,"end":104.0,"text":" Hello Oris is! Bye.","words":[
            {"word":" Hello","start":0.0,"end":1.0},
            {"word":" Oris","start":1.0,"end":1.5},
            {"word":"is","start":1.5,"end":2.0},
            {"word":"!","start":2.0,"end":2.0},
            {"word":" Bye.","start":2.15,"end":3.2}]},
        {"start":105.0,"end":106.0,"text":" [BLANK_AUDIO]"},
        {"start":106.0,"end":107.0,"text":" ... "},
        {"start":107.0,"end":108.0,"text":" Yes."}]}"#;
    let log = "whisper_vad: Including segment 0: 2.00 - 4.10 (duration: 2.10)
whisper_vad: vad_segment_info: orig_start: 2.00, orig_end: 4.00, vad_start: 0.00, vad_end: 2.00
whisper_vad: vad_segment_info: orig_start: 100.00, orig_end: 101.00, vad_start: 2.20, vad_end: 3.20
";
    let lines = read_server(answer, log).unwrap();
    let texts: Vec<_> = lines.iter().map(|l| l.text.as_str()).collect();
    assert_eq!(texts, ["Hello Orisis!", "Bye.", "Yes."]);
    let words: Vec<_> = lines[0].words.iter().map(|w| w.text.as_str()).collect();
    assert_eq!(words, ["Hello", "Orisis!"]);
    near(lines[0].start, 2.0);
    near(lines[0].words[1].start, 3.0);
    near(lines[0].end, 4.0);
    near(lines[1].start, 100.0);
    near(lines[1].end, 101.0);
    assert!(read_server("not an answer", log).is_err());
    assert!(tidy(Vec::<Line>::new()).is_empty());
}

fn pretend(ai: &Ai, kind: PartKind) {
    for get in gets(kind) {
        let mut at = ai.places.root.join(get.to);
        if let Some(inside) = get.inside {
            at = at.join(inside.proof);
        }
        fs::create_dir_all(at.parent().unwrap()).unwrap();
        fs::File::create(at).unwrap().set_len(get.size).unwrap();
    }
}

#[test]
fn trn_21_a_job_is_refused_until_the_chosen_engine_is_downloaded() {
    let temp = Temp::new("missing");
    let ai = Ai::new(Places::in_folder(&temp.0));
    let refused = choose(&ai, "builtin", "auto", &temp.0, &Stop::default());
    assert_eq!(refused.err().unwrap().code, ErrorCode::Validation);
    pretend(&ai, PartKind::Whisper);
    assert!(choose(&ai, "builtin", "auto", &temp.0, &Stop::default()).is_ok());
    let refused = choose(&ai, "builtin", "cuda", &temp.0, &Stop::default());
    assert_eq!(refused.err().unwrap().code, ErrorCode::Validation);
    let refused = choose(&ai, "names", "auto", &temp.0, &Stop::default());
    assert_eq!(refused.err().unwrap().code, ErrorCode::Validation);
}

#[test]
fn trn_19_every_way_is_tried_before_the_engine_gives_up() {
    let temp = Temp::new("tries");
    let ai = Ai::new(Places::in_folder(&temp.0));
    pretend(&ai, PartKind::Whisper);
    fs::create_dir_all(&ai.places.engine).unwrap();
    fs::copy(
        "C:/Windows/System32/tar.exe",
        ai.places.engine.join("whisper-server.exe"),
    )
    .unwrap();
    let mut engine = choose(&ai, "builtin", "auto", &temp.0, &Stop::default()).unwrap();
    let window = temp.0.join("window.wav");
    let gave_up = engine.hear(&window, "").unwrap_err();
    assert_eq!(gave_up.code, ErrorCode::Helper);
    assert!(gave_up.detail.is_some());
    assert_eq!(engine.using(), "");
}

fn real(engine: &str, backend: &str) {
    let storage = PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("com.memlet.app/ai");
    let project = Path::new(env!("CARGO_MANIFEST_DIR"));
    let temp = Temp::new(&format!("{engine}-{backend}"));
    let ai = Ai::new(Places {
        root: storage,
        engine: project.join("engine"),
        program: PathBuf::new(),
    });
    let talk = project.join("tests/fixtures/recordings/talk.mkv");
    let others = temp.0.join("others.wav");
    let tracks = [(1, others.as_path())];
    let made = extract(&talk, &tracks, &Stop::default(), &mut |_, _| ()).unwrap();
    let window = temp.0.join("window.wav");
    made[0].window(0.0, made[0].seconds(), &window).unwrap();
    let mut heard = choose(&ai, engine, backend, &temp.0, &Stop::default()).unwrap();
    for _ in 0..2 {
        let lines = heard.hear(&window, "Orisis, Kelvarra").unwrap();
        eprintln!("{} {lines:#?}", heard.using());
        let text: String = lines.iter().map(|l| l.text.to_lowercase() + " ").collect();
        for word in ["dragon", "gold", "orisis", "fire", "crown", "sunrise"] {
            assert!(text.contains(word), "{word}: {text}");
        }
        let crown = lines
            .iter()
            .flat_map(|l| &l.words)
            .find(|w| w.text.to_lowercase().starts_with("crown"))
            .unwrap();
        assert!(crown.start > 20.5 && crown.end < 25.5, "{crown:?}");
    }
    let still = Command::new("tasklist").output().unwrap();
    assert!(!String::from_utf8_lossy(&still.stdout).is_empty());
}

#[test]
#[ignore = "needs the downloaded models"]
fn trn_19_the_real_engine_on_vulkan() {
    real("builtin", "vulkan");
}

#[test]
#[ignore = "needs the downloaded models"]
fn trn_19_the_real_engine_on_cuda() {
    real("builtin", "cuda");
}

#[test]
#[ignore = "needs the downloaded models"]
fn trn_19_the_real_engine_on_the_processor() {
    real("builtin", "cpu");
}

#[test]
#[ignore = "needs the downloaded models and an NVIDIA card"]
fn trn_20_the_real_best_names_engine() {
    real("names", "auto");
}
