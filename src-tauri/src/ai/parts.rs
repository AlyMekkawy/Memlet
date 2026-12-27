use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::thread::sleep;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use ts_rs::TS;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

use super::helper::{CREATE_NO_WINDOW, Helper, Stop, last_words};
use super::{Ai, Told, held};
use crate::error::{AppError, ErrorCode};
use crate::files::failed;

const PIECE: u64 = 32 << 20;
const PIECE_TIME: Duration = Duration::from_secs(600);
const TRIES: u32 = 4;
const SPARE: u64 = 1 << 30;
const TOLD_EVERY: Duration = Duration::from_millis(400);

const NAMES: &str = "engines/names";
const PYTHON: &str = "3.12.13";
const PACKAGES: &str = include_str!("packages.txt");
const PACKAGES_SIZE: u64 = 1_422_678_233 + 24_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, export_to = "../../src/api/bindings/")]
pub enum PartKind {
    Whisper,
    Speakers,
    Notes,
    Cuda,
    Names,
}

const KINDS: [PartKind; 5] = [
    PartKind::Whisper,
    PartKind::Speakers,
    PartKind::Notes,
    PartKind::Cuda,
    PartKind::Names,
];

#[derive(Debug, Clone, Copy)]
pub struct Inside<'a> {
    pub strip: u8,
    pub proof: &'a str,
}

#[derive(Debug, Clone, Copy)]
pub struct Get<'a> {
    pub url: &'a str,
    pub sha256: &'a str,
    pub size: u64,
    pub to: &'a str,
    pub inside: Option<Inside<'a>>,
}

macro_rules! names_model {
    ($name:literal, $size:literal, $sha:literal) => {
        Get {
            url: concat!(
                "https://huggingface.co/dropbox-dash/faster-whisper-large-v3-turbo/resolve/0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf/",
                $name
            ),
            sha256: $sha,
            size: $size,
            to: concat!("models/faster-whisper-large-v3-turbo/", $name),
            inside: None,
        }
    };
}

pub fn gets(kind: PartKind) -> &'static [Get<'static>] {
    match kind {
        PartKind::Whisper => &[Get {
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin",
            sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
            size: 1_624_555_275,
            to: "models/ggml-large-v3-turbo.bin",
            inside: None,
        }],
        PartKind::Speakers => &[
            Get {
                url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/v2.0.4/sherpa-onnx-v2.0.4-win-x64-shared-MT-Release-no-tts.tar.bz2",
                sha256: "156c0bc9d11c2e487988af145b1884e52b407930e4fbe5f0ff16fb65c7a639a8",
                size: 32_427_158,
                to: "engines/speakers",
                inside: Some(Inside {
                    strip: 1,
                    proof: "lib/sherpa-onnx-c-api.dll",
                }),
            },
            Get {
                url: "https://huggingface.co/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/9403a6902bb58e3d5ae8c7e77c3422de279db2e0/model.onnx",
                sha256: "220ad67ca923bef2fa91f2390c786097bf305bceb5e261d4af67b38e938e1079",
                size: 5_992_913,
                to: "models/pyannote-segmentation-3-0.onnx",
                inside: None,
            },
            Get {
                url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/nemo_en_titanet_small.onnx",
                sha256: "ad4a1802485d8b34c722d2a9d04249662f2ece5d28a7a039063ca22f515a789e",
                size: 40_257_283,
                to: "models/nemo_en_titanet_small.onnx",
                inside: None,
            },
        ],
        PartKind::Notes => &[
            Get {
                url: "https://github.com/ggml-org/llama.cpp/releases/download/b13712/llama-b13712-bin-win-vulkan-x64.zip",
                sha256: "af10159ab94a14ed420f0b47107d6e912bf9385e6729e8991a0d27692c9e865b",
                size: 31_192_005,
                to: "engines/notes",
                inside: Some(Inside {
                    strip: 0,
                    proof: "llama-server.exe",
                }),
            },
            Get {
                url: "https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/8911e8a47f92bac19d6f5c64a2e2095bd2f7d031/Qwen2.5-7B-Instruct-Q4_K_M.gguf",
                sha256: "65b8fcd92af6b4fefa935c625d1ac27ea29dcb6ee14589c55a8f115ceaaa1423",
                size: 4_683_074_240,
                to: "models/Qwen2.5-7B-Instruct-Q4_K_M.gguf",
                inside: None,
            },
        ],
        PartKind::Cuda => &[Get {
            url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cuda-12.4.0-x64.zip",
            sha256: "34f872ce724ca1ff0a4afca481853e5ee74250f8cb22153e499f953562846039",
            size: 735_571_214,
            to: "engines/cuda",
            inside: Some(Inside {
                strip: 0,
                proof: "Release/whisper-server.exe",
            }),
        }],
        PartKind::Names => &[
            Get {
                url: "https://github.com/astral-sh/uv/releases/download/0.14.0/uv-x86_64-pc-windows-msvc.zip",
                sha256: "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
                size: 15_809_813,
                to: "engines/names/uv",
                inside: Some(Inside {
                    strip: 0,
                    proof: "uv.exe",
                }),
            },
            names_model!(
                "config.json",
                2263,
                "b0253ea6c0d3bea6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e"
            ),
            names_model!(
                "model.bin",
                1_617_884_929,
                "e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da"
            ),
            names_model!(
                "preprocessor_config.json",
                340,
                "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711"
            ),
            names_model!(
                "tokenizer.json",
                2_710_337,
                "297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd"
            ),
            names_model!(
                "vocabulary.json",
                1_068_114,
                "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1"
            ),
        ],
    }
}

fn unpacked(kind: PartKind) -> u64 {
    match kind {
        PartKind::Cuda => 1_500_000_000,
        PartKind::Names => 4_000_000_000,
        _ => 300_000_000,
    }
}

pub fn names_python(root: &Path) -> PathBuf {
    root.join(NAMES).join(format!(
        "python/cpython-{PYTHON}-windows-x86_64-none/python.exe"
    ))
}

pub fn names_packages(root: &Path) -> PathBuf {
    root.join(NAMES).join("packages")
}

fn names_built(root: &Path) -> bool {
    names_python(root).is_file() && names_packages(root).is_dir()
}

pub fn is_ready(kind: PartKind, root: &Path) -> bool {
    gets(kind).iter().all(|get| get.ready(root)) && (kind != PartKind::Names || names_built(root))
}

fn missing(kind: PartKind, root: &Path) -> u64 {
    let files = gets(kind).iter().filter(|get| !get.ready(root));
    let packages = kind == PartKind::Names && !names_built(root);
    files.map(|get| get.size).sum::<u64>() + if packages { PACKAGES_SIZE } else { 0 }
}

impl Get<'_> {
    pub fn ready(&self, root: &Path) -> bool {
        let at = root.join(self.to);
        match self.inside {
            Some(inside) => at.join(inside.proof).is_file(),
            None => at.metadata().is_ok_and(|about| about.len() == self.size),
        }
    }
}

fn lost(e: impl ToString) -> AppError {
    AppError {
        detail: Some(e.to_string()),
        ..AppError::new(
            ErrorCode::Io,
            "The download was interrupted. Check your internet connection, then press Download to continue where it stopped.",
        )
    }
}

fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::Agent::config_builder()
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_global(Some(PIECE_TIME))
            .user_agent("Memlet")
            .proxy(None)
            .build()
            .into()
    })
}

fn piece(get: &Get, part: &Path, stop: &Stop, told: &mut dyn FnMut(u64)) -> Result<bool, AppError> {
    let have = part.metadata().map_or(0, |about| about.len());
    if have >= get.size {
        return Ok(true);
    }
    let last = (have + PIECE).min(get.size) - 1;
    let mut answer = agent()
        .get(get.url)
        .header("Range", format!("bytes={have}-{last}"))
        .call()
        .map_err(lost)?;
    let onward = answer.status() == 206;
    let mut file = OpenOptions::new()
        .create(true)
        .write(true)
        .append(onward)
        .truncate(!onward)
        .open(part)
        .map_err(failed(part))?;
    let mut done = if onward { have } else { 0 };
    let mut body = answer.body_mut().as_reader();
    let mut bytes = vec![0; 1 << 16];
    loop {
        stop.check()?;
        let read = body.read(&mut bytes).map_err(lost)?;
        if read == 0 {
            break;
        }
        done += read as u64;
        if done > get.size {
            return Err(wrong());
        }
        file.write_all(&bytes[..read]).map_err(failed(part))?;
        told(done);
    }
    Ok(done == get.size)
}

fn wrong() -> AppError {
    AppError::new(
        ErrorCode::Validation,
        "The downloaded file isn't the one Memlet expects, so it was thrown away. Try again later.",
    )
}

fn checked(get: &Get, part: &Path, stop: &Stop) -> Result<bool, AppError> {
    let mut file = File::open(part).map_err(failed(part))?;
    let mut hash = Sha256::new();
    let mut bytes = vec![0; 1 << 20];
    loop {
        stop.check()?;
        let read = file.read(&mut bytes).map_err(failed(part))?;
        if read == 0 {
            break;
        }
        hash.update(&bytes[..read]);
    }
    let found: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(found == get.sha256)
}

fn clear(folder: &Path) -> Result<(), AppError> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(failed(folder)(e)),
        _ => Ok(()),
    }
}

fn beside(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".part");
    name.into()
}

fn run(command: &mut Command, folder: &Path, stop: &Stop) -> Result<(), AppError> {
    let log = folder.join("unpack.log");
    let ended = Helper::start(command, stop, &log)?.finish()?;
    if ended.success() {
        let _ = fs::remove_file(log);
        return Ok(());
    }
    Err(AppError {
        detail: last_words(&log),
        ..AppError::new(
            ErrorCode::Helper,
            "A downloaded part couldn't be set up. Try again. If it keeps happening, check that the disk has enough free space.",
        )
    })
}

pub fn fetch(
    get: &Get,
    root: &Path,
    stop: &Stop,
    told: &mut dyn FnMut(u64),
) -> Result<(), AppError> {
    if get.ready(root) {
        return Ok(());
    }
    let waiting = root.join("downloads");
    let part = waiting.join(format!("{}.part", get.sha256));
    fs::create_dir_all(&waiting).map_err(failed(&waiting))?;
    let mut tries = 0;
    loop {
        stop.check()?;
        let before = part.metadata().map_or(0, |about| about.len());
        match piece(get, &part, stop, told) {
            Ok(true) => break,
            Ok(false) => {}
            Err(e) if e.message == lost("").message => {
                let grew = part.metadata().map_or(0, |about| about.len()) > before;
                tries = if grew { 0 } else { tries + 1 };
                if tries >= TRIES {
                    return Err(e);
                }
                sleep(Duration::from_millis(500) * tries);
            }
            Err(e) => {
                if e.code == ErrorCode::Validation {
                    let _ = fs::remove_file(&part);
                }
                return Err(e);
            }
        }
    }
    if !checked(get, &part, stop)? {
        let _ = fs::remove_file(&part);
        return Err(wrong());
    }
    let to = root.join(get.to);
    let folder = to.parent().unwrap_or(root);
    fs::create_dir_all(folder).map_err(failed(folder))?;
    let Some(inside) = get.inside else {
        return fs::rename(&part, &to).map_err(failed(&to));
    };
    let opened = beside(&to);
    clear(&opened)?;
    fs::create_dir_all(&opened).map_err(failed(&opened))?;
    let tar = Path::new(&std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into()))
        .join("System32\\tar.exe");
    run(
        Command::new(tar)
            .arg("-xf")
            .arg(&part)
            .arg("-C")
            .arg(&opened)
            .arg(format!("--strip-components={}", inside.strip)),
        &waiting,
        stop,
    )?;
    if !opened.join(inside.proof).is_file() {
        return Err(wrong());
    }
    clear(&to)?;
    fs::rename(&opened, &to).map_err(failed(&to))?;
    let _ = fs::remove_file(&part);
    Ok(())
}

fn build_names(root: &Path, stop: &Stop) -> Result<(), AppError> {
    let home = root.join(NAMES);
    let uv = || {
        let mut command = Command::new(home.join("uv/uv.exe"));
        command
            .env("UV_PYTHON_INSTALL_DIR", home.join("python"))
            .env("UV_CACHE_DIR", home.join("cache"))
            .env("UV_PYTHON_PREFERENCE", "only-managed")
            .env("UV_NO_CONFIG", "1")
            .env("UV_NO_PROGRESS", "1")
            .env_remove("PYTHONPATH")
            .env_remove("PYTHONHOME")
            .env_remove("VIRTUAL_ENV");
        command
    };
    if !names_python(root).is_file() {
        run(
            uv().args(["python", "install", PYTHON, "--no-bin", "--no-registry"]),
            &home,
            stop,
        )?;
    }
    let packages = names_packages(root);
    if !packages.is_dir() {
        let (made, list) = (beside(&packages), home.join("packages.txt"));
        clear(&made)?;
        fs::write(&list, PACKAGES).map_err(failed(&list))?;
        run(
            uv().args(["pip", "install", "--no-deps", "--require-hashes"])
                .args(["--only-binary", ":all:", "--link-mode", "hardlink"])
                .arg("--python")
                .arg(names_python(root))
                .arg("--target")
                .arg(&made)
                .arg("-r")
                .arg(&list),
            &home,
            stop,
        )?;
        fs::rename(&made, &packages).map_err(failed(&packages))?;
    }
    clear(&home.join("cache"))
}

pub fn free_space(folder: &Path) -> Option<u64> {
    let near = folder.ancestors().find(|at| at.is_dir())?;
    let name: Vec<u16> = near.as_os_str().encode_wide().chain([0]).collect();
    let mut free = 0;
    let read = unsafe {
        GetDiskFreeSpaceExW(
            name.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (read != 0).then_some(free)
}

pub fn enough_space(folder: &Path, wanted: u64) -> Result<(), AppError> {
    let wanted = wanted + SPARE;
    match free_space(folder) {
        Some(free) if free < wanted => Err(AppError::new(
            ErrorCode::Io,
            &format!(
                "This needs {:.1} GB of free space on the disk with Memlet's own files, and there is {:.1} GB. Free up some space, then try again.",
                wanted as f64 / 1e9,
                free as f64 / 1e9
            ),
        )),
        _ => Ok(()),
    }
}

pub fn has_nvidia() -> bool {
    static FOUND: OnceLock<bool> = OnceLock::new();
    *FOUND.get_or_init(|| {
        Command::new("nvidia-smi")
            .arg("-L")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .is_ok_and(|said| {
                said.status.success() && String::from_utf8_lossy(&said.stdout).contains("GPU ")
            })
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Part {
    pub kind: PartKind,
    #[ts(type = "number")]
    pub size: u64,
    pub ready: bool,
    pub getting: Option<Getting>,
    pub problem: Option<AppError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Getting {
    #[ts(type = "number")]
    pub done: u64,
    #[ts(type = "number")]
    pub total: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(export, export_to = "../../src/api/bindings/")]
pub struct Parts {
    pub parts: Vec<Part>,
    pub nvidia: bool,
    pub folder: PathBuf,
}

#[derive(Default)]
pub struct Downloads {
    stop: Option<Stop>,
    getting: HashMap<PartKind, Getting>,
    problems: HashMap<PartKind, AppError>,
}

impl Ai {
    pub fn parts(&self) -> Parts {
        let root = &self.places.root;
        let state = held(&self.downloads);
        let parts = KINDS.map(|kind| {
            let left = missing(kind, root);
            Part {
                kind,
                size: if left > 0 {
                    left
                } else {
                    gets(kind).iter().map(|get| get.size).sum()
                },
                ready: left == 0,
                getting: state.getting.get(&kind).copied(),
                problem: state.problems.get(&kind).cloned(),
            }
        });
        Parts {
            parts: parts.into(),
            nvidia: has_nvidia(),
            folder: root.clone(),
        }
    }

    pub fn stop_download(&self) {
        let stop = held(&self.downloads).stop.clone();
        if let Some(stop) = stop {
            stop.now();
        }
    }

    pub fn download(&self, kinds: Vec<PartKind>) -> Result<(), AppError> {
        let root = self.places.root.clone();
        let wanted = kinds
            .iter()
            .filter(|kind| !is_ready(**kind, &root))
            .map(|kind| missing(*kind, &root) + unpacked(*kind))
            .sum();
        enough_space(&root, wanted)?;
        let stop = Stop::default();
        {
            let mut state = held(&self.downloads);
            if state.stop.is_some() {
                return Err(AppError::new(
                    ErrorCode::Validation,
                    "Another download is still running. Wait for it, or stop it first.",
                ));
            }
            state.stop = Some(stop.clone());
            for kind in &kinds {
                state.problems.remove(kind);
                let total = missing(*kind, &root);
                state.getting.insert(*kind, Getting { done: 0, total });
            }
        }
        self.tell(Told::Parts);
        let ai = self.clone();
        std::thread::spawn(move || {
            for kind in &kinds {
                let result = ai.get_part(*kind, &stop);
                let mut state = held(&ai.downloads);
                state.getting.remove(kind);
                if let Err(e) = result
                    && e.code != ErrorCode::Stopped
                {
                    state.problems.insert(*kind, e);
                }
            }
            held(&ai.downloads).stop = None;
            ai.tell(Told::Parts);
        });
        Ok(())
    }

    fn get_part(&self, kind: PartKind, stop: &Stop) -> Result<(), AppError> {
        let root = &self.places.root;
        let mut before = 0;
        let mut last = Instant::now();
        for get in gets(kind) {
            if get.ready(root) {
                continue;
            }
            fetch(get, root, stop, &mut |done| {
                if let Some(getting) = held(&self.downloads).getting.get_mut(&kind) {
                    getting.done = before + done;
                }
                if last.elapsed() >= TOLD_EVERY {
                    last = Instant::now();
                    self.tell(Told::Parts);
                }
            })?;
            before += get.size;
        }
        stop.check()?;
        if kind == PartKind::Names && !names_built(root) {
            build_names(root, stop)?;
        }
        Ok(())
    }
}
