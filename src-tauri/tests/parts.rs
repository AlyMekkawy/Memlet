use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

use memlet_lib::ai::helper::Stop;
use memlet_lib::ai::parts::{Get, Inside, PartKind, fetch, gets};
use memlet_lib::ai::{Ai, Places, Told};
use memlet_lib::error::ErrorCode;
use sha2::{Digest, Sha256};

struct Temp(PathBuf);

impl Temp {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("memlet-parts-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn sha(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

struct Site {
    url: String,
    asked: Arc<Mutex<Vec<usize>>>,
}

fn site(body: Vec<u8>, cut_first: Option<usize>, ranges: bool) -> Site {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/file", server.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let seen = asked.clone();
    std::thread::spawn(move || {
        let mut cut = cut_first;
        for connection in server.incoming() {
            let mut connection = connection.unwrap();
            let mut lines = BufReader::new(connection.try_clone().unwrap()).lines();
            let mut range = None;
            while let Some(Ok(line)) = lines.next().filter(|l| !matches!(l, Ok(l) if l.is_empty()))
            {
                if let Some(asked) = line.to_lowercase().strip_prefix("range: bytes=") {
                    let (from, to) = asked.split_once('-').unwrap();
                    let last = body.len() - 1;
                    range = Some((
                        from.parse::<usize>().unwrap(),
                        to.parse::<usize>().map_or(last, |to| to.min(last)),
                    ));
                }
            }
            seen.lock().unwrap().push(range.map_or(0, |(from, _)| from));
            let (status, part) = match range {
                Some((from, to)) if ranges => ("206 Partial Content", &body[from..=to]),
                _ => ("200 OK", &body[..]),
            };
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                part.len()
            );
            let _ = connection.write_all(head.as_bytes());
            let sent = cut.take().unwrap_or(part.len()).min(part.len());
            let _ = connection.write_all(&part[..sent]);
        }
    });
    Site { url, asked }
}

fn file<'a>(site: &'a Site, hash: &'a str, size: usize) -> Get<'a> {
    Get {
        url: &site.url,
        sha256: hash,
        size: size as u64,
        to: "models/one.bin",
        inside: None,
    }
}

fn names(folder: &Path) -> Vec<String> {
    fs::read_dir(folder)
        .map(|all| {
            all.map(|f| f.unwrap().file_name().into_string().unwrap())
                .collect()
        })
        .unwrap_or_default()
}

#[test]
fn trn_21_a_lost_connection_continues_where_it_stopped() {
    let temp = Temp::new("lost");
    let body: Vec<u8> = (0..300_000u32).map(|n| (n % 251) as u8).collect();
    let hash = sha(&body);
    let site = site(body.clone(), Some(100_000), true);
    let get = file(&site, &hash, body.len());
    assert!(!get.ready(&temp.0));
    let mut most = 0;
    fetch(&get, &temp.0, &Stop::default(), &mut |done| most = done).unwrap();
    assert_eq!(most, body.len() as u64);
    assert_eq!(fs::read(temp.0.join("models/one.bin")).unwrap(), body);
    assert!(get.ready(&temp.0));
    let asked = site.asked.lock().unwrap().clone();
    assert_eq!(asked.len(), 2);
    assert!(asked[1] > 0, "{asked:?}");
    assert!(names(&temp.0.join("downloads")).is_empty());

    fetch(&get, &temp.0, &Stop::default(), &mut |_| ()).unwrap();
    assert_eq!(site.asked.lock().unwrap().len(), 2);
}

#[test]
fn trn_21_a_server_without_ranges_starts_again_instead_of_mixing_the_parts() {
    let temp = Temp::new("again");
    let body = vec![7u8; 200_000];
    let hash = sha(&body);
    let site = site(body.clone(), Some(50_000), false);
    let get = file(&site, &hash, body.len());
    fetch(&get, &temp.0, &Stop::default(), &mut |_| ()).unwrap();
    assert_eq!(fs::read(temp.0.join("models/one.bin")).unwrap(), body);
}

#[test]
fn trn_21_a_wrong_file_is_never_put_in_place() {
    let temp = Temp::new("wrong");
    let site = site(vec![1; 5000], None, true);
    let hash = sha(b"something else");
    let get = file(&site, &hash, 5000);
    let refused = fetch(&get, &temp.0, &Stop::default(), &mut |_| ()).unwrap_err();
    assert_eq!(refused.code, ErrorCode::Validation);
    assert!(!temp.0.join("models/one.bin").exists());
    assert!(names(&temp.0.join("downloads")).is_empty());
}

#[test]
fn trn_21_a_stopped_download_keeps_what_it_has() {
    let temp = Temp::new("stopped");
    let body = vec![3u8; 400_000];
    let hash = sha(&body);
    let site = site(body.clone(), None, true);
    let get = file(&site, &hash, body.len());
    let stop = Stop::default();
    let asked = stop.clone();
    let stopped = fetch(&get, &temp.0, &stop, &mut |done| {
        if done > 0 {
            asked.now();
        }
    });
    assert_eq!(stopped.unwrap_err().code, ErrorCode::Stopped);
    assert_eq!(names(&temp.0.join("downloads")).len(), 1);
    fetch(&get, &temp.0, &Stop::default(), &mut |_| ()).unwrap();
    assert!(site.asked.lock().unwrap()[1] > 0);
}

#[test]
fn trn_19_an_archive_is_unpacked_into_its_own_folder() {
    let temp = Temp::new("archive");
    let from = temp.0.join("from/outer/lib");
    fs::create_dir_all(&from).unwrap();
    fs::write(from.join("a.dll"), "code").unwrap();
    let archive = temp.0.join("a.zip");
    let made = Command::new("C:/Windows/System32/tar.exe")
        .arg("-caf")
        .arg(&archive)
        .arg("-C")
        .arg(temp.0.join("from"))
        .arg("outer")
        .status()
        .unwrap();
    assert!(made.success());
    let body = fs::read(&archive).unwrap();
    let hash = sha(&body);
    let site = site(body.clone(), None, true);
    let get = Get {
        url: &site.url,
        sha256: &hash,
        size: body.len() as u64,
        to: "engines/one",
        inside: Some(Inside {
            strip: 1,
            proof: "lib/a.dll",
        }),
    };
    let root = temp.0.join("root");
    fetch(&get, &root, &Stop::default(), &mut |_| ()).unwrap();
    assert_eq!(
        fs::read_to_string(root.join("engines/one/lib/a.dll")).unwrap(),
        "code"
    );
    assert!(get.ready(&root));
    assert_eq!(names(&root.join("engines")), ["one"]);
}

#[test]
fn trn_21_every_download_is_pinned_and_goes_into_the_apps_own_folder() {
    let kinds = [
        PartKind::Whisper,
        PartKind::Cuda,
        PartKind::Names,
        PartKind::Speakers,
        PartKind::Notes,
    ];
    for get in kinds.into_iter().flat_map(gets) {
        assert!(get.url.starts_with("https://"), "{}", get.url);
        assert!(
            !get.url.contains("/main/") && !get.url.contains("latest"),
            "{}",
            get.url
        );
        assert_eq!(get.sha256.len(), 64, "{}", get.url);
        assert!(get.size > 0);
        assert!(get.to.starts_with("models/") || get.to.starts_with("engines/"));
    }
    let packages = include_str!("../src/ai/packages.txt");
    assert!(
        packages
            .lines()
            .all(|l| l.contains("==") && l.contains("--hash=sha256:"))
    );
}

#[test]
fn trn_21_parts_say_what_is_missing_and_a_failed_download_says_why() {
    let temp = Temp::new("list");
    let ai = Ai::new(Places::in_folder(&temp.0));
    let of = |kind: PartKind| {
        let parts = ai.parts().parts;
        parts.into_iter().find(|p| p.kind == kind).unwrap()
    };
    assert!(!of(PartKind::Whisper).ready);
    assert_eq!(of(PartKind::Whisper).size, 1_624_555_275);
    let model = temp.0.join("models/ggml-large-v3-turbo.bin");
    fs::create_dir_all(model.parent().unwrap()).unwrap();
    fs::write(&model, "too short").unwrap();
    assert!(!of(PartKind::Whisper).ready);
    fs::File::create(&model)
        .unwrap()
        .set_len(1_624_555_275)
        .unwrap();
    assert!(of(PartKind::Whisper).ready);

    let told = Arc::new(Mutex::new(0));
    let count = told.clone();
    ai.on_told(move |news| {
        if matches!(news, Told::Parts) {
            *count.lock().unwrap() += 1;
        }
    });
    ai.download(vec![PartKind::Whisper]).unwrap();
    let from = Instant::now();
    while ai.parts().parts.iter().any(|p| p.getting.is_some())
        && from.elapsed() < Duration::from_secs(5)
    {
        sleep(Duration::from_millis(20));
    }
    assert!(of(PartKind::Whisper).ready && of(PartKind::Whisper).problem.is_none());
    assert!(*told.lock().unwrap() >= 1);
}
