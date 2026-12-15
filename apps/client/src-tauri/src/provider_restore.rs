//! Provider restore job (one vault copy): verify the bundle read back from tape, then upload it to the restore prefix.
//!
//! 1. `start_verify`: every data object the server still needs is hashed from
//!    `<bundle>/objects/<id>` and compared with the archived size + SHA-256. Nothing is
//!    uploaded unless every file verifies. The size/mtime stamp of each verified file is kept
//!    in memory.
//! 2. `start_upload`: requires a successful verification of this job in this session and
//!    unchanged stamps; each object is (re)started as a multipart upload, every part streams
//!    from its file region straight into the presigned PUT (no part is buffered in memory),
//!    with bounded parallelism, then `complete` sends the ETags and the SHA-256, which the
//!    server checks (and re-hashes for objects ≤ 5 GiB).

use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::TryStreamExt;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::Semaphore;
use tokio_util::io::ReaderStream;

use crate::api::{with_retry, Api, PROVIDER};
use crate::bundle::{self, Bundle, BundleObject, Stamp};
use crate::error::{AppError, AppResult};
use crate::jobs::{FileIssue, Job, Jobs};
use crate::verify;

pub const PARALLEL_VERIFY: usize = 4;
pub const PARALLEL_OBJECTS: usize = 3;
/// Parts in flight across all objects (each streams from disk; nothing is buffered).
pub const PARALLEL_PARTS: usize = 6;

#[derive(Debug, Clone, Deserialize)]
struct RestoreJobDetail {
    id: String,
    vault_id: String,
    status: String,
    #[serde(default)]
    objects: Vec<RestoreObject>,
}

#[derive(Debug, Clone, Deserialize)]
struct RestoreObject {
    id: String,
    kind: String,
    size: u64,
    sha256: String,
    status: String,
}

#[derive(Debug, Clone, Deserialize)]
struct UploadInit {
    part_size: u64,
    part_count: u64,
}

struct Verified {
    bundle: Bundle,
    stamps: HashMap<String, Stamp>,
}

pub struct Restores {
    api: Arc<Api>,
    jobs: Arc<Jobs>,
    verified: Mutex<HashMap<String, Arc<Verified>>>,
}

impl Restores {
    pub fn new(api: Arc<Api>, jobs: Arc<Jobs>) -> Self {
        Restores { api, jobs, verified: Mutex::new(HashMap::new()) }
    }

    async fn detail(&self, job_id: &str) -> AppResult<RestoreJobDetail> {
        let d: RestoreJobDetail = self.api.call_as(Method::GET, &format!("{PROVIDER}/restore-jobs/{job_id}"), None).await?;
        if d.id != job_id {
            return Err(AppError::Integrity("the server returned another restore job".into()));
        }
        if d.status != "in_progress" {
            return Err(AppError::Invalid(format!("the restore is {}; claim it first", d.status)));
        }
        Ok(d)
    }

    fn expected(d: &RestoreJobDetail) -> AppResult<Vec<BundleObject>> {
        let mut objects: Vec<BundleObject> = d
            .objects
            .iter()
            .map(|o| BundleObject { id: o.id.clone(), kind: o.kind.clone(), size: o.size, sha256: o.sha256.clone() })
            .collect();
        bundle::validate_objects(&mut objects)?;
        Ok(objects)
    }

    /// Path of the bundle verified for this job in this session, if any.
    pub fn verified_folder(&self, job_id: &str) -> Option<String> {
        self.verified.lock().unwrap().get(job_id).map(|v| v.bundle.dir.to_string_lossy().to_string())
    }

    pub fn start_verify(self: &Arc<Self>, job_id: String, folder: String) -> AppResult<()> {
        let job_id = bundle::canonical_uuid(&job_id)?;
        let folder = PathBuf::from(folder);
        if !folder.is_absolute() {
            return Err(AppError::Invalid("the folder must be an absolute path".into()));
        }
        let Some(job) = self.jobs.begin("restore", &job_id, "verify") else {
            return Err(AppError::Invalid("this restore is busy".into()));
        };
        self.verified.lock().unwrap().remove(&job_id);
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            job.emit_now();
            let res = this.run_verify(&job, &job_id, &folder).await;
            Jobs::finish(&job, &res);
        });
        Ok(())
    }

    async fn run_verify(&self, job: &Arc<Job>, job_id: &str, folder: &Path) -> AppResult<()> {
        let d = self.detail(job_id).await?;
        let objects = Self::expected(&d)?;
        let b = Bundle::locate(folder, &d.vault_id)?;

        // vault.json (if present) must agree with what the server archived.
        if let Ok(vj) = b.read_vault_json() {
            let listed: HashMap<&str, &BundleObject> = vj.objects.iter().map(|o| (o.id.as_str(), o)).collect();
            for o in &objects {
                match listed.get(o.id.as_str()) {
                    Some(l) if l.size == o.size && l.sha256.eq_ignore_ascii_case(&o.sha256) => {}
                    Some(_) => job.update(|p| {
                        p.failures.push(FileIssue { id: o.id.clone(), reason: "vault.json records another size or SHA-256".into() })
                    }),
                    None => job.update(|p| p.failures.push(FileIssue { id: o.id.clone(), reason: "not listed in vault.json".into() })),
                }
            }
        }

        let done: Vec<&RestoreObject> = d.objects.iter().filter(|o| o.status == "complete").collect();
        let todo: Vec<BundleObject> = objects
            .into_iter()
            .filter(|o| !done.iter().any(|x| x.id == o.id))
            .collect();
        let ids: std::collections::HashSet<String> = d.objects.iter().map(|o| o.id.clone()).collect();
        job.update(|p| {
            p.folder = b.dir.to_string_lossy().to_string();
            p.files_total = d.objects.len();
            p.files_done = done.len();
            p.files_skipped = done.len();
            p.bytes_total = todo.iter().map(|o| o.size).sum();
            // The bundle also holds the manifest object (served from hot storage, not uploaded).
            let mut extra = b.extra_files(&ids);
            if let Ok(vj) = b.read_vault_json() {
                let manifests: std::collections::HashSet<&str> =
                    vj.objects.iter().filter(|o| o.kind == "manifest").map(|o| o.id.as_str()).collect();
                extra.retain(|n| !manifests.contains(n.as_str()));
            }
            p.extra_files = extra;
            p.phase = "verifying".into();
        });
        job.emit_now();

        let stamps = verify::verify_all(job, &b, todo, PARALLEL_VERIFY).await?;
        if job.snapshot().failures.is_empty() {
            self.verified.lock().unwrap().insert(job_id.to_string(), Arc::new(Verified { bundle: b, stamps }));
        }
        Ok(())
    }

    pub fn start_upload(self: &Arc<Self>, job_id: String) -> AppResult<()> {
        let job_id = bundle::canonical_uuid(&job_id)?;
        let Some(verified) = self.verified.lock().unwrap().get(&job_id).cloned() else {
            return Err(AppError::Invalid("verify the folder before uploading".into()));
        };
        let Some(job) = self.jobs.begin("restore", &job_id, "upload") else {
            return Err(AppError::Invalid("this restore is busy".into()));
        };
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            job.emit_now();
            let res = this.run_upload(&job, &job_id, verified).await;
            Jobs::finish(&job, &res);
        });
        Ok(())
    }

    async fn run_upload(self: &Arc<Self>, job: &Arc<Job>, job_id: &str, v: Arc<Verified>) -> AppResult<()> {
        let d = self.detail(job_id).await?;
        let objects = Self::expected(&d)?;
        let done = d.objects.iter().filter(|o| o.status == "complete").count();
        let todo: Vec<BundleObject> = objects
            .into_iter()
            .filter(|o| d.objects.iter().any(|x| x.id == o.id && x.status != "complete"))
            .collect();
        job.update(|p| {
            p.folder = v.bundle.dir.to_string_lossy().to_string();
            p.files_total = d.objects.len();
            p.files_done = done;
            p.files_skipped = done;
            p.bytes_total = todo.iter().map(|o| o.size).sum();
            p.phase = "uploading".into();
        });
        // Every file must be exactly as verified.
        for o in &todo {
            let path = v.bundle.object_path(&o.id)?;
            let now = bundle::stamp_of(&path)?;
            if now.is_none() || v.stamps.get(&o.id) != now.as_ref() {
                job.update(|p| p.failures.push(FileIssue { id: o.id.clone(), reason: "changed since verification; verify again".into() }));
            }
        }
        if !job.snapshot().failures.is_empty() {
            self.verified.lock().unwrap().remove(job_id);
            return Ok(());
        }
        job.emit_now();

        let parts = Arc::new(Semaphore::new(PARALLEL_PARTS));
        let objs = Arc::new(Semaphore::new(PARALLEL_OBJECTS));
        let mut tasks = tokio::task::JoinSet::new();
        for o in todo {
            let permit = objs.clone().acquire_owned().await.map_err(|e| AppError::Internal(e.to_string()))?;
            if job.cancelled() {
                break;
            }
            let (this, job, v, parts) = (self.clone(), job.clone(), v.clone(), parts.clone());
            let job_id = job_id.to_string();
            tasks.spawn(async move {
                let _permit = permit;
                job.set_current(&o.id, true);
                let res = this.upload_object(&job, &job_id, &v, &o, parts).await;
                job.set_current(&o.id, false);
                (o.id, res)
            });
        }
        while let Some(r) = tasks.join_next().await {
            match r {
                Ok((_, Ok(server_verified))) => job.update(|p| {
                    p.files_done += 1;
                    if server_verified {
                        p.server_verified += 1;
                    }
                }),
                Ok((_, Err(AppError::Cancelled))) => {}
                Ok((id, Err(e))) => job.update(|p| p.failures.push(FileIssue { id, reason: e.to_string() })),
                Err(e) => job.update(|p| p.error = Some(e.to_string())),
            }
            job.emit_throttled();
        }
        if job.cancelled() {
            return Err(AppError::Cancelled);
        }
        Ok(())
    }

    /// Uploads one object; returns `server_verified` from the completion response.
    async fn upload_object(
        &self,
        job: &Arc<Job>,
        job_id: &str,
        v: &Verified,
        o: &BundleObject,
        parts: Arc<Semaphore>,
    ) -> AppResult<bool> {
        let path = v.bundle.object_path(&o.id)?;
        let base = format!("{PROVIDER}/restore-jobs/{job_id}/objects/{}", o.id);
        let init: UploadInit = self.api.call_as(Method::POST, &format!("{base}/upload"), None).await?;
        check_layout(o.size, init.part_size, init.part_count)?;

        let mut tasks = tokio::task::JoinSet::new();
        let sent = Arc::new(AtomicU64::new(0));
        for n in 1..=init.part_count {
            let permit = parts.clone().acquire_owned().await.map_err(|e| AppError::Internal(e.to_string()))?;
            if job.cancelled() {
                break;
            }
            let offset = (n - 1) * init.part_size;
            let len = init.part_size.min(o.size - offset.min(o.size));
            let (api, job, path, sent) = (self.api.clone(), job.clone(), path.clone(), sent.clone());
            let parts_path = format!("{base}/parts");
            tasks.spawn(async move {
                let _permit = permit;
                let etag = with_retry(5, |_| {
                    let (api, job, path, parts_path, sent) = (api.clone(), job.clone(), path.clone(), parts_path.clone(), sent.clone());
                    async move {
                        if job.cancelled() {
                            return Err(AppError::Cancelled);
                        }
                        let url = presign_part(&api, &parts_path, n).await?;
                        put_part(&api.http, &url, &path, offset, len, &job, &sent).await
                    }
                })
                .await?;
                Ok::<_, AppError>((n, etag))
            });
        }
        let mut etags = Vec::new();
        let mut first_err = None;
        while let Some(r) = tasks.join_next().await {
            match r.map_err(|e| AppError::Internal(e.to_string()))? {
                Ok(pe) => etags.push(pe),
                Err(e) => {
                    first_err.get_or_insert(e);
                }
            }
        }
        if job.cancelled() {
            job.sub_bytes(sent.load(Ordering::SeqCst));
            return Err(AppError::Cancelled);
        }
        if let Some(e) = first_err {
            job.sub_bytes(sent.load(Ordering::SeqCst));
            job.add_bytes(o.size);
            return Err(e);
        }
        etags.sort_by_key(|(n, _)| *n);
        if etags.len() as u64 != init.part_count {
            return Err(AppError::Internal("missing parts".into()));
        }
        // Last guard: the file must still be the one that was verified.
        if bundle::stamp_of(&path)?.as_ref() != v.stamps.get(&o.id) {
            return Err(AppError::Integrity("the file changed during the upload; verify again".into()));
        }
        let body = json!({
            "parts": etags.iter().map(|(n, e)| json!({ "part_number": n, "etag": e })).collect::<Vec<_>>(),
            "sha256": o.sha256,
        });
        let res = self.api.call(Method::POST, &format!("{base}/complete"), Some(&body)).await?;
        if res.get("status").and_then(Value::as_str) != Some("complete") {
            return Err(AppError::Internal("the server did not mark the object complete".into()));
        }
        Ok(res.get("server_verified").and_then(Value::as_bool).unwrap_or(false))
    }
}

/// The part layout from the server must cover the file exactly.
pub fn check_layout(size: u64, part_size: u64, part_count: u64) -> AppResult<()> {
    let expected = if part_size == 0 { 0 } else { size.div_ceil(part_size).max(1) };
    if part_size == 0 || part_count != expected || part_count > 10_000 {
        return Err(AppError::Integrity(format!(
            "unexpected part layout from the server ({part_count} × {part_size} B for {size} B)"
        )));
    }
    Ok(())
}

async fn presign_part(api: &Api, parts_path: &str, n: u64) -> AppResult<String> {
    let v = api.call(Method::POST, parts_path, Some(&json!({ "part_numbers": [n] }))).await?;
    v.get("urls")
        .and_then(Value::as_array)
        .and_then(|a| a.iter().find(|u| u.get("part_number").and_then(Value::as_u64) == Some(n)))
        .and_then(|u| u.get("url"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| AppError::Internal("no presigned URL for part".into()))
}

/// Streams `len` bytes of `path` from `offset` into a presigned PUT and returns the ETag.
/// Progress is added as bytes leave and rolled back if the request fails.
pub async fn put_part(
    http: &reqwest::Client,
    url: &str,
    path: &Path,
    offset: u64,
    len: u64,
    job: &Arc<Job>,
    sent_total: &AtomicU64,
) -> AppResult<String> {
    let mut f = tokio::fs::File::open(path).await?;
    f.seek(SeekFrom::Start(offset)).await?;
    let sent = Arc::new(AtomicU64::new(0));
    let (j, s) = (job.clone(), sent.clone());
    let stream = ReaderStream::with_capacity(f.take(len), 256 << 10).inspect_ok(move |c| {
        s.fetch_add(c.len() as u64, Ordering::SeqCst);
        j.add_bytes(c.len() as u64);
    });
    let res = http
        .put(url)
        .header(reqwest::header::CONTENT_LENGTH, len)
        .body(reqwest::Body::wrap_stream(stream))
        .timeout(Duration::from_secs(60 * 60 * 6))
        .send()
        .await;
    let rollback = || job.sub_bytes(sent.load(Ordering::SeqCst));
    let resp = match res {
        Ok(r) => r,
        Err(e) => {
            rollback();
            return Err(e.into());
        }
    };
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        rollback();
        return Err(AppError::Api { status, code: "storage_error".into(), message: format!("storage returned HTTP {status}") });
    }
    if sent.load(Ordering::SeqCst) != len {
        rollback();
        return Err(AppError::Integrity("the file is shorter than expected".into()));
    }
    sent_total.fetch_add(len, Ordering::SeqCst);
    resp.headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| AppError::Internal("storage response without ETag".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jobs::Jobs;
    use sha2::{Digest, Sha256};
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;

    #[test]
    fn part_layout_must_cover_the_file() {
        let mib16 = 16 << 20;
        check_layout(1, mib16, 1).unwrap();
        check_layout(0, mib16, 1).unwrap();
        check_layout(mib16, mib16, 1).unwrap();
        check_layout(mib16 + 1, mib16, 2).unwrap();
        assert!(check_layout(mib16 + 1, mib16, 1).is_err());
        assert!(check_layout(mib16, mib16, 2).is_err());
        assert!(check_layout(5, 0, 1).is_err());
        assert!(check_layout(u64::MAX, mib16, 10_001).is_err());
    }

    /// Accepts one PUT and returns the SHA-256 of the received body as the ETag.
    async fn put_server() -> String {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut buf = Vec::new();
            let mut tmp = [0u8; 65536];
            let (head_end, len) = loop {
                let n = s.read(&mut tmp).await.unwrap();
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..p]).to_lowercase();
                    let len: usize = head
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .map(|v| v.trim().parse().unwrap())
                        .expect("content-length sent");
                    break (p + 4, len);
                }
            };
            while buf.len() < head_end + len {
                let n = s.read(&mut tmp).await.unwrap();
                if n == 0 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            let body = &buf[head_end..head_end + len];
            let etag = hex::encode(Sha256::digest(body));
            let resp = format!("HTTP/1.1 200 OK\r\nETag: \"{etag}\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            s.write_all(resp.as_bytes()).await.unwrap();
        });
        format!("http://{addr}/part")
    }

    #[tokio::test]
    async fn part_streams_exactly_its_file_region() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("obj");
        let data: Vec<u8> = (0..3_000_000u32).map(|i| (i % 253) as u8).collect();
        std::fs::write(&p, &data).unwrap();
        let job = Jobs::new(Arc::new(|_, _| {})).begin("restore", "t", "upload").unwrap();
        let total = AtomicU64::new(0);
        let (off, len) = (1_000_000u64, 1_500_000u64);
        let url = put_server().await;
        let etag = put_part(&reqwest::Client::new(), &url, &p, off, len, &job, &total).await.unwrap();
        let want = hex::encode(Sha256::digest(&data[off as usize..(off + len) as usize]));
        assert_eq!(etag, format!("\"{want}\""));
        assert_eq!(total.load(Ordering::SeqCst), len);
        assert_eq!(job.snapshot().bytes_done, len);
    }
}
