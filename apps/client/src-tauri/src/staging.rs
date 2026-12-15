//! Staging uploads: encrypt files with age ONCE and upload the identical ciphertext to every
//! vault copy (one per chosen provider) via presigned multipart part URLs.
//!
//! * One file at a time per vault; within a file up to 4 parts upload in parallel. The
//!   encryptor writes the ciphertext to a local spool file (`<app data>/staging/spool/<vault>/`,
//!   one file at a time; it is ciphertext, the same bytes the providers receive) and each part
//!   is read back once into one buffer that is PUT to every copy (`multiput`). Memory is bounded
//!   by roughly `(parallel + 2) * part_size` whatever the number of copies; parallelism shrinks
//!   when the server picks large parts. Disk: the spool needs the current file's ciphertext size.
//! * State is persisted per vault (`<app data>/staging/<vault_id>.json`), including the ETag of
//!   every (copy, part) acknowledged. After a failure or a restart only the missing (copy, part)
//!   pairs are sent again, from the spool. A file is complete only when every copy has every
//!   part; one destination failing marks the file failed (retryable), never "done".
//! * A file whose encryption did not finish restarts from scratch (its multipart upload is
//!   aborted with `DELETE /objects/{oid}`): age output cannot be continued.
//! * The manifest (paths, names, sizes, mtimes, ciphertext hashes) is encrypted to the
//!   vault recipient and re-uploaded as files complete and before sealing.
//! * File bytes never pass through the webview: only paths come in, only progress
//!   snapshots go out.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use age::x25519;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::mpsc;

use crate::api::{with_retry, Api};
use crate::crypto::{self, Manifest, ManifestFile, PartSink, MANIFEST_VERSION};
use crate::error::{AppError, AppResult};
use crate::multiput::{self, AckFn, BufferGauge, MultiUpload, PresignFn, Source};

const MEMORY_BUDGET: u64 = 256 * 1024 * 1024;
const MAX_PARALLEL_PARTS: u64 = 4;
const MANIFEST_INTERVAL: Duration = Duration::from_secs(60);
const PART_ATTEMPTS: u32 = 5;
const PERSIST_INTERVAL: Duration = Duration::from_secs(2);

pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

// ---------------------------------------------------------------------------
// Persisted state
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum FileStatus {
    Queued,
    Uploading,
    Done,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    /// Top-level name shown in the list (file or folder name).
    pub name: String,
    /// Local path the item was added from (empty for imported items).
    pub source_path: String,
    pub is_dir: bool,
    #[serde(default)]
    pub paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub id: String,
    pub item_id: String,
    pub local_path: String,
    /// Path inside the vault, `/`-separated, starting with the item name.
    pub rel_path: String,
    pub size: u64,
    pub mtime: i64,
    pub status: FileStatus,
    pub object_id: Option<String>,
    pub sha256: Option<String>,
    /// Estimated (declared) ciphertext size; the exact size once encrypted (`parts > 0`).
    pub ciphertext_size: u64,
    pub error: Option<String>,
    /// Part size chosen by the server for the current multipart upload.
    #[serde(default)]
    pub part_size: u64,
    /// Parts of the spooled ciphertext; 0 until encryption finished.
    #[serde(default)]
    pub parts: u32,
    /// Per destination (vault copy): acknowledged parts and the last failure.
    #[serde(default)]
    pub copies: Vec<CopyParts>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CopyParts {
    pub copy_id: String,
    /// part number -> ETag returned by that copy's storage.
    #[serde(default)]
    pub etags: BTreeMap<u32, String>,
    #[serde(default)]
    pub error: Option<String>,
}

impl FileEntry {
    /// Plaintext bytes accounted as sent to one copy.
    fn copy_done_plain(&self, copy_id: &str) -> u64 {
        if self.status == FileStatus::Done {
            return self.size;
        }
        let Some(c) = self.copies.iter().find(|c| c.copy_id == copy_id) else { return 0 };
        if self.parts > 0 && c.etags.len() as u32 >= self.parts {
            return self.size;
        }
        let ct = (c.etags.len() as u128) * (self.part_size as u128);
        let total = self.ciphertext_size.max(1) as u128;
        ((ct * self.size as u128) / total).min(self.size as u128) as u64
    }

    fn copy_complete(&self, copy_id: &str) -> bool {
        self.status == FileStatus::Done
            || (self.parts > 0
                && self.copies.iter().any(|c| c.copy_id == copy_id && (1..=self.parts).all(|n| c.etags.contains_key(&n))))
    }

    /// Progress of the file as a whole: the slowest copy.
    fn done_plain(&self) -> u64 {
        if self.status == FileStatus::Done {
            return self.size;
        }
        self.copies.iter().map(|c| self.copy_done_plain(&c.copy_id)).min().unwrap_or(0)
    }

    fn reset_upload(&mut self) {
        self.object_id = None;
        self.sha256 = None;
        self.parts = 0;
        self.part_size = 0;
        self.copies.clear();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StagingState {
    pub version: u32,
    pub vault_id: String,
    pub recipient: String,
    pub items: Vec<Item>,
    pub files: Vec<FileEntry>,
    pub manifest_dirty: bool,
    pub manifest_uploaded: bool,
    /// Destinations (open vault copies) known for this vault.
    #[serde(default)]
    pub copy_ids: Vec<String>,
}

// ---------------------------------------------------------------------------
// Snapshot sent to the UI
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct ItemView {
    pub id: String,
    pub name: String,
    pub is_dir: bool,
    pub file_count: usize,
    pub files_done: usize,
    pub files_failed: usize,
    pub total_bytes: u64,
    pub done_bytes: u64,
    /// queued | uploading | paused | failed | done
    pub status: &'static str,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub vault_id: String,
    pub running: bool,
    pub items: Vec<ItemView>,
    pub total_bytes: u64,
    pub done_bytes: u64,
    pub files_total: usize,
    pub files_done: usize,
    pub files_pending: usize,
    pub manifest_dirty: bool,
    pub manifest_uploaded: bool,
    /// Completed data objects on the server that this device does not know about
    /// (uploaded from another device, or local state lost). Import the manifest to see them.
    pub unknown_server_objects: usize,
    pub last_error: Option<String>,
    /// Per destination (vault copy): the same ciphertext goes to every open copy.
    pub destinations: Vec<DestinationView>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DestinationView {
    pub copy_id: String,
    pub files_total: usize,
    pub files_done: usize,
    pub total_bytes: u64,
    pub done_bytes: u64,
    /// Files whose upload to this copy failed and wait for a retry.
    pub files_failed: usize,
    pub last_error: Option<String>,
}

// ---------------------------------------------------------------------------
// Per-vault runtime
// ---------------------------------------------------------------------------

const RUN: u8 = multiput::RUN;
const PAUSE: u8 = 1;
const CANCEL: u8 = 2;

struct Current {
    entry_id: String,
    item_id: String,
    signal: Arc<AtomicU8>,
}

pub struct VaultStaging {
    vault_id: String,
    path: PathBuf,
    state: Mutex<StagingState>,
    running: AtomicBool,
    current: Mutex<Option<Current>>,
    manifest_lock: tokio::sync::Mutex<()>,
    last_emit: Mutex<Instant>,
    last_persist: Mutex<Instant>,
    unknown_server_objects: AtomicU64,
    last_error: Mutex<Option<String>>,
}

impl VaultStaging {
    fn persist_throttled(&self) {
        let due = self.last_persist.lock().unwrap().elapsed() > PERSIST_INTERVAL;
        if due {
            *self.last_persist.lock().unwrap() = Instant::now();
            self.persist();
        }
    }

    fn persist(&self) {
        let st = self.state.lock().unwrap().clone();
        if let Err(e) = write_json_atomic(&self.path, &st) {
            log::error!("persist staging state: {e}");
        }
    }

    fn snapshot(&self) -> Snapshot {
        let st = self.state.lock().unwrap();
        let cur_item = self.current.lock().unwrap().as_ref().map(|c| c.item_id.clone());
        let mut items = Vec::new();
        let (mut total, mut done, mut files_done, mut pending) = (0u64, 0u64, 0usize, 0usize);
        for it in &st.items {
            let files: Vec<&FileEntry> = st.files.iter().filter(|f| f.item_id == it.id).collect();
            let fc = files.len();
            let fd = files.iter().filter(|f| f.status == FileStatus::Done).count();
            let ff = files.iter().filter(|f| f.status == FileStatus::Failed).count();
            let tb: u64 = files.iter().map(|f| f.size).sum();
            let db: u64 = files.iter().map(|f| f.done_plain()).sum();
            let status = if fd == fc {
                "done"
            } else if cur_item.as_deref() == Some(it.id.as_str()) {
                "uploading"
            } else if it.paused {
                "paused"
            } else if ff > 0 {
                "failed"
            } else {
                "queued"
            };
            let error = files.iter().find_map(|f| f.error.clone());
            total += tb;
            done += db;
            files_done += fd;
            pending += fc - fd;
            items.push(ItemView {
                id: it.id.clone(),
                name: it.name.clone(),
                is_dir: it.is_dir,
                file_count: fc,
                files_done: fd,
                files_failed: ff,
                total_bytes: tb,
                done_bytes: db,
                status,
                error,
            });
        }
        Snapshot {
            vault_id: self.vault_id.clone(),
            running: self.running.load(Ordering::SeqCst),
            items,
            total_bytes: total,
            done_bytes: done,
            files_total: st.files.len(),
            files_done,
            files_pending: pending,
            manifest_dirty: st.manifest_dirty,
            manifest_uploaded: st.manifest_uploaded,
            unknown_server_objects: self.unknown_server_objects.load(Ordering::SeqCst) as usize,
            last_error: self.last_error.lock().unwrap().clone(),
            destinations: destination_views(&st),
        }
    }
}

fn destination_views(st: &StagingState) -> Vec<DestinationView> {
    let mut ids: Vec<String> = st.copy_ids.clone();
    for f in &st.files {
        for c in &f.copies {
            if !ids.contains(&c.copy_id) {
                ids.push(c.copy_id.clone());
            }
        }
    }
    ids.into_iter()
        .map(|id| {
            let mut v = DestinationView {
                copy_id: id.clone(),
                files_total: st.files.len(),
                files_done: 0,
                total_bytes: 0,
                done_bytes: 0,
                files_failed: 0,
                last_error: None,
            };
            for f in &st.files {
                v.total_bytes += f.size;
                v.done_bytes += f.copy_done_plain(&id);
                if f.copy_complete(&id) {
                    v.files_done += 1;
                }
                if let Some(err) = f.copies.iter().find(|c| c.copy_id == id).and_then(|c| c.error.clone()) {
                    if f.status == FileStatus::Failed {
                        v.files_failed += 1;
                    }
                    v.last_error = Some(err);
                }
            }
            v
        })
        .collect()
}

pub struct Staging {
    api: Arc<Api>,
    dir: PathBuf,
    vaults: Mutex<HashMap<String, Arc<VaultStaging>>>,
    emit: Emit,
}

impl Staging {
    pub fn new(api: Arc<Api>, dir: PathBuf, emit: Emit) -> Self {
        let _ = fs::create_dir_all(&dir);
        Staging { api, dir, vaults: Mutex::new(HashMap::new()), emit }
    }

    fn emit_now(&self, vs: &VaultStaging) {
        *vs.last_emit.lock().unwrap() = Instant::now();
        (self.emit)("staging-progress", serde_json::to_value(vs.snapshot()).unwrap_or(Value::Null));
    }

    fn emit_throttled(&self, vs: &VaultStaging) {
        let due = vs.last_emit.lock().unwrap().elapsed() > Duration::from_millis(250);
        if due {
            self.emit_now(vs);
        }
    }

    fn get(&self, vault_id: &str) -> AppResult<Arc<VaultStaging>> {
        self.vaults
            .lock()
            .unwrap()
            .get(vault_id)
            .cloned()
            .ok_or_else(|| AppError::Invalid("staging not opened for this vault".into()))
    }

    /// Loads (or creates) the local state for a vault, recovers from an interrupted
    /// session, reconciles with the server and resumes the queue.
    pub async fn open(self: &Arc<Self>, vault_id: &str, recipient: &str) -> AppResult<Snapshot> {
        crypto::parse_recipient(recipient)?;
        if !is_safe_id(vault_id) {
            return Err(AppError::Invalid("bad vault id".into()));
        }
        let existing = self.vaults.lock().unwrap().get(vault_id).cloned();
        let vs = match existing {
            Some(v) => v,
            None => {
                let path = self.dir.join(format!("{vault_id}.json"));
                let mut st: StagingState = fs::read(&path)
                    .ok()
                    .and_then(|b| serde_json::from_slice(&b).ok())
                    .unwrap_or_default();
                st.version = 1;
                st.vault_id = vault_id.to_string();
                st.recipient = recipient.to_string();
                // Interrupted uploads: those whose ciphertext is fully spooled resume per copy
                // (only missing parts are sent); the others restart from scratch.
                let mut stale = Vec::new();
                for f in st.files.iter_mut() {
                    if f.status == FileStatus::Uploading || f.status == FileStatus::Failed || f.status == FileStatus::Queued {
                        let resumable = self.is_resumable(vault_id, f);
                        if f.status == FileStatus::Uploading {
                            f.status = FileStatus::Queued;
                        }
                        if !resumable {
                            if let Some(oid) = f.object_id.take() {
                                stale.push(oid);
                            }
                            f.reset_upload();
                            self.remove_spool(vault_id, &f.id);
                        }
                    }
                }
                let vs = Arc::new(VaultStaging {
                    vault_id: vault_id.to_string(),
                    path,
                    state: Mutex::new(st),
                    running: AtomicBool::new(false),
                    current: Mutex::new(None),
                    manifest_lock: tokio::sync::Mutex::new(()),
                    last_emit: Mutex::new(Instant::now()),
                    last_persist: Mutex::new(Instant::now()),
                    unknown_server_objects: AtomicU64::new(0),
                    last_error: Mutex::new(None),
                });
                vs.persist();
                for oid in stale {
                    let _ = self
                        .api
                        .call(Method::DELETE, &format!("/vaults/{vault_id}/objects/{oid}"), None)
                        .await;
                }
                self.vaults.lock().unwrap().insert(vault_id.to_string(), vs.clone());
                vs
            }
        };
        self.reconcile(&vs).await;
        self.kick(&vs);
        Ok(vs.snapshot())
    }

    /// Compares local "done" files with the server's object list.
    async fn reconcile(&self, vs: &Arc<VaultStaging>) {
        // Destinations: the vault's open copies.
        if let Ok(vault) = self.api.call(Method::GET, &format!("/vaults/{}", vs.vault_id), None).await {
            let ids = open_copy_ids(&vault);
            if !ids.is_empty() {
                vs.state.lock().unwrap().copy_ids = ids;
            }
        }
        let Ok(objects) = self.api.list_all(&format!("/vaults/{}/objects", vs.vault_id)).await else {
            return;
        };
        let complete: HashSet<String> = objects
            .iter()
            .filter(|o| o.get("status").and_then(Value::as_str) == Some("complete"))
            .filter(|o| o.get("kind").and_then(Value::as_str) == Some("data"))
            .filter_map(|o| o.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        let has_manifest = objects.iter().any(|o| {
            o.get("kind").and_then(Value::as_str) == Some("manifest")
                && o.get("status").and_then(Value::as_str) == Some("complete")
        });
        let mut changed = false;
        {
            let mut st = vs.state.lock().unwrap();
            let current = vs.current.lock().unwrap().as_ref().map(|c| c.entry_id.clone());
            let mut known = HashSet::new();
            for f in st.files.iter_mut() {
                if let Some(oid) = &f.object_id {
                    known.insert(oid.clone());
                }
                if f.status == FileStatus::Done && !f.object_id.as_ref().is_some_and(|o| complete.contains(o)) {
                    // Deleted server-side (e.g. purged): upload again.
                    f.status = FileStatus::Queued;
                    f.reset_upload();
                    changed = true;
                }
                if f.status == FileStatus::Uploading && current.as_deref() != Some(f.id.as_str()) {
                    // Resumed (or restarted) by `upload_file`, which checks the spool.
                    f.status = FileStatus::Queued;
                    changed = true;
                }
            }
            let unknown = complete.iter().filter(|o| !known.contains(*o)).count();
            vs.unknown_server_objects.store(unknown as u64, Ordering::SeqCst);
            if changed {
                st.manifest_dirty = true;
            }
            if has_manifest && !st.manifest_dirty {
                st.manifest_uploaded = true;
            }
        }
        if changed {
            vs.persist();
        }
    }

    /// Adds files/folders by local path. Folders are walked recursively (symlinks skipped).
    pub async fn add_paths(self: &Arc<Self>, vault_id: &str, paths: Vec<String>) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        let taken: HashSet<String> = vs.state.lock().unwrap().items.iter().map(|i| i.name.clone()).collect();
        let walked = tokio::task::spawn_blocking(move || walk_inputs(paths, taken))
            .await
            .map_err(|e| AppError::Internal(e.to_string()))??;
        if walked.is_empty() {
            return Ok(vs.snapshot());
        }

        // Quota pre-check (the server enforces it per object as well).
        let vault: Value = self.api.call(Method::GET, &format!("/vaults/{vault_id}"), None).await?;
        let quota = vault.get("quota_bytes").and_then(Value::as_u64).unwrap_or(u64::MAX);
        let used = vault.get("used_bytes").and_then(Value::as_u64).unwrap_or(0);
        let pending: u64 = vs
            .state
            .lock()
            .unwrap()
            .files
            .iter()
            .filter(|f| f.status != FileStatus::Done)
            .map(|f| crypto::ciphertext_size(f.size))
            .sum();
        let adding: u64 = walked.iter().flat_map(|(_, fs)| fs.iter()).map(|f| crypto::ciphertext_size(f.size)).sum();
        if used + pending + adding > quota {
            return Err(AppError::Api {
                status: 422,
                code: "quota_exceeded".into(),
                message: format!(
                    "not enough staging space: need {} bytes, {} available",
                    adding,
                    quota.saturating_sub(used + pending)
                ),
            });
        }

        {
            let mut st = vs.state.lock().unwrap();
            for (item, files) in walked {
                st.items.push(item);
                st.files.extend(files);
            }
        }
        vs.persist();
        self.emit_now(&vs);
        self.kick(&vs);
        Ok(vs.snapshot())
    }

    pub fn snapshot(&self, vault_id: &str) -> AppResult<Snapshot> {
        Ok(self.get(vault_id)?.snapshot())
    }

    fn signal_item(&self, vs: &VaultStaging, item_id: &str, sig: u8) {
        if let Some(c) = vs.current.lock().unwrap().as_ref() {
            if c.item_id == item_id {
                c.signal.store(sig, Ordering::SeqCst);
            }
        }
    }

    pub fn pause_item(self: &Arc<Self>, vault_id: &str, item_id: &str) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        if let Some(it) = vs.state.lock().unwrap().items.iter_mut().find(|i| i.id == item_id) {
            it.paused = true;
        }
        self.signal_item(&vs, item_id, PAUSE);
        vs.persist();
        self.emit_now(&vs);
        Ok(vs.snapshot())
    }

    pub fn resume_item(self: &Arc<Self>, vault_id: &str, item_id: &str) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        {
            let mut st = vs.state.lock().unwrap();
            if let Some(it) = st.items.iter_mut().find(|i| i.id == item_id) {
                it.paused = false;
            }
            for f in st.files.iter_mut().filter(|f| f.item_id == item_id && f.status == FileStatus::Failed) {
                f.status = FileStatus::Queued;
                f.error = None;
            }
        }
        *vs.last_error.lock().unwrap() = None;
        vs.persist();
        self.kick(&vs);
        self.emit_now(&vs);
        Ok(vs.snapshot())
    }

    /// Stops an item and drops its files that are not uploaded yet. Files already
    /// uploaded stay (use `delete_item` to remove them from the vault).
    pub async fn cancel_item(self: &Arc<Self>, vault_id: &str, item_id: &str) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        self.signal_item(&vs, item_id, CANCEL);
        self.wait_not_current(&vs, item_id).await;
        {
            let mut st = vs.state.lock().unwrap();
            // Abort the multipart uploads kept for resuming and drop their spools.
            for f in st.files.iter().filter(|f| f.item_id == item_id && f.status != FileStatus::Done) {
                self.remove_spool(vault_id, &f.id);
                if let Some(oid) = f.object_id.clone() {
                    self.delete_object_later(vault_id, oid);
                }
            }
            st.files.retain(|f| !(f.item_id == item_id && f.status != FileStatus::Done));
            let any_left = st.files.iter().any(|f| f.item_id == item_id);
            if any_left {
                if let Some(it) = st.items.iter_mut().find(|i| i.id == item_id) {
                    it.paused = false;
                }
            } else {
                st.items.retain(|i| i.id != item_id);
            }
        }
        vs.persist();
        self.emit_now(&vs);
        self.kick(&vs);
        Ok(vs.snapshot())
    }

    /// Removes an item from the vault, deleting its uploaded objects, and updates the manifest.
    pub async fn delete_item(self: &Arc<Self>, vault_id: &str, item_id: &str) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        self.signal_item(&vs, item_id, CANCEL);
        self.wait_not_current(&vs, item_id).await;
        let oids: Vec<String> = {
            let st = vs.state.lock().unwrap();
            for f in st.files.iter().filter(|f| f.item_id == item_id) {
                self.remove_spool(vault_id, &f.id);
            }
            st.files.iter().filter(|f| f.item_id == item_id).filter_map(|f| f.object_id.clone()).collect()
        };
        for oid in &oids {
            match self.api.call(Method::DELETE, &format!("/vaults/{vault_id}/objects/{oid}"), None).await {
                Ok(_) | Err(AppError::Api { status: 404, .. }) => {
                    let mut st = vs.state.lock().unwrap();
                    st.files.retain(|f| f.object_id.as_deref() != Some(oid.as_str()));
                    st.manifest_dirty = true;
                }
                Err(e) => {
                    vs.persist();
                    return Err(e);
                }
            }
        }
        {
            let mut st = vs.state.lock().unwrap();
            st.files.retain(|f| f.item_id != item_id);
            st.items.retain(|i| i.id != item_id);
            st.manifest_dirty = true;
        }
        vs.persist();
        self.emit_now(&vs);
        if !vs.running.load(Ordering::SeqCst) {
            self.sync_manifest(&vs).await?;
        }
        self.kick(&vs);
        Ok(vs.snapshot())
    }

    async fn wait_not_current(&self, vs: &VaultStaging, item_id: &str) {
        for _ in 0..600 {
            let busy = vs.current.lock().unwrap().as_ref().is_some_and(|c| c.item_id == item_id);
            if !busy {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// Before sealing: all files uploaded and the manifest current on the server.
    pub async fn prepare_seal(self: &Arc<Self>, vault_id: &str) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        let snap = vs.snapshot();
        if snap.files_pending > 0 || snap.running {
            return Err(AppError::Invalid("uploads are still pending".into()));
        }
        if snap.files_done == 0 && snap.unknown_server_objects == 0 {
            return Err(AppError::Invalid("the vault is empty".into()));
        }
        if snap.unknown_server_objects > 0 {
            return Err(AppError::Invalid(
                "this vault has files uploaded from another device; unlock it to import their list first".into(),
            ));
        }
        {
            let mut st = vs.state.lock().unwrap();
            if !st.manifest_uploaded {
                st.manifest_dirty = true;
            }
        }
        self.sync_manifest(&vs).await?;
        Ok(vs.snapshot())
    }

    /// Imports the server manifest (uploaded from another device) into local state.
    pub async fn import_manifest(self: &Arc<Self>, vault_id: &str, identity: &x25519::Identity) -> AppResult<Snapshot> {
        let vs = self.get(vault_id)?;
        let manifest = fetch_manifest(&self.api, vault_id, identity).await?;
        {
            let mut st = vs.state.lock().unwrap();
            let known: HashSet<String> = st.files.iter().filter_map(|f| f.object_id.clone()).collect();
            let mut items: HashMap<String, String> =
                st.items.iter().map(|i| (i.name.clone(), i.id.clone())).collect();
            for mf in manifest.files.into_iter().filter(|f| !known.contains(&f.object_id)) {
                let top = mf.path.split('/').next().unwrap_or(&mf.name).to_string();
                let item_id = match items.get(&top) {
                    Some(id) => id.clone(),
                    None => {
                        let id = uuid::Uuid::new_v4().to_string();
                        st.items.push(Item {
                            id: id.clone(),
                            name: top.clone(),
                            source_path: String::new(),
                            is_dir: mf.path.contains('/'),
                            paused: false,
                        });
                        items.insert(top.clone(), id.clone());
                        id
                    }
                };
                st.files.push(FileEntry {
                    id: uuid::Uuid::new_v4().to_string(),
                    item_id,
                    local_path: String::new(),
                    rel_path: mf.path,
                    size: mf.size,
                    mtime: mf.mtime,
                    status: FileStatus::Done,
                    object_id: Some(mf.object_id),
                    sha256: Some(mf.sha256),
                    ciphertext_size: mf.ciphertext_size,
                    error: None,
                    part_size: 0,
                    parts: 0,
                    copies: Vec::new(),
                });
            }
            st.manifest_uploaded = true;
        }
        vs.persist();
        self.reconcile(&vs).await;
        self.emit_now(&vs);
        Ok(vs.snapshot())
    }

    /// Forgets local state (after the vault is sealed or deleted).
    pub fn forget(&self, vault_id: &str) {
        if let Some(vs) = self.vaults.lock().unwrap().remove(vault_id) {
            if let Some(c) = vs.current.lock().unwrap().as_ref() {
                c.signal.store(CANCEL, Ordering::SeqCst);
            }
        }
        if is_safe_id(vault_id) {
            let _ = fs::remove_file(self.dir.join(format!("{vault_id}.json")));
            let _ = fs::remove_dir_all(self.dir.join("spool").join(vault_id));
        }
    }

    /// Forgets every vault's local upload state and stops running uploads (account deleted).
    pub fn forget_all(&self) {
        let all: Vec<Arc<VaultStaging>> = self.vaults.lock().unwrap().drain().map(|(_, vs)| vs).collect();
        for vs in all {
            if let Some(c) = vs.current.lock().unwrap().as_ref() {
                c.signal.store(CANCEL, Ordering::SeqCst);
            }
        }
        remove_files_in(&self.dir);
        let _ = fs::remove_dir_all(self.dir.join("spool"));
    }

    /// Test helper: drops the in-memory vault runtimes (as an app restart would), keeping files.
    #[cfg(test)]
    fn forget_all_in_memory_for_test(&self) {
        self.vaults.lock().unwrap().clear();
    }

    // -- spool -------------------------------------------------------------------

    fn spool_path(&self, vault_id: &str, entry_id: &str) -> Option<PathBuf> {
        (is_safe_id(vault_id) && is_safe_id(entry_id))
            .then(|| self.dir.join("spool").join(vault_id).join(format!("{entry_id}.age")))
    }

    fn remove_spool(&self, vault_id: &str, entry_id: &str) {
        if let Some(p) = self.spool_path(vault_id, entry_id) {
            let _ = fs::remove_file(p);
        }
    }

    /// The upload can continue copy by copy: the object exists, the ciphertext is fully
    /// spooled (exact size known) and the destinations are known.
    fn is_resumable(&self, vault_id: &str, f: &FileEntry) -> bool {
        f.object_id.is_some()
            && f.parts > 0
            && f.part_size > 0
            && f.sha256.is_some()
            && !f.copies.is_empty()
            && self
                .spool_path(vault_id, &f.id)
                .and_then(|p| fs::metadata(p).ok())
                .is_some_and(|m| m.is_file() && m.len() == f.ciphertext_size)
    }

    fn delete_object_later(&self, vault_id: &str, oid: String) {
        let api = self.api.clone();
        let vid = vault_id.to_string();
        tauri::async_runtime::spawn(async move {
            let _ = api.call(Method::DELETE, &format!("/vaults/{vid}/objects/{oid}"), None).await;
        });
    }

    // -- worker ------------------------------------------------------------------

    fn kick(self: &Arc<Self>, vs: &Arc<VaultStaging>) {
        if vs.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let this = self.clone();
        let vs = vs.clone();
        tauri::async_runtime::spawn(async move {
            this.run_queue(&vs).await;
            vs.running.store(false, Ordering::SeqCst);
            this.emit_now(&vs);
        });
    }

    async fn run_queue(self: &Arc<Self>, vs: &Arc<VaultStaging>) {
        let mut last_manifest = Instant::now();
        loop {
            let next = {
                let st = vs.state.lock().unwrap();
                let paused: HashSet<&str> = st.items.iter().filter(|i| i.paused).map(|i| i.id.as_str()).collect();
                st.files
                    .iter()
                    .find(|f| f.status == FileStatus::Queued && !paused.contains(f.item_id.as_str()))
                    .cloned()
            };
            let Some(entry) = next else { break };
            let signal = Arc::new(AtomicU8::new(RUN));
            *vs.current.lock().unwrap() = Some(Current {
                entry_id: entry.id.clone(),
                item_id: entry.item_id.clone(),
                signal: signal.clone(),
            });
            self.emit_now(vs);
            let res = self.upload_file(vs, &entry, &signal).await;
            *vs.current.lock().unwrap() = None;
            let mut stop = false;
            {
                let mut st = vs.state.lock().unwrap();
                let pos = st.files.iter().position(|f| f.id == entry.id);
                match (res, pos) {
                    (Ok((oid, sha, ct_total)), Some(i)) => {
                        let f = &mut st.files[i];
                        f.status = FileStatus::Done;
                        f.object_id = Some(oid);
                        f.sha256 = Some(sha);
                        f.ciphertext_size = ct_total;
                        f.error = None;
                        f.copies.iter_mut().for_each(|c| c.error = None);
                        st.manifest_dirty = true;
                        self.remove_spool(&vs.vault_id, &entry.id);
                    }
                    (Ok((oid, _, _)), None) => {
                        // Entry removed while uploading: drop the object.
                        self.remove_spool(&vs.vault_id, &entry.id);
                        self.delete_object_later(&vs.vault_id, oid);
                    }
                    (Err(e), Some(i)) => {
                        let cancelled = signal.load(Ordering::SeqCst) == CANCEL;
                        let keep = !cancelled && self.is_resumable(&vs.vault_id, &st.files[i]);
                        let f = &mut st.files[i];
                        if !keep {
                            // Not resumable (or cancelled): abort the multipart upload.
                            if let Some(oid) = f.object_id.clone() {
                                self.delete_object_later(&vs.vault_id, oid);
                            }
                            f.reset_upload();
                            self.remove_spool(&vs.vault_id, &entry.id);
                        }
                        let f = &mut st.files[i];
                        match e {
                            AppError::Cancelled => f.status = FileStatus::Queued,
                            AppError::Unauthenticated => {
                                f.status = FileStatus::Queued;
                                stop = true;
                            }
                            AppError::Network(ref m) => {
                                // Connection lost: keep it queued and stop the queue.
                                f.status = FileStatus::Queued;
                                *vs.last_error.lock().unwrap() = Some(m.clone());
                                stop = true;
                            }
                            other => {
                                let quota = matches!(&other, AppError::Api { code, .. } if code.contains("quota"));
                                f.status = FileStatus::Failed;
                                f.error = Some(other.to_string());
                                *vs.last_error.lock().unwrap() = Some(other.to_string());
                                if quota || matches!(&other, AppError::Api { status: 409, .. }) {
                                    stop = true;
                                }
                            }
                        }
                    }
                    (Err(_), None) => {
                        // Entry removed while uploading (cancel/delete aborted its object).
                        self.remove_spool(&vs.vault_id, &entry.id);
                    }
                }
            }
            vs.persist();
            self.emit_now(vs);
            if stop {
                break;
            }
            let dirty = vs.state.lock().unwrap().manifest_dirty;
            if dirty && last_manifest.elapsed() > MANIFEST_INTERVAL {
                if let Err(e) = self.sync_manifest(vs).await {
                    log::warn!("manifest upload failed: {e}");
                }
                last_manifest = Instant::now();
            }
        }
        let dirty = vs.state.lock().unwrap().manifest_dirty;
        if dirty {
            if let Err(e) = self.sync_manifest(vs).await {
                *vs.last_error.lock().unwrap() = Some(format!("manifest: {e}"));
            }
        }
    }

    /// Encrypts (once) and uploads one file to every copy, or resumes it copy by copy.
    /// Returns (object_id, sha256 of ciphertext, ciphertext size).
    async fn upload_file(
        self: &Arc<Self>,
        vs: &Arc<VaultStaging>,
        entry: &FileEntry,
        signal: &Arc<AtomicU8>,
    ) -> AppResult<(String, String, u64)> {
        let vid = vs.vault_id.clone();
        let current = vs
            .state
            .lock()
            .unwrap()
            .files
            .iter()
            .find(|f| f.id == entry.id)
            .cloned()
            .ok_or(AppError::Cancelled)?;
        let failures = if self.is_resumable(&vid, &current) {
            {
                let mut st = vs.state.lock().unwrap();
                if let Some(f) = st.files.iter_mut().find(|f| f.id == entry.id) {
                    f.status = FileStatus::Uploading;
                }
            }
            vs.persist();
            let spool = self.spool_path(&vid, &entry.id).ok_or_else(|| AppError::Invalid("bad id".into()))?;
            let oid = current.object_id.clone().unwrap_or_default();
            self.send_parts(vs, entry, &oid, current.part_size, Source::Spool(spool), multiput::all_parts(current.parts), signal)
                .await?
        } else {
            if let Some(old) = current.object_id.clone() {
                let _ = self.api.call(Method::DELETE, &format!("/vaults/{vid}/objects/{old}"), None).await;
            }
            self.remove_spool(&vid, &entry.id);
            {
                let mut st = vs.state.lock().unwrap();
                if let Some(f) = st.files.iter_mut().find(|f| f.id == entry.id) {
                    f.reset_upload();
                }
            }
            self.encrypt_and_send(vs, entry, signal).await?
        };
        if signal.load(Ordering::SeqCst) != RUN {
            return Err(AppError::Cancelled);
        }

        // Record per-copy failures; the file completes only when every copy has every part.
        let f = {
            let mut st = vs.state.lock().unwrap();
            let f = st.files.iter_mut().find(|f| f.id == entry.id).ok_or(AppError::Cancelled)?;
            for c in f.copies.iter_mut() {
                c.error = failures.get(&c.copy_id).cloned();
            }
            f.clone()
        };
        vs.persist();
        if !failures.is_empty() {
            let mut names: Vec<_> = failures.iter().map(|(c, e)| format!("{c}: {e}")).collect();
            names.sort();
            return Err(AppError::Api {
                status: 0,
                code: "destination_failed".into(),
                message: format!("{}: upload to {} of {} copies failed ({})", entry.rel_path, failures.len(), f.copies.len(), names.join("; ")),
            });
        }
        let missing: Vec<&str> = f.copies.iter().filter(|c| !f.copy_complete(&c.copy_id)).map(|c| c.copy_id.as_str()).collect();
        if !missing.is_empty() {
            return Err(AppError::Api {
                status: 0,
                code: "destination_failed".into(),
                message: format!("{}: parts missing at {}", entry.rel_path, missing.join(", ")),
            });
        }
        let oid = f.object_id.clone().ok_or_else(|| AppError::Internal("no object".into()))?;
        let sha = f.sha256.clone().ok_or_else(|| AppError::Internal("no hash".into()))?;
        let body = complete_body(&sha, f.copies.iter().map(|c| (c.copy_id.as_str(), &c.etags)));
        let api = self.api.clone();
        let p = format!("/vaults/{vid}/objects/{oid}/complete");
        with_retry(4, |_| {
            let api = api.clone();
            let p = p.clone();
            let body = body.clone();
            async move { api.call(Method::POST, &p, Some(&body)).await }
        })
        .await
        .map_err(|e| match e {
            // The server refused the part lists: start this file over (not resumable).
            AppError::Api { status: 422, code, message } => {
                let mut st = vs.state.lock().unwrap();
                if let Some(f) = st.files.iter_mut().find(|f| f.id == entry.id) {
                    f.parts = 0;
                }
                AppError::Api { status: 422, code, message }
            }
            other => other,
        })?;
        Ok((oid, sha, f.ciphertext_size))
    }

    /// First pass: creates the object, encrypts into the spool and uploads each part to every
    /// copy as soon as it is written.
    async fn encrypt_and_send(
        self: &Arc<Self>,
        vs: &Arc<VaultStaging>,
        entry: &FileEntry,
        signal: &Arc<AtomicU8>,
    ) -> AppResult<multiput::Failures> {
        let path = PathBuf::from(&entry.local_path);
        let meta = fs::metadata(&path).map_err(|e| AppError::Io(format!("{}: {e}", entry.rel_path)))?;
        let size = meta.len();
        let mtime = mtime_of(&meta);
        let ct_size = crypto::ciphertext_size(size);
        let recipient = crypto::parse_recipient(&vs.state.lock().unwrap().recipient)?;
        let vid = vs.vault_id.clone();

        let created = self
            .api
            .call(Method::POST, &format!("/vaults/{vid}/objects"), Some(&json!({ "kind": "data", "size": ct_size })))
            .await?;
        let c = Created::parse(&created)?;
        let spool = self.spool_path(&vid, &entry.id).ok_or_else(|| AppError::Invalid("bad id".into()))?;
        if let Some(dir) = spool.parent() {
            fs::create_dir_all(dir)?;
        }
        {
            let mut st = vs.state.lock().unwrap();
            for id in &c.copies {
                if !st.copy_ids.contains(id) {
                    st.copy_ids.push(id.clone());
                }
            }
            if let Some(f) = st.files.iter_mut().find(|f| f.id == entry.id) {
                f.size = size;
                f.mtime = mtime;
                f.ciphertext_size = ct_size;
                f.status = FileStatus::Uploading;
                f.object_id = Some(c.object_id.clone());
                f.part_size = c.part_size;
                f.parts = 0;
                f.sha256 = None;
                f.copies = c.copies.iter().map(|id| CopyParts { copy_id: id.clone(), ..Default::default() }).collect();
            }
        }
        vs.persist();

        // Producer: read + encrypt + cut into parts, each written to the spool, then announced.
        let (tx, rx) = mpsc::channel::<u32>(64);
        let failed = Arc::new(AtomicBool::new(false));
        let (enc_path, enc_spool, enc_rcpt, enc_signal, enc_failed) =
            (path.clone(), spool.clone(), recipient.clone(), signal.clone(), failed.clone());
        let part_count = c.part_count;
        let part_size = c.part_size;
        let producer = tokio::task::spawn_blocking(move || -> AppResult<crypto::SinkSummary> {
            let file = fs::File::open(&enc_path)?;
            let mut out = fs::File::create(&enc_spool)?;
            let check = |sig: &AtomicU8, failed: &AtomicBool| -> io::Result<()> {
                if sig.load(Ordering::SeqCst) != RUN || failed.load(Ordering::SeqCst) {
                    Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"))
                } else {
                    Ok(())
                }
            };
            let (sig2, failed2) = (enc_signal.clone(), enc_failed.clone());
            let sink = PartSink::new(part_size as usize, ct_size, move |n, bytes| {
                check(&sig2, &failed2)?;
                if n as u64 > part_count {
                    return Err(io::Error::other("ciphertext larger than declared"));
                }
                out.write_all(&bytes)?;
                drop(bytes);
                tx.blocking_send(n).map_err(|_| io::Error::new(io::ErrorKind::Interrupted, "cancelled"))
            });
            let sink = crypto::encrypt_stream(BufReader::with_capacity(1 << 20, file), &enc_rcpt, sink, |_| {
                check(&enc_signal, &enc_failed)
            })?;
            Ok(sink.finish()?)
        });

        let sent = self.send_parts(vs, entry, &c.object_id, part_size, Source::Spool(spool), rx, signal).await;
        if sent.is_err() {
            failed.store(true, Ordering::SeqCst);
        }
        let produced = producer.await.map_err(|e| AppError::Internal(e.to_string()))?;
        if signal.load(Ordering::SeqCst) != RUN {
            return Err(AppError::Cancelled);
        }
        let failures = sent?;
        let summary = produced?;
        if summary.total_bytes > ct_size || summary.total_bytes < crypto::ciphertext_size_min(size) {
            return Err(AppError::Integrity(format!(
                "{}: file changed while uploading (expected at most {ct_size} bytes of ciphertext, got {})",
                entry.rel_path, summary.total_bytes
            )));
        }
        {
            let mut st = vs.state.lock().unwrap();
            if let Some(f) = st.files.iter_mut().find(|f| f.id == entry.id) {
                f.parts = summary.parts;
                f.sha256 = Some(summary.sha256_hex);
                f.ciphertext_size = summary.total_bytes;
            }
        }
        vs.persist();
        Ok(failures)
    }

    /// Sends the announced parts to every copy that does not have them yet, persisting each
    /// acknowledged (copy, part) ETag.
    #[allow(clippy::too_many_arguments)]
    async fn send_parts(
        self: &Arc<Self>,
        vs: &Arc<VaultStaging>,
        entry: &FileEntry,
        oid: &str,
        part_size: u64,
        source: Source,
        parts: mpsc::Receiver<u32>,
        signal: &Arc<AtomicU8>,
    ) -> AppResult<multiput::Failures> {
        let parallel = (MEMORY_BUDGET / part_size.max(1)).clamp(1, MAX_PARALLEL_PARTS) as usize;
        let (copies, done) = {
            let st = vs.state.lock().unwrap();
            let f = st.files.iter().find(|f| f.id == entry.id).ok_or(AppError::Cancelled)?;
            let copies: Vec<String> = f.copies.iter().map(|c| c.copy_id.clone()).collect();
            let done: HashMap<String, HashSet<u32>> =
                f.copies.iter().map(|c| (c.copy_id.clone(), c.etags.keys().copied().collect())).collect();
            (copies, done)
        };
        if copies.is_empty() {
            return Err(AppError::Internal("the server returned no destination for this object".into()));
        }
        let up = Arc::new(MultiUpload {
            http: self.api.http.clone(),
            presign: api_presigner(self.api.clone(), format!("/vaults/{}/objects/{oid}/parts", vs.vault_id)),
            source,
            part_size,
            copies,
            parallel,
            signal: signal.clone(),
            gauge: Arc::new(BufferGauge::default()),
            attempts: PART_ATTEMPTS,
            backoff: Duration::from_millis(500),
        });
        let (this, vs2, eid) = (self.clone(), vs.clone(), entry.id.clone());
        let on_ack: AckFn = Arc::new(move |copy: &str, n: u32, etag: &str, _len: u64| {
            {
                let mut st = vs2.state.lock().unwrap();
                if let Some(f) = st.files.iter_mut().find(|f| f.id == eid) {
                    if let Some(c) = f.copies.iter_mut().find(|c| c.copy_id == copy) {
                        c.etags.insert(n, etag.to_string());
                    }
                }
            }
            vs2.persist_throttled();
            this.emit_throttled(&vs2);
        });
        let res = up.run(parts, done, on_ack).await;
        vs.persist();
        self.emit_now(vs);
        res
    }

    /// Builds, encrypts and uploads the manifest from all completed files.
    pub async fn sync_manifest(&self, vs: &Arc<VaultStaging>) -> AppResult<()> {
        let _guard = vs.manifest_lock.lock().await;
        let (manifest, recipient) = {
            let mut st = vs.state.lock().unwrap();
            if !st.manifest_dirty {
                return Ok(());
            }
            st.manifest_dirty = false;
            let files = st
                .files
                .iter()
                .filter(|f| f.status == FileStatus::Done)
                .filter_map(|f| {
                    Some(ManifestFile {
                        object_id: f.object_id.clone()?,
                        path: f.rel_path.clone(),
                        name: f.rel_path.rsplit('/').next().unwrap_or(&f.rel_path).to_string(),
                        size: f.size,
                        mtime: f.mtime,
                        sha256: f.sha256.clone()?,
                        ciphertext_size: f.ciphertext_size,
                    })
                })
                .collect();
            (Manifest { version: MANIFEST_VERSION, vault_id: vs.vault_id.clone(), files }, st.recipient.clone())
        };
        let res = upload_manifest(&self.api, &vs.vault_id, &manifest, &recipient).await;
        {
            let mut st = vs.state.lock().unwrap();
            match &res {
                Ok(_) => st.manifest_uploaded = true,
                Err(_) => st.manifest_dirty = true,
            }
        }
        vs.persist();
        self.emit_now(vs);
        res.map(|_| ())
    }
}

/// Response of `POST /vaults/{id}/objects`.
struct Created {
    object_id: String,
    part_size: u64,
    part_count: u64,
    copies: Vec<String>,
}

impl Created {
    fn parse(v: &Value) -> AppResult<Created> {
        let object_id = v
            .get("object_id")
            .and_then(Value::as_str)
            .ok_or_else(|| AppError::Internal("object create: no object_id".into()))?
            .to_string();
        let part_size = v.get("part_size").and_then(Value::as_u64).unwrap_or(16 << 20).max(1);
        let part_count = v.get("part_count").and_then(Value::as_u64).unwrap_or(10_000);
        let copies: Vec<String> = v
            .get("copies")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|c| c.get("copy_id").and_then(Value::as_str).map(str::to_string)).collect())
            .unwrap_or_default();
        if copies.is_empty() {
            return Err(AppError::Internal("object create: the server returned no destination copy".into()));
        }
        Ok(Created { object_id, part_size, part_count, copies })
    }
}

/// Copies of a vault (`GET /vaults/{id}`) that receive uploads.
fn open_copy_ids(vault: &Value) -> Vec<String> {
    vault
        .get("copies")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter(|c| c.get("status").and_then(Value::as_str) == Some("open"))
                .filter_map(|c| c.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// `POST .../parts {part_numbers:[n]}` -> `{copies:[{copy_id, urls:[{part_number,url}]}]}`.
fn api_presigner(api: Arc<Api>, parts_path: String) -> PresignFn {
    Arc::new(move |n: u32| {
        let api = api.clone();
        let path = parts_path.clone();
        Box::pin(async move {
            let v = with_retry(5, |_| {
                let api = api.clone();
                let path = path.clone();
                async move { api.call(Method::POST, &path, Some(&json!({ "part_numbers": [n] }))).await }
            })
            .await?;
            Ok(parse_presigned(&v, n))
        })
    })
}

fn parse_presigned(v: &Value, n: u32) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for c in v.get("copies").and_then(Value::as_array).into_iter().flatten() {
        let Some(id) = c.get("copy_id").and_then(Value::as_str) else { continue };
        let url = c
            .get("urls")
            .and_then(Value::as_array)
            .and_then(|a| a.iter().find(|u| u.get("part_number").and_then(Value::as_u64) == Some(n as u64)))
            .and_then(|u| u.get("url"))
            .and_then(Value::as_str);
        if let Some(url) = url {
            out.insert(id.to_string(), url.to_string());
        }
    }
    out
}

/// `{sha256, copies:[{copy_id, parts:[{part_number, etag}]}]}`.
fn complete_body<'a>(sha: &str, copies: impl Iterator<Item = (&'a str, &'a BTreeMap<u32, String>)>) -> Value {
    json!({
        "sha256": sha,
        "copies": copies
            .map(|(id, etags)| json!({
                "copy_id": id,
                "parts": etags.iter().map(|(n, e)| json!({ "part_number": n, "etag": e })).collect::<Vec<_>>(),
            }))
            .collect::<Vec<_>>(),
    })
}

/// Encrypts and uploads a manifest object to every copy (supersedes older manifests
/// server-side). The manifest is small: its ciphertext stays in memory, sent once per copy.
pub async fn upload_manifest(api: &Arc<Api>, vault_id: &str, manifest: &Manifest, recipient: &str) -> AppResult<String> {
    let rcpt = crypto::parse_recipient(recipient)?;
    let plain = serde_json::to_vec(manifest)?;
    let ct = crypto::encrypt_bytes(&plain, &rcpt)?;
    let sha = crypto::sha256_hex(&ct);
    let created = api
        .call(Method::POST, &format!("/vaults/{vault_id}/objects"), Some(&json!({ "kind": "manifest", "size": ct.len() })))
        .await?;
    let c = Created::parse(&created)?;
    let oid = c.object_id.clone();
    let count = (ct.len() as u64).div_ceil(c.part_size).max(1) as u32;
    let up = Arc::new(MultiUpload {
        http: api.http.clone(),
        presign: api_presigner(api.clone(), format!("/vaults/{vault_id}/objects/{oid}/parts")),
        source: Source::Memory(bytes::Bytes::from(ct)),
        part_size: c.part_size,
        copies: c.copies.clone(),
        parallel: 2,
        signal: Arc::new(AtomicU8::new(RUN)),
        gauge: Arc::new(BufferGauge::default()),
        attempts: PART_ATTEMPTS,
        backoff: Duration::from_millis(500),
    });
    let etags: Arc<Mutex<HashMap<String, BTreeMap<u32, String>>>> = Arc::new(Mutex::new(HashMap::new()));
    let e2 = etags.clone();
    let on_ack: AckFn = Arc::new(move |copy: &str, n: u32, etag: &str, _| {
        e2.lock().unwrap().entry(copy.to_string()).or_default().insert(n, etag.to_string());
    });
    let res = up.run(multiput::all_parts(count), HashMap::new(), on_ack).await;
    let ok = match res {
        Ok(f) if f.is_empty() => Ok(()),
        Ok(f) => Err(AppError::Api {
            status: 0,
            code: "destination_failed".into(),
            message: format!("manifest upload failed at {} copies", f.len()),
        }),
        Err(e) => Err(e),
    };
    if let Err(e) = ok {
        let _ = api.call(Method::DELETE, &format!("/vaults/{vault_id}/objects/{oid}"), None).await;
        return Err(e);
    }
    let etags = etags.lock().unwrap().clone();
    let empty = BTreeMap::new();
    let body = complete_body(&sha, c.copies.iter().map(|id| (id.as_str(), etags.get(id).unwrap_or(&empty))));
    api.call(Method::POST, &format!("/vaults/{vault_id}/objects/{oid}/complete"), Some(&body)).await?;
    Ok(oid)
}

/// Downloads and decrypts the latest manifest of a vault.
pub async fn fetch_manifest(api: &Arc<Api>, vault_id: &str, identity: &x25519::Identity) -> AppResult<Manifest> {
    let m = api.call(Method::GET, &format!("/vaults/{vault_id}/manifest"), None).await?;
    let url = m
        .get("url")
        .and_then(Value::as_str)
        .ok_or_else(|| AppError::Internal("manifest: no url".into()))?;
    let resp = api.http.get(url).timeout(Duration::from_secs(300)).send().await?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(AppError::Api { status, code: "storage_error".into(), message: format!("storage returned HTTP {status}") });
    }
    let ct = resp.bytes().await?;
    let id = identity.clone();
    let plain = tokio::task::spawn_blocking(move || crypto::decrypt_bytes(&ct, &id))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))??;
    let manifest: Manifest =
        serde_json::from_slice(&plain).map_err(|e| AppError::Integrity(format!("manifest is not valid: {e}")))?;
    if manifest.version != MANIFEST_VERSION {
        return Err(AppError::Integrity(format!("unsupported manifest version {}", manifest.version)));
    }
    Ok(manifest)
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Removes the regular files directly inside `dir` (saved state); subdirectories are left alone.
pub fn remove_files_in(dir: &Path) {
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            if e.file_type().map(|t| t.is_file()).unwrap_or(false) {
                let _ = fs::remove_file(e.path());
            }
        }
    }
}

pub fn is_safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn mtime_of(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or_else(|| SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0))
}

fn unique_name(name: &str, taken: &mut HashSet<String>) -> String {
    if taken.insert(name.to_string()) {
        return name.to_string();
    }
    for i in 2.. {
        let candidate = format!("{name} ({i})");
        if taken.insert(candidate.clone()) {
            return candidate;
        }
    }
    unreachable!()
}

/// Walks the dropped/picked paths into items and file entries.
fn walk_inputs(paths: Vec<String>, mut taken: HashSet<String>) -> AppResult<Vec<(Item, Vec<FileEntry>)>> {
    let mut out = Vec::new();
    for p in paths {
        let path = PathBuf::from(&p);
        let meta = fs::symlink_metadata(&path).map_err(|e| AppError::Io(format!("{p}: {e}")))?;
        if meta.file_type().is_symlink() {
            continue;
        }
        let base = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "data".into());
        let base = sanitize_component(&base);
        let name = unique_name(&base, &mut taken);
        let item_id = uuid::Uuid::new_v4().to_string();
        let mut files = Vec::new();
        if meta.is_dir() {
            let mut stack = vec![(path.clone(), name.clone())];
            while let Some((dir, rel)) = stack.pop() {
                let rd = fs::read_dir(&dir).map_err(|e| AppError::Io(format!("{}: {e}", dir.display())))?;
                let mut children: Vec<_> = rd.filter_map(Result::ok).collect();
                children.sort_by_key(|e| e.file_name());
                for child in children {
                    let Ok(ft) = child.file_type() else { continue };
                    let cname = sanitize_component(&child.file_name().to_string_lossy());
                    let crel = format!("{rel}/{cname}");
                    if ft.is_symlink() {
                        continue;
                    } else if ft.is_dir() {
                        stack.push((child.path(), crel));
                    } else if ft.is_file() {
                        let Ok(m) = child.metadata() else { continue };
                        files.push(new_entry(&item_id, &child.path(), crel, &m));
                    }
                }
            }
            files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
        } else if meta.is_file() {
            files.push(new_entry(&item_id, &path, name.clone(), &meta));
        } else {
            continue;
        }
        out.push((
            Item { id: item_id, name, source_path: p, is_dir: meta.is_dir(), paused: false },
            files,
        ));
    }
    Ok(out)
}

/// Keeps manifest paths portable and safe to restore anywhere.
fn sanitize_component(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if c == '/' || c == '\\' || c == ':' || c.is_control() { '_' } else { c })
        .collect();
    match cleaned.as_str() {
        "" | "." | ".." => "_".into(),
        _ => cleaned,
    }
}

fn new_entry(item_id: &str, path: &Path, rel: String, meta: &fs::Metadata) -> FileEntry {
    FileEntry {
        id: uuid::Uuid::new_v4().to_string(),
        item_id: item_id.to_string(),
        local_path: path.to_string_lossy().to_string(),
        rel_path: rel,
        size: meta.len(),
        mtime: mtime_of(meta),
        status: FileStatus::Queued,
        object_id: None,
        sha256: None,
        ciphertext_size: crypto::ciphertext_size(meta.len()),
        error: None,
        part_size: 0,
        parts: 0,
        copies: Vec::new(),
    }
}

pub fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(value).map_err(io::Error::other)?;
    fs::write(&tmp, data)?;
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Mock ZeroBunker API + per-copy storage for one vault with three open copies.
    #[derive(Default)]
    struct Mock {
        addr: String,
        part_size: u64,
        /// (object, copy index, part) -> body
        stored: Mutex<HashMap<(String, usize, u32), Vec<u8>>>,
        /// successful PUTs per copy index
        puts: Mutex<HashMap<usize, usize>>,
        /// copy index 1 answers 500 for parts >= 5 while set
        failing: AtomicBool,
        /// completed objects: id -> (kind, size, sha256)
        complete: Mutex<HashMap<String, (String, u64, String)>>,
        created: Mutex<Vec<String>>,
        deleted: Mutex<Vec<String>>,
    }

    const COPIES: [&str; 3] = ["c0", "c1", "c2"];
    const VID: &str = "11111111-2222-3333-4444-555555555555";

    impl Mock {
        async fn start(part_size: u64) -> Arc<Mock> {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let m = Arc::new(Mock { addr: format!("http://{}", l.local_addr().unwrap()), part_size, ..Default::default() });
            let m2 = m.clone();
            tokio::spawn(async move {
                loop {
                    let Ok((sock, _)) = l.accept().await else { return };
                    let m = m2.clone();
                    tokio::spawn(async move { m.serve(sock).await });
                }
            });
            m
        }

        async fn serve(&self, mut s: tokio::net::TcpStream) {
            let mut buf = Vec::new();
            let mut tmp = vec![0u8; 65536];
            let (head_end, len, method, path) = loop {
                let n = s.read(&mut tmp).await.unwrap_or(0);
                if n == 0 {
                    return;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..p]).to_string();
                    let mut first = head.lines().next().unwrap().split_whitespace();
                    let method = first.next().unwrap().to_string();
                    let path = first.next().unwrap().to_string();
                    let len: usize = head
                        .to_lowercase()
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                        .unwrap_or(0);
                    break (p + 4, len, method, path);
                }
            };
            while buf.len() < head_end + len {
                let n = s.read(&mut tmp).await.unwrap_or(0);
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            let body = buf[head_end..head_end + len].to_vec();
            let (status, etag, json) = self.handle(&method, &path, body);
            let payload = json.map(|j| j.to_string()).unwrap_or_default();
            let etag = etag.map(|e| format!("ETag: \"{e}\"\r\n")).unwrap_or_default();
            let resp = format!(
                "HTTP/1.1 {status} X\r\n{etag}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                payload.len()
            );
            let _ = s.write_all(resp.as_bytes()).await;
        }

        fn handle(&self, method: &str, path: &str, body: Vec<u8>) -> (u16, Option<String>, Option<Value>) {
            let bare = path.split('?').next().unwrap();
            let seg: Vec<&str> = bare.trim_start_matches('/').split('/').collect();
            match (method, seg.as_slice()) {
                ("POST", ["v1", "auth", "login"]) => (
                    200,
                    None,
                    Some(json!({"user": {"id": "u"}, "access_token": "a", "refresh_token": "r", "expires_in": 900})),
                ),
                ("GET", ["v1", "vaults", _]) => (
                    200,
                    None,
                    Some(json!({"id": VID, "quota_bytes": 1u64 << 40, "used_bytes": 0,
                        "copies": COPIES.iter().map(|c| json!({"id": c, "status": "open"})).collect::<Vec<_>>()})),
                ),
                ("GET", ["v1", "vaults", _, "objects"]) => {
                    let items: Vec<Value> = self
                        .complete
                        .lock()
                        .unwrap()
                        .iter()
                        .map(|(id, (k, sz, sha))| json!({"id": id, "kind": k, "size": sz, "sha256": sha, "status": "complete"}))
                        .collect();
                    (200, None, Some(json!({"items": items, "next_cursor": null})))
                }
                ("POST", ["v1", "vaults", _, "objects"]) => {
                    let oid = uuid::Uuid::new_v4().to_string();
                    self.created.lock().unwrap().push(oid.clone());
                    (
                        201,
                        None,
                        Some(json!({"object_id": oid, "part_size": self.part_size, "part_count": 10_000,
                            "copies": COPIES.iter().map(|c| json!({"copy_id": c})).collect::<Vec<_>>()})),
                    )
                }
                ("POST", ["v1", "vaults", _, "objects", oid, "parts"]) => {
                    let v: Value = serde_json::from_slice(&body).unwrap();
                    let nums: Vec<u64> = v["part_numbers"].as_array().unwrap().iter().map(|n| n.as_u64().unwrap()).collect();
                    let copies: Vec<Value> = COPIES
                        .iter()
                        .enumerate()
                        .map(|(i, c)| {
                            json!({"copy_id": c, "urls": nums.iter().map(|n| json!({"part_number": n,
                                "url": format!("{}/put/{oid}/{i}/{n}", self.addr), "expires_at": "x"})).collect::<Vec<_>>()})
                        })
                        .collect();
                    (200, None, Some(json!({ "copies": copies })))
                }
                ("PUT", ["put", oid, ci, n]) => {
                    let (ci, n): (usize, u32) = (ci.parse().unwrap(), n.parse().unwrap());
                    if ci == 1 && n >= 5 && self.failing.load(Ordering::SeqCst) {
                        return (500, None, None);
                    }
                    let etag = hex::encode(Sha256::digest(&body));
                    *self.puts.lock().unwrap().entry(ci).or_default() += 1;
                    self.stored.lock().unwrap().insert((oid.to_string(), ci, n), body);
                    (200, Some(etag), None)
                }
                ("POST", ["v1", "vaults", _, "objects", oid, "complete"]) => {
                    let v: Value = serde_json::from_slice(&body).unwrap();
                    let sha = v["sha256"].as_str().unwrap().to_string();
                    let cs = v["copies"].as_array().unwrap();
                    if cs.len() != COPIES.len() {
                        return (422, None, Some(json!({"error": {"code": "upload_incomplete", "message": "copies"}})));
                    }
                    let stored = self.stored.lock().unwrap();
                    let mut size = 0;
                    for c in cs {
                        let ci = COPIES.iter().position(|x| *x == c["copy_id"].as_str().unwrap()).unwrap();
                        let mut whole = Vec::new();
                        for (i, p) in c["parts"].as_array().unwrap().iter().enumerate() {
                            let n = p["part_number"].as_u64().unwrap() as u32;
                            assert_eq!(n as usize, i + 1, "parts in order, none missing");
                            let b = stored.get(&(oid.to_string(), ci, n)).expect("part stored");
                            assert_eq!(p["etag"].as_str().unwrap().trim_matches('"'), hex::encode(Sha256::digest(b)));
                            whole.extend_from_slice(b);
                        }
                        assert_eq!(hex::encode(Sha256::digest(&whole)), sha, "copy {ci} holds the declared ciphertext");
                        size = whole.len() as u64;
                    }
                    let kind = if size < 2000 { "manifest" } else { "data" };
                    self.complete.lock().unwrap().insert(oid.to_string(), (kind.into(), size, sha.clone()));
                    (200, None, Some(json!({"id": oid, "status": "complete", "sha256": sha})))
                }
                ("DELETE", ["v1", "vaults", _, "objects", oid]) => {
                    self.deleted.lock().unwrap().push(oid.to_string());
                    (204, None, None)
                }
                _ => (404, None, Some(json!({"error": {"code": "not_found", "message": path}}))),
            }
        }

        fn copy_object(&self, oid: &str, ci: usize) -> Vec<u8> {
            let stored = self.stored.lock().unwrap();
            let mut out = Vec::new();
            for n in 1.. {
                match stored.get(&(oid.to_string(), ci, n)) {
                    Some(b) => out.extend_from_slice(b),
                    None => break,
                }
            }
            out
        }
    }

    async fn until(secs: u64, mut f: impl FnMut() -> bool) {
        let t = Instant::now();
        while t.elapsed() < Duration::from_secs(secs) {
            if f() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("timeout");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn same_ciphertext_to_every_copy_and_per_copy_resume_after_restart() {
        tauri::async_runtime::set(tokio::runtime::Handle::current());
        let mock = Mock::start(64 * 1024).await;
        mock.failing.store(true, Ordering::SeqCst);
        let api = Arc::new(Api::new(&mock.addr));
        api.login("a@b.c", "x", false).await.unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("big.bin");
        let data: Vec<u8> = (0..1_000_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 11) as u8).collect();
        fs::write(&file, &data).unwrap();
        let id = crypto::generate_identity();
        let rcpt = crypto::recipient_of(&id);
        let state_dir = tmp.path().join("state");

        // First run: copy 1 fails from part 5 on; the others get everything.
        let st = Arc::new(Staging::new(api.clone(), state_dir.clone(), Arc::new(|_, _| {})));
        st.open(VID, &rcpt).await.unwrap();
        st.add_paths(VID, vec![file.to_string_lossy().into()]).await.unwrap();
        until(60, || {
            let s = st.snapshot(VID).unwrap();
            !s.running && s.items.iter().all(|i| i.status == "failed")
        })
        .await;
        let snap = st.snapshot(VID).unwrap();
        assert_eq!(snap.files_done, 0, "a file missing at one copy is never done");
        let d: HashMap<_, _> = snap.destinations.iter().map(|d| (d.copy_id.as_str(), d)).collect();
        assert_eq!((d["c0"].files_done, d["c2"].files_done, d["c1"].files_done), (1, 1, 0));
        assert_eq!(d["c1"].files_failed, 1);
        assert!(d["c1"].last_error.is_some());
        let data_oid = mock.created.lock().unwrap()[0].clone();
        assert!(mock.deleted.lock().unwrap().is_empty(), "the multipart upload is kept for resuming");
        let parts = {
            let s = st.vaults.lock().unwrap()[VID].state.lock().unwrap().files[0].parts;
            s
        };
        assert!(parts > 5);
        let before: Vec<usize> = (0..3).map(|i| *mock.puts.lock().unwrap().get(&i).unwrap_or(&0)).collect();
        assert_eq!((before[0], before[2], before[1]), (parts as usize, parts as usize, 4));

        // "Restart": a new Staging over the same state dir; the storage works again.
        st.forget_all_in_memory_for_test();
        drop(st);
        mock.failing.store(false, Ordering::SeqCst);
        let st = Arc::new(Staging::new(api.clone(), state_dir.clone(), Arc::new(|_, _| {})));
        let snap = st.open(VID, &rcpt).await.unwrap();
        let item = snap.items[0].id.clone();
        st.resume_item(VID, &item).unwrap();
        until(60, || {
            let s = st.snapshot(VID).unwrap();
            !s.running && s.files_done == 1 && s.manifest_uploaded
        })
        .await;
        let after: Vec<usize> = (0..3).map(|i| *mock.puts.lock().unwrap().get(&i).unwrap_or(&0)).collect();
        // Copies 0 and 2 got no data part again: only the (new) manifest's single part.
        assert_eq!(after[0], before[0] + 1, "copy 0 got only the manifest");
        assert_eq!(after[2], before[2] + 1, "copy 2 got only the manifest");
        // Copy 1 got exactly its missing parts of the data object (+ one manifest part).
        assert_eq!(after[1] - before[1], parts as usize - 4 + 1);
        let a = mock.copy_object(&data_oid, 0);
        assert_eq!(a, mock.copy_object(&data_oid, 1));
        assert_eq!(a, mock.copy_object(&data_oid, 2));
        assert_eq!(crypto::decrypt_bytes(&a, &id).unwrap(), data, "the shared ciphertext decrypts to the file");
        assert!(mock.complete.lock().unwrap().contains_key(&data_oid));
        let snap = st.snapshot(VID).unwrap();
        assert!(snap.destinations.iter().all(|d| d.files_done == 1 && d.files_failed == 0));
        // Spool removed once complete.
        assert!(fs::read_dir(state_dir.join("spool").join(VID)).map(|mut r| r.next().is_none()).unwrap_or(true));
    }

    #[test]
    fn remove_files_in_keeps_subdirectories() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.json"), b"{}").unwrap();
        fs::write(dir.path().join("b.json.tmp"), b"{}").unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        fs::write(dir.path().join("sub").join("keep"), b"x").unwrap();
        remove_files_in(dir.path());
        let left: Vec<_> = fs::read_dir(dir.path()).unwrap().flatten().map(|e| e.file_name()).collect();
        assert_eq!(left, vec![std::ffi::OsString::from("sub")]);
        assert!(dir.path().join("sub").join("keep").exists());
        remove_files_in(&dir.path().join("missing")); // no panic
    }

    #[test]
    fn walk_builds_relative_paths_and_skips_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Foto 2019");
        fs::create_dir_all(root.join("ian")).unwrap();
        fs::write(root.join("ian/a.jpg"), b"aaa").unwrap();
        fs::write(root.join("b.jpg"), b"bb").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc", root.join("link")).unwrap();
        let single = dir.path().join("Video nuntă.mov");
        fs::write(&single, b"v").unwrap();
        let mut taken = HashSet::new();
        taken.insert("Foto 2019".to_string());
        let out = walk_inputs(
            vec![root.to_string_lossy().into(), single.to_string_lossy().into()],
            taken,
        )
        .unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].0.name, "Foto 2019 (2)");
        let rels: Vec<_> = out[0].1.iter().map(|f| f.rel_path.clone()).collect();
        assert_eq!(rels, vec!["Foto 2019 (2)/b.jpg", "Foto 2019 (2)/ian/a.jpg"]);
        assert_eq!(out[1].1[0].rel_path, "Video nuntă.mov");
        for (_, files) in &out {
            for f in files {
                assert!(crypto::safe_join(Path::new("/r"), &f.rel_path).is_ok());
            }
        }
    }
}
