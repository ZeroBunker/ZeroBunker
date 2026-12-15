//! Progress tracking shared by the archive (download) and restore (verify + upload) jobs.
//! Progress is emitted to the webview as the `job-progress` event, throttled to 4/s.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;

pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

#[derive(Debug, Clone, Serialize)]
pub struct FileIssue {
    pub id: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Progress {
    /// `archive` | `restore`
    pub kind: String,
    pub job_id: String,
    /// What this run does: `download` | `verify` | `upload`
    pub op: String,
    /// idle | preparing | downloading | verifying | uploading | done | failed | cancelled
    pub phase: String,
    /// Bundle directory (`<folder>/<vault_id>`).
    pub folder: String,
    pub files_total: usize,
    pub files_done: usize,
    /// Files that were already complete (verified on disk, or already uploaded) and skipped.
    pub files_skipped: usize,
    pub bytes_total: u64,
    pub bytes_done: u64,
    /// Object ids being worked on right now.
    pub current: Vec<String>,
    pub failures: Vec<FileIssue>,
    /// Files in `objects/` that do not belong to the vault.
    pub extra_files: Vec<String>,
    /// Restore uploads the server re-hashed itself (objects ≤ 5 GiB).
    pub server_verified: usize,
    pub error: Option<String>,
    pub started_at_ms: u64,
    pub finished_at_ms: Option<u64>,
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct Job {
    pub cancel: AtomicBool,
    pub progress: Mutex<Progress>,
    /// Bytes counted lock-free from the hot loops; folded into `progress` when emitting.
    pub bytes: AtomicU64,
    last_emit: Mutex<Instant>,
    emit: Emit,
}

impl Job {
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    pub fn add_bytes(&self, n: u64) {
        self.bytes.fetch_add(n, Ordering::Relaxed);
        self.emit_throttled();
    }

    pub fn sub_bytes(&self, n: u64) {
        self.bytes.fetch_sub(n, Ordering::Relaxed);
    }

    pub fn update(&self, f: impl FnOnce(&mut Progress)) {
        f(&mut self.progress.lock().unwrap());
    }

    pub fn snapshot(&self) -> Progress {
        let mut p = self.progress.lock().unwrap().clone();
        p.bytes_done = self.bytes.load(Ordering::Relaxed);
        p
    }

    pub fn emit_now(&self) {
        *self.last_emit.lock().unwrap() = Instant::now();
        let p = self.snapshot();
        (self.emit)("provider-job-progress", serde_json::to_value(p).unwrap_or(Value::Null));
    }

    pub fn emit_throttled(&self) {
        {
            let mut last = self.last_emit.lock().unwrap();
            if last.elapsed() < Duration::from_millis(250) {
                return;
            }
            *last = Instant::now();
        }
        let p = self.snapshot();
        (self.emit)("provider-job-progress", serde_json::to_value(p).unwrap_or(Value::Null));
    }

    pub fn set_current(&self, id: &str, on: bool) {
        let mut p = self.progress.lock().unwrap();
        if on {
            p.current.push(id.to_string());
        } else {
            p.current.retain(|c| c != id);
        }
    }
}

pub struct Jobs {
    map: Mutex<HashMap<String, Arc<Job>>>,
    emit: Emit,
}

impl Jobs {
    pub fn new(emit: Emit) -> Self {
        Jobs { map: Mutex::new(HashMap::new()), emit }
    }

    fn key(kind: &str, job_id: &str) -> String {
        format!("{kind}:{job_id}")
    }

    /// Registers a new run, unless one is already running for this job (returns `None`).
    pub fn begin(&self, kind: &str, job_id: &str, op: &str) -> Option<Arc<Job>> {
        let mut map = self.map.lock().unwrap();
        if let Some(j) = map.get(&Self::key(kind, job_id)) {
            if is_running(&j.progress.lock().unwrap().phase) {
                return None;
            }
        }
        let job = Arc::new(Job {
            cancel: AtomicBool::new(false),
            progress: Mutex::new(Progress {
                kind: kind.into(),
                job_id: job_id.into(),
                op: op.into(),
                phase: "preparing".into(),
                started_at_ms: now_ms(),
                ..Default::default()
            }),
            bytes: AtomicU64::new(0),
            last_emit: Mutex::new(Instant::now() - Duration::from_secs(1)),
            emit: self.emit.clone(),
        });
        map.insert(Self::key(kind, job_id), job.clone());
        Some(job)
    }

    pub fn get(&self, kind: &str, job_id: &str) -> Option<Arc<Job>> {
        self.map.lock().unwrap().get(&Self::key(kind, job_id)).cloned()
    }

    pub fn cancel(&self, kind: &str, job_id: &str) {
        if let Some(j) = self.get(kind, job_id) {
            j.cancel.store(true, Ordering::SeqCst);
        }
    }

    /// Final state of a run: `done`, `cancelled` or `failed` with the message.
    pub fn finish(job: &Job, res: &crate::error::AppResult<()>) {
        job.update(|p| {
            p.current.clear();
            p.finished_at_ms = Some(now_ms());
            match res {
                Ok(()) if p.failures.is_empty() => p.phase = "done".into(),
                Ok(()) => {
                    p.phase = "failed".into();
                    p.error.get_or_insert_with(|| format!("{} file(s) failed", p.failures.len()));
                }
                Err(crate::error::AppError::Cancelled) => p.phase = "cancelled".into(),
                Err(e) => {
                    p.phase = "failed".into();
                    p.error = Some(e.to_string());
                }
            }
        });
        job.emit_now();
    }
}

pub fn is_running(phase: &str) -> bool {
    matches!(phase, "preparing" | "downloading" | "verifying" | "uploading")
}
