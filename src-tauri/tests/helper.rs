use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread::sleep;
use std::time::{Duration, Instant};

use memlet_lib::ai::helper::{Helper, Stop, last_words};
use memlet_lib::error::ErrorCode;

const FOLDER: &str = "MEMLET_TEST_HELPER_FOLDER";

fn temp(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("memlet-helper-{}-{name}", std::process::id()));
    fs::create_dir_all(&path).unwrap();
    path
}

fn waiting() -> Command {
    let mut command = Command::new("ping");
    command.args(["-n", "60", "127.0.0.1"]);
    command
}

fn alive(id: u32) -> bool {
    let found = Command::new("tasklist")
        .args(["/NH", "/FI", &format!("PID eq {id}")])
        .output()
        .unwrap();
    String::from_utf8_lossy(&found.stdout).contains(&id.to_string())
}

fn gone(id: u32) -> bool {
    let from = Instant::now();
    while from.elapsed() < Duration::from_secs(5) {
        if !alive(id) {
            return true;
        }
        sleep(Duration::from_millis(100));
    }
    false
}

#[test]
fn trn_12_a_helper_stops_when_it_is_dropped_or_the_job_is_stopped() {
    let folder = temp("drop");
    let stop = Stop::default();
    let helper = Helper::start(&mut waiting(), &stop, &folder.join("a.log")).unwrap();
    let id = helper.child().id();
    assert!(helper.running());
    drop(helper);
    assert!(gone(id));

    let helper = Helper::start(&mut waiting(), &stop, &folder.join("b.log")).unwrap();
    let id = helper.child().id();
    let other = stop.clone();
    std::thread::spawn(move || {
        sleep(Duration::from_millis(200));
        other.now();
    });
    assert_eq!(helper.finish().unwrap_err().code, ErrorCode::Stopped);
    assert!(gone(id));
    let late = Helper::start(&mut waiting(), &stop, &folder.join("c.log"));
    assert_eq!(late.err().unwrap().code, ErrorCode::Stopped);
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn trn_12_a_helper_that_ends_by_itself_leaves_its_last_words() {
    let folder = temp("words");
    let log = folder.join("a.log");
    let mut command = Command::new("cmd");
    command.args(["/c", "echo first&& echo broken 1>&2&& exit 3"]);
    let helper = Helper::start(&mut command, &Stop::default(), &log).unwrap();
    assert_eq!(helper.finish().unwrap().code(), Some(3));
    assert!(last_words(&log).unwrap().contains("broken"));
    let missing = Helper::start(
        &mut Command::new(folder.join("none.exe")),
        &Stop::default(),
        &log,
    );
    assert_eq!(missing.err().unwrap().code, ErrorCode::Helper);
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn trn_16_what_a_helper_started_stops_with_it() {
    let folder = temp("family");
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--exact", "a_helper_that_starts_another", "--ignored"])
        .env(FOLDER, &folder);
    let helper = Helper::start(&mut command, &Stop::default(), &folder.join("log")).unwrap();
    let note = folder.join("id");
    let from = Instant::now();
    while !note.exists() && from.elapsed() < Duration::from_secs(10) {
        sleep(Duration::from_millis(50));
    }
    sleep(Duration::from_millis(100));
    let id = fs::read_to_string(&note).unwrap().parse().unwrap();
    assert!(alive(id));
    drop(helper);
    assert!(gone(id));
    fs::remove_dir_all(folder).unwrap();
}

#[test]
#[ignore = "started by trn_16_what_a_helper_started_stops_with_it"]
fn a_helper_that_starts_another() {
    let Ok(folder) = std::env::var(FOLDER) else {
        return;
    };
    let mut other = waiting().stdout(Stdio::null()).spawn().unwrap();
    fs::write(Path::new(&folder).join("id"), other.id().to_string()).unwrap();
    other.wait().unwrap();
}

#[test]
fn trn_12_a_helper_stops_when_memlet_is_killed() {
    let folder = temp("crash");
    let mut memlet = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "a_memlet_that_never_ends", "--ignored"])
        .env(FOLDER, &folder)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let note = folder.join("id");
    let from = Instant::now();
    while !note.exists() && from.elapsed() < Duration::from_secs(10) {
        sleep(Duration::from_millis(50));
    }
    sleep(Duration::from_millis(100));
    let id = fs::read_to_string(&note).unwrap().parse().unwrap();
    assert!(alive(id));
    memlet.kill().unwrap();
    memlet.wait().unwrap();
    assert!(gone(id));
    fs::remove_dir_all(folder).unwrap();
}

#[test]
#[ignore = "started by trn_12_a_helper_stops_when_memlet_is_killed"]
fn a_memlet_that_never_ends() {
    let Ok(folder) = std::env::var(FOLDER) else {
        return;
    };
    let folder = Path::new(&folder);
    let helper = Helper::start(&mut waiting(), &Stop::default(), &folder.join("log")).unwrap();
    fs::write(folder.join("id"), helper.child().id().to_string()).unwrap();
    sleep(Duration::from_secs(60));
}
