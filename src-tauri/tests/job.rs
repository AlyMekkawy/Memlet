mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use common::{Campaign, snapshot};
use memlet_lib::ai::Ai;
use memlet_lib::ai::engine::{Engine, Line};
use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::job::{Jobs, Step, Tools};
use memlet_lib::ai::notes::{Answer, Writer};
use memlet_lib::ai::speakers::{Listen, Voices};
use memlet_lib::campaign::versions::VersionKind;
use memlet_lib::commands::ai::JobAsk;
use memlet_lib::commands::campaign::{AppState, SettingsPatch};
use memlet_lib::error::{AppError, ErrorCode};
use memlet_lib::settings::Settings;

type Shown = Option<(usize, usize)>;

#[derive(Clone, Default)]
struct Fake {
    windows: Arc<AtomicUsize>,
    hang_at: Option<usize>,
    no_writer: bool,
    asked: Arc<Mutex<Vec<String>>>,
    alive: Arc<AtomicUsize>,
    parts: Arc<Mutex<Vec<Shown>>>,
    hang_at_question: Option<usize>,
    model: String,
}

struct Ears {
    fake: Fake,
    stop: Stop,
}

impl Drop for Ears {
    fn drop(&mut self) {
        self.fake.alive.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Engine for Ears {
    fn hear(&mut self, _: &Path, _: &str) -> Result<Vec<Line>, AppError> {
        let n = self.fake.windows.fetch_add(1, Ordering::SeqCst);
        while self.fake.hang_at == Some(n) {
            self.stop.check()?;
            std::thread::sleep(Duration::from_millis(5));
        }
        Ok(vec![Line {
            start: 15.0,
            end: 16.0,
            text: format!("words {n}"),
            words: Vec::new(),
        }])
    }

    fn using(&self) -> &'static str {
        "Vulkan"
    }
}

struct Nobody;

impl Listen for Nobody {
    fn listen(&mut self, _: &Path) -> Result<Voices, AppError> {
        Ok(Voices::default())
    }
}

struct Pen(Fake, Ai, Stop);

impl Writer for Pen {
    fn room(&self) -> usize {
        8192
    }

    fn write(&mut self, rules: &str, asked: &str, _: usize) -> Result<Answer, AppError> {
        assert_eq!(self.0.alive.load(Ordering::SeqCst), 0);
        let part = self.1.jobs(None).running.unwrap().part;
        self.0.parts.lock().unwrap().push(part);
        while self.0.hang_at_question == Some(self.0.asked.lock().unwrap().len()) {
            self.2.check()?;
            std::thread::sleep(Duration::from_millis(5));
        }
        self.0
            .asked
            .lock()
            .unwrap()
            .push(format!("{rules}\n{asked}"));
        Ok(Answer::Text {
            text: "They met a dragon.".into(),
            read: (rules.len() + asked.len()) / 4,
            cut: false,
        })
    }
}

impl Tools for Fake {
    fn engine(&self, _: &Ai, _: &Path, stop: &Stop) -> Result<Box<dyn Engine>, AppError> {
        self.alive.fetch_add(1, Ordering::SeqCst);
        Ok(Box::new(Ears {
            fake: self.clone(),
            stop: stop.clone(),
        }))
    }

    fn listener(&self, _: &Ai, _: &Path, _: &Stop) -> Result<Box<dyn Listen>, AppError> {
        Ok(Box::new(Nobody))
    }

    fn model(&self) -> &str {
        &self.model
    }

    fn writer(&self, ai: &Ai, _: &Path, stop: &Stop) -> Result<Box<dyn Writer>, AppError> {
        if self.no_writer {
            return Err(AppError::new(ErrorCode::Helper, "No text model."));
        }
        Ok(Box::new(Pen(self.clone(), ai.clone(), stop.clone())))
    }
}

struct Desk {
    campaign: Campaign,
    app: AppState,
    entry: String,
    audio: PathBuf,
}

impl Desk {
    fn new() -> Desk {
        let campaign = Campaign::copy();
        let app = AppState::new(campaign.parent().join("app-data/settings.json"));
        let id = app.open_campaign(&campaign.path()).unwrap().id;
        let audio = campaign.parent().join("Audio");
        fs::create_dir(&audio).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/recordings");
        fs::copy(fixture.join("talk.mkv"), audio.join("talk.mkv")).unwrap();
        let mut settings = Settings::load(&app.settings_file).unwrap();
        settings
            .apply(SettingsPatch {
                ai: Some(true),
                recordings: Some([(id, audio.clone())].into()),
                ..Default::default()
            })
            .unwrap();
        settings.save(&app.settings_file).unwrap();
        let entry = app
            .with_session(|s| {
                s.create_entity("Orisis", "orisis", "other")?;
                s.list_entries()
            })
            .unwrap()
            .into_iter()
            .find(|e| !e.deleted && !e.is_entity)
            .unwrap();
        Desk {
            campaign,
            app,
            entry: entry.id,
            audio,
        }
    }

    fn ask(&self) -> JobAsk {
        JobAsk {
            entry: self.entry.clone(),
            recording: "talk.mkv".into(),
            mic: Some(0),
            others: 1,
            speakers: 3,
            cutoff: -55.0,
            preset: "recap".into(),
        }
    }

    fn start(&self, fake: &Fake) {
        let plan = self.app.plan(self.ask()).unwrap();
        let tools = Box::new(fake.clone());
        self.app
            .ai
            .start_job(plan, Default::default(), tools)
            .unwrap();
    }

    fn go_on(&self, id: &str, fake: &Fake) -> Result<(), AppError> {
        let tools = Box::new(fake.clone());
        let campaign = self.campaign.path();
        self.app
            .ai
            .continue_job(id, &campaign, Default::default(), tools)
    }

    fn jobs(&self) -> Jobs {
        self.app.jobs().unwrap()
    }

    fn until(&self, done: impl Fn(&Jobs) -> bool) -> Jobs {
        let from = Instant::now();
        loop {
            let jobs = self.jobs();
            if done(&jobs) {
                return jobs;
            }
            assert!(from.elapsed() < Duration::from_secs(60), "{jobs:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn ended(&self) -> Jobs {
        self.until(|jobs| jobs.running.is_none())
    }

    fn made(&self, kind: VersionKind) -> Vec<String> {
        self.app
            .with_session(|s| {
                let versions = s.list_versions(&self.entry)?;
                let ids = versions.into_iter().filter(|v| v.kind == kind);
                ids.map(|v| Ok(s.get_version(&v.id)?.text)).collect()
            })
            .unwrap()
    }

    fn own(&self) -> PathBuf {
        self.app.ai.places.root.clone()
    }
}

#[test]
fn trn_04_trn_05_a_job_makes_a_transcript_and_notes_and_changes_nothing_else() {
    let desk = Desk::new();
    let before = snapshot(&desk.campaign.path().join("entries"));
    let recordings = snapshot(&desk.audio);
    let fake = Fake::default();
    desk.start(&fake);
    let jobs = desk.ended();
    let ended = jobs.ended.unwrap();
    assert!(ended.problem.is_none(), "{:?}", ended.problem);
    assert_eq!(
        (ended.entry, jobs.unfinished.len()),
        (desk.entry.clone(), 0)
    );

    let script = desk.made(VersionKind::Transcript);
    assert_eq!(script.len(), 1);
    assert!(script[0].contains("**Me:** words 0"), "{}", script[0]);
    assert!(
        script[0].contains("**Speaker 1:** words 1"),
        "{}",
        script[0]
    );
    let notes = desk.made(VersionKind::Notes);
    assert_eq!(notes.len(), 1);
    assert!(notes[0].contains("They met a dragon."));
    assert!(fake.asked.lock().unwrap()[0].contains("Me: words 0"));
    assert_eq!(*fake.parts.lock().unwrap(), [Some((1, 1))]);

    let after = snapshot(&desk.campaign.path().join("entries"));
    assert_eq!(after.len(), before.len() + 3);
    assert!(before.iter().all(|(file, text)| after[file] == *text));
    assert_eq!(snapshot(&desk.audio), recordings);
    assert!(!desk.own().join("temp").exists());
}

fn transcript_of(desk: &Desk) -> String {
    let versions = desk.app.with_session(|s| s.list_versions(&desk.entry));
    let all = versions.unwrap().into_iter();
    all.filter(|v| v.kind == VersionKind::Transcript)
        .map(|v| v.id)
        .next()
        .unwrap()
}

#[test]
fn trn_22_trn_23_a_transcript_keeps_its_times_and_can_be_played_with_ai_off() {
    let desk = Desk::new();
    desk.start(&Fake::default());
    desk.ended();
    let id = transcript_of(&desk);
    let timing = desk.app.with_session(|s| s.timing(&id)).unwrap();
    assert_eq!(timing.recording.as_deref(), Some("talk.mkv"));
    assert!(timing.seconds > 10.0, "{}", timing.seconds);
    let lines: Vec<_> = timing.lines.iter().map(|l| (l.start, l.mic)).collect();
    assert_eq!(lines, [(15.0, true), (15.0, false)]);

    let off = SettingsPatch {
        ai: Some(false),
        ..Default::default()
    };
    desk.app.change_settings(off).unwrap();
    let heard = [(0.0, 2.0)];
    let wav = desk.app.sound(&id, 0.0, 2.0, &heard, &heard).unwrap();
    assert_eq!(wav.len(), 44 + 2 * 2 * 16_000);
    for (from, to) in [(-1.0, 1.0), (0.0, 600.0), (2.0, 1.0), (f64::NAN, 1.0)] {
        let refused = desk.app.sound(&id, from, to, &heard, &heard);
        assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
    }

    let mut bytes = fs::read(desk.audio.join("talk.mkv")).unwrap();
    bytes.push(0);
    fs::write(desk.audio.join("talk.mkv"), bytes).unwrap();
    let changed = desk.app.sound(&id, 0.0, 2.0, &heard, &heard).unwrap_err();
    assert!(changed.message.contains("changed"), "{}", changed.message);
    fs::remove_file(desk.audio.join("talk.mkv")).unwrap();
    let gone = desk.app.sound(&id, 0.0, 2.0, &heard, &heard).unwrap_err();
    assert!(gone.message.contains("talk.mkv"), "{}", gone.message);
}

#[test]
fn trn_25_a_transcript_without_its_recording_is_connected_and_can_be_played() {
    let desk = Desk::new();
    desk.start(&Fake::default());
    desk.ended();
    let id = transcript_of(&desk);
    let connect = |name: &str, mic, others| desk.app.connect_recording(&id, name, mic, others);
    let timing = || desk.app.with_session(|s| s.timing(&id)).unwrap();
    let exact = timing();
    let refused = connect("talk.mkv", Some(1), 0).unwrap_err();
    assert_eq!(refused.code, ErrorCode::Validation);
    assert_eq!(timing(), exact);

    let entries = desk.campaign.path().join("entries");
    fs::remove_file(entries.join(format!("{id}.json"))).unwrap();
    let faces = std::collections::BTreeMap::from([("Me".to_string(), "3".to_string())]);
    desk.app
        .with_session(|s| s.set_faces(&id, faces.clone()))
        .unwrap();
    desk.app
        .change_settings(SettingsPatch {
            ai: Some(false),
            ..Default::default()
        })
        .unwrap();
    let before = snapshot(&entries);
    for (name, mic, others) in [
        ("../talk.mkv", Some(0), 1),
        ("gone.mkv", Some(0), 1),
        ("talk.mkv", None, 1),
        ("talk.mkv", Some(1), 1),
        ("talk.mkv", Some(0), 9),
    ] {
        assert!(connect(name, mic, others).is_err(), "{name} {mic:?}");
    }
    assert_eq!(snapshot(&entries), before);

    connect("talk.mkv", Some(0), 1).unwrap();
    let now = timing();
    assert_eq!(now.recording.as_deref(), Some("talk.mkv"));
    assert_eq!((now.size, now.faces), (exact.size, faces));
    assert!((now.seconds - exact.seconds).abs() < 1.0);
    assert_eq!((now.mic.unwrap().track, now.others.unwrap().track), (0, 1));
    assert!(now.lines.is_empty());
    let heard = [(0.0, 2.0)];
    let wav = desk.app.sound(&id, 0.0, 2.0, &heard, &heard).unwrap();
    assert_eq!(wav.len(), 44 + 2 * 2 * 16_000);
    connect("talk.mkv", Some(1), 0).unwrap();
    assert_eq!(timing().mic.unwrap().track, 1);
}

#[test]
fn trn_06_trn_12_only_one_job_runs_and_the_app_can_be_used_meanwhile() {
    let desk = Desk::new();
    let fake = Fake {
        hang_at: Some(0),
        ..Default::default()
    };
    desk.start(&fake);
    let jobs = desk.until(|jobs| {
        let step = jobs.running.as_ref().map(|job| job.step);
        step == Some(Step::Transcribing) && fake.windows.load(Ordering::SeqCst) == 1
    });
    let job = jobs.running.unwrap();
    assert_eq!(
        (job.recording.as_str(), job.using),
        ("talk.mkv", Some("Vulkan".into()))
    );
    assert!(jobs.unfinished.is_empty());
    assert!(desk.made(VersionKind::Transcript).is_empty());
    let plan = desk.app.plan(desk.ask()).unwrap();
    let again = desk
        .app
        .ai
        .start_job(plan, Default::default(), Box::new(fake));
    assert_eq!(again.unwrap_err().code, ErrorCode::Validation);
    assert!(desk.app.ai.discard_job(&job.id).is_err());

    desk.app.ai.stop_everything();
    desk.app.ai.wait_for_job(Duration::from_secs(30));
    let jobs = desk.jobs();
    assert!(jobs.running.is_none() && jobs.ended.is_none());
    assert!(!desk.own().join("temp").exists());
}

#[test]
fn trn_14_a_stopped_job_goes_on_from_its_last_saved_part() {
    let desk = Desk::new();
    let fake = Fake {
        hang_at: Some(1),
        ..Default::default()
    };
    desk.start(&fake);
    desk.until(|_| fake.windows.load(Ordering::SeqCst) == 2);
    desk.app.ai.stop_job();
    let jobs = desk.ended();
    let left = &jobs.unfinished[0];
    assert_eq!((jobs.unfinished.len(), left.written), (1, false));
    assert!(left.reached > 15.0);

    let next = Fake::default();
    desk.go_on(&left.id, &next).unwrap();
    assert!(desk.ended().ended.unwrap().problem.is_none());
    assert_eq!(next.windows.load(Ordering::SeqCst), 1);
    let script = desk.made(VersionKind::Transcript);
    assert_eq!(script[0].matches("words 0").count(), 2);
    assert!(desk.jobs().unfinished.is_empty());
    assert!(desk.go_on(&left.id, &next).is_err());
    assert!(desk.go_on("../../settings", &next).is_err());
}

#[test]
fn trn_14_a_changed_recording_cannot_be_continued_but_can_be_discarded() {
    let desk = Desk::new();
    let fake = Fake {
        hang_at: Some(1),
        ..Default::default()
    };
    desk.start(&fake);
    desk.until(|_| fake.windows.load(Ordering::SeqCst) == 2);
    desk.app.ai.stop_job();
    let id = desk.ended().unfinished[0].id.clone();
    let mut bytes = fs::read(desk.audio.join("talk.mkv")).unwrap();
    bytes.push(0);
    fs::write(desk.audio.join("talk.mkv"), bytes).unwrap();
    desk.go_on(&id, &Fake::default()).unwrap();
    let jobs = desk.ended();
    let problem = jobs.ended.unwrap().problem.unwrap();
    assert!(problem.message.contains("changed"), "{}", problem.message);
    assert_eq!(jobs.unfinished.len(), 1);
    desk.app.ai.discard_job(&id).unwrap();
    assert!(desk.jobs().unfinished.is_empty());
    assert!(desk.made(VersionKind::Transcript).is_empty());
}

#[test]
fn trn_15_when_the_notes_fail_the_transcript_stays_and_only_the_notes_are_made_again() {
    let desk = Desk::new();
    let fake = Fake {
        no_writer: true,
        ..Default::default()
    };
    desk.start(&fake);
    let jobs = desk.ended();
    assert_eq!(
        jobs.ended.unwrap().problem.unwrap().message,
        "No text model."
    );
    assert_eq!(desk.made(VersionKind::Transcript).len(), 1);
    assert!(jobs.unfinished[0].written);

    fs::remove_file(desk.audio.join("talk.mkv")).unwrap();
    let next = Fake::default();
    desk.go_on(&jobs.unfinished[0].id, &next).unwrap();
    assert!(desk.ended().ended.unwrap().problem.is_none());
    assert_eq!(next.windows.load(Ordering::SeqCst), 0);
    assert_eq!(desk.made(VersionKind::Transcript).len(), 1);
    assert_eq!(desk.made(VersionKind::Notes).len(), 1);
}

#[test]
fn trn_15_new_notes_use_the_edited_transcript_and_keep_the_old_notes() {
    let desk = Desk::new();
    desk.start(&Fake::default());
    desk.ended();
    let id = desk
        .app
        .with_session(|s| {
            let versions = s.list_versions(&desk.entry)?;
            let id = versions
                .into_iter()
                .find(|v| v.kind == VersionKind::Transcript)
                .unwrap()
                .id;
            let old = s.get_version(&id)?;
            let named = old.text.replace("Speaker 1", "Dana");
            s.save_version(&id, &named, old.revision)?;
            Ok(id)
        })
        .unwrap();
    let fake = Fake::default();
    let plan = desk.app.notes_plan(&id, "short").unwrap();
    let own = [("short".to_string(), "Only the dragon.".to_string())].into();
    desk.app
        .ai
        .start_job(plan, own, Box::new(fake.clone()))
        .unwrap();
    assert!(desk.ended().ended.unwrap().problem.is_none());
    let asked = fake.asked.lock().unwrap().concat();
    assert!(asked.contains("Dana: words") && asked.contains("Only the dragon."));
    assert_eq!(desk.made(VersionKind::Notes).len(), 2);
    assert_eq!(desk.made(VersionKind::Transcript).len(), 1);
    assert!(desk.app.notes_plan("../campaign", "short").is_err());
}

const LINES: usize = 2000;

fn lines_read(asked: &[String]) -> Vec<usize> {
    let own = asked
        .iter()
        .filter_map(|a| a.split("The transcript of this part:").nth(1));
    let lines = own.flat_map(|part| part.lines().filter(|line| line.contains("Kira: ")));
    lines
        .map(|line| line.split(' ').nth(3).unwrap().parse().unwrap())
        .collect()
}

fn long_script(first: &str) -> String {
    let line = |n| format!("[0:00:00] **Kira:** {first} {n} was said by someone here.\n\n");
    (0..LINES).map(line).collect()
}

impl Desk {
    fn long_transcript(&self) -> String {
        self.start(&Fake::default());
        self.ended();
        let id = transcript_of(self);
        self.rewrite(&id, &long_script("Line"));
        for notes in fs::read_dir(self.campaign.path().join("entries")).unwrap() {
            let path = notes.unwrap().path();
            if path.to_string_lossy().ends_with(".notes.md") {
                fs::remove_file(path).unwrap();
            }
        }
        id
    }

    fn rewrite(&self, id: &str, text: &str) {
        self.app
            .with_session(|s| {
                let old = s.get_version(id)?;
                s.save_version(id, text, old.revision)
            })
            .unwrap();
    }

    fn notes(&self, id: &str, fake: &Fake) -> Vec<String> {
        let plan = self.app.notes_plan(id, "recap").unwrap();
        let tools = Box::new(fake.clone());
        self.app
            .ai
            .start_job(plan, Default::default(), tools)
            .unwrap();
        self.until(|jobs| {
            jobs.running.is_none()
                || fake.hang_at_question == Some(fake.asked.lock().unwrap().len())
        });
        self.app.ai.stop_job();
        self.ended();
        fake.asked.lock().unwrap().clone()
    }

    fn job_files(&self) -> Vec<String> {
        let files = fs::read_dir(self.own().join("jobs")).unwrap();
        let names = files.map(|f| f.unwrap().file_name().into_string().unwrap());
        names.filter(|name| name != "lock").collect()
    }
}

#[test]
fn trn_14_stopped_notes_go_on_after_their_last_finished_part() {
    let desk = Desk::new();
    let id = desk.long_transcript();
    let whole = desk.notes(&id, &Fake::default());
    assert!(whole.len() > 4, "{}", whole.len());
    assert_eq!(desk.made(VersionKind::Notes).len(), 1);
    assert!(desk.job_files().is_empty());

    let first = desk.notes(
        &id,
        &Fake {
            hang_at_question: Some(2),
            ..Default::default()
        },
    );
    assert_eq!(first, whole[..2]);
    assert_eq!(lines_read(&whole).len(), LINES);
    let left = desk.jobs().unfinished;
    assert_eq!((left.len(), left[0].written), (1, true));
    assert_eq!(desk.made(VersionKind::Notes).len(), 1);
    let parts = desk.job_files();
    let parts = parts.iter().find(|name| name.ends_with(".parts")).unwrap();
    let parts = desk.own().join("jobs").join(parts);
    let mut torn = fs::read(&parts).unwrap();
    torn.extend(b"{\"to\":899,\"te");
    fs::write(&parts, torn).unwrap();

    let rest = Fake::default();
    desk.go_on(&left[0].id, &rest).unwrap();
    assert!(desk.ended().ended.unwrap().problem.is_none());
    let mut read = lines_read(&first);
    read.extend(lines_read(&rest.asked.lock().unwrap()));
    assert_eq!(read, (0..LINES).collect::<Vec<_>>());
    assert_eq!(rest.parts.lock().unwrap()[0].unwrap().0, 3);
    assert_eq!(desk.made(VersionKind::Notes).len(), 2);
    assert!(desk.job_files().is_empty());
}

#[test]
fn trn_14_stopped_notes_start_over_when_the_transcript_changed_and_can_be_discarded() {
    let desk = Desk::new();
    let id = desk.long_transcript();
    let stopped = Fake {
        hang_at_question: Some(2),
        ..Default::default()
    };
    desk.notes(&id, &stopped);
    desk.rewrite(&id, &long_script("Words"));
    let again = Fake::default();
    let left = desk.jobs().unfinished[0].id.clone();
    desk.go_on(&left, &again).unwrap();
    assert!(desk.ended().ended.unwrap().problem.is_none());
    let asked = again.asked.lock().unwrap().clone();
    assert!(asked[0].contains("Words 0 was said"));
    assert!(!asked.concat().contains("Line 0 was said"));

    stopped.asked.lock().unwrap().clear();
    desk.notes(&id, &stopped);
    let other = Fake {
        model: "other:4b".into(),
        ..Default::default()
    };
    let left = desk.jobs().unfinished[0].id.clone();
    desk.go_on(&left, &other).unwrap();
    desk.ended();
    assert!(other.asked.lock().unwrap()[0].contains("Words 0 was said"));

    stopped.asked.lock().unwrap().clear();
    desk.notes(&id, &stopped);
    let left = desk.jobs().unfinished[0].id.clone();
    desk.app.with_session(|s| s.delete_version(&id)).unwrap();
    desk.go_on(&left, &Fake::default()).unwrap();
    let problem = desk.ended().ended.unwrap().problem.unwrap();
    assert!(problem.message.contains("deleted"), "{}", problem.message);
    desk.app.ai.discard_job(&left).unwrap();
    assert!(desk.job_files().is_empty());
}

#[test]
fn trn_17_a_plan_needs_a_marked_microphone_when_there_are_two_tracks() {
    let desk = Desk::new();
    let refused = |change: &dyn Fn(&mut JobAsk)| {
        let mut ask = desk.ask();
        change(&mut ask);
        desk.app.plan(ask).unwrap_err().code
    };
    let bad = ErrorCode::Validation;
    assert_eq!(refused(&|ask| ask.mic = None), bad);
    assert_eq!(refused(&|ask| ask.mic = Some(1)), bad);
    assert_eq!(refused(&|ask| ask.others = 7), bad);
    assert_eq!(refused(&|ask| ask.speakers = 0), bad);
    assert_eq!(refused(&|ask| ask.speakers = 21), bad);
    assert_eq!(refused(&|ask| ask.cutoff = 3.0), bad);
    assert_eq!(refused(&|ask| ask.cutoff = f32::NAN), bad);
    assert_eq!(refused(&|ask| ask.preset = "poem".into()), bad);
    assert_eq!(
        refused(&|ask| ask.recording = "../Audio/talk.mkv".into()),
        bad
    );
    let plan = desk.app.plan(desk.ask()).unwrap();
    assert_eq!((plan.mic, plan.others, plan.speakers), (Some(0), 1, 3));
    assert_eq!(plan.names, ["Orisis"]);
}

#[test]
fn trn_09_while_ai_is_off_there_are_no_jobs() {
    let desk = Desk::new();
    let fake = Fake {
        hang_at: Some(1),
        ..Default::default()
    };
    desk.start(&fake);
    desk.until(|_| fake.windows.load(Ordering::SeqCst) == 2);
    desk.app.ai.stop_job();
    assert_eq!(desk.ended().unfinished.len(), 1);
    let mut settings = Settings::load(&desk.app.settings_file).unwrap();
    settings.ai = false;
    settings.save(&desk.app.settings_file).unwrap();
    assert!(desk.jobs().unfinished.is_empty());
    assert!(desk.app.with_ai().is_err());
}

#[test]
fn trn_01_left_over_audio_is_removed_when_memlet_starts_unless_a_job_uses_it() {
    let desk = Desk::new();
    let temp = desk.own().join("temp");
    fs::create_dir_all(&temp).unwrap();
    fs::write(temp.join("others.wav"), "old").unwrap();
    desk.app.ai.clean();
    assert!(!temp.exists());

    let fake = Fake {
        hang_at: Some(0),
        ..Default::default()
    };
    desk.start(&fake);
    desk.until(|_| fake.windows.load(Ordering::SeqCst) == 1);
    let other = Ai::new(desk.app.ai.places.clone());
    other.clean();
    assert!(temp.exists());
    let plan = desk.app.plan(desk.ask()).unwrap();
    let refused = other.start_job(plan, Default::default(), Box::new(fake));
    assert_eq!(refused.unwrap_err().code, ErrorCode::Validation);
    desk.app.ai.stop_job();
    desk.ended();
}

#[test]
fn trn_14_the_page_is_told_to_look_for_unfinished_jobs_when_a_campaign_opens() {
    let campaign = Campaign::copy();
    let app = AppState::new(campaign.parent().join("app-data/settings.json"));
    let told = Arc::new(AtomicUsize::new(0));
    let count = told.clone();
    app.ai.on_told(move |news| {
        assert!(matches!(news, memlet_lib::ai::Told::Jobs));
        count.fetch_add(1, Ordering::SeqCst);
    });
    app.open_campaign(&campaign.path()).unwrap();
    assert_eq!(told.load(Ordering::SeqCst), 1);
    let settings = |ai| SettingsPatch {
        ai: Some(ai),
        ..Default::default()
    };
    app.change_settings(settings(true)).unwrap();
    assert_eq!(told.load(Ordering::SeqCst), 2);
    app.change_settings(settings(true)).unwrap();
    assert_eq!(told.load(Ordering::SeqCst), 2);
    app.change_settings(settings(false)).unwrap();
    assert_eq!(told.load(Ordering::SeqCst), 3);
}

#[test]
fn trn_04_the_answers_of_the_last_job_are_kept_for_its_campaign_without_the_microphone() {
    let desk = Desk::new();
    assert_eq!(desk.jobs().asked, None);
    desk.app.remember(&desk.ask()).unwrap();
    let asked = desk.jobs().asked.unwrap();
    assert_eq!((asked.speakers, asked.cutoff), (3, -55));
    assert_eq!(asked.preset, "recap");

    let parent = desk.campaign.parent();
    desk.app.create_campaign(&parent, "Other").unwrap();
    assert_eq!(desk.jobs().asked, None);
}

#[test]
fn trn_04_keeping_the_answers_never_loses_a_setting_changed_at_the_same_moment() {
    let desk = Desk::new();
    let ask = desk.ask();
    std::thread::scope(|both| {
        both.spawn(|| (0..40).for_each(|_| desk.app.remember(&ask).unwrap()));
        for n in 0..40 {
            let people = Some(vec![format!("Player {n}")]);
            desk.app
                .change_settings(SettingsPatch {
                    people,
                    ..Default::default()
                })
                .unwrap();
        }
    });
    let kept = Settings::load(&desk.app.settings_file).unwrap();
    assert_eq!(kept.people.len(), 40);
}
