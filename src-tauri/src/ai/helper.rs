use std::fs::{self, File};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::sleep;
use std::time::Duration;

use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject,
};

use crate::error::{AppError, ErrorCode};

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL_PRIORITY: u32 = 0x0000_4000;
const PAUSE: Duration = Duration::from_millis(40);

struct Started {
    child: Mutex<Child>,
    job: OwnedHandle,
}

type Shared = Arc<Started>;

fn held(started: &Shared) -> MutexGuard<'_, Child> {
    started.child.lock().unwrap_or_else(|e| e.into_inner())
}

fn kill(started: &Shared) {
    let mut child = held(started);
    unsafe { TerminateJobObject(started.job.as_raw_handle(), 1) };
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Default)]
struct Asked {
    stopped: AtomicBool,
    helpers: Mutex<Vec<Shared>>,
}

#[derive(Clone, Default)]
pub struct Stop(Arc<Asked>);

impl Stop {
    fn helpers(&self) -> MutexGuard<'_, Vec<Shared>> {
        self.0.helpers.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn now(&self) {
        let helpers = self.helpers();
        self.0.stopped.store(true, Ordering::SeqCst);
        helpers.iter().for_each(kill);
    }

    pub fn asked(&self) -> bool {
        self.0.stopped.load(Ordering::SeqCst)
    }

    pub fn check(&self) -> Result<(), AppError> {
        if self.asked() {
            return Err(AppError::new(ErrorCode::Stopped, "The job was stopped."));
        }
        Ok(())
    }
}

fn job() -> io::Result<OwnedHandle> {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return Err(io::Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(job);
        let set = SetInformationJobObject(
            job.as_raw_handle(),
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of_val(&limits) as u32,
        );
        if set == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(job)
    }
}

pub struct Helper {
    child: Shared,
    stop: Stop,
}

fn not_started(detail: String) -> AppError {
    AppError {
        detail: Some(detail),
        ..AppError::new(
            ErrorCode::Helper,
            "A helper program couldn't be started. Your antivirus may be blocking it, or its files are damaged. Download them again in Settings.",
        )
    }
}

impl Helper {
    pub fn start(command: &mut Command, stop: &Stop, log: &Path) -> Result<Helper, AppError> {
        let written = File::create(log)?;
        command
            .stdout(written.try_clone()?)
            .stderr(written)
            .stdin(Stdio::null());
        Helper::spawn(command, stop)
    }

    pub fn spawn(command: &mut Command, stop: &Stop) -> Result<Helper, AppError> {
        let mut helpers = stop.helpers();
        stop.check()?;
        let job = job().map_err(|e| not_started(e.to_string()))?;
        let mut child = command
            .creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY)
            .spawn()
            .map_err(|e| not_started(e.to_string()))?;
        let tied =
            unsafe { AssignProcessToJobObject(job.as_raw_handle(), child.as_raw_handle()) != 0 };
        if !tied && matches!(child.try_wait(), Ok(None)) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(not_started(io::Error::last_os_error().to_string()));
        }
        let child = Arc::new(Started {
            child: Mutex::new(child),
            job,
        });
        helpers.push(child.clone());
        drop(helpers);
        Ok(Helper {
            child,
            stop: stop.clone(),
        })
    }

    pub fn child(&self) -> MutexGuard<'_, Child> {
        held(&self.child)
    }

    pub fn running(&self) -> bool {
        matches!(self.child().try_wait(), Ok(None))
    }

    pub fn finish(&self) -> Result<ExitStatus, AppError> {
        loop {
            let ended = self.child().try_wait()?;
            self.stop.check()?;
            match ended {
                Some(status) => return Ok(status),
                None => sleep(PAUSE),
            }
        }
    }
}

impl Drop for Helper {
    fn drop(&mut self) {
        kill(&self.child);
        self.stop
            .helpers()
            .retain(|other| !Arc::ptr_eq(other, &self.child));
    }
}

pub fn last_words(log: &Path) -> Option<String> {
    let bytes = fs::read(log).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<_> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let from = lines.len().saturating_sub(4);
    (!lines.is_empty()).then(|| lines[from..].join("\n"))
}
