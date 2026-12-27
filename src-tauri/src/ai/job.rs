use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::json;
use ts_rs::TS;

use super::audio::{RATE, Wav, extract, seconds};
use super::engine::{self, Engine};
use super::helper::Stop;
use super::notes::{self, At, Keeper, Piece, Writer, found_ollama, instructions, write_notes};
use super::parts::{PartKind, enough_space, is_ready};
use super::speakers::{Listen, Listener};
use super::transcript::{Heard, Journal, Plan, Seen, plan_of, script, spans, write};
use super::{Ai, Told, held};
use crate::campaign::timing::{Timing, Track, write_timing};
use crate::campaign::versions::{VersionKind, version_file};
use crate::error::{AppError, ErrorCode};
use crate::files::{failed, read_text, write_atomic};
use crate::settings::Asked;

const LONGEST: f64 = 8.0 * 3600.0;
const TOLD_EVERY: Duration = Duration::from_millis(300);
const JOURNAL: &str = "jsonl";
const PARTS: &str = "parts";

type Own = BTreeMap<String, String>;

pub trait Tools: Send {
    fn model(&self) -> &str;
    fn engine(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Engine>, AppError>;
    fn listener(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Listen>, AppError>;
    fn writer(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Writer>, AppError>;
}

pub struct Models {
    pub engine: String,
    pub backend: String,
    pub model: String,
}

impl Tools for Models {
    fn model(&self) -> &str {
        &self.model
    }

    fn engine(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Engine>, AppError> {
        engine::choose(ai, &self.engine, &self.backend, temp, stop)
    }

    fn listener(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Listen>, AppError> {
        Ok(Box::new(Listener::start(&ai.places, temp, stop)?))
    }

    fn writer(&self, ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Writer>, AppError> {
        notes::choose(ai, &self.model, temp, stop)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum Step {
    Reading,
    Transcribing,
    Notes,
    Joining,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Job {
    pub id: String,
    pub entry: String,
    pub title: String,
    pub recording: String,
    pub step: Step,
    pub done: f64,
    pub using: Option<String>,
    pub part: Option<(usize, usize)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Ended {
    pub id: String,
    pub entry: String,
    pub title: String,
    pub problem: Option<AppError>,
}

#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Unfinished {
    pub id: String,
    pub entry: String,
    pub title: String,
    pub recording: String,
    pub reached: f64,
    pub written: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Jobs {
    pub running: Option<Job>,
    pub ended: Option<Ended>,
    pub unfinished: Vec<Unfinished>,
    pub asked: Option<Asked>,
}

#[derive(Default)]
pub struct Now {
    running: Option<(Stop, Job)>,
    ended: Option<Ended>,
}

fn refused(message: &str) -> AppError {
    AppError::new(ErrorCode::Validation, message)
}

fn name_of(recording: &Path) -> String {
    let name = recording.file_name().unwrap_or_default();
    name.to_string_lossy().into_owned()
}

fn made(plan: &Plan, kind: VersionKind) -> PathBuf {
    let name = version_file(&plan.entry, &plan.id, kind);
    plan.campaign.join("entries").join(name)
}

fn script_file(plan: &Plan) -> PathBuf {
    match &plan.script {
        Some(id) => plan.campaign.join("entries").join(format!("{id}.md")),
        None => made(plan, VersionKind::Transcript),
    }
}

struct Parts<'a> {
    work: &'a mut Work,
    path: PathBuf,
    file: File,
    kept: Vec<Piece>,
}

impl<'a> Parts<'a> {
    fn open(work: &'a mut Work, path: PathBuf, basis: &str) -> Result<Parts<'a>, AppError> {
        let old = fs::read_to_string(&path).unwrap_or_default();
        let mut lines = old.split_inclusive('\n');
        let (mut text, mut kept) = (format!("{basis}\n"), Vec::new());
        if lines.next() == Some(text.as_str()) {
            for line in lines.filter(|line| line.ends_with('\n')) {
                let Ok(piece) = serde_json::from_str(line) else {
                    break;
                };
                kept.push(piece);
                text.push_str(line);
            }
        }
        write_atomic(&path, text)?;
        let file = OpenOptions::new()
            .append(true)
            .open(&path)
            .map_err(failed(&path))?;
        Ok(Parts {
            work,
            path,
            file,
            kept,
        })
    }
}

impl Keeper for Parts<'_> {
    fn at(&mut self, at: At) {
        self.work.writing(at);
    }

    fn kept(&self) -> Vec<Piece> {
        self.kept.clone()
    }

    fn keep(&mut self, piece: &Piece) -> Result<(), AppError> {
        let line = json!(piece).to_string() + "\n";
        self.file
            .write_all(line.as_bytes())
            .and_then(|()| self.file.sync_data())
            .map_err(failed(&self.path))
    }
}

struct Work {
    ai: Ai,
    stop: Stop,
    temp: PathBuf,
    own: Own,
    tools: Box<dyn Tools>,
    told: Instant,
}

impl Work {
    fn at(&mut self, step: Step, done: f64, using: Option<&str>) {
        let mut new = false;
        if let Some((_, job)) = &mut held(&self.ai.jobs).running {
            new = job.step != step || job.using.as_deref() != using;
            job.step = step;
            job.done = done.clamp(0.0, 1.0);
            job.using = using.map(Into::into);
            job.part = None;
        }
        if new || self.told.elapsed() >= TOLD_EVERY {
            self.told = Instant::now();
            self.ai.tell(Told::Jobs);
        }
    }

    fn writing(&mut self, at: At) {
        let step = if at.joining {
            Step::Joining
        } else {
            Step::Notes
        };
        if let Some((_, job)) = &mut held(&self.ai.jobs).running {
            job.step = step;
            job.done = at.done;
            job.part = Some((at.part, at.of));
        }
        self.ai.tell(Told::Jobs);
    }

    fn transcribe(&mut self, journal: &mut Journal) -> Result<Timing, AppError> {
        let plan = journal.plan.clone();
        if Seen::of(&plan.recording)? != plan.seen {
            return Err(refused(
                "The recording was changed after this job started, so it can't go on. Discard this job and transcribe the recording again.",
            ));
        }
        let long = seconds(&plan.recording, plan.others)?.unwrap_or(LONGEST);
        let tracks = 1 + usize::from(plan.mic.is_some());
        enough_space(&self.temp, (long * (tracks * RATE * 2) as f64) as u64)?;

        let (others, mic) = (self.temp.join("others.wav"), self.temp.join("mic.wav"));
        let mut wanted = vec![(plan.others, others.as_path())];
        wanted.extend(plan.mic.map(|track| (track, mic.as_path())));
        let stop = self.stop.clone();
        let wavs = extract(&plan.recording, &wanted, &stop, &mut |at, whole| {
            self.at(Step::Reading, at / whole.unwrap_or(LONGEST), None);
        })?;

        self.at(Step::Transcribing, 0.0, None);
        let mut listener = match plan.speakers {
            1 => None,
            _ => Some(self.tools.listener(&self.ai, &self.temp, &stop)?),
        };
        let mut engine = self.tools.engine(&self.ai, &self.temp, &stop)?;
        let heard = Heard {
            mic: wavs.get(1),
            others: &wavs[0],
        };
        let temp = self.temp.clone();
        write(
            journal,
            &heard,
            engine.as_mut(),
            listener.as_mut().map(|listener| &mut **listener as _),
            &temp,
            &stop,
            &mut |done, using| self.at(Step::Transcribing, done, Some(using)),
        )?;
        let heard = |track: usize, wav: &Wav| Track {
            track,
            gain: wav.gain(),
        };
        let name = plan.recording.file_name();
        Ok(Timing {
            recording: name.map(|name| name.to_string_lossy().into_owned()),
            size: plan.seen.size,
            seconds: wavs.iter().map(Wav::seconds).fold(0.0, f64::max),
            mic: plan
                .mic
                .zip(wavs.get(1))
                .map(|(track, wav)| heard(track, wav)),
            others: Some(heard(plan.others, &wavs[0])),
            lines: spans(&journal.plan, &journal.parts),
            ..Default::default()
        })
    }

    fn note(&mut self, plan: &Plan, script: &str) -> Result<(), AppError> {
        self.at(Step::Notes, 0.0, None);
        let asked = instructions(&plan.preset, &self.own)?;
        let stop = self.stop.clone();
        let mut writer = self.tools.writer(&self.ai, &self.temp, &stop)?;
        let basis = json!([plan.preset, asked, script, self.tools.model()]).to_string();
        let mut parts = Parts::open(self, self.ai.parts_file(&plan.id), &basis)?;
        let text = write_notes(
            writer.as_mut(),
            &plan.preset,
            &asked,
            script,
            &plan.names,
            &stop,
            &mut parts,
        )?;
        drop(writer);
        stop.check()?;
        write_atomic(&made(plan, VersionKind::Notes), text)?;
        self.ai.tell(Told::Made);
        Ok(())
    }

    fn whole(&mut self, mut journal: Journal) -> Result<(), AppError> {
        let written = script_file(&journal.plan);
        if !written.is_file() {
            if journal.plan.script.is_some() {
                return Err(refused(
                    "The transcript these notes are made from was deleted. Discard this job.",
                ));
            }
            let timing = self.transcribe(&mut journal)?;
            write_timing(&written, &timing)?;
            write_atomic(&written, script(&journal.plan, &journal.parts))?;
            self.ai.tell(Told::Made);
        }
        if !made(&journal.plan, VersionKind::Notes).is_file() {
            self.note(&journal.plan, &read_text(&written)?)?;
        }
        let _ = fs::remove_file(self.ai.parts_file(&journal.plan.id));
        journal.remove()
    }
}

pub fn needs(ai: &Ai, chosen: &Models, speakers: usize) -> Vec<PartKind> {
    let mut needs = engine::needed(&chosen.engine, &chosen.backend);
    if speakers > 1 {
        needs.push(PartKind::Speakers);
    }
    needs.push(PartKind::Notes);
    let root = &ai.places.root;
    needs.retain(|kind| {
        !is_ready(*kind, root)
            && (*kind != PartKind::Notes || found_ollama(&chosen.model).is_none())
    });
    needs
}

impl Ai {
    fn journals(&self) -> PathBuf {
        self.places.root.join("jobs")
    }

    fn parts_file(&self, id: &str) -> PathBuf {
        self.journals().join(format!("{id}.{PARTS}"))
    }

    fn temp(&self) -> PathBuf {
        self.places.root.join("temp")
    }

    fn lock(&self) -> Result<File, AppError> {
        let folder = self.journals();
        fs::create_dir_all(&folder).map_err(failed(&folder))?;
        OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .share_mode(0)
            .open(folder.join("lock"))
            .map_err(|e| AppError {
                detail: Some(e.to_string()),
                ..refused(
                    "Another Memlet is working on a recording. Wait until it is done, or stop it there.",
                )
            })
    }

    pub fn clean(&self) {
        if self.temp().exists() && self.lock().is_ok() {
            let _ = fs::remove_dir_all(self.temp());
        }
    }

    pub fn is_working(&self) -> bool {
        held(&self.jobs).running.is_some()
    }

    pub fn stop_job(&self) {
        let stop = held(&self.jobs).running.as_ref().map(|(s, _)| s.clone());
        if let Some(stop) = stop {
            stop.now();
        }
    }

    pub fn wait_for_job(&self, most: Duration) {
        let from = Instant::now();
        while self.is_working() && from.elapsed() < most {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn jobs(&self, campaign: Option<&str>) -> Jobs {
        let (running, ended) = {
            let now = held(&self.jobs);
            let running = now.running.as_ref().map(|(_, job)| job.clone());
            (running, now.ended.clone())
        };
        let busy = running.as_ref().map(|job| job.id.as_str());
        let mut unfinished = self.left(campaign, busy);
        unfinished.sort_by(|a, b| b.id.cmp(&a.id));
        Jobs {
            running,
            ended,
            unfinished,
            asked: None,
        }
    }

    fn left(&self, campaign: Option<&str>, busy: Option<&str>) -> Vec<Unfinished> {
        let files = fs::read_dir(self.journals()).into_iter().flatten();
        files
            .flatten()
            .map(|file| file.path())
            .filter(|path| {
                path.extension().is_some_and(|kind| kind == JOURNAL)
                    && path.file_stem().and_then(|id| id.to_str()) != busy
            })
            .filter_map(|path| plan_of(&path))
            .filter(|(plan, _)| Some(plan.campaign_id.as_str()) == campaign)
            .map(|(plan, reached)| Unfinished {
                written: plan.script.is_some() || script_file(&plan).is_file(),
                recording: name_of(&plan.recording),
                id: plan.id,
                entry: plan.entry,
                title: plan.title,
                reached,
            })
            .collect()
    }

    fn journal(&self, id: &str) -> Result<PathBuf, AppError> {
        let path = self.journals().join(format!("{id}.{JOURNAL}"));
        let safe = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '.';
        if !id.chars().all(safe) || !path.is_file() {
            return Err(refused("This unfinished job is already gone."));
        }
        Ok(path)
    }

    pub fn discard_job(&self, id: &str) -> Result<(), AppError> {
        let path = self.journal(id)?;
        let _lock = self.lock()?;
        let _ = fs::remove_file(self.parts_file(id));
        fs::remove_file(&path).map_err(failed(&path))?;
        self.tell(Told::Jobs);
        Ok(())
    }

    pub fn start_job(&self, plan: Plan, own: Own, tools: Box<dyn Tools>) -> Result<(), AppError> {
        let path = self.journals().join(format!("{}.{JOURNAL}", plan.id));
        self.begin(&plan.clone(), own, tools, move |work| {
            work.whole(Journal::create(&path, plan)?)
        })
    }

    pub fn continue_job(
        &self,
        id: &str,
        campaign: &Path,
        own: Own,
        tools: Box<dyn Tools>,
    ) -> Result<(), AppError> {
        let path = self.journal(id)?;
        let mut plan = plan_of(&path)
            .ok_or_else(|| {
                refused("This unfinished job can't be read any more. Discard it and start again.")
            })?
            .0;
        plan.campaign = campaign.into();
        self.begin(&plan.clone(), own, tools, move |work| {
            let mut journal = Journal::open(&path)?;
            journal.plan = plan;
            work.whole(journal)
        })
    }

    fn begin(
        &self,
        plan: &Plan,
        own: Own,
        tools: Box<dyn Tools>,
        run: impl FnOnce(&mut Work) -> Result<(), AppError> + Send + 'static,
    ) -> Result<(), AppError> {
        let stop = Stop::default();
        let job = Job {
            id: plan.id.clone(),
            entry: plan.entry.clone(),
            title: plan.title.clone(),
            recording: name_of(&plan.recording),
            step: Step::Reading,
            done: 0.0,
            using: None,
            part: None,
        };
        let temp = self.temp();
        let lock = {
            let mut now = held(&self.jobs);
            if now.running.is_some() {
                return Err(refused(
                    "Another job is still running. Wait until it is done, or stop it first.",
                ));
            }
            let lock = self.lock()?;
            let _ = fs::remove_dir_all(&temp);
            fs::create_dir_all(&temp).map_err(failed(&temp))?;
            now.running = Some((stop.clone(), job));
            now.ended = None;
            lock
        };
        self.tell(Told::Jobs);
        let mut work = Work {
            ai: self.clone(),
            stop,
            temp,
            own,
            tools,
            told: Instant::now(),
        };
        std::thread::spawn(move || {
            let result = run(&mut work);
            let _ = fs::remove_dir_all(&work.temp);
            drop(lock);
            {
                let mut now = held(&work.ai.jobs);
                let stopped = work.stop.asked();
                now.ended = now.running.take().and_then(|(_, job)| {
                    let ended = Ended {
                        id: job.id,
                        entry: job.entry,
                        title: job.title,
                        problem: result.err(),
                    };
                    (ended.problem.is_none() || !stopped).then_some(ended)
                });
            }
            work.ai.tell(Told::Jobs);
        });
        Ok(())
    }
}
