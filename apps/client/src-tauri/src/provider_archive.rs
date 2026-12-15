//! Provider archive job (one vault copy): download a sealed vault from staging into the tape bundle layout.
//!
//! * Every object streams from its presigned URL into `objects/<id>.part` while being
//!   hashed; it is renamed to `objects/<id>` only when size and SHA-256 match the server's.
//! * Resume: an object whose file was verified before (same size + mtime, recorded in the
//!   app data dir, not in the bundle) is skipped; a complete-looking file without a record is
//!   re-hashed; a `.part` file is hashed and continued with an HTTP Range request.
//! * Bounded parallelism (`PARALLEL_OBJECTS` downloads), bounded memory (streamed chunks
//!   + a 1 MiB write buffer per download), presigned URLs refreshed when old or rejected.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio::sync::Semaphore;

use crate::api::{Api, PROVIDER};
use crate::bundle::{self, Bundle, BundleObject, Stamp, VaultJson};
use crate::error::{AppError, AppResult};
use crate::jobs::{FileIssue, Job, Jobs, Progress};
use crate::verify;

pub const PARALLEL_OBJECTS: usize = 4;
/// Presigned URLs live 1 h (PRESIGN_TTL); list them again well before that.
const URL_MAX_AGE: Duration = Duration::from_secs(30 * 60);
const ATTEMPTS: u32 = 6;

#[derive(Debug, Clone, Deserialize)]
pub struct ArchiveJob {
    pub id: String,
    pub vault_id: String,
    #[serde(default)]
    pub vault_name: String,
    /// The vault copy this provider holds.
    #[serde(default)]
    pub vault_copy_id: String,
    #[serde(default)]
    pub recipient: String,
    #[serde(default)]
    pub key_mode: String,
    pub status: String,
    pub archive_bytes: Option<u64>,
    #[serde(default)]
    pub object_count: u64,
    pub sealed_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct DownloadObject {
    id: String,
    kind: String,
    size: u64,
    sha256: String,
    url: String,
}

/// What survives an app restart, in `<app data>/archive/<job_id>.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SavedState {
    pub job_id: String,
    pub vault_id: String,
    /// Folder the operator chose; the bundle is `<root>/<vault_id>`.
    pub root: String,
    pub bundle_dir: String,
    pub objects_total: usize,
    /// Objects downloaded and verified, with the stamp of the file at that moment.
    pub verified: BTreeMap<String, Stamp>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ArchiveStatus {
    pub progress: Option<Progress>,
    pub saved: Option<SavedState>,
}

pub struct Archives {
    api: Arc<Api>,
    jobs: Arc<Jobs>,
    state_dir: PathBuf,
}

struct Urls {
    map: HashMap<String, String>,
    fetched: Instant,
}

impl Archives {
    pub fn new(api: Arc<Api>, jobs: Arc<Jobs>, state_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&state_dir);
        Archives { api, jobs, state_dir }
    }

    fn state_path(&self, job_id: &str) -> AppResult<PathBuf> {
        Ok(self.state_dir.join(format!("{}.json", bundle::canonical_uuid(job_id)?)))
    }

    pub fn load_state(&self, job_id: &str) -> Option<SavedState> {
        let p = self.state_path(job_id).ok()?;
        fs::read(p).ok().and_then(|b| serde_json::from_slice(&b).ok())
    }

    fn save_state(&self, st: &SavedState) {
        if let Ok(p) = self.state_path(&st.job_id) {
            let tmp = p.with_extension("json.tmp");
            if serde_json::to_vec_pretty(st).ok().and_then(|d| fs::write(&tmp, d).ok()).is_some() {
                let _ = fs::rename(&tmp, &p);
            }
        }
    }

    pub fn status(&self, job_id: &str) -> ArchiveStatus {
        ArchiveStatus {
            progress: self.jobs.get("archive", job_id).map(|j| j.snapshot()),
            saved: self.load_state(job_id),
        }
    }

    async fn job(&self, job_id: &str) -> AppResult<ArchiveJob> {
        self.api.call_as(Method::GET, &format!("{PROVIDER}/archive-jobs/{job_id}"), None).await
    }

    async fn list_objects(&self, job_id: &str) -> AppResult<Vec<DownloadObject>> {
        self.api.list_all_as(&format!("{PROVIDER}/archive-jobs/{job_id}/objects")).await
    }

    /// Validated object list (ids, kinds, hashes) cross-checked with the job totals.
    async fn expected(&self, job: &ArchiveJob) -> AppResult<(Vec<BundleObject>, Vec<DownloadObject>)> {
        let listed = self.list_objects(&job.id).await?;
        let mut objects: Vec<BundleObject> = listed
            .iter()
            .map(|o| BundleObject { id: o.id.clone(), kind: o.kind.clone(), size: o.size, sha256: o.sha256.clone() })
            .collect();
        bundle::validate_objects(&mut objects)?;
        if job.object_count != 0 && objects.len() as u64 != job.object_count {
            return Err(AppError::Integrity(format!(
                "the server listed {} objects but the job has {}",
                objects.len(),
                job.object_count
            )));
        }
        let sum: u64 = objects.iter().map(|o| o.size).sum();
        if let Some(ab) = job.archive_bytes {
            if sum != ab {
                return Err(AppError::Integrity(format!("listed objects add up to {sum} B, the job has {ab} B")));
            }
        }
        Ok((objects, listed))
    }

    /// Starts (or resumes) the download of a claimed job into `<root>/<vault_id>`.
    pub fn start(self: &Arc<Self>, job_id: String, root: String) -> AppResult<()> {
        let job_id = bundle::canonical_uuid(&job_id)?;
        let root_path = PathBuf::from(&root);
        if !root_path.is_absolute() {
            return Err(AppError::Invalid("the folder must be an absolute path".into()));
        }
        let Some(job) = self.jobs.begin("archive", &job_id, "download") else {
            return Ok(()); // already running
        };
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            job.emit_now();
            let res = this.run(&job, &job_id, &root_path).await;
            Jobs::finish(&job, &res);
        });
        Ok(())
    }

    async fn run(self: &Arc<Self>, job: &Arc<Job>, job_id: &str, root: &Path) -> AppResult<()> {
        let aj = self.job(job_id).await?;
        if aj.status != "claimed" {
            return Err(AppError::Invalid(format!("the job is {}; claim it first", aj.status)));
        }
        let (objects, listed) = self.expected(&aj).await?;
        let b = Bundle::create(root, &aj.vault_id)?;
        b.write_vault_json(&VaultJson {
            format: bundle::BUNDLE_FORMAT.into(),
            version: bundle::BUNDLE_VERSION,
            vault_id: aj.vault_id.clone(),
            vault_copy_id: aj.vault_copy_id.clone(),
            owner_id: String::new(),
            recipient: aj.recipient.clone(),
            key_mode: aj.key_mode.clone(),
            vault_name: aj.vault_name.clone(),
            owner_email: String::new(),
            archive_bytes: objects.iter().map(|o| o.size).sum(),
            sealed_at: aj.sealed_at.clone(),
            archive_job_id: aj.id.clone(),
            objects: objects.clone(),
        })?;

        let ids: HashSet<String> = objects.iter().map(|o| o.id.clone()).collect();
        let mut state = self.load_state(job_id).unwrap_or_default();
        if state.root != root.to_string_lossy() || state.vault_id != aj.vault_id {
            state = SavedState::default();
        }
        state.job_id = job_id.to_string();
        state.vault_id = aj.vault_id.clone();
        state.root = root.to_string_lossy().to_string();
        state.bundle_dir = b.dir.to_string_lossy().to_string();
        state.objects_total = objects.len();
        state.verified.retain(|k, _| ids.contains(k));
        self.save_state(&state);

        job.update(|p| {
            p.folder = b.dir.to_string_lossy().to_string();
            p.files_total = objects.len();
            p.bytes_total = objects.iter().map(|o| o.size).sum();
            p.extra_files = b.extra_files(&ids);
            p.phase = "downloading".into();
        });
        job.emit_now();

        let state = Arc::new(Mutex::new(state));
        let urls = Arc::new(tokio::sync::Mutex::new(Urls {
            map: listed.into_iter().map(|o| (o.id, o.url)).collect(),
            fetched: Instant::now(),
        }));
        let sem = Arc::new(Semaphore::new(PARALLEL_OBJECTS));
        let mut tasks = tokio::task::JoinSet::new();
        for o in objects {
            let permit = sem.clone().acquire_owned().await.map_err(|e| AppError::Internal(e.to_string()))?;
            if job.cancelled() {
                break;
            }
            let (this, j, b, state, urls) = (self.clone(), job.clone(), b.clone(), state.clone(), urls.clone());
            let job_id = job_id.to_string();
            tasks.spawn(async move {
                let _permit = permit;
                j.set_current(&o.id, true);
                let res = this.fetch_one(&j, &job_id, &b, &o, &state, &urls).await;
                j.set_current(&o.id, false);
                (o.id, res)
            });
            // Collect finished tasks as we go so failures show up early.
            while let Some(r) = tasks.try_join_next() {
                self.collect(job, r);
            }
        }
        while let Some(r) = tasks.join_next().await {
            self.collect(job, r);
        }
        if job.cancelled() {
            return Err(AppError::Cancelled);
        }
        let st = state.lock().unwrap().clone();
        self.save_state(&st);
        Ok(())
    }

    fn collect(&self, job: &Job, r: Result<(String, AppResult<bool>), tokio::task::JoinError>) {
        match r {
            Ok((_, Ok(skipped))) => job.update(|p| {
                p.files_done += 1;
                if skipped {
                    p.files_skipped += 1;
                }
            }),
            Ok((_, Err(AppError::Cancelled))) => {}
            Ok((id, Err(e))) => job.update(|p| p.failures.push(FileIssue { id, reason: e.to_string() })),
            Err(e) => job.update(|p| p.error = Some(e.to_string())),
        }
        job.emit_throttled();
    }

    /// Ensures one object is on disk and verified. Returns true if it was already there.
    async fn fetch_one(
        &self,
        job: &Arc<Job>,
        job_id: &str,
        b: &Bundle,
        o: &BundleObject,
        state: &Mutex<SavedState>,
        urls: &tokio::sync::Mutex<Urls>,
    ) -> AppResult<bool> {
        let dest = b.object_path(&o.id)?;
        let part = b.part_path(&o.id)?;

        // 1. Verified in an earlier run and untouched since: skip.
        let recorded = state.lock().unwrap().verified.get(&o.id).copied();
        let current = bundle::stamp_of(&dest)?;
        if recorded.is_some() && recorded == current && current.map(|s| s.size) == Some(o.size) {
            job.add_bytes(o.size);
            return Ok(true);
        }
        // 2. A complete-looking file without a record: hash it.
        if let Some(st) = current {
            if st.size == o.size {
                let (path, size, sha, j) = (dest.clone(), o.size, o.sha256.clone(), job.clone());
                let v = tokio::task::spawn_blocking(move || bundle::verify_file(&path, size, &sha, &j.cancel, |n| j.add_bytes(n)))
                    .await
                    .map_err(|e| AppError::Internal(e.to_string()))??;
                if v == bundle::Verify::Ok {
                    self.record(state, &o.id, &dest)?;
                    return Ok(true);
                }
                job.sub_bytes(o.size);
            }
            fs::remove_file(&dest)?;
        }

        // 3. Download (resuming a .part file), with retries.
        let mut counted = 0u64;
        let mut integrity_retry = false;
        let mut attempt = 0;
        loop {
            if job.cancelled() {
                job.sub_bytes(counted);
                return Err(AppError::Cancelled);
            }
            let url = self.url_for(job_id, &o.id, urls, attempt > 0).await?;
            match download_verified(&self.api.http, &url, &part, &dest, o.size, &o.sha256, job, &mut counted).await {
                Ok(()) => break,
                Err(AppError::Cancelled) => {
                    job.sub_bytes(counted);
                    return Err(AppError::Cancelled);
                }
                Err(e @ AppError::Integrity(_)) if !integrity_retry => {
                    // The .part was removed; start over once from byte 0.
                    log::warn!("archive {}: {e}; downloading again", o.id);
                    integrity_retry = true;
                }
                Err(e) if crate::api::retryable(&e) && attempt + 1 < ATTEMPTS => {
                    attempt += 1;
                    log::warn!("archive {} attempt {attempt}: {e}", o.id);
                    tokio::time::sleep(Duration::from_secs(2u64.pow(attempt.min(5)))).await;
                }
                Err(e) => {
                    job.sub_bytes(counted);
                    job.add_bytes(o.size); // count the file as processed for the bar
                    return Err(e);
                }
            }
        }
        self.record(state, &o.id, &dest)?;
        let st = state.lock().unwrap().clone();
        self.save_state(&st);
        Ok(false)
    }

    fn record(&self, state: &Mutex<SavedState>, id: &str, dest: &Path) -> AppResult<()> {
        let st = bundle::stamp_of(dest)?.ok_or_else(|| AppError::Io("downloaded file disappeared".into()))?;
        state.lock().unwrap().verified.insert(id.to_string(), st);
        Ok(())
    }

    async fn url_for(&self, job_id: &str, oid: &str, urls: &tokio::sync::Mutex<Urls>, force: bool) -> AppResult<String> {
        let mut u = urls.lock().await;
        if force || u.fetched.elapsed() > URL_MAX_AGE || !u.map.contains_key(oid) {
            let listed = self.list_objects(job_id).await?;
            u.map = listed.into_iter().map(|o| (o.id, o.url)).collect();
            u.fetched = Instant::now();
        }
        u.map
            .get(oid)
            .cloned()
            .ok_or_else(|| AppError::Integrity(format!("object {oid} is no longer listed by the server")))
    }

    /// Re-hashes an existing bundle (for example read back from tape) against the server list.
    pub fn start_verify(self: &Arc<Self>, job_id: String, folder: String) -> AppResult<()> {
        let job_id = bundle::canonical_uuid(&job_id)?;
        let Some(job) = self.jobs.begin("archive", &job_id, "verify") else {
            return Err(AppError::Invalid("this job is busy".into()));
        };
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            job.emit_now();
            let res = async {
                let aj = this.job(&job_id).await?;
                if aj.status != "claimed" {
                    return Err(AppError::Invalid(format!("the job is {}; claim it first", aj.status)));
                }
                let (objects, _) = this.expected(&aj).await?;
                let b = Bundle::locate(Path::new(&folder), &aj.vault_id)?;
                if let Ok(vj) = b.read_vault_json() {
                    if vj.objects.len() != objects.len() {
                        job.update(|p| p.error = Some("vault.json lists a different number of objects".into()));
                    }
                }
                let ids: HashSet<String> = objects.iter().map(|o| o.id.clone()).collect();
                job.update(|p| {
                    p.folder = b.dir.to_string_lossy().to_string();
                    p.files_total = objects.len();
                    p.bytes_total = objects.iter().map(|o| o.size).sum();
                    p.extra_files = b.extra_files(&ids);
                    p.phase = "verifying".into();
                });
                job.emit_now();
                verify::verify_all(&job, &b, objects, PARALLEL_OBJECTS).await.map(|_| ())
            }
            .await;
            Jobs::finish(&job, &res);
        });
        Ok(())
    }
}

/// Hashes the first `len` bytes of `path` and returns the hasher state.
fn hash_prefix(path: &Path, len: u64) -> io::Result<Sha256> {
    let f = fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut r = f.take(len);
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h)
}

/// Downloads `url` into `part` (continuing an existing partial file with a Range request),
/// hashing on the fly, then renames it to `dest` if size and SHA-256 match. On a mismatch the
/// partial file is deleted and `Integrity` is returned. `counted` tracks the bytes of this
/// object currently included in the job's progress, so retries do not double count.
#[allow(clippy::too_many_arguments)]
pub async fn download_verified(
    http: &reqwest::Client,
    url: &str,
    part: &Path,
    dest: &Path,
    size: u64,
    sha256: &str,
    job: &Job,
    counted: &mut u64,
) -> AppResult<()> {
    let mut restarted = false;
    'outer: loop {
        // What do we already have?
        let mut offset = 0u64;
        let mut hasher = Sha256::new();
        if let Some(m) = bundle::regular_file(part)? {
            if m.len() > size {
                fs::remove_file(part)?;
            } else if m.len() > 0 {
                let (p, len) = (part.to_path_buf(), m.len());
                hasher = tokio::task::spawn_blocking(move || hash_prefix(&p, len))
                    .await
                    .map_err(|e| AppError::Internal(e.to_string()))??;
                offset = len;
            }
        }
        job.sub_bytes(*counted);
        job.add_bytes(offset);
        *counted = offset;

        if offset < size {
            let mut rb = http.get(url).timeout(Duration::from_secs(60 * 60 * 24));
            if offset > 0 {
                rb = rb.header(reqwest::header::RANGE, format!("bytes={offset}-"));
            }
            let resp = rb.send().await?;
            let status = resp.status().as_u16();
            let append = match status {
                206 if offset > 0 => {
                    let cr = resp.headers().get(reqwest::header::CONTENT_RANGE).and_then(|v| v.to_str().ok()).unwrap_or("");
                    if !cr.starts_with(&format!("bytes {offset}-")) {
                        return Err(AppError::Integrity("storage answered an unexpected byte range".into()));
                    }
                    true
                }
                200 => false,
                416 if !restarted => {
                    restarted = true;
                    let _ = fs::remove_file(part);
                    continue 'outer;
                }
                _ => {
                    return Err(AppError::Api {
                        status,
                        code: "storage_error".into(),
                        message: format!("storage returned HTTP {status}"),
                    })
                }
            };
            if !append {
                // Full body: start the file and the hash from zero.
                hasher = Sha256::new();
                job.sub_bytes(*counted);
                *counted = 0;
                offset = 0;
            }
            let file = if append {
                tokio::fs::OpenOptions::new().append(true).open(part).await?
            } else {
                tokio::fs::File::create(part).await?
            };
            let mut w = BufWriter::with_capacity(1 << 20, file);
            let mut written = offset;
            let mut stream = resp.bytes_stream();
            while let Some(chunk) = stream.next().await {
                if job.cancelled() {
                    w.flush().await?;
                    return Err(AppError::Cancelled);
                }
                let chunk = match chunk {
                    Ok(c) => c,
                    Err(e) => {
                        // Keep what arrived so the retry can resume after it.
                        w.flush().await?;
                        return Err(e.into());
                    }
                };
                if written + chunk.len() as u64 > size {
                    drop(w);
                    let _ = fs::remove_file(part);
                    return Err(AppError::Integrity("the object is larger than its recorded size".into()));
                }
                hasher.update(&chunk);
                w.write_all(&chunk).await?;
                written += chunk.len() as u64;
                *counted += chunk.len() as u64;
                job.add_bytes(chunk.len() as u64);
            }
            w.flush().await?;
            let file = w.into_inner();
            file.sync_all().await?;
            drop(file);
            if written != size {
                // Connection ended early: keep the .part, the caller retries and resumes.
                return Err(AppError::Network(format!("download ended after {written} of {size} bytes")));
            }
        }
        let actual = hex::encode(hasher.finalize());
        if !actual.eq_ignore_ascii_case(sha256) {
            let _ = fs::remove_file(part);
            return Err(AppError::Integrity(format!("SHA-256 {actual}, expected {sha256}")));
        }
        if bundle::regular_file(dest).is_err() {
            return Err(AppError::Integrity(format!("{} is not a regular file", dest.display())));
        }
        fs::rename(part, dest)?;
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jobs::Jobs;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Minimal HTTP/1.1 server: serves `data` with Range support; `cut` truncates the body of
    /// the first `cut.1` responses after `cut.0` bytes (to simulate a dropped connection).
    async fn serve(data: Vec<u8>, cut: (usize, usize), range_support: bool) -> (String, Arc<AtomicUsize>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let h = hits.clone();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                let n = h.fetch_add(1, Ordering::SeqCst);
                let data = data.clone();
                tokio::spawn(async move {
                    let mut req = Vec::new();
                    let mut buf = [0u8; 1024];
                    while !req.windows(4).any(|w| w == b"\r\n\r\n") {
                        let k = s.read(&mut buf).await.unwrap();
                        if k == 0 {
                            return;
                        }
                        req.extend_from_slice(&buf[..k]);
                    }
                    let text = String::from_utf8_lossy(&req).to_lowercase();
                    let start = text
                        .lines()
                        .find_map(|l| l.strip_prefix("range: bytes="))
                        .and_then(|r| r.trim().trim_end_matches('-').parse::<usize>().ok())
                        .filter(|_| range_support);
                    let (status, body, extra) = match start {
                        Some(st) => (
                            "206 Partial Content",
                            data[st..].to_vec(),
                            format!("Content-Range: bytes {}-{}/{}\r\n", st, data.len() - 1, data.len()),
                        ),
                        None => ("200 OK", data.clone(), String::new()),
                    };
                    let head = format!(
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n",
                        body.len()
                    );
                    s.write_all(head.as_bytes()).await.unwrap();
                    let send = if n < cut.1 { &body[..cut.0.min(body.len())] } else { &body[..] };
                    let _ = s.write_all(send).await;
                    let _ = s.shutdown().await;
                });
            }
        });
        (format!("http://{addr}/obj"), hits)
    }

    fn job() -> Arc<Job> {
        Jobs::new(Arc::new(|_, _| {})).begin("archive", "t", "download").unwrap()
    }

    fn data(n: usize) -> Vec<u8> {
        (0..n).map(|i| (i * 7 % 251) as u8).collect()
    }

    #[tokio::test]
    async fn downloads_verifies_and_renames() {
        let d = data(3_000_000);
        let sha = hex::encode(Sha256::digest(&d));
        let (url, _) = serve(d.clone(), (0, 0), true).await;
        let tmp = tempfile::tempdir().unwrap();
        let (part, dest) = (tmp.path().join("o.part"), tmp.path().join("o"));
        let j = job();
        let mut counted = 0;
        download_verified(&reqwest::Client::new(), &url, &part, &dest, d.len() as u64, &sha, &j, &mut counted)
            .await
            .unwrap();
        assert_eq!(fs::read(&dest).unwrap(), d);
        assert!(!part.exists());
        assert_eq!(counted, d.len() as u64);
        assert_eq!(j.snapshot().bytes_done, d.len() as u64);
    }

    #[tokio::test]
    async fn resumes_a_partial_file_with_range() {
        let d = data(2_500_000);
        let sha = hex::encode(Sha256::digest(&d));
        // First response drops after 1 MB.
        let (url, hits) = serve(d.clone(), (1_000_000, 1), true).await;
        let tmp = tempfile::tempdir().unwrap();
        let (part, dest) = (tmp.path().join("o.part"), tmp.path().join("o"));
        let j = job();
        let http = reqwest::Client::new();
        let mut counted = 0;
        let first = download_verified(&http, &url, &part, &dest, d.len() as u64, &sha, &j, &mut counted).await;
        assert!(matches!(first, Err(AppError::Network(_))), "{first:?}");
        assert_eq!(fs::metadata(&part).unwrap().len(), 1_000_000);
        download_verified(&http, &url, &part, &dest, d.len() as u64, &sha, &j, &mut counted).await.unwrap();
        assert_eq!(fs::read(&dest).unwrap(), d);
        assert_eq!(hits.load(Ordering::SeqCst), 2);
        // Progress does not double count the resumed prefix.
        assert_eq!(j.snapshot().bytes_done, d.len() as u64);
    }

    #[tokio::test]
    async fn server_without_range_restarts_from_zero() {
        let d = data(1_200_000);
        let sha = hex::encode(Sha256::digest(&d));
        let (url, _) = serve(d.clone(), (0, 0), false).await;
        let tmp = tempfile::tempdir().unwrap();
        let (part, dest) = (tmp.path().join("o.part"), tmp.path().join("o"));
        fs::write(&part, &d[..500_000]).unwrap();
        let j = job();
        let mut counted = 0;
        download_verified(&reqwest::Client::new(), &url, &part, &dest, d.len() as u64, &sha, &j, &mut counted)
            .await
            .unwrap();
        assert_eq!(fs::read(&dest).unwrap(), d);
        assert_eq!(j.snapshot().bytes_done, d.len() as u64);
    }

    #[tokio::test]
    async fn corrupt_data_is_rejected_and_not_kept() {
        let d = data(800_000);
        let wrong = hex::encode(Sha256::digest(b"something else"));
        let (url, _) = serve(d.clone(), (0, 0), true).await;
        let tmp = tempfile::tempdir().unwrap();
        let (part, dest) = (tmp.path().join("o.part"), tmp.path().join("o"));
        let j = job();
        let mut counted = 0;
        let r = download_verified(&reqwest::Client::new(), &url, &part, &dest, d.len() as u64, &wrong, &j, &mut counted).await;
        assert!(matches!(r, Err(AppError::Integrity(_))), "{r:?}");
        assert!(!part.exists() && !dest.exists());

        // A corrupted .part prefix is caught by the final hash too.
        let good = hex::encode(Sha256::digest(&d));
        let mut bad_prefix = d[..300_000].to_vec();
        bad_prefix[10] ^= 0xff;
        fs::write(&part, &bad_prefix).unwrap();
        let r = download_verified(&reqwest::Client::new(), &url, &part, &dest, d.len() as u64, &good, &j, &mut counted).await;
        assert!(matches!(r, Err(AppError::Integrity(_))), "{r:?}");
        assert!(!part.exists() && !dest.exists());

        // Larger than recorded: refused.
        let r = download_verified(&reqwest::Client::new(), &url, &part, &dest, 100, &good, &j, &mut counted).await;
        assert!(matches!(r, Err(AppError::Integrity(_))), "{r:?}");
        assert!(!dest.exists());
    }
}
