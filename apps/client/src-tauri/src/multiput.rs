//! One ciphertext, N destinations: uploads the parts of one encrypted object to every vault
//! copy's presigned URL (V2-PROVIDERS "Objects: one ciphertext, N destinations").
//!
//! * The ciphertext exists once: in a local spool file (data files; it is ciphertext, the same
//!   bytes the providers receive) or in memory (the small manifest). Each part is read ONCE into
//!   one buffer and the identical bytes are PUT to every copy that still needs that part
//!   (`Bytes` clones share the buffer). Memory is therefore bounded by
//!   `parallel × part_size` whatever the number of copies; `BufferGauge` measures it.
//! * Parts are processed as they become available (a channel of part numbers), so the upload
//!   can run while the encryptor is still writing the spool.
//! * Every (copy, part) is retried on its own with backoff; a copy whose part fails for good
//!   is reported in the outcome (and skipped for the remaining parts) while the other copies
//!   carry on. Nothing here declares an object complete: the caller completes it only when
//!   every copy has every part.
//! * `done` lists the (copy, part) pairs already acknowledged (persisted ETags), so a resumed
//!   upload re-sends only what is missing, copy by copy.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use futures_util::future::BoxFuture;
use tokio::sync::{mpsc, Semaphore};

use crate::api::retryable;
use crate::error::{AppError, AppResult};

/// Upload signal values shared with the staging queue.
pub const RUN: u8 = 0;

/// Part number -> presigned PUT URL for each copy (`copy_id -> url`).
pub type PresignFn = Arc<dyn Fn(u32) -> BoxFuture<'static, AppResult<HashMap<String, String>>> + Send + Sync>;
/// Called once per acknowledged (copy, part): `(copy_id, part_number, etag, part_len)`.
pub type AckFn = Arc<dyn Fn(&str, u32, &str, u64) + Send + Sync>;

/// Bytes currently held in part buffers, and the peak.
#[derive(Default)]
pub struct BufferGauge {
    cur: AtomicU64,
    peak: AtomicU64,
}

impl BufferGauge {
    fn add(&self, n: u64) {
        let now = self.cur.fetch_add(n, Ordering::SeqCst) + n;
        self.peak.fetch_max(now, Ordering::SeqCst);
    }
    fn sub(&self, n: u64) {
        self.cur.fetch_sub(n, Ordering::SeqCst);
    }
    #[allow(dead_code)] // read by the tests
    pub fn peak(&self) -> u64 {
        self.peak.load(Ordering::SeqCst)
    }
}

#[derive(Clone)]
pub enum Source {
    /// A spool file holding the ciphertext (part `n` at `(n-1) * part_size`).
    Spool(PathBuf),
    /// The whole ciphertext in memory (small objects: the manifest).
    Memory(Bytes),
}

pub struct MultiUpload {
    pub http: reqwest::Client,
    pub presign: PresignFn,
    pub source: Source,
    pub part_size: u64,
    pub copies: Vec<String>,
    pub parallel: usize,
    pub signal: Arc<AtomicU8>,
    pub gauge: Arc<BufferGauge>,
    pub attempts: u32,
    pub backoff: Duration,
}

/// Copies that failed for good, with the reason. Empty = every copy received every part sent.
pub type Failures = HashMap<String, String>;

impl MultiUpload {
    fn check_signal(&self) -> AppResult<()> {
        if self.signal.load(Ordering::SeqCst) != RUN {
            Err(AppError::Cancelled)
        } else {
            Ok(())
        }
    }

    async fn read_part(&self, n: u32) -> AppResult<Bytes> {
        let off = (n as u64 - 1) * self.part_size;
        match &self.source {
            Source::Memory(b) => {
                let start = (off as usize).min(b.len());
                let end = (start + self.part_size as usize).min(b.len());
                Ok(b.slice(start..end))
            }
            Source::Spool(path) => {
                let path = path.clone();
                let len = self.part_size as usize;
                tokio::task::spawn_blocking(move || -> AppResult<Bytes> {
                    let mut f = std::fs::File::open(&path)?;
                    f.seek(SeekFrom::Start(off))?;
                    let mut buf = Vec::with_capacity(len);
                    f.take(len as u64).read_to_end(&mut buf)?;
                    Ok(Bytes::from(buf))
                })
                .await
                .map_err(|e| AppError::Internal(e.to_string()))?
            }
        }
    }

    /// Uploads every part number received on `parts` to every copy that does not have it yet.
    /// Returns the copies that failed for good; `Err` only for errors that stop every copy
    /// (cancel, sign-out, the API unreachable when presigning).
    pub async fn run(
        self: &Arc<Self>,
        mut parts: mpsc::Receiver<u32>,
        done: HashMap<String, HashSet<u32>>,
        on_ack: AckFn,
    ) -> AppResult<Failures> {
        let done = Arc::new(done);
        let failures: Arc<Mutex<Failures>> = Arc::new(Mutex::new(HashMap::new()));
        let sem = Arc::new(Semaphore::new(self.parallel.max(1)));
        let mut tasks = tokio::task::JoinSet::new();
        let mut global: Option<AppError> = None;

        while let Some(n) = parts.recv().await {
            if let Err(e) = self.check_signal() {
                global = Some(e);
                break;
            }
            let need: Vec<String> = {
                let failed = failures.lock().unwrap();
                self.copies
                    .iter()
                    .filter(|c| !failed.contains_key(*c) && !done.get(*c).is_some_and(|s| s.contains(&n)))
                    .cloned()
                    .collect()
            };
            if need.is_empty() {
                continue; // nothing to send: the part is not even read
            }
            let permit = sem.clone().acquire_owned().await.map_err(|e| AppError::Internal(e.to_string()))?;
            let body = match self.read_part(n).await {
                Ok(b) => b,
                Err(e) => {
                    global = Some(e);
                    break;
                }
            };
            let len = body.len() as u64;
            self.gauge.add(len);
            let this = self.clone();
            let failures = failures.clone();
            let on_ack = on_ack.clone();
            tasks.spawn(async move {
                let r = this.send_part(n, body, need, &failures, &on_ack).await;
                this.gauge.sub(len);
                drop(permit);
                r
            });
            // Surface global errors early.
            while let Some(res) = tasks.try_join_next() {
                if let Some(e) = flatten(res) {
                    global.get_or_insert(e);
                }
            }
            if global.is_some() {
                break;
            }
        }
        drop(parts);
        while let Some(res) = tasks.join_next().await {
            if let Some(e) = flatten(res) {
                global.get_or_insert(e);
            }
        }
        if let Some(e) = global {
            return Err(e);
        }
        let f = failures.lock().unwrap().clone();
        Ok(f)
    }

    /// Sends one part (one buffer) to each copy in `need`, retrying each copy on its own.
    async fn send_part(
        &self,
        n: u32,
        body: Bytes,
        mut need: Vec<String>,
        failures: &Mutex<Failures>,
        on_ack: &AckFn,
    ) -> AppResult<()> {
        let mut delay = self.backoff;
        for attempt in 0..self.attempts.max(1) {
            self.check_signal()?;
            // Fresh URLs each round (they expire); a failure here concerns every copy.
            let urls = (self.presign)(n).await?;
            let futs = need.iter().map(|c| {
                let url = urls.get(c).cloned();
                let body = body.clone();
                let http = self.http.clone();
                let c = c.clone();
                async move {
                    let r = match url {
                        Some(u) => put_bytes(&http, &u, body).await,
                        None => Err(AppError::Internal(format!("no presigned URL for part {n} of copy {c}"))),
                    };
                    (c, r)
                }
            });
            let results = futures_util::future::join_all(futs).await;
            let mut again = Vec::new();
            for (c, r) in results {
                match r {
                    Ok(etag) => on_ack(&c, n, &etag, body.len() as u64),
                    Err(e) if retryable(&e) && attempt + 1 < self.attempts => again.push(c),
                    Err(e) => {
                        failures.lock().unwrap().entry(c).or_insert_with(|| e.to_string());
                    }
                }
            }
            if again.is_empty() {
                return Ok(());
            }
            need = again;
            tokio::time::sleep(delay).await;
            delay = (delay * 2).min(Duration::from_secs(20));
        }
        Ok(())
    }
}

fn flatten(res: Result<AppResult<()>, tokio::task::JoinError>) -> Option<AppError> {
    match res {
        Ok(Ok(())) => None,
        Ok(Err(e)) => Some(e),
        Err(e) => Some(AppError::Internal(e.to_string())),
    }
}

/// PUTs one part to a presigned URL and returns the ETag.
pub async fn put_bytes(http: &reqwest::Client, url: &str, body: Bytes) -> AppResult<String> {
    let len = body.len();
    let resp = http
        .put(url)
        .header(reqwest::header::CONTENT_LENGTH, len)
        .body(body)
        .timeout(Duration::from_secs(60 * 30))
        .send()
        .await?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(AppError::Api { status, code: "storage_error".into(), message: format!("storage returned HTTP {status}") });
    }
    resp.headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| AppError::Internal("storage response without ETag".into()))
}

/// Sends `1..=count` on a fresh channel (resume: every part is known).
pub fn all_parts(count: u32) -> mpsc::Receiver<u32> {
    let (tx, rx) = mpsc::channel(count.max(1) as usize);
    for n in 1..=count {
        let _ = tx.try_send(n);
    }
    rx
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::collections::BTreeMap;
    use std::sync::atomic::AtomicBool;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// A tiny S3-like PUT target: `PUT /d<k>/<part>` stores the body. Destination `fail_dest`
    /// answers 500 for parts >= `fail_from` while `failing` is set.
    pub struct MockStore {
        pub addr: String,
        pub bodies: Mutex<HashMap<(usize, u32), Vec<u8>>>,
        pub puts: Mutex<HashMap<usize, Vec<u32>>>,
        pub failing: AtomicBool,
        pub fail_dest: usize,
        pub fail_from: u32,
    }

    impl MockStore {
        pub async fn start(fail_dest: usize, fail_from: u32) -> Arc<MockStore> {
            let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let store = Arc::new(MockStore {
                addr: format!("http://{}", l.local_addr().unwrap()),
                bodies: Mutex::new(HashMap::new()),
                puts: Mutex::new(HashMap::new()),
                failing: AtomicBool::new(false),
                fail_dest,
                fail_from,
            });
            let s2 = store.clone();
            tokio::spawn(async move {
                loop {
                    let Ok((sock, _)) = l.accept().await else { return };
                    let st = s2.clone();
                    tokio::spawn(async move { st.serve(sock).await });
                }
            });
            store
        }

        async fn serve(&self, mut s: tokio::net::TcpStream) {
            let mut buf = Vec::new();
            let mut tmp = vec![0u8; 65536];
            let (head_end, len, path) = loop {
                let n = s.read(&mut tmp).await.unwrap_or(0);
                if n == 0 {
                    return;
                }
                buf.extend_from_slice(&tmp[..n]);
                if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    let head = String::from_utf8_lossy(&buf[..p]).to_string();
                    let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let len: usize = head
                        .to_lowercase()
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse().unwrap()))
                        .unwrap_or(0);
                    break (p + 4, len, path);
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
            let mut it = path.trim_start_matches("/d").split('/');
            let dest: usize = it.next().unwrap().parse().unwrap();
            let part: u32 = it.next().unwrap().parse().unwrap();
            let resp = if dest == self.fail_dest && part >= self.fail_from && self.failing.load(Ordering::SeqCst) {
                "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
            } else {
                let etag = hex::encode(Sha256::digest(&body));
                self.puts.lock().unwrap().entry(dest).or_default().push(part);
                self.bodies.lock().unwrap().insert((dest, part), body);
                format!("HTTP/1.1 200 OK\r\nETag: \"{etag}\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            };
            let _ = s.write_all(resp.as_bytes()).await;
        }

        /// The object as assembled at destination `d` from parts 1..=count.
        pub fn assembled(&self, d: usize, count: u32) -> Option<Vec<u8>> {
            let b = self.bodies.lock().unwrap();
            let mut out = Vec::new();
            for n in 1..=count {
                out.extend_from_slice(b.get(&(d, n))?);
            }
            Some(out)
        }

        pub fn put_count(&self, d: usize) -> usize {
            self.puts.lock().unwrap().get(&d).map_or(0, Vec::len)
        }
    }

    pub fn copy_ids(n: usize) -> Vec<String> {
        (0..n).map(|i| format!("copy-{i}")).collect()
    }

    pub fn presigner(store: &Arc<MockStore>, copies: &[String]) -> PresignFn {
        let base = store.addr.clone();
        let copies = copies.to_vec();
        Arc::new(move |n| {
            let map: HashMap<String, String> =
                copies.iter().enumerate().map(|(i, c)| (c.clone(), format!("{base}/d{i}/{n}"))).collect();
            Box::pin(async move { Ok(map) })
        })
    }

    fn uploader(store: &Arc<MockStore>, copies: &[String], source: Source, part_size: u64, parallel: usize) -> Arc<MultiUpload> {
        Arc::new(MultiUpload {
            http: reqwest::Client::new(),
            presign: presigner(store, copies),
            source,
            part_size,
            copies: copies.to_vec(),
            parallel,
            signal: Arc::new(AtomicU8::new(RUN)),
            gauge: Arc::new(BufferGauge::default()),
            attempts: 2,
            backoff: Duration::from_millis(5),
        })
    }

    type Acks = Arc<Mutex<BTreeMap<String, HashSet<u32>>>>;

    fn recorder() -> (Acks, AckFn) {
        let acks: Acks = Arc::new(Mutex::new(BTreeMap::new()));
        let a2 = acks.clone();
        (acks, Arc::new(move |c: &str, n: u32, _e: &str, _l: u64| {
            a2.lock().unwrap().entry(c.to_string()).or_default().insert(n);
        }))
    }

    fn data(len: usize) -> Vec<u8> {
        (0..len).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect()
    }

    #[tokio::test]
    async fn identical_bytes_and_sha256_at_every_destination() {
        let store = MockStore::start(usize::MAX, u32::MAX).await;
        let copies = copy_ids(3);
        let tmp = tempfile::tempdir().unwrap();
        let spool = tmp.path().join("obj.age");
        let ct = data(10 * 1024 + 123);
        std::fs::write(&spool, &ct).unwrap();
        let part = 1024u64;
        let count = ct.len().div_ceil(part as usize) as u32;
        let up = uploader(&store, &copies, Source::Spool(spool), part, 3);
        let (acks, ack) = recorder();
        let failed = up.run(all_parts(count), HashMap::new(), ack).await.unwrap();
        assert!(failed.is_empty());
        let want = hex::encode(Sha256::digest(&ct));
        for (d, copy) in copies.iter().enumerate() {
            let got = store.assembled(d, count).expect("all parts at destination");
            assert_eq!(got, ct, "destination {d} bytes differ");
            assert_eq!(hex::encode(Sha256::digest(&got)), want);
            assert_eq!(store.put_count(d), count as usize, "each part sent once to destination {d}");
            assert_eq!(acks.lock().unwrap()[copy].len(), count as usize);
        }
    }

    #[tokio::test]
    async fn one_destination_fails_mid_file_and_resumes_only_its_missing_parts() {
        let store = MockStore::start(1, 4).await;
        store.failing.store(true, Ordering::SeqCst);
        let copies = copy_ids(3);
        let ct = Bytes::from(data(9 * 512 + 7));
        let part = 512u64;
        let count = ct.len().div_ceil(part as usize) as u32;

        let up = uploader(&store, &copies, Source::Memory(ct.clone()), part, 2);
        let (acks, ack) = recorder();
        let failed = up.run(all_parts(count), HashMap::new(), ack).await.unwrap();
        assert_eq!(failed.keys().collect::<Vec<_>>(), vec![&copies[1]], "only copy 1 failed");
        // The others are complete; copy 1 has only the parts before the failure.
        for d in [0, 2] {
            assert_eq!(store.assembled(d, count).unwrap(), ct.to_vec());
        }
        let have1 = acks.lock().unwrap().get(&copies[1]).cloned().unwrap_or_default();
        assert!(have1.iter().all(|n| *n < 4) && (1..4).all(|n| have1.contains(&n)));
        let puts_before: Vec<usize> = (0..3).map(|d| store.put_count(d)).collect();

        // "Restart": the persisted acks are the `done` set; the destination works again.
        store.failing.store(false, Ordering::SeqCst);
        let done: HashMap<String, HashSet<u32>> = acks.lock().unwrap().clone().into_iter().collect();
        let up2 = uploader(&store, &copies, Source::Memory(ct.clone()), part, 2);
        let (acks2, ack2) = recorder();
        let failed = up2.run(all_parts(count), done, ack2).await.unwrap();
        assert!(failed.is_empty());
        assert_eq!(store.put_count(0), puts_before[0], "copy 0 got nothing again");
        assert_eq!(store.put_count(2), puts_before[2], "copy 2 got nothing again");
        let resent = acks2.lock().unwrap().clone();
        assert_eq!(resent.keys().collect::<Vec<_>>(), vec![&copies[1]]);
        assert_eq!(resent[&copies[1]], (4..=count).collect::<HashSet<u32>>());
        let want = hex::encode(Sha256::digest(&ct));
        for d in 0..3 {
            assert_eq!(hex::encode(Sha256::digest(store.assembled(d, count).unwrap())), want);
        }
    }

    #[tokio::test]
    async fn memory_is_bounded_by_parallel_parts_not_by_copies() {
        let tmp = tempfile::tempdir().unwrap();
        let spool = tmp.path().join("obj.age");
        let ct = data(64 * 1024);
        std::fs::write(&spool, &ct).unwrap();
        let part = 4096u64;
        let count = (ct.len() as u64 / part) as u32;
        let parallel = 2;
        let mut peaks = Vec::new();
        for n_copies in [1usize, 3, 8] {
            let store = MockStore::start(usize::MAX, u32::MAX).await;
            let copies = copy_ids(n_copies);
            let up = uploader(&store, &copies, Source::Spool(spool.clone()), part, parallel);
            let (_acks, ack) = recorder();
            assert!(up.run(all_parts(count), HashMap::new(), ack).await.unwrap().is_empty());
            for d in 0..n_copies {
                assert_eq!(store.assembled(d, count).unwrap(), ct);
            }
            let peak = up.gauge.peak();
            assert!(peak <= parallel as u64 * part, "{n_copies} copies: peak {peak} B > {} B", parallel as u64 * part);
            peaks.push(peak);
        }
        // Same bound for 1, 3 and 8 copies: one buffer per part in flight, shared by every copy.
        assert!(peaks.iter().all(|p| *p > 0));
    }
}
