use std::ffi::{CString, c_char, c_float, c_void};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::process::{ChildStdout, Command, Stdio};

use serde::{Deserialize, Serialize};
use windows_sys::Win32::Foundation::HMODULE;
use windows_sys::Win32::System::LibraryLoader::{
    GetProcAddress, LOAD_WITH_ALTERED_SEARCH_PATH, LoadLibraryExW,
};

use super::Places;
use super::audio::{RATE, Wav};
use super::helper::{Helper, Stop, last_words};
use super::parts::{PartKind, gets};
use crate::error::{AppError, ErrorCode};
use crate::files::failed;

pub const FLAG: &str = "--speakers";
const THREADS: i32 = 4;
const APART: f32 = 0.5;
const MOST_HEARD: f64 = 60.0;
const SURE: f64 = 8.0;
const HEAVY: f64 = 30.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    pub start: f64,
    pub end: f64,
    pub voice: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Voice {
    pub seconds: f64,
    pub print: Vec<f32>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Voices {
    pub turns: Vec<Turn>,
    pub voices: Vec<Voice>,
}

fn broken(detail: Option<String>) -> AppError {
    AppError {
        detail,
        ..AppError::new(
            ErrorCode::Helper,
            "The program that tells voices apart stopped unexpectedly. What was already written is kept. Press Continue to go on.",
        )
    }
}

pub struct Listener {
    helper: Helper,
    said: BufReader<ChildStdout>,
    stop: Stop,
    log: PathBuf,
}

impl Listener {
    pub fn start(places: &Places, temp: &Path, stop: &Stop) -> Result<Listener, AppError> {
        let log = temp.join("speakers.log");
        let errors = std::fs::File::create(&log).map_err(failed(&log))?;
        let [library, turns, prints] = gets(PartKind::Speakers) else {
            return Err(broken(None));
        };
        let inside = library.inside.map_or("", |inside| inside.proof);
        let helper = Helper::spawn(
            Command::new(&places.program)
                .arg(FLAG)
                .arg(places.root.join(library.to).join(inside))
                .arg(places.root.join(turns.to))
                .arg(places.root.join(prints.to))
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(errors),
            stop,
        )?;
        let said = helper.child().stdout.take();
        Ok(Listener {
            said: BufReader::new(said.ok_or_else(|| broken(None))?),
            helper,
            stop: stop.clone(),
            log,
        })
    }
}

pub trait Listen: Send {
    fn listen(&mut self, window: &Path) -> Result<Voices, AppError>;
}

impl Listen for Listener {
    fn listen(&mut self, window: &Path) -> Result<Voices, AppError> {
        let asked = serde_json::to_string(window).map_err(|e| broken(Some(e.to_string())))?;
        let sent = match self.helper.child().stdin.as_mut() {
            Some(input) => writeln!(input, "{asked}").and_then(|()| input.flush()),
            None => Ok(()),
        };
        let mut line = String::new();
        let read = sent.and_then(|()| self.said.read_line(&mut line));
        self.stop.check()?;
        read.ok()
            .and_then(|_| serde_json::from_str(&line).ok())
            .ok_or_else(|| broken(last_words(&self.log)))
    }
}

fn dot(a: &[f32], b: &[f32]) -> f64 {
    a.iter().zip(b).map(|(a, b)| f64::from(a * b)).sum()
}

fn unit(mut print: Vec<f32>) -> Vec<f32> {
    let long = dot(&print, &print).sqrt().max(1e-9) as f32;
    print.iter_mut().for_each(|x| *x /= long);
    print
}

struct Group {
    seconds: f64,
    print: Vec<f32>,
    members: Vec<usize>,
}

impl Group {
    fn joined(&mut self, other: Group) {
        let (a, b) = (self.seconds as f32, other.seconds as f32);
        let sum = self.print.iter().zip(&other.print);
        self.print = unit(sum.map(|(x, y)| x * a + y * b).collect());
        self.seconds += other.seconds;
        self.members.extend(other.members);
    }

    fn cost(&self, other: &Group) -> f64 {
        let weight = self.seconds * other.seconds / (self.seconds + other.seconds);
        weight.min(HEAVY) * (1.0 - dot(&self.print, &other.print))
    }
}

pub fn same_people(voices: &[&Voice], people: usize) -> Vec<usize> {
    let mut by_time: Vec<usize> = (0..voices.len()).collect();
    by_time.sort_by(|a, b| voices[*b].seconds.total_cmp(&voices[*a].seconds));
    let sure = by_time
        .iter()
        .filter(|v| voices[**v].seconds >= SURE)
        .count();
    let (heard, faint) = by_time.split_at(sure.max(people).min(voices.len()));
    let mut groups: Vec<Group> = heard
        .iter()
        .map(|&v| Group {
            seconds: voices[v].seconds.max(0.1),
            print: unit(voices[v].print.clone()),
            members: vec![v],
        })
        .collect();
    while groups.len() > people.max(1) {
        let mut best = (f64::MAX, 0, 0);
        for a in 0..groups.len() {
            for b in a + 1..groups.len() {
                let cost = groups[a].cost(&groups[b]);
                if cost < best.0 {
                    best = (cost, a, b);
                }
            }
        }
        let other = groups.swap_remove(best.2);
        groups[best.1].joined(other);
    }
    let mut person = vec![0; voices.len()];
    for (n, group) in groups.iter().enumerate() {
        for &v in &group.members {
            person[v] = n;
        }
    }
    for &v in faint {
        let print = unit(voices[v].print.clone());
        let near = |g: &Group| dot(&g.print, &print);
        person[v] = (0..groups.len())
            .max_by(|a, b| near(&groups[*a]).total_cmp(&near(&groups[*b])))
            .unwrap_or(0);
    }
    person
}

#[repr(C)]
struct Model {
    path: *const c_char,
    threads: i32,
    debug: i32,
    provider: *const c_char,
}

#[repr(C)]
struct TurnModel {
    path: *const c_char,
    shift: c_float,
}

#[repr(C)]
struct Config {
    turns: TurnModel,
    threads: i32,
    debug: i32,
    provider: *const c_char,
    prints: Model,
    clusters: i32,
    threshold: c_float,
    confidence: i32,
    shortest: c_float,
    pause: c_float,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Segment {
    start: c_float,
    end: c_float,
    voice: i32,
    confidence: c_float,
}

type Handle = *const c_void;

struct Library {
    create: unsafe extern "C" fn(*const Config) -> Handle,
    process: unsafe extern "C" fn(Handle, *const c_float, i32) -> Handle,
    count: unsafe extern "C" fn(Handle) -> i32,
    segments: unsafe extern "C" fn(Handle) -> *const Segment,
    free_segments: unsafe extern "C" fn(*const Segment),
    free_result: unsafe extern "C" fn(Handle),
    extractor: unsafe extern "C" fn(*const Model) -> Handle,
    size: unsafe extern "C" fn(Handle) -> i32,
    stream: unsafe extern "C" fn(Handle) -> Handle,
    accept: unsafe extern "C" fn(Handle, i32, *const c_float, i32),
    finished: unsafe extern "C" fn(Handle),
    is_ready: unsafe extern "C" fn(Handle, Handle) -> i32,
    print: unsafe extern "C" fn(Handle, Handle) -> *const c_float,
    free_print: unsafe extern "C" fn(*const c_float),
    free_stream: unsafe extern "C" fn(Handle),
}

fn function<F: Copy>(library: HMODULE, name: &str) -> Result<F, String> {
    const { assert!(size_of::<F>() == size_of::<usize>()) };
    let full = CString::new(format!("SherpaOnnx{name}")).map_err(|e| e.to_string())?;
    match unsafe { GetProcAddress(library, full.as_ptr().cast()) } {
        Some(found) => Ok(unsafe { std::mem::transmute_copy(&found) }),
        None => Err(format!("{name} is missing")),
    }
}

fn load(path: &Path) -> Result<Library, String> {
    let path: PathBuf = path.components().collect();
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let library = unsafe {
        LoadLibraryExW(
            name.as_ptr(),
            std::ptr::null_mut(),
            LOAD_WITH_ALTERED_SEARCH_PATH,
        )
    };
    if library.is_null() {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(Library {
        create: function(library, "CreateOfflineSpeakerDiarization")?,
        process: function(library, "OfflineSpeakerDiarizationProcess")?,
        count: function(library, "OfflineSpeakerDiarizationResultGetNumSegments")?,
        segments: function(library, "OfflineSpeakerDiarizationResultSortByStartTime")?,
        free_segments: function(library, "OfflineSpeakerDiarizationDestroySegment")?,
        free_result: function(library, "OfflineSpeakerDiarizationDestroyResult")?,
        extractor: function(library, "CreateSpeakerEmbeddingExtractor")?,
        size: function(library, "SpeakerEmbeddingExtractorDim")?,
        stream: function(library, "SpeakerEmbeddingExtractorCreateStream")?,
        accept: function(library, "OnlineStreamAcceptWaveform")?,
        finished: function(library, "OnlineStreamInputFinished")?,
        is_ready: function(library, "SpeakerEmbeddingExtractorIsReady")?,
        print: function(library, "SpeakerEmbeddingExtractorComputeEmbedding")?,
        free_print: function(library, "SpeakerEmbeddingExtractorDestroyEmbedding")?,
        free_stream: function(library, "DestroyOnlineStream")?,
    })
}

struct Ear {
    library: Library,
    apart: Handle,
    extractor: Handle,
}

impl Ear {
    fn new(library: &Path, turns: &str, prints: &str) -> Result<Ear, String> {
        let library = load(library)?;
        let text = |words: &str| CString::new(words).map_err(|e| e.to_string());
        let (turns, prints, cpu) = (text(turns)?, text(prints)?, text("cpu")?);
        let model = || Model {
            path: prints.as_ptr(),
            threads: THREADS,
            debug: 0,
            provider: cpu.as_ptr(),
        };
        let config = Config {
            turns: TurnModel {
                path: turns.as_ptr(),
                shift: 0.1,
            },
            threads: THREADS,
            debug: 0,
            provider: cpu.as_ptr(),
            prints: model(),
            clusters: -1,
            threshold: APART,
            confidence: 0,
            shortest: 0.3,
            pause: 0.5,
        };
        let (apart, extractor) =
            unsafe { ((library.create)(&config), (library.extractor)(&model())) };
        if apart.is_null() || extractor.is_null() {
            return Err("the voice models could not be loaded".into());
        }
        Ok(Ear {
            library,
            apart,
            extractor,
        })
    }

    fn turns(&self, samples: &[f32]) -> Vec<Turn> {
        let call = &self.library;
        unsafe {
            let result = (call.process)(self.apart, samples.as_ptr(), samples.len() as i32);
            if result.is_null() {
                return Vec::new();
            }
            let count = (call.count)(result).max(0) as usize;
            let segments = (call.segments)(result);
            let turns = if segments.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(segments, count)
                    .iter()
                    .map(|s| Turn {
                        start: s.start.into(),
                        end: s.end.into(),
                        voice: s.voice.max(0) as usize,
                    })
                    .collect()
            };
            (call.free_segments)(segments);
            (call.free_result)(result);
            turns
        }
    }

    fn print(&self, samples: &[f32]) -> Option<Vec<f32>> {
        let call = &self.library;
        unsafe {
            let stream = (call.stream)(self.extractor);
            (call.accept)(stream, RATE as i32, samples.as_ptr(), samples.len() as i32);
            (call.finished)(stream);
            let print = ((call.is_ready)(self.extractor, stream) != 0)
                .then(|| (call.print)(self.extractor, stream))
                .filter(|print| !print.is_null())
                .map(|print| {
                    let size = (call.size)(self.extractor).max(0) as usize;
                    let copy = std::slice::from_raw_parts(print, size).to_vec();
                    (call.free_print)(print);
                    copy
                });
            (call.free_stream)(stream);
            print
        }
    }

    fn listen(&self, window: &Path) -> Result<Voices, AppError> {
        let wav = Wav::open(window)?;
        let samples: Vec<f32> = wav
            .read(0.0, wav.seconds())?
            .into_iter()
            .map(|s| f32::from(s) / 32768.0)
            .collect();
        if samples.len() < RATE {
            return Ok(Voices::default());
        }
        let found = self.turns(&samples);
        let mut heard = Voices::default();
        let last = found.iter().map(|turn| turn.voice).max();
        for voice in 0..last.map_or(0, |last| last + 1) {
            let mut alone = alone(&found, voice);
            alone.sort_by(|a, b| (b.1 - b.0).total_cmp(&(a.1 - a.0)));
            let mut spoken = Vec::new();
            for (from, to) in alone {
                let place = |at: f64| ((at * RATE as f64) as usize).min(samples.len());
                if spoken.len() < (MOST_HEARD * RATE as f64) as usize {
                    spoken.extend_from_slice(&samples[place(from)..place(to)]);
                }
            }
            let mine = found.iter().filter(|turn| turn.voice == voice);
            let seconds = mine.clone().map(|turn| turn.end - turn.start).sum();
            if let Some(print) = self.print(&spoken) {
                let voice = heard.voices.len();
                heard.turns.extend(mine.map(|turn| Turn {
                    voice,
                    ..turn.clone()
                }));
                heard.voices.push(Voice { seconds, print });
            }
        }
        heard.turns.sort_by(|a, b| a.start.total_cmp(&b.start));
        Ok(heard)
    }
}

fn alone(turns: &[Turn], voice: usize) -> Vec<(f64, f64)> {
    let mut pieces = Vec::new();
    for mine in turns.iter().filter(|turn| turn.voice == voice) {
        let mut from = mine.start;
        for other in turns.iter().filter(|turn| turn.voice != voice) {
            if other.end > from && other.start < mine.end {
                if other.start - from > 0.3 {
                    pieces.push((from, other.start));
                }
                from = from.max(other.end);
            }
        }
        if mine.end - from > 0.3 {
            pieces.push((from, mine.end));
        }
    }
    if pieces.is_empty() {
        let mine = turns.iter().filter(|turn| turn.voice == voice);
        pieces = mine.map(|turn| (turn.start, turn.end)).collect();
    }
    pieces
}

pub fn serve(asked: &[String]) -> i32 {
    let [library, turns, prints] = asked else {
        return 2;
    };
    let ear = match Ear::new(Path::new(library), turns, prints) {
        Ok(ear) => ear,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    for line in std::io::stdin().lines().map_while(Result::ok) {
        let heard = serde_json::from_str::<PathBuf>(&line)
            .map_err(|e| e.to_string())
            .and_then(|window| ear.listen(&window).map_err(|e| format!("{e:?}")))
            .and_then(|voices| serde_json::to_string(&voices).map_err(|e| e.to_string()));
        match heard {
            Ok(answer) => println!("{answer}"),
            Err(e) => {
                eprintln!("{e}");
                return 1;
            }
        }
    }
    0
}
