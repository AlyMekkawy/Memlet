#![allow(dead_code)]

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime};

use memlet_lib::store::index;
use rusqlite::{Connection, ToSql};

static NEXT: AtomicU32 = AtomicU32::new(0);

pub struct Campaign {
    root: PathBuf,
}

impl Campaign {
    pub fn copy() -> Self {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../example/Campaign");
        assert!(
            source.join("campaign.sqlite").exists(),
            "example/Campaign is missing: tests need the local campaign copy"
        );
        let root = std::env::temp_dir().join(format!(
            "memlet-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        copy_dir(&source, &root.join("Campaign"));
        let long_ago = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        for entry in fs::read_dir(root.join("Campaign/entries")).unwrap() {
            let file = File::options().write(true).open(entry.unwrap().path());
            file.unwrap().set_modified(long_ago).unwrap();
        }
        Campaign { root }
    }

    pub fn path(&self) -> PathBuf {
        self.root.join("Campaign")
    }

    pub fn parent(&self) -> PathBuf {
        self.root.clone()
    }
}

impl Drop for Campaign {
    fn drop(&mut self) {
        set_read_only(&self.root, false);
        let _ = fs::remove_dir_all(&self.root);
    }
}

pub fn png(tag: &str) -> Vec<u8> {
    let start: &[u8] = b"\x89PNG\r\n\x1a\n";
    [start, tag.as_bytes()].concat()
}

pub fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

pub fn snapshot(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut files = BTreeMap::new();
    collect(dir, dir, &mut files);
    files
}

fn collect(root: &Path, dir: &Path, files: &mut BTreeMap<PathBuf, Vec<u8>>) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.insert(path.strip_prefix(root).unwrap().to_path_buf(), Vec::new());
            collect(root, &path, files);
        } else {
            files.insert(
                path.strip_prefix(root).unwrap().to_path_buf(),
                fs::read(&path).unwrap(),
            );
        }
    }
}

pub fn set_read_only(dir: &Path, read_only: bool) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            set_read_only(&path, read_only);
        } else if let Ok(meta) = fs::metadata(&path) {
            let mut perms = meta.permissions();
            perms.set_readonly(read_only);
            let _ = fs::set_permissions(&path, perms);
        }
    }
}

const FIRST: &str = "Elara Tom Maren Aldous Imric Pip Quill Sable Orrin Vesna Hollow Salt Glass Black Old Drowned Silver Ninth Thorn Winter";
const LAST: &str = "Moon Harbor Crown Market Wood Voss Calder Lantern Chapel Ledger";
const TYPES: [&str; 5] = ["character", "place", "item", "faction", "other"];
const STATUSES: [&str; 4] = ["open", "supported", "disproved", "uncertain"];
const PROSE: &str = "the harbor was quiet when we came back and nobody would say who lit the fire she kept a silver key under her coat while old men counted ships that never left our boat waits below a broken tower with three lamps burning for someone they had paid to forget every name written in that book rain fell on stone as bells rang twice before dawn he lied about his brother again so we followed him through market streets until snow covered all tracks";
const START: i64 = 1_672_567_200;
const DAY: i64 = 86_400;

pub const ENTRIES: usize = 2000;
pub const WIDELY_USED: &str = "elara moon";

fn entity_name(k: usize) -> String {
    let word = |words: &'static str, n: usize| words.split(' ').nth(n).unwrap();
    format!("{} {}", word(FIRST, k % 20), word(LAST, k / 20 % 10))
}

fn prose(seed: usize, count: usize) -> String {
    let words: Vec<&str> = PROSE.split(' ').collect();
    let mut at = seed as u64;
    let mut text = String::new();
    for n in 1..=count {
        at = at
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        text.push_str(words[(at >> 33) as usize % words.len()]);
        text.push_str(match n {
            _ if n == count => ".",
            _ if n.is_multiple_of(60) => ".\n\n",
            _ if n.is_multiple_of(12) => ". ",
            _ => " ",
        });
    }
    text
}

fn page(n: usize) -> String {
    let words = match n % 10 {
        0 => 700,
        1 => 120,
        2 if n % 50 == 2 => return String::new(),
        2 => 60,
        _ => 40 + n % 7 * 60,
    };
    let mut text = format!("# {}\n\n{}\n\n## People\n", prose(n, 4), prose(n, words));
    for i in 0..n % 5 {
        let name = entity_name(n * 7 + i * 31);
        let link = if i == 1 { name } else { name.to_lowercase() };
        text.push_str(&format!("\n- [[{link}]] {}", prose(n + i, 6)));
    }
    if n.is_multiple_of(4) {
        text.push_str(&format!("\n- [[{WIDELY_USED}]]"));
    }
    text
}

fn gif(width: usize, height: usize, seed: usize) -> Vec<u8> {
    let size = [width, height].map(|side| (side as u16).to_le_bytes());
    let size = size.concat();
    let mut bytes = [&b"GIF89a"[..], &size, &[0xF6, 0, 0]].concat();
    for shade in 0..128u8 {
        bytes.extend([90 + shade / 2, 70 + shade / 2, 50 + shade / 2]);
    }
    bytes.extend([&[0x2C, 0, 0, 0, 0][..], &size, &[0, 7]].concat());
    let pixels: Vec<u8> = (0..width * height)
        .map(|at| ((at % width / 8) ^ (at / width / 8) ^ seed) as u8 & 127)
        .collect();
    for run in pixels.chunks(126) {
        bytes.extend([run.len() as u8 + 1, 128]);
        bytes.extend(run);
    }
    bytes.extend([1, 129, 0, 0x3B]);
    bytes
}

pub fn grow(campaign: &Campaign) {
    let folder = campaign.path();
    let mut db = Connection::open(folder.join("campaign.sqlite")).unwrap();
    let tx = db.transaction().unwrap();
    let run = |sql: &str, values: &[&dyn ToSql]| {
        tx.execute(sql, values).unwrap();
    };
    let id = |kind: usize, n: usize| format!("{kind:08}-0000-4000-8000-{n:012}");
    let picture = |asset: &str, path: &str, bytes: Vec<u8>| {
        fs::write(folder.join(path), bytes).unwrap();
        run(
            "INSERT INTO assets VALUES (?1, ?2, 'image/gif', 'uploaded')",
            &[&asset, &path],
        );
    };
    let have: i64 = tx
        .query_row("SELECT count(*) FROM entries", [], |r| r.get(0))
        .unwrap();
    let have = have as usize;
    for n in 0..ENTRIES - have {
        let (entry, k) = (id(0, n), n / 10);
        let (kind, title) = match n % 10 {
            0 => ("session", format!("Session {}", k + have)),
            1 => ("theory", format!("Theory {k}: {}", prose(n, 5))),
            2 => ("note", entity_name(k)),
            _ => ("note", format!("Note {n}: {}", prose(n, 4))),
        };
        let edited = START + n as i64 * 16 * 3600;
        let file = folder.join("entries").join(format!("{entry}.md"));
        fs::write(&file, page(n)).unwrap();
        let file = File::options().write(true).open(&file).unwrap();
        file.set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(edited as u64))
            .unwrap();
        run(
            "INSERT INTO entries (id, title, type, created_at, updated_at)
             SELECT ?1, ?2, ?3, at, at
             FROM (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', ?4, 'unixepoch') AS at)",
            &[&entry, &title, &kind, &edited],
        );
        match n % 10 {
            0 => {
                let (number, played) = ((k + have) as i64, START + k as i64 * 7 * DAY);
                run(
                    "INSERT INTO sessions VALUES (?1, ?2, date(?3, 'unixepoch'))",
                    &[&entry, &number, &played],
                );
                if k.is_multiple_of(3) {
                    run(
                        "INSERT INTO session_reflections (entry_id, mood, standout, updated_at)
                         SELECT id, ?2, ?3, updated_at FROM entries WHERE id = ?1",
                        &[&entry, &(k as i64 % 5 + 1), &prose(k, 15)],
                    );
                }
            }
            1 => run(
                "INSERT INTO theories VALUES (?1, ?2)",
                &[&entry, &STATUSES[k % 4]],
            ),
            2 => {
                let (entity, key) = (id(1, k), title.to_lowercase());
                run(
                    "INSERT INTO entities VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
                    &[&entity, &title, &key, &TYPES[k % 5], &prose(k, 12), &entry],
                );
                if k.is_multiple_of(5) {
                    let asset = id(2, k);
                    let path = format!("assets/portraits/{asset}.gif");
                    picture(&asset, &path, gif(200, 260, k));
                    run(
                        "INSERT INTO portraits VALUES (?1, 'entity', ?2, 0, 1)",
                        &[&asset, &entity],
                    );
                }
            }
            _ => (),
        }
    }
    let regions: String = (0..30)
        .map(|n| {
            let (x, y, key) = (n % 6 * 260, n / 6 * 200, entity_name(n * 6).to_lowercase());
            format!(
                "<rect x=\"{x}\" y=\"{y}\" width=\"200\" height=\"150\" data-entity=\"{key}\"/>\n"
            )
        })
        .collect();
    let (map, image) = (id(3, 0), id(4, 0));
    let overlay = format!("map/{map}.svg");
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1600 1000\">\n{regions}</svg>\n"
    );
    fs::write(folder.join(&overlay), svg).unwrap();
    let path = format!("assets/maps/{image}.gif");
    picture(&image, &path, gif(1600, 1000, 0));
    run(
        "INSERT INTO maps VALUES (?1, 'The Coast', ?2, ?3, '2026-01-01T00:00:00.000Z')",
        &[&map, &image, &overlay],
    );
    let read = |id: &str| fs::read_to_string(folder.join(format!("entries/{id}.md"))).ok();
    assert_eq!(index::rebuild(&tx, read).unwrap(), (ENTRIES, 0));
    tx.commit().unwrap();
}
