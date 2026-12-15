//! Restore download: presigned GET → SHA-256 of the ciphertext → age decrypt →
//! file recreated at its manifest path under the chosen folder.
//!
//! * Streams with bounded memory (1 MiB buffers); never holds a whole file.
//! * Every manifest path goes through `crypto::safe_join` and parents are created
//!   without following symlinks, so a hostile manifest cannot write outside the folder.
//! * Output is written to `<name>.kvpart` and renamed only after the ciphertext hash
//!   matches the server's and the manifest's value and age authenticated every chunk.
//! * Progress persists per restore; completed files are skipped after a restart.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufWriter};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use age::x25519;
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio_util::io::{StreamReader, SyncIoBridge};

use crate::api::Api;
use crate::crypto::{self, HashingReader};
use crate::error::{AppError, AppResult};
use crate::staging::{fetch_manifest, is_safe_id, remove_files_in, write_json_atomic, Emit};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RestoreState {
    restore_id: String,
    vault_id: String,
    dest: String,
    done: HashSet<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct RestoreProgress {
    pub restore_id: String,
    /// idle | preparing | downloading | done | failed | cancelled
    pub status: String,
    pub dest: String,
    pub files_total: usize,
    pub files_done: usize,
    pub bytes_total: u64,
    pub bytes_done: u64,
    pub current: Option<String>,
    pub verified: usize,
    pub error: Option<String>,
}

struct Job {
    cancel: AtomicBool,
    progress: Mutex<RestoreProgress>,
    last_emit: Mutex<Instant>,
}

pub struct Restores {
    api: Arc<Api>,
    dir: PathBuf,
    jobs: Mutex<HashMap<String, Arc<Job>>>,
    emit: Emit,
}

#[derive(Debug, Clone, Deserialize)]
struct RestoreObject {
    id: String,
    kind: String,
    size: u64,
    sha256: String,
    url: String,
}

impl Restores {
    pub fn new(api: Arc<Api>, dir: PathBuf, emit: Emit) -> Self {
        let _ = fs::create_dir_all(&dir);
        Restores { api, dir, jobs: Mutex::new(HashMap::new()), emit }
    }

    fn emit(&self, job: &Job, force: bool) {
        let mut last = job.last_emit.lock().unwrap();
        if force || last.elapsed() > Duration::from_millis(250) {
            *last = Instant::now();
            let p = job.progress.lock().unwrap().clone();
            (self.emit)("restore-progress", serde_json::to_value(p).unwrap_or(Value::Null));
        }
    }

    pub fn progress(&self, restore_id: &str) -> Option<RestoreProgress> {
        if let Some(j) = self.jobs.lock().unwrap().get(restore_id) {
            return Some(j.progress.lock().unwrap().clone());
        }
        // Not running: report what a previous session left behind.
        let st = self.load_state(restore_id)?;
        Some(RestoreProgress {
            restore_id: restore_id.to_string(),
            status: "idle".into(),
            dest: st.dest,
            files_done: st.done.len(),
            ..Default::default()
        })
    }

    pub fn cancel(&self, restore_id: &str) {
        if let Some(j) = self.jobs.lock().unwrap().get(restore_id) {
            j.cancel.store(true, Ordering::SeqCst);
        }
    }

    /// Stops every running download and forgets the saved resume state (account deleted).
    /// Files already written to the folders the user chose are theirs and stay.
    pub fn forget_all(&self) {
        for (_, j) in self.jobs.lock().unwrap().drain() {
            j.cancel.store(true, Ordering::SeqCst);
        }
        remove_files_in(&self.dir);
    }

    fn state_path(&self, restore_id: &str) -> PathBuf {
        self.dir.join(format!("{restore_id}.json"))
    }

    fn load_state(&self, restore_id: &str) -> Option<RestoreState> {
        if !is_safe_id(restore_id) {
            return None;
        }
        fs::read(self.state_path(restore_id)).ok().and_then(|b| serde_json::from_slice(&b).ok())
    }

    pub fn start(
        self: &Arc<Self>,
        restore_id: String,
        vault_id: String,
        dest: String,
        identity: x25519::Identity,
    ) -> AppResult<()> {
        if !is_safe_id(&restore_id) || !is_safe_id(&vault_id) {
            return Err(AppError::Invalid("bad id".into()));
        }
        let dest_path = PathBuf::from(&dest);
        if !dest_path.is_absolute() {
            return Err(AppError::Invalid("destination must be an absolute path".into()));
        }
        let job = {
            let mut jobs = self.jobs.lock().unwrap();
            if let Some(j) = jobs.get(&restore_id) {
                let st = j.progress.lock().unwrap().status.clone();
                if st == "preparing" || st == "downloading" {
                    return Ok(());
                }
            }
            let job = Arc::new(Job {
                cancel: AtomicBool::new(false),
                progress: Mutex::new(RestoreProgress {
                    restore_id: restore_id.clone(),
                    status: "preparing".into(),
                    dest: dest.clone(),
                    ..Default::default()
                }),
                last_emit: Mutex::new(Instant::now()),
            });
            jobs.insert(restore_id.clone(), job.clone());
            job
        };
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            let res = this.run(&job, &restore_id, &vault_id, dest_path, &identity).await;
            {
                let mut p = job.progress.lock().unwrap();
                p.current = None;
                match res {
                    Ok(()) => p.status = "done".into(),
                    Err(AppError::Cancelled) => p.status = "cancelled".into(),
                    Err(e) => {
                        p.status = "failed".into();
                        p.error = Some(e.to_string());
                    }
                }
            }
            this.emit(&job, true);
        });
        Ok(())
    }

    async fn run(
        &self,
        job: &Arc<Job>,
        restore_id: &str,
        vault_id: &str,
        dest: PathBuf,
        identity: &x25519::Identity,
    ) -> AppResult<()> {
        self.emit(job, true);
        let manifest = fetch_manifest(&self.api, vault_id, identity).await?;
        let mut objects = self.list_objects(restore_id).await?;

        let mut state = self.load_state(restore_id).unwrap_or_default();
        if state.dest != dest.to_string_lossy() {
            state = RestoreState::default();
        }
        state.restore_id = restore_id.to_string();
        state.vault_id = vault_id.to_string();
        state.dest = dest.to_string_lossy().to_string();
        fs::create_dir_all(&dest)?;
        let dest = dest.canonicalize()?;

        // Validate every path before writing anything.
        let mut plan = Vec::new();
        for f in &manifest.files {
            let target = crypto::safe_join(&dest, &f.path)?;
            plan.push((f.clone(), target));
        }
        {
            let mut p = job.progress.lock().unwrap();
            p.status = "downloading".into();
            p.files_total = plan.len();
            p.bytes_total = plan.iter().map(|(f, _)| f.size).sum();
        }

        for (f, target) in plan {
            if job.cancel.load(Ordering::SeqCst) {
                return Err(AppError::Cancelled);
            }
            let already = state.done.contains(&f.object_id)
                && fs::metadata(&target).map(|m| m.len() == f.size).unwrap_or(false);
            if already {
                let mut p = job.progress.lock().unwrap();
                p.files_done += 1;
                p.verified += 1;
                p.bytes_done += f.size;
                continue;
            }
            job.progress.lock().unwrap().current = Some(f.path.clone());
            self.emit(job, true);

            let mut attempt = 0;
            loop {
                let obj = objects
                    .get(&f.object_id)
                    .cloned()
                    .ok_or_else(|| AppError::Integrity(format!("{}: object missing from the restore", f.path)))?;
                if obj.kind != "data" {
                    return Err(AppError::Integrity(format!("{}: unexpected object kind", f.path)));
                }
                if !obj.sha256.eq_ignore_ascii_case(&f.sha256) {
                    return Err(AppError::Integrity(format!("{}: checksum differs from the manifest", f.path)));
                }
                if obj.size != f.ciphertext_size {
                    return Err(AppError::Integrity(format!("{}: size differs from the manifest", f.path)));
                }
                let before = job.progress.lock().unwrap().bytes_done;
                match self.download_one(job, &obj, &dest, &target, identity, f.mtime).await {
                    Ok(()) => break,
                    Err(AppError::Cancelled) => return Err(AppError::Cancelled),
                    Err(e @ (AppError::Network(_) | AppError::Api { .. })) if attempt < 3 => {
                        attempt += 1;
                        log::warn!("restore download retry {attempt}: {e}");
                        job.progress.lock().unwrap().bytes_done = before;
                        tokio::time::sleep(Duration::from_secs(2 * attempt as u64)).await;
                        // URLs may have expired: refresh the list.
                        if let Ok(o) = self.list_objects(restore_id).await {
                            objects = o;
                        }
                    }
                    Err(e) => return Err(e),
                }
            }
            state.done.insert(f.object_id.clone());
            let _ = write_json_atomic(&self.state_path(restore_id), &state);
            {
                let mut p = job.progress.lock().unwrap();
                p.files_done += 1;
                p.verified += 1;
            }
            self.emit(job, true);
        }
        let _ = write_json_atomic(&self.state_path(restore_id), &state);
        Ok(())
    }

    async fn list_objects(&self, restore_id: &str) -> AppResult<HashMap<String, RestoreObject>> {
        let items = self.api.list_all(&format!("/restores/{restore_id}/objects")).await?;
        let mut map = HashMap::new();
        for it in items {
            let o: RestoreObject = serde_json::from_value(it)?;
            map.insert(o.id.clone(), o);
        }
        Ok(map)
    }

    async fn download_one(
        &self,
        job: &Arc<Job>,
        obj: &RestoreObject,
        root: &std::path::Path,
        target: &std::path::Path,
        identity: &x25519::Identity,
        mtime: i64,
    ) -> AppResult<()> {
        let resp = self.api.http.get(&obj.url).timeout(Duration::from_secs(60 * 60 * 12)).send().await?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(AppError::Api { status, code: "storage_error".into(), message: format!("storage returned HTTP {status}") });
        }
        let stream = resp.bytes_stream().map_err(io::Error::other);
        let reader = StreamReader::new(stream);
        let handle = tokio::runtime::Handle::current();

        crypto::create_parents_safely(root, target)?;
        let target = target.to_path_buf();
        let mut tmp_name = target.file_name().unwrap_or_default().to_os_string();
        tmp_name.push(".kvpart");
        let tmp = target.with_file_name(tmp_name);
        let id = identity.clone();
        let expected = obj.sha256.to_ascii_lowercase();
        let expected_size = obj.size;
        let job2 = job.clone();
        let emitter = self.emit.clone();

        tokio::task::spawn_blocking(move || -> AppResult<()> {
            let bridge = SyncIoBridge::new_with_handle(reader, handle);
            let mut hr = HashingReader::new(bridge);
            let out = fs::File::create(&tmp)?;
            let mut w = BufWriter::with_capacity(1 << 20, out);
            let result = crypto::decrypt_stream(&mut hr, &id, &mut w, |n| {
                if job2.cancel.load(Ordering::SeqCst) {
                    return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
                }
                let mut p = job2.progress.lock().unwrap();
                p.bytes_done += n;
                let mut last = job2.last_emit.lock().unwrap();
                if last.elapsed() > Duration::from_millis(250) {
                    *last = Instant::now();
                    emitter("restore-progress", serde_json::to_value(&*p).unwrap_or(Value::Null));
                }
                Ok(())
            })
            .and_then(|_| {
                // Hash any trailing bytes too, so the checksum covers the whole object.
                io::copy(&mut hr, &mut io::sink())?;
                Ok(())
            });
            if let Err(e) = result {
                let _ = fs::remove_file(&tmp);
                return Err(e);
            }
            let file = w.into_inner().map_err(|e| AppError::Io(e.to_string()))?;
            file.sync_all()?;
            drop(file);
            let (bytes, sha) = (hr.bytes, hr.finalize_hex());
            if bytes != expected_size || sha != expected {
                let _ = fs::remove_file(&tmp);
                return Err(AppError::Integrity("ciphertext checksum mismatch".into()));
            }
            fs::rename(&tmp, &target)?;
            if let Ok(f) = fs::File::options().write(true).open(&target) {
                let t = std::time::UNIX_EPOCH + Duration::from_secs(mtime.max(0) as u64);
                let _ = f.set_times(fs::FileTimes::new().set_modified(t));
            }
            Ok(())
        })
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
        Ok(())
    }

    /// Lists a vault's decrypted manifest for browsing (no download).
    pub async fn manifest_listing(&self, vault_id: &str, identity: &x25519::Identity) -> AppResult<Value> {
        let m = fetch_manifest(&self.api, vault_id, identity).await?;
        Ok(serde_json::to_value(m)?)
    }
}
