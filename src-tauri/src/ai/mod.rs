use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

pub mod audio;
pub mod engine;
pub mod helper;
pub mod job;
pub mod notes;
pub mod parts;
pub mod speakers;
pub mod transcript;

use job::Now;
use parts::Downloads;

#[derive(Debug, Clone)]
pub enum Told {
    Parts,
    Jobs,
    Made,
}

#[derive(Debug, Clone)]
pub struct Places {
    pub root: PathBuf,
    pub engine: PathBuf,
    pub program: PathBuf,
}

impl Places {
    pub fn in_folder(root: &Path) -> Places {
        Places {
            root: root.into(),
            engine: root.join("engine"),
            program: std::env::current_exe().unwrap_or_default(),
        }
    }
}

type Tell = Arc<dyn Fn(Told) + Send + Sync>;

pub struct Inner {
    pub places: Places,
    downloads: Mutex<Downloads>,
    jobs: Mutex<Now>,
    tell: Mutex<Option<Tell>>,
}

#[derive(Clone)]
pub struct Ai(Arc<Inner>);

impl std::ops::Deref for Ai {
    type Target = Inner;

    fn deref(&self) -> &Inner {
        &self.0
    }
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(|e| e.into_inner())
}

impl Ai {
    pub fn new(places: Places) -> Ai {
        Ai(Arc::new(Inner {
            places,
            downloads: Mutex::default(),
            jobs: Mutex::default(),
            tell: Mutex::new(None),
        }))
    }

    pub fn on_told(&self, run: impl Fn(Told) + Send + Sync + 'static) {
        *held(&self.tell) = Some(Arc::new(run));
    }

    pub fn tell(&self, news: Told) {
        let tell = held(&self.tell).clone();
        if let Some(tell) = tell {
            tell(news);
        }
    }

    pub fn stop_everything(&self) {
        self.stop_download();
        self.stop_job();
    }
}
