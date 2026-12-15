//! On-disk tape bundle (ARCHITECTURE.md, "On-disk bundle layout"):
//!
//! ```text
//! <chosen folder>/<vault_id>/vault.json            vault id, copy id, object list
//! <chosen folder>/<vault_id>/objects/<object_id>   ciphertext, byte-identical to S3
//! ```
//!
//! Path safety rules (every id comes from the server and is treated as untrusted):
//! * vault and object ids must be canonical lower-case hyphenated UUIDs before they are
//!   used as a path component, so no separator, `..`, drive letter or case alias can occur;
//! * the bundle directory and `objects/` are created one level at a time and must be real
//!   directories (never symlinks), and the bundle directory must canonicalize to a direct
//!   child of the chosen folder;
//! * object files and their `.part` siblings must be regular files (a symlink is refused,
//!   never followed).
//!
//! Hashing streams through a fixed 1 MiB buffer, so memory does not depend on file size.

use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

pub const VAULT_JSON: &str = "vault.json";
pub const OBJECTS_DIR: &str = "objects";
pub const PART_SUFFIX: &str = ".part";
pub const BUNDLE_FORMAT: &str = "zerobunker-bundle";
pub const BUNDLE_VERSION: u32 = 1;
const HASH_BUF: usize = 1 << 20;
/// vault.json is small (≈150 bytes per object); refuse absurd files instead of reading them.
const VAULT_JSON_MAX: u64 = 512 << 20;

/// Returns the id if it is a canonical lower-case hyphenated UUID (`8-4-4-4-12` hex).
pub fn canonical_uuid(s: &str) -> AppResult<String> {
    let bad = || AppError::Invalid(format!("not a valid id: {:?}", s.chars().take(64).collect::<String>()));
    let b = s.as_bytes();
    if b.len() != 36 {
        return Err(bad());
    }
    for (i, c) in b.iter().enumerate() {
        let ok = match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_digit() || (b'a'..=b'f').contains(c),
        };
        if !ok {
            return Err(bad());
        }
    }
    uuid::Uuid::parse_str(s).map_err(|_| bad())?;
    Ok(s.to_string())
}

pub fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// One object of a vault as recorded in vault.json (and as the API describes it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BundleObject {
    pub id: String,
    pub kind: String,
    pub size: u64,
    pub sha256: String,
}

/// Normalizes (sha256 to lower case) and validates an object list from the server.
pub fn validate_objects(objects: &mut [BundleObject]) -> AppResult<()> {
    let mut seen = HashSet::new();
    for o in objects.iter_mut() {
        canonical_uuid(&o.id)?;
        if o.kind != "data" && o.kind != "manifest" {
            return Err(AppError::Integrity(format!("object {}: unknown kind {:?}", o.id, o.kind)));
        }
        o.sha256 = o.sha256.to_ascii_lowercase();
        if !is_sha256_hex(&o.sha256) {
            return Err(AppError::Integrity(format!("object {}: malformed sha256", o.id)));
        }
        if !seen.insert(o.id.clone()) {
            return Err(AppError::Integrity(format!("object {} listed twice", o.id)));
        }
    }
    Ok(())
}

/// Contents of `<vault_id>/vault.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VaultJson {
    pub format: String,
    pub version: u32,
    pub vault_id: String,
    /// The vault copy this provider holds (v2). Empty in v1 bundles.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub vault_copy_id: String,
    /// v1 only: providers no longer see the owner.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub owner_id: String,
    #[serde(default)]
    pub recipient: String,
    #[serde(default)]
    pub key_mode: String,
    #[serde(default)]
    pub vault_name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub owner_email: String,
    #[serde(default)]
    pub archive_bytes: u64,
    #[serde(default)]
    pub sealed_at: Option<String>,
    #[serde(default)]
    pub archive_job_id: String,
    pub objects: Vec<BundleObject>,
}

impl VaultJson {
    /// Two descriptions are of the same sealed content when ids, owner, recipient and the
    /// object list agree (names and e-mails may change over time).
    pub fn same_content(&self, other: &VaultJson) -> bool {
        let mut a = self.objects.clone();
        let mut b = other.objects.clone();
        a.sort_by(|x, y| x.id.cmp(&y.id));
        b.sort_by(|x, y| x.id.cmp(&y.id));
        self.vault_id == other.vault_id && self.recipient == other.recipient && a == b
    }
}

/// Metadata of a path without following symlinks; `None` if it does not exist.
fn lstat(p: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(p) {
        Ok(m) => Ok(Some(m)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Creates `p` (one level) if missing; it must end up a real directory.
fn ensure_real_dir(p: &Path) -> AppResult<()> {
    match lstat(p)? {
        None => match fs::create_dir(p) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        },
        Some(m) if m.is_dir() => return Ok(()),
        Some(_) => return Err(AppError::Invalid(format!("{} exists and is not a folder", p.display()))),
    }
    match lstat(p)? {
        Some(m) if m.is_dir() => Ok(()),
        _ => Err(AppError::Invalid(format!("{} is not a folder", p.display()))),
    }
}

/// `Some(meta)` for a regular file, `None` if absent, error for a symlink or anything else.
pub fn regular_file(p: &Path) -> AppResult<Option<fs::Metadata>> {
    match lstat(p)? {
        None => Ok(None),
        Some(m) if m.file_type().is_file() => Ok(Some(m)),
        Some(_) => Err(AppError::Integrity(format!("{} is not a regular file", p.display()))),
    }
}

/// A vault bundle directory, `<root>/<vault_id>`.
#[derive(Debug, Clone)]
pub struct Bundle {
    pub dir: PathBuf,
}

impl Bundle {
    /// Prepares `<root>/<vault_id>/objects` for writing. `root` is the folder the operator chose.
    pub fn create(root: &Path, vault_id: &str) -> AppResult<Bundle> {
        let vault_id = canonical_uuid(vault_id)?;
        if !root.is_absolute() {
            return Err(AppError::Invalid("the folder must be an absolute path".into()));
        }
        let root = root.canonicalize().map_err(|e| AppError::Invalid(format!("folder not available: {e}")))?;
        if !root.is_dir() {
            return Err(AppError::Invalid("the chosen path is not a folder".into()));
        }
        let dir = root.join(&vault_id);
        ensure_real_dir(&dir)?;
        // Defence in depth: the bundle must resolve to a direct child of the chosen folder.
        let canon = dir.canonicalize()?;
        if canon.parent() != Some(root.as_path()) {
            return Err(AppError::Invalid("bundle folder escapes the chosen folder".into()));
        }
        ensure_real_dir(&canon.join(OBJECTS_DIR))?;
        Ok(Bundle { dir: canon })
    }

    /// Finds an existing bundle for `vault_id`: `folder` is either the bundle directory itself
    /// (it holds vault.json or is named after the vault) or the folder that contains it.
    pub fn locate(folder: &Path, vault_id: &str) -> AppResult<Bundle> {
        let vault_id = canonical_uuid(vault_id)?;
        if !folder.is_absolute() {
            return Err(AppError::Invalid("the folder must be an absolute path".into()));
        }
        let folder = folder.canonicalize().map_err(|e| AppError::Invalid(format!("folder not available: {e}")))?;
        let named = folder.file_name().and_then(|n| n.to_str()) == Some(vault_id.as_str());
        let candidates = if named { vec![folder.clone()] } else { vec![folder.join(&vault_id), folder.clone()] };
        for dir in candidates {
            match lstat(&dir)? {
                Some(m) if m.is_dir() => {}
                _ => continue,
            }
            let b = Bundle { dir: dir.clone() };
            if regular_file(&dir.join(VAULT_JSON))?.is_some() {
                let vj = b.read_vault_json()?;
                if vj.vault_id != vault_id {
                    return Err(AppError::Integrity(format!(
                        "{} describes vault {}, not {}",
                        dir.join(VAULT_JSON).display(),
                        vj.vault_id,
                        vault_id
                    )));
                }
                return Ok(b);
            }
            if dir.file_name().and_then(|n| n.to_str()) == Some(vault_id.as_str()) {
                return Ok(b);
            }
        }
        Err(AppError::Invalid(format!("no bundle for vault {vault_id} in {}", folder.display())))
    }

    pub fn objects_dir(&self) -> PathBuf {
        self.dir.join(OBJECTS_DIR)
    }

    /// `<bundle>/objects/<object_id>`; the id must be a canonical UUID.
    pub fn object_path(&self, object_id: &str) -> AppResult<PathBuf> {
        Ok(self.objects_dir().join(canonical_uuid(object_id)?))
    }

    /// `<bundle>/objects/<object_id>.part` (download in progress).
    pub fn part_path(&self, object_id: &str) -> AppResult<PathBuf> {
        Ok(self.objects_dir().join(format!("{}{PART_SUFFIX}", canonical_uuid(object_id)?)))
    }

    pub fn read_vault_json(&self) -> AppResult<VaultJson> {
        let p = self.dir.join(VAULT_JSON);
        let meta = regular_file(&p)?.ok_or_else(|| AppError::Invalid(format!("{} is missing", p.display())))?;
        if meta.len() > VAULT_JSON_MAX {
            return Err(AppError::Integrity("vault.json is too large".into()));
        }
        let bytes = fs::read(&p)?;
        let vj: VaultJson =
            serde_json::from_slice(&bytes).map_err(|e| AppError::Integrity(format!("vault.json is not valid: {e}")))?;
        if vj.format != BUNDLE_FORMAT {
            return Err(AppError::Integrity("vault.json is not a ZeroBunker bundle".into()));
        }
        Ok(vj)
    }

    /// Writes vault.json atomically. An existing vault.json must describe the same content.
    pub fn write_vault_json(&self, vj: &VaultJson) -> AppResult<()> {
        let p = self.dir.join(VAULT_JSON);
        if regular_file(&p)?.is_some() {
            let old = self.read_vault_json()?;
            if !old.same_content(vj) {
                return Err(AppError::Integrity(
                    "the folder already holds a different bundle for this vault; choose an empty folder".into(),
                ));
            }
        }
        let tmp = self.dir.join(format!("{VAULT_JSON}.tmp"));
        if regular_file(&tmp).is_err() {
            return Err(AppError::Integrity(format!("{} is not a regular file", tmp.display())));
        }
        let data = serde_json::to_vec_pretty(vj)?;
        {
            // One writable handle for write + sync: Windows refuses to flush a read-only handle.
            use std::io::Write;
            let mut f = fs::File::create(&tmp)?;
            f.write_all(&data)?;
            f.sync_all()?;
        }
        fs::rename(&tmp, &p)?;
        Ok(())
    }

    /// Entries of `objects/` that are not one of `expected` (nor its `.part`).
    pub fn extra_files(&self, expected: &HashSet<String>) -> Vec<String> {
        let Ok(rd) = fs::read_dir(self.objects_dir()) else { return Vec::new() };
        let mut out: Vec<String> = rd
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| {
                let base = n.strip_suffix(PART_SUFFIX).unwrap_or(n);
                !expected.contains(base)
            })
            .collect();
        out.sort();
        out
    }
}

/// Streams a reader through SHA-256 with a fixed buffer. `progress` gets byte counts and
/// may abort (e.g. on cancel) by returning an error.
pub fn hash_reader<R: Read>(mut r: R, mut progress: impl FnMut(u64) -> io::Result<()>) -> io::Result<(u64, String)> {
    let mut h = Sha256::new();
    let mut buf = vec![0u8; HASH_BUF];
    let mut total = 0u64;
    loop {
        let n = match r.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        h.update(&buf[..n]);
        total += n as u64;
        progress(n as u64)?;
    }
    Ok((total, hex::encode(h.finalize())))
}

/// Result of checking one file against its expected size and SHA-256.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Verify {
    Ok,
    Missing,
    NotRegular,
    SizeMismatch { expected: u64, actual: u64 },
    HashMismatch { expected: String, actual: String },
}

impl Verify {
    pub fn describe(&self) -> String {
        match self {
            Verify::Ok => "ok".into(),
            Verify::Missing => "file missing".into(),
            Verify::NotRegular => "not a regular file".into(),
            Verify::SizeMismatch { expected, actual } => format!("size {actual} B, expected {expected} B"),
            Verify::HashMismatch { expected, actual } => format!("SHA-256 {actual}, expected {expected}"),
        }
    }
}

/// Verifies `path` against `size` and `sha256` (lower-case hex). The size is checked first,
/// so a truncated file is reported without reading it. `cancel` aborts with `Cancelled`.
pub fn verify_file(
    path: &Path,
    size: u64,
    sha256: &str,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64),
) -> AppResult<Verify> {
    let meta = match regular_file(path) {
        Ok(Some(m)) => m,
        Ok(None) => return Ok(Verify::Missing),
        Err(_) => return Ok(Verify::NotRegular),
    };
    if meta.len() != size {
        return Ok(Verify::SizeMismatch { expected: size, actual: meta.len() });
    }
    let f = fs::File::open(path)?;
    let res = hash_reader(f, |n| {
        if cancel.load(Ordering::SeqCst) {
            return Err(io::Error::other("cancelled"));
        }
        progress(n);
        Ok(())
    });
    let (n, actual) = match res {
        Ok(v) => v,
        Err(_) if cancel.load(Ordering::SeqCst) => return Err(AppError::Cancelled),
        Err(e) => return Err(e.into()),
    };
    if n != size {
        // The file changed while being read.
        return Ok(Verify::SizeMismatch { expected: size, actual: n });
    }
    if !actual.eq_ignore_ascii_case(sha256) {
        return Ok(Verify::HashMismatch { expected: sha256.to_string(), actual });
    }
    Ok(Verify::Ok)
}

/// Size + modification time, used to notice that a verified file changed afterwards.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stamp {
    pub size: u64,
    pub mtime_ns: u128,
}

pub fn stamp(meta: &fs::Metadata) -> Stamp {
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Stamp { size: meta.len(), mtime_ns }
}

pub fn stamp_of(path: &Path) -> AppResult<Option<Stamp>> {
    Ok(regular_file(path)?.map(|m| stamp(&m)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const VID: &str = "01e6f085-7c01-414f-ad00-650fd10cf603";
    const OID: &str = "8777be56-ff1f-466a-9d51-274517ea6b90";

    fn sha(b: &[u8]) -> String {
        hex::encode(Sha256::digest(b))
    }

    #[test]
    fn uuid_validation_accepts_only_canonical_ids() {
        assert!(canonical_uuid(VID).is_ok());
        for bad in [
            "",
            "..",
            "../etc/passwd",
            "01E6F085-7C01-414F-AD00-650FD10CF603", // upper case aliases on case-insensitive disks
            "01e6f0857c01414fad00650fd10cf603",     // simple form
            "{01e6f085-7c01-414f-ad00-650fd10cf603}",
            "urn:uuid:01e6f085-7c01-414f-ad00-650fd10cf603",
            "01e6f085-7c01-414f-ad00-650fd10cf60/",
            "01e6f085-7c01-414f-ad00-650fd10cf60\0",
            "01e6f085-7c01-414f-ad00-650fd10cf6033",
            "01e6f085/7c01-414f-ad00-650fd10cf603",
            "01e6f085-7c01-414f-ad00-650fd10cf60g",
            "a/../../../../../../../../../../../x",
        ] {
            assert!(canonical_uuid(bad).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn object_list_validation() {
        let good = BundleObject { id: OID.into(), kind: "data".into(), size: 3, sha256: sha(b"abc").to_uppercase() };
        let mut list = vec![good.clone()];
        validate_objects(&mut list).unwrap();
        assert_eq!(list[0].sha256, sha(b"abc"), "sha256 is normalized to lower case");

        let mut dup = vec![good.clone(), good.clone()];
        assert!(validate_objects(&mut dup).is_err());
        let mut bad_id = vec![BundleObject { id: "../x".into(), ..good.clone() }];
        assert!(validate_objects(&mut bad_id).is_err());
        let mut bad_kind = vec![BundleObject { kind: "exe".into(), ..good.clone() }];
        assert!(validate_objects(&mut bad_kind).is_err());
        let mut bad_sha = vec![BundleObject { sha256: "zz".into(), ..good }];
        assert!(validate_objects(&mut bad_sha).is_err());
    }

    #[test]
    fn bundle_layout_and_paths_stay_inside_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let b = Bundle::create(tmp.path(), VID).unwrap();
        let root = tmp.path().canonicalize().unwrap();
        assert_eq!(b.dir, root.join(VID));
        assert!(root.join(VID).join("objects").is_dir());
        assert_eq!(b.object_path(OID).unwrap(), root.join(VID).join("objects").join(OID));
        assert_eq!(b.part_path(OID).unwrap(), root.join(VID).join("objects").join(format!("{OID}.part")));
        assert!(b.object_path("../../evil").is_err());
        assert!(b.object_path("/etc/passwd").is_err());
        assert!(Bundle::create(tmp.path(), "../escape").is_err());
        assert!(Bundle::create(Path::new("relative/dir"), VID).is_err());
        // Creating again is idempotent.
        Bundle::create(tmp.path(), VID).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_refused_not_followed() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        // <root>/<vault_id> is a symlink to somewhere else.
        symlink(outside.path(), tmp.path().join(VID)).unwrap();
        assert!(Bundle::create(tmp.path(), VID).is_err());

        // objects/ is a symlink.
        let tmp2 = tempfile::tempdir().unwrap();
        fs::create_dir(tmp2.path().join(VID)).unwrap();
        symlink(outside.path(), tmp2.path().join(VID).join("objects")).unwrap();
        assert!(Bundle::create(tmp2.path(), VID).is_err());

        // An object file that is a symlink is never treated as the object.
        let tmp3 = tempfile::tempdir().unwrap();
        let b = Bundle::create(tmp3.path(), VID).unwrap();
        fs::write(outside.path().join("secret"), b"abc").unwrap();
        symlink(outside.path().join("secret"), b.object_path(OID).unwrap()).unwrap();
        let never = AtomicBool::new(false);
        assert_eq!(verify_file(&b.object_path(OID).unwrap(), 3, &sha(b"abc"), &never, |_| {}).unwrap(), Verify::NotRegular);
        assert!(regular_file(&b.object_path(OID).unwrap()).is_err());
    }

    fn sample_json() -> VaultJson {
        VaultJson {
            format: BUNDLE_FORMAT.into(),
            version: BUNDLE_VERSION,
            vault_id: VID.into(),
            vault_copy_id: String::new(),
            owner_id: OID.into(),
            recipient: "age1qqq".into(),
            key_mode: "age".into(),
            vault_name: "Photos".into(),
            owner_email: "a@b.c".into(),
            archive_bytes: 3,
            sealed_at: None,
            archive_job_id: OID.into(),
            objects: vec![BundleObject { id: OID.into(), kind: "data".into(), size: 3, sha256: sha(b"abc") }],
        }
    }

    #[test]
    fn vault_json_round_trip_and_conflicts() {
        let tmp = tempfile::tempdir().unwrap();
        let b = Bundle::create(tmp.path(), VID).unwrap();
        let vj = sample_json();
        b.write_vault_json(&vj).unwrap();
        assert_eq!(b.read_vault_json().unwrap(), vj);
        // Same content with a renamed vault: fine (resume).
        let renamed = VaultJson { vault_name: "Renamed".into(), ..vj.clone() };
        b.write_vault_json(&renamed).unwrap();
        // Different object list: refused.
        let mut other = vj.clone();
        other.objects[0].sha256 = sha(b"xyz");
        assert!(b.write_vault_json(&other).is_err());

        // locate() from the parent folder and from the bundle folder itself.
        assert_eq!(Bundle::locate(tmp.path(), VID).unwrap().dir, b.dir);
        assert_eq!(Bundle::locate(&b.dir, VID).unwrap().dir, b.dir);
        // ... but not for another vault.
        assert!(Bundle::locate(tmp.path(), OID).is_err());
        assert!(Bundle::locate(&b.dir, OID).is_err());
    }

    #[test]
    fn verify_detects_every_mismatch() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("obj");
        let never = AtomicBool::new(false);
        let data: Vec<u8> = (0..(3 * HASH_BUF + 17)).map(|i| (i % 251) as u8).collect();
        let good = sha(&data);
        assert_eq!(verify_file(&p, data.len() as u64, &good, &never, |_| {}).unwrap(), Verify::Missing);
        fs::write(&p, &data).unwrap();
        let mut seen = 0;
        assert_eq!(verify_file(&p, data.len() as u64, &good, &never, |n| seen += n).unwrap(), Verify::Ok);
        assert_eq!(seen, data.len() as u64);
        assert_eq!(verify_file(&p, data.len() as u64, &good.to_uppercase(), &never, |_| {}).unwrap(), Verify::Ok);
        assert_eq!(
            verify_file(&p, data.len() as u64 + 1, &good, &never, |_| {}).unwrap(),
            Verify::SizeMismatch { expected: data.len() as u64 + 1, actual: data.len() as u64 }
        );
        // One flipped bit in the middle.
        let mut bad = data.clone();
        bad[HASH_BUF + 5] ^= 1;
        fs::write(&p, &bad).unwrap();
        match verify_file(&p, data.len() as u64, &good, &never, |_| {}).unwrap() {
            Verify::HashMismatch { expected, actual } => {
                assert_eq!(expected, good);
                assert_eq!(actual, sha(&bad));
            }
            other => panic!("unexpected {other:?}"),
        }
        // Cancellation.
        let cancel = AtomicBool::new(true);
        assert!(matches!(verify_file(&p, data.len() as u64, &good, &cancel, |_| {}), Err(AppError::Cancelled)));
        // Empty object.
        let e = tmp.path().join("empty");
        fs::write(&e, b"").unwrap();
        assert_eq!(verify_file(&e, 0, &sha(b""), &never, |_| {}).unwrap(), Verify::Ok);
    }

    #[test]
    fn extra_files_are_reported() {
        let tmp = tempfile::tempdir().unwrap();
        let b = Bundle::create(tmp.path(), VID).unwrap();
        fs::write(b.object_path(OID).unwrap(), b"x").unwrap();
        fs::write(b.part_path(OID).unwrap(), b"x").unwrap();
        fs::write(b.objects_dir().join("stray.txt"), b"x").unwrap();
        let expected: HashSet<String> = [OID.to_string()].into();
        assert_eq!(b.extra_files(&expected), vec!["stray.txt".to_string()]);
    }
}
