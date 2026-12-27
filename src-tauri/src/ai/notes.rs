use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use ts_rs::TS;

use super::Ai;
use super::engine::{free_port, local, wait_until_loaded};
use super::helper::{Helper, Stop, last_words};
use super::parts::{PartKind, gets, is_ready};
use super::transcript::plain;
use crate::error::{AppError, ErrorCode};

const REPEAT_PENALTY: f64 = 1.1;
const OLLAMA: &str = "http://127.0.0.1:11434";
const ROOM: usize = 8192;
const CONTEXT_LINES: usize = 8;
const FIRST_GUESS: f64 = 1.0 / 3.0;
const FEWEST: f64 = 1.0 / 4.5;
const FULL: f64 = 0.92;
const TRIES: usize = 6;
const CUTS: usize = 3;
const LEAST: usize = 400;
const READING: f64 = 0.8;
const SHORTENED: usize = 4;
const BIGGEST_MODEL: u64 = 9_000_000_000;
const NOT_WRITERS: [&str; 5] = ["embed", "vision", "vl", "llava", "clip"];
const LITTLE_WORDS: [&str; 4] = ["the", "of", "and", "old"];
const PAUSE: Duration = Duration::from_millis(100);
const THINKING: Duration = Duration::from_secs(1800);

const RULES: &str = "You write notes from tabletop RPG session transcripts. Only use what is in the transcript. Do not invent names, events or details. Use past tense and third person. Every line of a transcript starts with its time and who said it: \"Me\" is the person who keeps the journal, the others are the other people at the table. Never list \"Me\" or a label like \"Speaker 1\" as a character. Output only the notes, in Markdown.";

const READ: &str = "You turn the transcript of a tabletop RPG session into a list of what happened in the story. Only use what is in the transcript. Do not invent names, events or details. Use past tense and third person. Every line of a transcript starts with its time and who said it: \"Me\" is the person who keeps the journal, the others are the other people at the table. Never list \"Me\" or a label like \"Speaker 1\" as a character.";

const EVENTS: &str = "List what happened in the story in this part of the session, in order. Write one bullet point per event: one full sentence in your own words that says who did what, and why it matters if that was said. Never quote or copy what somebody said, and never write that somebody said, asked, described or commented something about the game. The DM is not a character. Skip everything that is not part of the story: greetings, food, computers, the players' own lives, dice, rules, feedback. If a whole stretch is chatter, write nothing about it. Write no times, no headings, no introduction and no summary.";

const WRITE: &str = "You write notes on a tabletop RPG session from a list of what happened. Only use what is in the list. Do not invent names, events, details, dates or times. Use past tense and third person. Never list \"Me\" or a label like \"Speaker 1\" as a character. Output only the notes, in Markdown.";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Preset {
    pub id: String,
    pub name: String,
    pub instructions: String,
}

pub const PRESETS: [(&str, &str, &str); 3] = [
    (
        "recap",
        "Session Recap",
        "Write notes on this session under these headings: People, Places, Events, Open questions. People are the characters of the story. Use short bullet points. Under Events, keep the order in which things happened. Leave a heading out if nothing belongs under it.",
    ),
    (
        "short",
        "Short Summary",
        "Summarise this session in about ten lines of plain text. Tell what happened in the story, in order. Leave out rules talk, jokes and chatter.",
    ),
    (
        "timeline",
        "Timeline",
        "List what happened in the story, in order, one short bullet point per event. Start every bullet point with its time from the transcript, like [0:42:23]. Leave out rules talk, jokes and chatter.",
    ),
];

pub fn presets() -> Vec<Preset> {
    PRESETS
        .map(|(id, name, instructions)| Preset {
            id: id.into(),
            name: name.into(),
            instructions: instructions.into(),
        })
        .into()
}

pub fn instructions(preset: &str, own: &BTreeMap<String, String>) -> Result<String, AppError> {
    if let Some(text) = own.get(preset).filter(|text| !text.trim().is_empty()) {
        return Ok(text.trim().into());
    }
    let known = PRESETS.iter().find(|(id, ..)| *id == preset);
    known.map(|(.., text)| (*text).into()).ok_or_else(|| {
        AppError::new(
            ErrorCode::Validation,
            "That kind of AI notes isn't known. Choose another one.",
        )
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct At {
    pub done: f64,
    pub joining: bool,
    pub part: usize,
    pub of: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Piece {
    pub to: usize,
    pub text: String,
}

pub trait Keeper {
    fn at(&mut self, at: At);

    fn kept(&self) -> Vec<Piece> {
        Vec::new()
    }

    fn keep(&mut self, _: &Piece) -> Result<(), AppError> {
        Ok(())
    }
}

impl<F: FnMut(At)> Keeper for F {
    fn at(&mut self, at: At) {
        self(at);
    }
}

pub enum Answer {
    Text {
        text: String,
        read: usize,
        cut: bool,
    },
    TooLong,
}

pub trait Writer {
    fn room(&self) -> usize;
    fn write(&mut self, rules: &str, asked: &str, most: usize) -> Result<Answer, AppError>;
}

fn words(text: &str) -> Vec<String> {
    let plain = plain(text).to_lowercase();
    plain.split(' ').map(String::from).collect()
}

pub fn names_in(text: &str, names: &[String]) -> Vec<String> {
    let said = words(text);
    let all: Vec<Vec<String>> = names.iter().map(|name| words(name)).collect();
    let used = |word: &str| all.iter().flatten().filter(|w| *w == word).count();
    names
        .iter()
        .zip(&all)
        .filter(|(_, name)| {
            let first = name.first().map_or("", String::as_str);
            let telling = first.len() > 2 && !LITTLE_WORDS.contains(&first) && used(first) == 1;
            !first.is_empty()
                && (said.windows(name.len()).any(|part| part == *name)
                    || telling && said.iter().any(|word| word == first))
        })
        .map(|(name, _)| name.clone())
        .collect()
}

enum Reply {
    Whole(String),
    Cut(String),
    TooLong,
}

struct Work<'a> {
    writer: &'a mut dyn Writer,
    names: &'a [String],
    rules: &'a str,
    instructions: &'a str,
    pace: f64,
    stop: &'a Stop,
}

impl Work<'_> {
    fn most(&self) -> usize {
        self.writer.room() * 3 / 8
    }

    fn budget(&self) -> usize {
        let other = self.rules.len() + self.instructions.len() + 900;
        let room = (self.writer.room() - self.most()) as f64 * FULL;
        ((room / self.pace) as usize)
            .saturating_sub(other)
            .max(LEAST)
    }

    fn ask(&mut self, asked: &str) -> Result<Reply, AppError> {
        self.stop.check()?;
        let long = (self.rules.len() + asked.len()) as f64;
        let most = self.most();
        let answer = self.writer.write(self.rules, asked, most)?;
        self.stop.check()?;
        if let Answer::Text { text, read, cut } = answer {
            let fits = read + most <= self.writer.room();
            let whole = read as f64 >= long * FEWEST / 2.0;
            if fits && whole {
                self.pace = (read as f64 / long).clamp(FEWEST, 1.0);
                let text = text.trim().to_string();
                return Ok(if cut {
                    Reply::Cut(text)
                } else {
                    Reply::Whole(text)
                });
            }
        }
        self.pace = (self.pace * 1.4).min(1.0);
        Ok(Reply::TooLong)
    }

    fn spelling(&self, text: &str) -> String {
        let names = names_in(text, self.names);
        if names.is_empty() {
            return String::new();
        }
        format!(
            "Spell these names exactly like this: {}.\n\n",
            names.join(", ")
        )
    }
}

fn too_long() -> AppError {
    AppError::new(
        ErrorCode::Validation,
        "The text model can't read a part of this transcript, even in small pieces. Try another model in Ollama.",
    )
}

fn fitting(lines: &[&str], budget: usize) -> usize {
    let mut long = 0;
    lines
        .iter()
        .take_while(|line| {
            long += line.len() + 1;
            long <= budget
        })
        .count()
}

fn groups(lists: &[String], limit: usize) -> Vec<&[String]> {
    let (mut found, mut from) = (Vec::new(), 0);
    while from < lists.len() {
        let texts: Vec<&str> = lists[from..].iter().map(String::as_str).collect();
        let to = from + fitting(&texts, limit).max(1);
        found.push(&lists[from..to]);
        from = to;
    }
    found
}

fn broken_up(script: &str, most: usize) -> Vec<String> {
    let mut lines = Vec::new();
    for line in script.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let mut now = String::new();
        for word in line.replace("**", "").split(' ') {
            if !now.is_empty() && now.len() + word.len() > most {
                lines.push(std::mem::take(&mut now));
            }
            if !now.is_empty() {
                now.push(' ');
            }
            now.push_str(word);
        }
        lines.push(now);
    }
    lines
}

pub fn write_notes(
    writer: &mut dyn Writer,
    preset: &str,
    instructions: &str,
    script: &str,
    names: &[String],
    stop: &Stop,
    keeper: &mut dyn Keeper,
) -> Result<String, AppError> {
    let lines = broken_up(script, 300);
    let lines: Vec<&str> = lines.iter().map(String::as_str).collect();
    if lines.is_empty() {
        return Err(AppError::new(
            ErrorCode::Validation,
            "This transcript has no text, so there is nothing to write notes about.",
        ));
    }
    let timeline = preset == "timeline";
    let mut work = Work {
        writer,
        names,
        rules: if timeline { RULES } else { READ },
        instructions: if timeline { instructions } else { EVENTS },
        pace: FIRST_GUESS,
        stop,
    };
    let mut pieces = keeper.kept();
    let mut from = pieces.last().map_or(0, |piece| piece.to);
    while from < lines.len() {
        let share = if timeline { 1.0 } else { READING };
        let done = share * from as f64 / lines.len() as f64;
        let number = pieces.len() + 1;
        let (notes, to) = work.part(&lines, from, &mut |after| {
            keeper.at(At {
                done,
                joining: false,
                part: number,
                of: number + after,
            });
        })?;
        let piece = Piece { to, text: notes };
        keeper.keep(&piece)?;
        pieces.push(piece);
        from = to;
    }
    let parts: Vec<String> = pieces.into_iter().map(|piece| piece.text).collect();
    if timeline {
        return Ok(parts.join("\n") + "\n");
    }
    work.rules = WRITE;
    work.instructions = instructions;
    Ok(work.written(parts, &mut |at| keeper.at(at))? + "\n")
}

impl Work<'_> {
    fn part(
        &mut self,
        lines: &[&str],
        from: usize,
        told: &mut dyn FnMut(usize),
    ) -> Result<(String, usize), AppError> {
        let context = &lines[from.saturating_sub(CONTEXT_LINES)..from];
        let before = if context.is_empty() {
            String::new()
        } else {
            format!(
                "Just before this part, already dealt with and only here for context:\n{}\n\n",
                context.join("\n")
            )
        };
        let (mut most, mut cuts, mut kept) = (lines.len() - from, 0, None);
        for _ in 0..TRIES {
            let budget = self.budget().saturating_sub(before.len()).max(LEAST);
            let count = fitting(&lines[from..], budget).clamp(1, most);
            let to = from + count;
            let text = lines[from..to].join("\n");
            let rest: usize = lines[to..].iter().map(|line| line.len() + 1).sum();
            told(rest.div_ceil(budget));
            let part = if count == lines.len() {
                "The transcript:"
            } else {
                "This is one part of a longer session. The transcript of this part:"
            };
            let asked = format!(
                "{}\n\n{}{before}{part}\n\n{text}",
                self.instructions,
                self.spelling(&text)
            );
            match self.ask(&asked)? {
                Reply::Whole(notes) => return Ok((notes, to)),
                Reply::Cut(notes) => {
                    kept = Some((notes, to));
                    cuts += 1;
                }
                Reply::TooLong => {}
            }
            most = count * 3 / 5;
            if most == 0 || cuts == CUTS || text.len() <= LEAST {
                break;
            }
        }
        kept.ok_or_else(too_long)
    }

    fn written(
        &mut self,
        parts: Vec<String>,
        told: &mut dyn FnMut(At),
    ) -> Result<String, AppError> {
        let read: Vec<String> = parts.into_iter().filter(|list| !list.is_empty()).collect();
        if read.is_empty() {
            return Err(AppError::new(
                ErrorCode::Validation,
                "The text model found nothing of the story in this transcript, so there is nothing to write notes about.",
            ));
        }
        let mut done = READING;
        let mut at = |part, of| {
            told(At {
                done,
                joining: true,
                part,
                of,
            });
            done += (1.0 - done) / 5.0;
        };
        let mut lists = read.clone();
        for _ in 0..=SHORTENED {
            let text = lists.join("\n");
            let budget = self.budget();
            if text.len() <= budget {
                at(1, 1);
                let asked = format!(
                    "{}This is what happened in one whole session, in order:\n\n{text}\n\nWrite the following from it, once, for the whole session:\n{}",
                    self.spelling(&text),
                    self.instructions
                );
                if let Reply::Whole(notes) = self.ask(&asked)? {
                    return Ok(notes);
                }
            }
            let share = (budget as f64 / text.len() as f64).min(1.0) * 0.8;
            let shorter = self.shorter(&lists, share, &mut at)?;
            if shorter.join("\n").len() >= text.len() {
                break;
            }
            lists = shorter;
        }
        Ok(read.join("\n"))
    }

    fn shorter(
        &mut self,
        lists: &[String],
        share: f64,
        at: &mut dyn FnMut(usize, usize),
    ) -> Result<Vec<String>, AppError> {
        let limit = (self.most() as f64 * FULL / self.pace) as usize;
        let groups = groups(lists, limit);
        let of = groups.len();
        let mut next = Vec::new();
        for (n, group) in groups.into_iter().enumerate() {
            at(n + 1, of);
            let text = group.join("\n");
            let most = ((text.lines().count() as f64 * share) as usize).max(1);
            let asked = format!(
                "{}This is a list of what happened in one stretch of a session, in order. Write it again with at most {most} bullet points: put events that belong together into one sentence, leave out the least important ones, and add nothing. Keep the order and the names. Write no headings and no summary.\n\n{text}",
                self.spelling(&text)
            );
            match self.ask(&asked)? {
                Reply::Whole(list) if !list.is_empty() => next.push(list),
                _ => next.extend_from_slice(group),
            }
        }
        Ok(next)
    }
}

fn lost(detail: impl ToString) -> AppError {
    AppError {
        detail: Some(detail.to_string()),
        ..AppError::new(
            ErrorCode::Helper,
            "The text model stopped answering, so the AI notes weren't written.",
        )
    }
}

fn is_too_long(said: &str) -> bool {
    let said = said.to_lowercase();
    said.contains("context") && (said.contains("exceed") || said.contains("length"))
}

struct Server {
    helper: Option<Helper>,
    log: PathBuf,
    url: String,
    model: String,
    room: usize,
    was_loaded: bool,
    stop: Stop,
}

fn ask_ollama(url: &str, path: &str, body: Option<Value>) -> Option<Value> {
    let agent = local(Duration::from_secs(3));
    let answer = match body {
        Some(body) => agent.post(format!("{url}{path}")).send_json(body),
        None => agent.get(format!("{url}{path}")).call(),
    };
    answer.ok()?.body_mut().read_json().ok()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct TextModel {
    pub name: String,
    #[ts(type = "number")]
    pub size: u64,
}

pub fn models_in(tags: &Value) -> Vec<TextModel> {
    let models = tags["models"].as_array().into_iter().flatten();
    let mut found: Vec<TextModel> = models
        .filter_map(|model| {
            let (name, size) = (model["name"].as_str()?, model["size"].as_u64()?);
            let writes = model["capabilities"]
                .as_array()
                .is_none_or(|all| all.iter().any(|c| c == "completion"));
            let small = name.to_lowercase();
            let other = NOT_WRITERS.iter().any(|word| small.contains(word));
            let elsewhere = ["remote_host", "remote_model"]
                .iter()
                .any(|mark| model[*mark].as_str().is_some_and(|at| !at.is_empty()));
            (writes && size > 0 && !other && !elsewhere).then(|| TextModel {
                name: name.into(),
                size,
            })
        })
        .collect();
    found.sort_by(|a, b| (b.size, &b.name).cmp(&(a.size, &a.name)));
    found
}

pub fn pick(tags: &Value, wanted: &str) -> Option<String> {
    let fits = |model: &TextModel| match wanted {
        "" => model.size < BIGGEST_MODEL,
        name => model.name == name,
    };
    models_in(tags)
        .into_iter()
        .find(fits)
        .map(|model| model.name)
}

fn ollama_program() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    let program = home.join("Programs\\Ollama\\ollama.exe");
    let models = std::env::var_os("OLLAMA_MODELS").map_or_else(
        || Some(PathBuf::from(std::env::var_os("USERPROFILE")?).join(".ollama\\models")),
        |folder| Some(folder.into()),
    )?;
    let library = models.join("manifests\\registry.ollama.ai\\library");
    let any = library.read_dir().ok()?.next().is_some();
    (program.is_file() && any).then_some(program)
}

pub fn found_ollama(wanted: &str) -> Option<String> {
    let running = ask_ollama(OLLAMA, "/api/tags", None);
    match running {
        Some(tags) => pick(&tags, wanted).or_else(|| pick(&tags, "")),
        None => ollama_program().map(|_| "Ollama".into()),
    }
}

impl Server {
    fn ollama(
        url: &str,
        wanted: &str,
        helper: Option<Helper>,
        log: &Path,
        stop: &Stop,
    ) -> Option<Server> {
        let model = pick(&ask_ollama(url, "/api/tags", None)?, wanted)?;
        let about = ask_ollama(url, "/api/show", Some(json!({ "model": model })))?;
        let limits = about["model_info"].as_object()?;
        let room = limits
            .iter()
            .find(|(name, _)| name.ends_with(".context_length"))
            .and_then(|(_, limit)| limit.as_u64())
            .map_or(ROOM, |limit| ROOM.min(limit as usize));
        let loaded = ask_ollama(url, "/api/ps", None).is_some_and(|now| {
            let mut models = now["models"].as_array().into_iter().flatten();
            models.any(|m| m["name"] == model.as_str())
        });
        Some(Server {
            helper,
            log: log.into(),
            url: url.into(),
            model,
            room,
            was_loaded: loaded,
            stop: stop.clone(),
        })
    }

    fn llama(program: &Path, model: &Path, log: &Path, stop: &Stop) -> Result<Server, AppError> {
        let port = free_port()?;
        let mut command = Command::new(program);
        command
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .args(["-c", &ROOM.to_string(), "-np", "1", "-ngl", "99"])
            .arg("-m")
            .arg(model);
        let helper = Helper::start(&mut command, stop, log)?;
        wait_until_loaded(&helper, port, stop, log)?;
        Ok(Server {
            helper: Some(helper),
            log: log.into(),
            url: format!("http://127.0.0.1:{port}"),
            model: String::new(),
            room: ROOM,
            was_loaded: true,
            stop: stop.clone(),
        })
    }
}

pub fn question(model: &str, room: usize, rules: &str, asked: &str, most: usize) -> Value {
    let messages = json!([
        { "role": "system", "content": rules },
        { "role": "user", "content": asked },
    ]);
    if model.is_empty() {
        return json!({
            "messages": messages, "temperature": 0.2, "max_tokens": most, "stream": true,
            "repeat_penalty": REPEAT_PENALTY,
            "stream_options": { "include_usage": true },
        });
    }
    json!({
        "model": model, "messages": messages, "stream": true, "truncate": false,
        "think": false,
        "options": { "num_ctx": room, "temperature": 0.2, "num_predict": most, "repeat_penalty": REPEAT_PENALTY },
    })
}

fn read_answer(url: &str, body: &Value, stop: &Stop) -> Result<Answer, String> {
    let mut answer = local(THINKING)
        .post(url)
        .send_json(body)
        .map_err(|e| e.to_string())?;
    if answer.status() != 200 {
        let said = answer
            .body_mut()
            .read_to_string()
            .map_err(|e| e.to_string())?;
        return if is_too_long(&said) {
            Ok(Answer::TooLong)
        } else {
            Err(said)
        };
    }
    let (mut text, mut read, mut cut) = (String::new(), 0, false);
    for line in BufReader::new(answer.body_mut().as_reader()).lines() {
        let line = line.map_err(|e| e.to_string())?;
        if stop.asked() {
            return Err("stopped".into());
        }
        let Ok(piece) = serde_json::from_str::<Value>(line.trim_start_matches("data: ")) else {
            continue;
        };
        if let Some(problem) = piece.get("error") {
            let said = problem.to_string();
            return if is_too_long(&said) {
                Ok(Answer::TooLong)
            } else {
                Err(said)
            };
        }
        for part in [
            &piece["message"]["content"],
            &piece["choices"][0]["delta"]["content"],
        ] {
            text.push_str(part.as_str().unwrap_or_default());
        }
        cut |= piece["done_reason"] == "length" || piece["choices"][0]["finish_reason"] == "length";
        for count in [
            &piece["prompt_eval_count"],
            &piece["usage"]["prompt_tokens"],
        ] {
            read = count.as_u64().map_or(read, |count| count as usize);
        }
    }
    if text.trim().is_empty() {
        return Err("the answer was empty".into());
    }
    Ok(Answer::Text { text, read, cut })
}

impl Writer for Server {
    fn room(&self) -> usize {
        self.room
    }

    fn write(&mut self, rules: &str, asked: &str, most: usize) -> Result<Answer, AppError> {
        let path = if self.model.is_empty() {
            "/v1/chat/completions"
        } else {
            "/api/chat"
        };
        let url = format!("{}{path}", self.url);
        let body = question(&self.model, self.room, rules, asked, most);
        let (done, answered) = channel();
        let stop = self.stop.clone();
        std::thread::spawn(move || done.send(read_answer(&url, &body, &stop)));
        loop {
            self.stop.check()?;
            match answered.recv_timeout(PAUSE) {
                Ok(answer) => {
                    return answer.map_err(|e| {
                        let log = self.helper.as_ref().and_then(|_| last_words(&self.log));
                        lost(log.map_or(e.clone(), |log| format!("{e}\n{log}")))
                    });
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(e) => return Err(lost(e)),
            }
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        if !self.was_loaded {
            let body = json!({ "model": self.model, "keep_alive": 0 });
            ask_ollama(&self.url, "/api/generate", Some(body));
        }
    }
}

pub fn start_llama(
    program: &Path,
    model: &Path,
    temp: &Path,
    stop: &Stop,
) -> Result<Box<dyn Writer>, AppError> {
    Ok(Box::new(Server::llama(
        program,
        model,
        &temp.join("notes.log"),
        stop,
    )?))
}

fn serving(log: &Path, stop: &Stop) -> Result<Option<(String, Option<Helper>)>, AppError> {
    if ask_ollama(OLLAMA, "/api/tags", None).is_some() {
        return Ok(Some((OLLAMA.into(), None)));
    }
    let Some(program) = ollama_program() else {
        return Ok(None);
    };
    let at = format!("127.0.0.1:{}", free_port()?);
    let helper = Helper::start(
        Command::new(program).arg("serve").env("OLLAMA_HOST", &at),
        stop,
        log,
    )?;
    let url = format!("http://{at}");
    for _ in 0..200 {
        stop.check()?;
        if ask_ollama(&url, "/api/tags", None).is_some() {
            return Ok(Some((url, Some(helper))));
        }
        if !helper.running() {
            break;
        }
        std::thread::sleep(PAUSE);
    }
    Ok(None)
}

pub fn models() -> Result<Vec<TextModel>, AppError> {
    let log = std::env::temp_dir().join("memlet-ollama.log");
    let Some((url, _helper)) = serving(&log, &Stop::default())? else {
        return Ok(Vec::new());
    };
    let tags = ask_ollama(&url, "/api/tags", None);
    Ok(tags.map(|tags| models_in(&tags)).unwrap_or_default())
}

pub fn choose(
    ai: &Ai,
    wanted: &str,
    temp: &Path,
    stop: &Stop,
) -> Result<Box<dyn Writer>, AppError> {
    let log = temp.join("notes.log");
    if let Some((url, helper)) = serving(&log, stop)?
        && let Some(server) = Server::ollama(&url, wanted, helper, &log, stop)
    {
        return Ok(Box::new(server));
    }
    if !wanted.is_empty() {
        return Err(AppError::new(
            ErrorCode::Validation,
            &format!(
                "The text model {wanted} can't be found in Ollama. Choose another one in Settings."
            ),
        ));
    }
    built_in(ai, temp, stop)
}

pub fn built_in(ai: &Ai, temp: &Path, stop: &Stop) -> Result<Box<dyn Writer>, AppError> {
    let root = &ai.places.root;
    if !is_ready(PartKind::Notes, root) {
        return Err(AppError::new(
            ErrorCode::Validation,
            "There is no text model on this computer yet. Add one to Ollama, or download the notes model in Settings.",
        ));
    }
    let [runner, model] = gets(PartKind::Notes) else {
        return Err(lost("the catalogue is incomplete"));
    };
    let proof = runner.inside.map_or("", |inside| inside.proof);
    let program = root.join(runner.to).join(proof);
    start_llama(&program, &root.join(model.to), temp, stop)
}
