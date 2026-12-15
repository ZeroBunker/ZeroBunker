//! Parallel SHA-256 verification of a bundle folder against an expected object list.
//! Used to re-check a bundle (e.g. read back from tape) and before a restore upload.

use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::Semaphore;

use crate::bundle::{self, Bundle, BundleObject, Stamp, Verify};
use crate::error::{AppError, AppResult};
use crate::jobs::{FileIssue, Job};

/// Hashes every object with at most `parallel` files in flight (each on a blocking thread,
/// 1 MiB buffer). Mismatches are recorded as failures on the job; the returned map holds the
/// size/mtime stamp of every file that verified, taken after hashing.
pub async fn verify_all(
    job: &Arc<Job>,
    bundle: &Bundle,
    objects: Vec<BundleObject>,
    parallel: usize,
) -> AppResult<HashMap<String, Stamp>> {
    let sem = Arc::new(Semaphore::new(parallel.max(1)));
    let mut tasks = tokio::task::JoinSet::new();
    for o in objects {
        let path = bundle.object_path(&o.id)?;
        let permit = sem.clone().acquire_owned().await.map_err(|e| AppError::Internal(e.to_string()))?;
        if job.cancelled() {
            break;
        }
        let job = job.clone();
        tasks.spawn_blocking(move || {
            let _permit = permit;
            job.set_current(&o.id, true);
            let before = bundle::stamp_of(&path).ok().flatten();
            let mut counted = 0u64;
            let res = bundle::verify_file(&path, o.size, &o.sha256, &job.cancel, |n| {
                counted += n;
                job.add_bytes(n);
            });
            job.set_current(&o.id, false);
            // Count the whole file as processed, whatever happened.
            if counted < o.size {
                job.add_bytes(o.size - counted);
            }
            let after = bundle::stamp_of(&path).ok().flatten();
            let res = match res {
                Ok(Verify::Ok) if before.is_some() && before == after => Ok(Verify::Ok),
                Ok(Verify::Ok) => Err(AppError::Integrity("the file changed while it was being verified".into())),
                other => other,
            };
            (o.id, res, after)
        });
    }
    let mut ok = HashMap::new();
    let mut first_err = None;
    while let Some(r) = tasks.join_next().await {
        let (id, res, st) = r.map_err(|e| AppError::Internal(e.to_string()))?;
        match res {
            Ok(Verify::Ok) => {
                if let Some(st) = st {
                    ok.insert(id, st);
                }
            }
            Ok(v) => job.update(|p| p.failures.push(FileIssue { id, reason: v.describe() })),
            Err(AppError::Cancelled) => {
                first_err.get_or_insert(AppError::Cancelled);
            }
            Err(e) => job.update(|p| p.failures.push(FileIssue { id, reason: e.to_string() })),
        }
        job.update(|p| p.files_done += 1);
        job.emit_throttled();
    }
    if job.cancelled() {
        return Err(AppError::Cancelled);
    }
    if let Some(e) = first_err {
        return Err(e);
    }
    Ok(ok)
}
