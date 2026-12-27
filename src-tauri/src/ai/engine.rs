use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{ChildStdout, Command, Stdio};
use std::thread::{available_parallelism, sleep};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;

use super::helper::{Helper, Stop, last_words};
use super::parts::{PartKind, gets, has_nvidia, is_ready, names_packages, names_python};
use super::{Ai, Places};
use crate::error::{AppError, ErrorCode};
use crate::files::failed;

pub const ENGINES: [&str; 2] = ["builtin", "names"];
pub const BACKENDS: [&str; 4] = ["auto", "vulkan", "cuda", "cpu"];

const SCRIPT: &str = include_str!("names.py");
const LOADING: Duration = Duration::from_secs(300);
const HEARING: Duration = Duration::from_secs(4 * 3600);
const PAUSE: Duration = Duration::from_millis(100);
const SILENCE: f64 = 1.5;
const BREAK: &str = "memlet-window-boundary";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Word {
    #[serde(rename = "word")]
    pub text: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Line {
    pub start: f64,
    pub end: f64,
    pub text: String,
    #[serde(default)]
    pub words: Vec<Word>,
}

pub trait Engine {
    fn hear(&mut self, window: &Path, hints: &str) -> Result<Vec<Line>, AppError>;
    fn using(&self) -> &'static str;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Backend {
    Cuda,
    Vulkan,
    Cpu,
}

pub fn order(backend: &str, cuda: bool) -> Vec<Backend> {
    match backend {
        "cuda" => vec![Backend::Cuda],
        "cpu" => vec![Backend::Cpu],
        "auto" if cuda => vec![Backend::Cuda, Backend::Vulkan, Backend::Cpu],
        _ => vec![Backend::Vulkan, Backend::Cpu],
    }
}

pub fn needed(engine: &str, backend: &str) -> Vec<PartKind> {
    match (engine, backend) {
        ("names", _) => vec![PartKind::Names],
        (_, "cuda") => vec![PartKind::Whisper, PartKind::Cuda],
        _ => vec![PartKind::Whisper],
    }
}

pub fn choose(
    ai: &Ai,
    engine: &str,
    backend: &str,
    temp: &Path,
    stop: &Stop,
) -> Result<Box<dyn Engine>, AppError> {
    let root = &ai.places.root;
    if engine == "names" && !has_nvidia() {
        return Err(AppError::new(
            ErrorCode::Validation,
            "Best names can't be used on this computer because it has no detected NVIDIA card. Choose Built-in in Settings.",
        ));
    }
    if !needed(engine, backend).iter().all(|k| is_ready(*k, root)) {
        return Err(AppError::new(
            ErrorCode::Validation,
            "The chosen speech engine isn't downloaded yet. Download it in Settings first.",
        ));
    }
    if engine == "names" {
        return Ok(Box::new(Names::new(root, temp, stop)?));
    }
    Ok(Box::new(BuiltIn {
        places: ai.places.clone(),
        temp: temp.into(),
        stop: stop.clone(),
        left: order(backend, has_nvidia() && is_ready(PartKind::Cuda, root)),
        server: None,
        problem: None,
    }))
}

fn told(line: &str) -> bool {
    let line = line.trim();
    let noise = (line.starts_with('[') && line.ends_with(']'))
        || (line.starts_with('(') && line.ends_with(')'));
    !noise && line.chars().any(char::is_alphanumeric)
}

pub fn tidy(lines: Vec<Line>) -> Vec<Line> {
    lines
        .into_iter()
        .filter(|line| told(&line.text))
        .map(|mut line| {
            line.text = line.text.trim().into();
            let mut words: Vec<Word> = Vec::new();
            for part in line.words {
                match words.last_mut() {
                    Some(word) if !part.text.starts_with(' ') => {
                        word.text += &part.text;
                        word.end = part.end;
                    }
                    _ => words.push(part),
                }
            }
            words.iter_mut().for_each(|w| w.text = w.text.trim().into());
            words.retain(|word| !word.text.is_empty());
            line.words = words;
            line
        })
        .flat_map(parted)
        .collect()
}

struct Kept {
    from: f64,
    to: f64,
    at: f64,
}

fn kept_speech(log: &str) -> Vec<Kept> {
    log.lines()
        .filter_map(|line| {
            let mut numbers = line
                .split_once("vad_segment_info:")?
                .1
                .split(',')
                .filter_map(|part| part.rsplit(' ').next()?.trim().parse().ok());
            Some(Kept {
                from: numbers.next()?,
                to: numbers.next()?,
                at: numbers.next()?,
            })
        })
        .collect()
}

fn put_back(mut line: Line, kept: &[Kept]) -> Line {
    for word in &mut line.words {
        let middle = f64::midpoint(word.start, word.end);
        let away = |k: &&Kept| {
            let ends = k.at + k.to - k.from;
            (k.at - middle).max(middle - ends).max(0.0)
        };
        if let Some(k) = kept.iter().min_by(|a, b| away(a).total_cmp(&away(b))) {
            let back = |time: f64| (time - k.at + k.from).clamp(k.from, k.to);
            (word.start, word.end) = (back(word.start), back(word.end));
        }
    }
    line
}

fn parted(line: Line) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    for word in &line.words {
        match lines.last_mut() {
            Some(last) if word.start - last.end < SILENCE => {
                last.end = word.end.max(last.end);
                last.text = format!("{} {}", last.text, word.text);
                last.words.push(word.clone());
            }
            _ => lines.push(Line {
                start: word.start,
                end: word.end,
                text: word.text.clone(),
                words: vec![word.clone()],
            }),
        }
    }
    if lines.is_empty() { vec![line] } else { lines }
}

#[derive(Deserialize)]
struct Heard {
    #[serde(default)]
    segments: Vec<Line>,
}

pub fn read_server(answer: &str, log: &str) -> Result<Vec<Line>, AppError> {
    let heard: Heard = serde_json::from_str(answer).map_err(|e| broken(Some(e.to_string())))?;
    let kept = kept_speech(log);
    let lines = heard.segments.into_iter();
    Ok(tidy(lines.map(|line| put_back(line, &kept)).collect()))
}

fn broken(detail: Option<String>) -> AppError {
    AppError {
        detail,
        ..AppError::new(
            ErrorCode::Helper,
            "The speech engine stopped unexpectedly. What was already written is kept. Press Continue to go on, or choose another graphics backend in Settings.",
        )
    }
}

pub fn free_port() -> Result<u16, AppError> {
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

pub fn local(time: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(time))
        .http_status_as_error(false)
        .proxy(None)
        .build()
        .into()
}

pub fn wait_until_loaded(
    helper: &Helper,
    port: u16,
    stop: &Stop,
    log: &Path,
) -> Result<(), AppError> {
    let from = Instant::now();
    let agent = local(Duration::from_secs(5));
    let health = format!("http://127.0.0.1:{port}/health");
    while helper.running() && from.elapsed() < LOADING {
        stop.check()?;
        if agent.get(&health).call().is_ok_and(|a| a.status() == 200) {
            return Ok(());
        }
        sleep(PAUSE);
    }
    stop.check()?;
    Err(broken(last_words(log)))
}

struct Server {
    _helper: Helper,
    port: u16,
    backend: Backend,
}

struct BuiltIn {
    places: Places,
    temp: PathBuf,
    stop: Stop,
    left: Vec<Backend>,
    server: Option<Server>,
    problem: Option<AppError>,
}

impl BuiltIn {
    fn log(&self) -> PathBuf {
        self.temp.join("speech.log")
    }

    fn start(&self, backend: Backend) -> Result<Server, AppError> {
        let folder = match backend {
            Backend::Cuda => self
                .places
                .root
                .join(gets(PartKind::Cuda)[0].to)
                .join("Release"),
            _ => self.places.engine.clone(),
        };
        let port = free_port()?;
        let threads = available_parallelism().map_or(4, |n| (n.get() / 2).clamp(2, 8));
        let mut command = Command::new(folder.join("whisper-server.exe"));
        command
            .current_dir(&folder)
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .args(["-l", "en", "-bs", "5", "-nlp", "-t", &threads.to_string()])
            .arg("-m")
            .arg(self.places.root.join(gets(PartKind::Whisper)[0].to))
            .args(["--vad", "-vsd", "500", "-vp", "200", "-vm"])
            .arg(self.places.engine.join("silero.bin"));
        if backend == Backend::Cpu {
            command.arg("--no-gpu");
        }
        let helper = Helper::start(&mut command, &self.stop, &self.log())?;
        wait_until_loaded(&helper, port, &self.stop, &self.log())?;
        Ok(Server {
            _helper: helper,
            port,
            backend,
        })
    }

    fn ask(&self, port: u16, window: &Path, hints: &str) -> Result<Vec<Line>, AppError> {
        let mut body = Vec::new();
        for (name, value) in [
            ("prompt", hints),
            ("carry_initial_prompt", "true"),
            ("response_format", "verbose_json"),
            ("temperature", "0.0"),
        ] {
            write!(
                body,
                "--{BREAK}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
            )?;
        }
        write!(
            body,
            "--{BREAK}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"window.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )?;
        body.extend(fs::read(window).map_err(failed(window))?);
        write!(body, "\r\n--{BREAK}--\r\n")?;
        let before = self.log().metadata().map_or(0, |log| log.len() as usize);
        let lost = |e: ureq::Error| broken(last_words(&self.log()).or_else(|| Some(e.to_string())));
        let mut answer = local(HEARING)
            .post(format!("http://127.0.0.1:{port}/inference"))
            .content_type(format!("multipart/form-data; boundary={BREAK}"))
            .send(&body)
            .map_err(lost)?;
        let text = answer
            .body_mut()
            .with_config()
            .limit(1 << 28)
            .read_to_string()
            .map_err(lost)?;
        if answer.status() != 200 {
            return Err(broken(Some(text)));
        }
        let log = fs::read(self.log()).map_err(failed(&self.log()))?;
        let log = log.get(before..).unwrap_or_default();
        read_server(&text, &String::from_utf8_lossy(log))
    }
}

impl Engine for BuiltIn {
    fn hear(&mut self, window: &Path, hints: &str) -> Result<Vec<Line>, AppError> {
        while let Some(backend) = self.left.first().copied() {
            let server = match self.server.take() {
                Some(server) => Ok(server),
                None => self.start(backend),
            };
            let heard = server.and_then(|server| {
                let lines = self.ask(server.port, window, hints)?;
                self.server = Some(server);
                Ok(lines)
            });
            match heard {
                Ok(lines) => return Ok(lines),
                Err(e) => {
                    self.stop.check()?;
                    self.left.remove(0);
                    self.problem = Some(e);
                }
            }
        }
        Err(self.problem.clone().unwrap_or_else(|| broken(None)))
    }

    fn using(&self) -> &'static str {
        match self.server.as_ref().map(|server| server.backend) {
            Some(Backend::Cuda) => "NVIDIA graphics card (CUDA)",
            Some(Backend::Vulkan) => "graphics card (Vulkan)",
            Some(Backend::Cpu) => "processor",
            None => "",
        }
    }
}

struct Names {
    helper: Helper,
    said: BufReader<ChildStdout>,
    stop: Stop,
    log: PathBuf,
}

impl Names {
    fn new(root: &Path, temp: &Path, stop: &Stop) -> Result<Names, AppError> {
        let (script, log) = (temp.join("names.py"), temp.join("speech.log"));
        fs::write(&script, SCRIPT).map_err(failed(&script))?;
        let errors = fs::File::create(&log).map_err(failed(&log))?;
        let model = root.join(gets(PartKind::Names)[1].to);
        let helper = Helper::spawn(
            Command::new(names_python(root))
                .args(["-I", "-B"])
                .arg(&script)
                .arg(names_packages(root))
                .arg(model.parent().unwrap_or(root))
                .env("HF_HUB_OFFLINE", "1")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(errors),
            stop,
        )?;
        let said = helper.child().stdout.take();
        let mut names = Names {
            said: BufReader::new(said.ok_or_else(|| broken(None))?),
            helper,
            stop: stop.clone(),
            log,
        };
        names.answer::<String>()?;
        Ok(names)
    }

    fn answer<T: for<'a> Deserialize<'a>>(&mut self) -> Result<T, AppError> {
        let mut line = String::new();
        let read = self.said.read_line(&mut line);
        self.stop.check()?;
        read.ok()
            .and_then(|_| serde_json::from_str(&line).ok())
            .ok_or_else(|| broken(last_words(&self.log)))
    }
}

impl Engine for Names {
    fn hear(&mut self, window: &Path, hints: &str) -> Result<Vec<Line>, AppError> {
        let asked = json!({ "window": window, "hints": hints });
        let sent = match self.helper.child().stdin.as_mut() {
            Some(input) => writeln!(input, "{asked}").and_then(|()| input.flush()),
            None => Ok(()),
        };
        self.stop.check()?;
        sent.map_err(|_| broken(last_words(&self.log)))?;
        self.answer().map(tidy)
    }

    fn using(&self) -> &'static str {
        "NVIDIA graphics card (Best names)"
    }
}
