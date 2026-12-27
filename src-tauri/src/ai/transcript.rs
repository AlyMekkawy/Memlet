use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use windows_sys::Win32::Globalization::{NormalizationKD, NormalizeString};

use super::audio::Wav;
use super::engine::{Engine, Line};
use super::helper::Stop;
use super::speakers::{Listen, Turn, Voice, Voices, same_people};
use crate::campaign::timing::Span;
use crate::error::{AppError, ErrorCode};
use crate::files::failed;

const WINDOW: f64 = 600.0;
const SEARCHED: f64 = 60.0;
const QUIET: f64 = 0.4;
const MOST_HINTS: usize = 600;
const SAME_BREATH: f64 = 2.0;
const LONGEST_LINE: usize = 300;
const SLIP: f64 = 0.6;
const SLIP_WORDS: usize = 2;

pub const ME: &str = "Me";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Plan {
    pub id: String,
    pub campaign: PathBuf,
    pub campaign_id: String,
    pub entry: String,
    pub title: String,
    pub recording: PathBuf,
    pub seen: Seen,
    pub mic: Option<usize>,
    pub others: usize,
    pub speakers: usize,
    pub cutoff: f32,
    pub names: Vec<String>,
    pub preset: String,
    #[serde(default)]
    pub script: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Seen {
    pub size: u64,
    pub modified: u64,
}

impl Seen {
    pub fn of(recording: &Path) -> Result<Seen, AppError> {
        let about = recording
            .metadata()
            .map_err(|e| AppError::file(e, "The recording"))?;
        let modified = about.modified().ok();
        let since = modified.and_then(|at| at.duration_since(UNIX_EPOCH).ok());
        Ok(Seen {
            size: about.len(),
            modified: since.map_or(0, |since| since.as_millis() as u64),
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Mic,
    Others,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Part {
    pub side: Side,
    pub from: f64,
    pub to: f64,
    pub lines: Vec<Line>,
    pub voices: Option<Voices>,
}

pub struct Journal {
    path: PathBuf,
    file: File,
    pub plan: Plan,
    pub parts: Vec<Part>,
}

fn line_of(value: &impl Serialize) -> Result<String, AppError> {
    let text = serde_json::to_string(value).map_err(|e| AppError {
        detail: Some(e.to_string()),
        ..AppError::new(ErrorCode::Io, "The transcript couldn't be saved.")
    })?;
    Ok(text + "\n")
}

fn read(path: &Path) -> Result<Option<(Plan, Vec<Part>, usize)>, AppError> {
    let bytes = fs::read(path).map_err(failed(path))?;
    let mut lines = bytes.split_inclusive(|b| *b == b'\n');
    let whole = |line: &&[u8]| line.ends_with(b"\n");
    let Some(first) = lines.next().filter(whole) else {
        return Ok(None);
    };
    let Ok(plan) = serde_json::from_slice(first) else {
        return Ok(None);
    };
    let (mut parts, mut good) = (Vec::new(), first.len());
    for line in lines {
        let Some(part) = Some(line)
            .filter(whole)
            .and_then(|line| serde_json::from_slice(line).ok())
        else {
            break;
        };
        parts.push(part);
        good += line.len();
    }
    Ok(Some((plan, parts, good)))
}

pub fn plan_of(path: &Path) -> Option<(Plan, f64)> {
    let (plan, parts, _) = read(path).ok()??;
    Some((plan, parts.iter().map(|part| part.to).fold(0.0, f64::max)))
}

impl Journal {
    pub fn create(path: &Path, plan: Plan) -> Result<Journal, AppError> {
        let mut file = OpenOptions::new()
            .append(true)
            .create_new(true)
            .open(path)
            .map_err(failed(path))?;
        file.write_all(line_of(&plan)?.as_bytes())
            .and_then(|()| file.sync_data())
            .map_err(failed(path))?;
        Ok(Journal {
            path: path.into(),
            file,
            plan,
            parts: Vec::new(),
        })
    }

    pub fn open(path: &Path) -> Result<Journal, AppError> {
        let Some((plan, parts, good)) = read(path)? else {
            return Err(AppError::new(
                ErrorCode::Validation,
                "This unfinished transcript can't be read any more. Discard it and start again.",
            ));
        };
        let file = OpenOptions::new()
            .write(true)
            .open(path)
            .map_err(failed(path))?;
        file.set_len(good as u64).map_err(failed(path))?;
        drop(file);
        let file = OpenOptions::new()
            .append(true)
            .open(path)
            .map_err(failed(path))?;
        Ok(Journal {
            path: path.into(),
            file,
            plan,
            parts,
        })
    }

    pub fn add(&mut self, part: Part) -> Result<(), AppError> {
        let line = line_of(&part)?;
        self.file
            .write_all(line.as_bytes())
            .and_then(|()| self.file.sync_data())
            .map_err(failed(&self.path))?;
        self.parts.push(part);
        Ok(())
    }

    pub fn reached(&self, side: Side) -> f64 {
        let mine = self.parts.iter().filter(|part| part.side == side);
        mine.map(|part| part.to).fold(0.0, f64::max)
    }

    pub fn remove(self) -> Result<(), AppError> {
        drop(self.file);
        fs::remove_file(&self.path).map_err(failed(&self.path))
    }
}

pub fn cut(wav: &Wav, from: f64) -> Result<f64, AppError> {
    let end = wav.seconds();
    if end - from <= WINDOW {
        return Ok(end);
    }
    let start = from + WINDOW - SEARCHED;
    let samples = wav.read(start, from + WINDOW)?;
    let size = (samples.len() as f64 * QUIET / SEARCHED) as usize;
    let mut best = (f64::MAX, 0);
    for (n, piece) in samples.chunks_exact(size.max(1)).enumerate() {
        let loud = piece.iter().map(|s| f64::from(*s).powi(2)).sum();
        if loud < best.0 {
            best = (loud, n);
        }
    }
    Ok(start + (best.1 as f64 + 0.5) * QUIET)
}

pub struct Heard<'a> {
    pub mic: Option<&'a Wav>,
    pub others: &'a Wav,
}

pub fn write(
    journal: &mut Journal,
    heard: &Heard,
    engine: &mut dyn Engine,
    mut listener: Option<&mut dyn Listen>,
    temp: &Path,
    stop: &Stop,
    told: &mut dyn FnMut(f64, &'static str),
) -> Result<(), AppError> {
    let whole = heard.others.seconds() + heard.mic.map_or(0.0, Wav::seconds);
    let (mic_file, others_file) = (temp.join("mic-window.wav"), temp.join("window.wav"));
    loop {
        stop.check()?;
        let reached = (journal.reached(Side::Mic), journal.reached(Side::Others));
        told((reached.0 + reached.1) / whole.max(0.1), engine.using());
        let mic = heard.mic.filter(|wav| reached.0 < wav.seconds());
        let others = Some(heard.others).filter(|wav| reached.1 < wav.seconds());
        if mic.is_none() && others.is_none() {
            return Ok(());
        }
        let hints = hints(&journal.plan.names);
        let cutoff = journal.plan.cutoff;
        let to = match others {
            Some(wav) => {
                let to = cut(wav, reached.1)?;
                wav.window(reached.1, to, &others_file)?;
                to
            }
            None => 0.0,
        };
        std::thread::scope(|scope| {
            let voices = listener
                .as_mut()
                .filter(|_| others.is_some())
                .map(|listener| scope.spawn(|| listener.listen(&others_file)));
            let hearing = (|| {
                if let Some(wav) = mic {
                    let (from, to) = (reached.0, cut(wav, reached.0)?);
                    wav.window(from, to, &mic_file)?;
                    let mut lines = Vec::new();
                    for line in engine.hear(&mic_file, &hints)? {
                        let line = later(line, from);
                        if wav.level(line.start, line.end)? >= cutoff {
                            lines.push(line);
                        }
                    }
                    journal.add(Part {
                        side: Side::Mic,
                        from,
                        to,
                        lines,
                        voices: None,
                    })?;
                }
                match others {
                    Some(_) => engine.hear(&others_file, &hints),
                    None => Ok(Vec::new()),
                }
            })();
            let voices = voices.map(|v| v.join().unwrap_or_else(|_| Ok(Voices::default())));
            stop.check()?;
            let lines = hearing?;
            if others.is_some() {
                let from = reached.1;
                journal.add(Part {
                    side: Side::Others,
                    from,
                    to,
                    lines: lines.into_iter().map(|line| later(line, from)).collect(),
                    voices: voices.transpose()?.map(|voices| Voices {
                        turns: voices
                            .turns
                            .into_iter()
                            .map(|turn| Turn {
                                start: turn.start + from,
                                end: turn.end + from,
                                ..turn
                            })
                            .collect(),
                        ..voices
                    }),
                })?;
            }
            Ok::<(), AppError>(())
        })?;
    }
}

fn later(mut line: Line, from: f64) -> Line {
    line.start += from;
    line.end += from;
    for word in &mut line.words {
        word.start += from;
        word.end += from;
    }
    line
}

#[derive(Debug, Clone, PartialEq)]
struct Said {
    start: f64,
    end: f64,
    who: Option<usize>,
    text: String,
}

fn voice_at(turns: &[Turn], at: f64, now: Option<usize>) -> Option<usize> {
    let away = |t: &Turn| (t.start - at).max(at - t.end).max(0.0);
    let near = turns.iter().map(away).fold(f64::MAX, f64::min);
    let there = || turns.iter().filter(|turn| away(turn) <= near);
    there()
        .find(|turn| Some(turn.voice) == now)
        .or_else(|| there().max_by(|a, b| a.start.total_cmp(&b.start)))
        .map(|turn| turn.voice)
}

fn split(line: &Line, voices: &Voices, person: &dyn Fn(usize) -> usize) -> Vec<Said> {
    let turns = &voices.turns;
    if line.words.is_empty() {
        let at = f64::midpoint(line.start, line.end);
        return vec![Said {
            start: line.start,
            end: line.end,
            who: Some(voice_at(turns, at, None).map_or(0, person)),
            text: line.text.clone(),
        }];
    }
    let mut runs: Vec<(Said, usize)> = Vec::new();
    let mut now = None;
    for word in &line.words {
        now = voice_at(turns, f64::midpoint(word.start, word.end), now);
        let who = Some(now.map_or(0, person));
        match runs.last_mut() {
            Some((last, words)) if last.who == who => {
                last.end = word.end;
                last.text = format!("{} {}", last.text, word.text);
                *words += 1;
            }
            _ => runs.push((
                Said {
                    start: word.start,
                    end: word.end,
                    who,
                    text: word.text.clone(),
                },
                1,
            )),
        }
    }
    let mut n = 1;
    while n + 1 < runs.len() {
        let (slip, words) = &runs[n];
        let short = slip.end - slip.start < SLIP && *words <= SLIP_WORDS;
        if short && runs[n - 1].0.who == runs[n + 1].0.who {
            let (slip, after) = (runs.remove(n), runs.remove(n));
            let (before, words) = &mut runs[n - 1];
            before.text = format!("{} {} {}", before.text, slip.0.text, after.0.text);
            before.end = after.0.end;
            *words += slip.1 + after.1;
        } else {
            n += 1;
        }
    }
    runs.into_iter().map(|(said, _)| said).collect()
}

fn time(seconds: f64) -> String {
    let s = seconds.max(0.0) as u64;
    format!("{}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

fn merged(plan: &Plan, parts: &[Part]) -> Vec<Said> {
    let empty = Voices::default();
    let heard: Vec<&Voice> = parts
        .iter()
        .flat_map(|part| part.voices.iter().flat_map(|v| &v.voices))
        .collect();
    let people = same_people(&heard, plan.speakers);
    let mut said: Vec<Said> = Vec::new();
    let mut before = 0;
    for part in parts {
        let voices = part.voices.as_ref().unwrap_or(&empty);
        for line in &part.lines {
            match part.side {
                Side::Mic => said.push(Said {
                    start: line.start,
                    end: line.end,
                    who: None,
                    text: line.text.clone(),
                }),
                Side::Others => {
                    let person = |v: usize| people.get(before + v).copied().unwrap_or(0);
                    said.extend(split(line, voices, &person));
                }
            }
        }
        before += voices.voices.len();
    }
    said.sort_by(|a, b| a.start.total_cmp(&b.start));

    let mut lines: Vec<Said> = Vec::new();
    for next in said {
        match lines.last_mut() {
            Some(last)
                if last.who == next.who
                    && next.start - last.end < SAME_BREATH
                    && last.text.len() + next.text.len() < LONGEST_LINE =>
            {
                last.text = format!("{} {}", last.text, next.text);
                last.end = next.end.max(last.end);
            }
            _ => lines.push(next),
        }
    }
    lines
}

pub fn spans(plan: &Plan, parts: &[Part]) -> Vec<Span> {
    merged(plan, parts)
        .iter()
        .map(|line| Span {
            start: line.start,
            end: line.end,
            mic: line.who.is_none(),
        })
        .collect()
}

pub fn script(plan: &Plan, parts: &[Part]) -> String {
    let mut seen: Vec<usize> = Vec::new();
    merged(plan, parts)
        .iter()
        .map(|line| {
            let who = line.who.map_or(ME.into(), |person| {
                if !seen.contains(&person) {
                    seen.push(person);
                }
                let number = seen.iter().position(|p| *p == person).unwrap_or(0) + 1;
                format!("Speaker {number}")
            });
            format!("[{}] **{who}:** {}\n", time(line.start), line.text)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn decomposed(text: &str) -> String {
    let wide: Vec<u16> = text.encode_utf16().collect();
    let mut made = vec![0u16; wide.len() * 6 + 8];
    let size = unsafe {
        NormalizeString(
            NormalizationKD,
            wide.as_ptr(),
            wide.len() as i32,
            made.as_mut_ptr(),
            made.len() as i32,
        )
    };
    if size <= 0 {
        return text.into();
    }
    String::from_utf16_lossy(&made[..size as usize])
}

pub fn plain(name: &str) -> String {
    let mut letters = String::new();
    for c in decomposed(name).chars() {
        match c {
            'ð' | 'đ' => letters.push('d'),
            'Ð' | 'Đ' => letters.push('D'),
            'þ' => letters.push_str("th"),
            'Þ' => letters.push_str("Th"),
            'æ' => letters.push_str("ae"),
            'Æ' => letters.push_str("Ae"),
            'œ' => letters.push_str("oe"),
            'Œ' => letters.push_str("Oe"),
            'ø' => letters.push('o'),
            'Ø' => letters.push('O'),
            'ł' => letters.push('l'),
            'Ł' => letters.push('L'),
            'ß' => letters.push_str("ss"),
            'ı' => letters.push('i'),
            '’' | '‘' => letters.push('\''),
            c if c.is_ascii_alphanumeric() || c == '\'' || c == '-' => letters.push(c),
            c if c.is_ascii() => letters.push(' '),
            _ => {}
        }
    }
    letters.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn hints(names: &[String]) -> String {
    let mut hints: Vec<String> = Vec::new();
    let mut long = 0;
    for name in names.iter().map(|name| plain(name)) {
        let known = hints.iter().any(|h| h.eq_ignore_ascii_case(&name));
        if name.chars().any(char::is_alphabetic) && !known && long + name.len() + 2 <= MOST_HINTS {
            long += name.len() + 2;
            hints.push(name);
        }
    }
    hints.join(", ")
}
