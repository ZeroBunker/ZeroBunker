//! Client-side crypto, per server/docs/ARCHITECTURE.md "Crypto model".
//!
//! * Every vault has one age X25519 recipient.
//! * `passphrase` mode: a fresh identity is generated and wrapped with the user's
//!   passphrase (age scrypt). The wrapped blob (ASCII-armored age file) is what the
//!   server stores as `wrapped_identity`.
//! * `age` mode: the user brings (or generates and saves) their own identity; only the
//!   public key leaves the device.
//! * Files are encrypted as streaming age files; the ciphertext is cut into S3 parts
//!   while its SHA-256 is computed. Nothing here buffers a whole file.
//!
//! Secrets are kept in `SecretString` and never formatted into errors or logs.

use std::io::{self, BufRead, BufReader, Read, Write};
use std::iter;
use std::path::{Component, Path, PathBuf};

use age::armor::{ArmoredReader, ArmoredWriter, Format};
use age::secrecy::{ExposeSecret, SecretString};
use age::x25519;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};

/// age STREAM plaintext chunk size and per-chunk tag. The header and the 16-byte
/// payload nonce make up the constant overhead measured below.
const AGE_CHUNK: u64 = 64 * 1024;
const AGE_TAG: u64 = 16;

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

pub fn generate_identity() -> x25519::Identity {
    x25519::Identity::generate()
}

pub fn recipient_of(id: &x25519::Identity) -> String {
    id.to_public().to_string()
}

pub fn parse_recipient(s: &str) -> AppResult<x25519::Recipient> {
    s.trim()
        .parse::<x25519::Recipient>()
        .map_err(|_| AppError::Invalid("not a valid age public key (age1…)".into()))
}

/// Parses an identity from the contents of an age key file (as written by
/// `age-keygen` or by this app): comment lines are skipped.
pub fn parse_identity(text: &str) -> AppResult<x25519::Identity> {
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with("AGE-SECRET-KEY-") {
            return line
                .parse::<x25519::Identity>()
                .map_err(|_| AppError::Invalid("the key file does not contain a valid age secret key".into()));
        }
    }
    Err(AppError::Invalid("no AGE-SECRET-KEY found in the key file".into()))
}

/// The key file format written when the app generates an age identity for the user.
pub fn identity_file_contents(id: &x25519::Identity, label: &str) -> SecretString {
    let label: String = label.chars().filter(|c| !c.is_control()).collect();
    SecretString::from(format!(
        "# ZeroBunker key: {label}\n# public key: {}\n# Keep this file safe and offline. Without it the vault cannot be decrypted.\n{}\n",
        recipient_of(id),
        id.to_string().expose_secret()
    ))
}

/// Wraps an identity with a passphrase (age scrypt) and ASCII-armors it.
pub fn wrap_identity(id: &x25519::Identity, passphrase: &SecretString) -> AppResult<String> {
    let enc = age::Encryptor::with_user_passphrase(passphrase.clone());
    let mut out = Vec::new();
    {
        let armored = ArmoredWriter::wrap_output(&mut out, Format::AsciiArmor)?;
        let mut w = enc.wrap_output(armored)?;
        w.write_all(id.to_string().expose_secret().as_bytes())?;
        w.finish()?.finish()?;
    }
    String::from_utf8(out).map_err(|_| AppError::Internal("armor output not utf-8".into()))
}

/// Unwraps a `wrapped_identity` blob with the passphrase.
pub fn unwrap_identity(wrapped: &str, passphrase: &SecretString) -> AppResult<x25519::Identity> {
    let dec = age::Decryptor::new_buffered(ArmoredReader::new(wrapped.as_bytes()))
        .map_err(|_| AppError::Crypto("wrapped identity is not a valid age file".into()))?;
    if !dec.is_scrypt() {
        return Err(AppError::Crypto("wrapped identity is not passphrase-encrypted".into()));
    }
    let sid = age::scrypt::Identity::new(passphrase.clone());
    let mut r = dec
        .decrypt(iter::once(&sid as &dyn age::Identity))
        .map_err(|_| AppError::WrongKey)?;
    let mut s = String::new();
    r.read_to_string(&mut s).map_err(|_| AppError::WrongKey)?;
    let s = SecretString::from(s);
    parse_identity(s.expose_secret())
}

/// Checks that `id` is the identity for `recipient`.
pub fn identity_matches(id: &x25519::Identity, recipient: &str) -> bool {
    recipient_of(id) == recipient.trim()
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/// Upper bound of the age header plus payload nonce for one X25519 recipient.
///
/// The fixed part is 168 bytes (version line, `-> X25519 <43>` stanza with a 43-char
/// body, `--- <43>` MAC line). age also adds one random "grease" stanza to every
/// non-scrypt header (first line <= 66 chars, body <= 99 bytes -> <= 132 base64 chars
/// over <= 3 lines), i.e. <= ~210 bytes. 512 leaves ample headroom.
const HEADER_BOUND: u64 = 168 + 512;
const PAYLOAD_NONCE: u64 = 16;

fn payload_size(plain: u64) -> u64 {
    let chunks = if plain == 0 { 1 } else { plain.div_ceil(AGE_CHUNK) };
    plain + chunks * AGE_TAG
}

/// Upper bound of the ciphertext size for `plain` bytes encrypted to one X25519
/// recipient (what is declared at object creation; the contract allows an upper bound).
/// The real size is between `ciphertext_size(plain) - 512` and `ciphertext_size(plain)`.
pub fn ciphertext_size(plain: u64) -> u64 {
    HEADER_BOUND + PAYLOAD_NONCE + payload_size(plain)
}

/// Smallest possible ciphertext size (no grease) — used for sanity checks.
pub fn ciphertext_size_min(plain: u64) -> u64 {
    168 + PAYLOAD_NONCE + payload_size(plain)
}

// ---------------------------------------------------------------------------
// Streaming encryption into S3 parts
// ---------------------------------------------------------------------------

/// A `Write` sink that hashes everything written and hands out fixed-size parts.
/// Memory use is one part buffer.
pub struct PartSink<F: FnMut(u32, Vec<u8>) -> io::Result<()>> {
    part_size: usize,
    buf: Vec<u8>,
    next_part: u32,
    hasher: Sha256,
    total: u64,
    emit: F,
}

pub struct SinkSummary {
    pub total_bytes: u64,
    pub sha256_hex: String,
    pub parts: u32,
}

impl<F: FnMut(u32, Vec<u8>) -> io::Result<()>> PartSink<F> {
    /// `capacity_hint` caps the first allocation (small files don't need a full part).
    pub fn new(part_size: usize, capacity_hint: u64, emit: F) -> Self {
        let cap = (capacity_hint.min(part_size as u64)) as usize;
        PartSink {
            part_size,
            buf: Vec::with_capacity(cap),
            next_part: 1,
            hasher: Sha256::new(),
            total: 0,
            emit,
        }
    }

    fn flush_part(&mut self) -> io::Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }
        let cap = self.part_size;
        let part = std::mem::replace(&mut self.buf, Vec::with_capacity(cap));
        let n = self.next_part;
        self.next_part += 1;
        (self.emit)(n, part)
    }

    pub fn finish(mut self) -> io::Result<SinkSummary> {
        self.flush_part()?;
        Ok(SinkSummary {
            total_bytes: self.total,
            sha256_hex: hex::encode(self.hasher.finalize()),
            parts: self.next_part - 1,
        })
    }
}

impl<F: FnMut(u32, Vec<u8>) -> io::Result<()>> Write for PartSink<F> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let room = self.part_size - self.buf.len();
        let n = room.min(data.len());
        self.buf.extend_from_slice(&data[..n]);
        self.hasher.update(&data[..n]);
        self.total += n as u64;
        if self.buf.len() == self.part_size {
            self.flush_part()?;
        }
        Ok(n)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Encrypts `input` to `recipient`, writing ciphertext to `output`.
/// `progress` receives the number of plaintext bytes consumed after each read;
/// returning `Err` from it aborts (used for pause/cancel).
pub fn encrypt_stream<R: Read, W: Write>(
    mut input: R,
    recipient: &x25519::Recipient,
    output: W,
    mut progress: impl FnMut(u64) -> io::Result<()>,
) -> AppResult<W> {
    let enc = age::Encryptor::with_recipients(iter::once(recipient as &dyn age::Recipient))
        .map_err(|e| AppError::Crypto(e.to_string()))?;
    let mut w = enc.wrap_output(output)?;
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = match input.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e.into()),
        };
        w.write_all(&buf[..n])?;
        progress(n as u64)?;
    }
    Ok(w.finish()?)
}

/// Encrypts a small in-memory document (the manifest) to `recipient`.
pub fn encrypt_bytes(data: &[u8], recipient: &x25519::Recipient) -> AppResult<Vec<u8>> {
    encrypt_stream(data, recipient, Vec::new(), |_| Ok(()))
}

/// A reader that hashes everything read through it.
pub struct HashingReader<R> {
    inner: R,
    hasher: Sha256,
    pub bytes: u64,
}

impl<R: Read> HashingReader<R> {
    pub fn new(inner: R) -> Self {
        HashingReader { inner, hasher: Sha256::new(), bytes: 0 }
    }
    pub fn finalize_hex(self) -> String {
        hex::encode(self.hasher.finalize())
    }
}

impl<R: Read> Read for HashingReader<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.hasher.update(&buf[..n]);
        self.bytes += n as u64;
        Ok(n)
    }
}

/// Decrypts an age stream with `identity` into `output`. Returns plaintext bytes.
/// `progress` receives plaintext byte counts; returning `Err` aborts.
pub fn decrypt_stream<R: Read, W: Write>(
    input: R,
    identity: &x25519::Identity,
    mut output: W,
    mut progress: impl FnMut(u64) -> io::Result<()>,
) -> AppResult<u64> {
    let dec = age::Decryptor::new_buffered(BufReader::with_capacity(1 << 20, input))
        .map_err(|e| AppError::Crypto(format!("not a valid age file: {e}")))?;
    decrypt_with(dec, identity, &mut output, &mut progress)
}

fn decrypt_with<R: BufRead, W: Write>(
    dec: age::Decryptor<R>,
    identity: &x25519::Identity,
    output: &mut W,
    progress: &mut impl FnMut(u64) -> io::Result<()>,
) -> AppResult<u64> {
    let mut r = dec
        .decrypt(iter::once(identity as &dyn age::Identity))
        .map_err(|_| AppError::WrongKey)?;
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = match r.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted && e.to_string() != "cancelled" => continue,
            Err(e) if e.kind() == io::ErrorKind::InvalidData => {
                return Err(AppError::Integrity("ciphertext failed authentication".into()))
            }
            Err(e) => return Err(e.into()),
        };
        output.write_all(&buf[..n])?;
        total += n as u64;
        progress(n as u64)?;
    }
    Ok(total)
}

pub fn decrypt_bytes(data: &[u8], identity: &x25519::Identity) -> AppResult<Vec<u8>> {
    let mut out = Vec::new();
    decrypt_stream(data, identity, &mut out, |_| Ok(()))?;
    Ok(out)
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex::encode(Sha256::digest(data))
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

/// The encrypted manifest: the only place names, paths, sizes and mtimes exist.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Manifest {
    pub version: u32,
    pub vault_id: String,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ManifestFile {
    /// S3 object id holding this file's ciphertext.
    pub object_id: String,
    /// Relative path with `/` separators, e.g. `Foto 2019/ian/IMG_0001.jpg`.
    pub path: String,
    pub name: String,
    /// Plaintext size in bytes.
    pub size: u64,
    /// Modification time, Unix seconds.
    pub mtime: i64,
    /// SHA-256 of the ciphertext (hex), as sent at `complete`.
    pub sha256: String,
    pub ciphertext_size: u64,
}

pub const MANIFEST_VERSION: u32 = 1;

// ---------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------

/// Joins a manifest path onto `root`, refusing anything that could escape it:
/// absolute paths, `..`/`.` components, empty components, backslashes, drive
/// prefixes / ADS (`:`), NUL and other control characters.
pub fn safe_join(root: &Path, rel: &str) -> AppResult<PathBuf> {
    let bad = || AppError::Integrity(format!("unsafe path in manifest: {rel:?}"));
    if rel.is_empty() || rel.len() > 4096 || rel.starts_with('/') {
        return Err(bad());
    }
    let mut out = root.to_path_buf();
    for comp in rel.split('/') {
        if comp.is_empty()
            || comp == "."
            || comp == ".."
            || comp.contains('\\')
            || comp.contains(':')
            || comp.chars().any(|c| c.is_control())
        {
            return Err(bad());
        }
        let mut comps = Path::new(comp).components();
        match (comps.next(), comps.next()) {
            (Some(Component::Normal(_)), None) => out.push(comp),
            _ => return Err(bad()),
        }
    }
    if !out.starts_with(root) {
        return Err(bad());
    }
    Ok(out)
}

/// Creates the parent directories of `target` (which must be inside `root`),
/// refusing to traverse through symlinks that already exist under `root`.
pub fn create_parents_safely(root: &Path, target: &Path) -> AppResult<()> {
    let rel = target
        .strip_prefix(root)
        .map_err(|_| AppError::Integrity("path outside the destination".into()))?;
    let mut cur = root.to_path_buf();
    let comps: Vec<_> = rel.components().collect();
    for c in comps.iter().take(comps.len().saturating_sub(1)) {
        cur.push(c.as_os_str());
        match std::fs::symlink_metadata(&cur) {
            Ok(m) if m.file_type().is_symlink() => {
                return Err(AppError::Integrity(format!("refusing to write through a symlink: {}", cur.display())))
            }
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(AppError::Io(format!("not a directory: {}", cur.display()))),
            Err(_) => std::fs::create_dir(&cur)?,
        }
    }
    if let Ok(m) = std::fs::symlink_metadata(target) {
        if m.file_type().is_symlink() {
            return Err(AppError::Integrity(format!("refusing to overwrite a symlink: {}", target.display())));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    /// Deterministic pseudo-random bytes (no extra deps).
    fn data(len: usize, seed: u64) -> Vec<u8> {
        let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (0..len)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                (x >> 24) as u8
            })
            .collect()
    }

    /// Encrypt → cut into parts → reassemble → decrypt, checking size and SHA-256.
    fn round_trip(plain: &[u8], recipient: &x25519::Recipient, identity: &x25519::Identity, part_size: usize) -> usize {
        let mut parts: Vec<(u32, Vec<u8>)> = Vec::new();
        let sink = PartSink::new(part_size, ciphertext_size(plain.len() as u64), |n, b| {
            parts.push((n, b));
            Ok(())
        });
        let mut seen = 0u64;
        let sink = encrypt_stream(plain, recipient, sink, |n| {
            seen += n;
            Ok(())
        })
        .unwrap();
        let summary = sink.finish().unwrap();
        assert_eq!(seen, plain.len() as u64);
        let p = plain.len() as u64;
        assert!(summary.total_bytes <= ciphertext_size(p), "declared size must be an upper bound");
        assert!(summary.total_bytes >= ciphertext_size_min(p), "ciphertext smaller than possible");
        assert_eq!(summary.parts as usize, parts.len());

        // Every part but the last is exactly part_size; numbering is 1..=n.
        for (i, (n, b)) in parts.iter().enumerate() {
            assert_eq!(*n as usize, i + 1);
            if i + 1 < parts.len() {
                assert_eq!(b.len(), part_size);
            }
        }
        // Reassemble out of order to mimic parallel upload completion.
        let mut shuffled = parts.clone();
        shuffled.reverse();
        shuffled.sort_by_key(|(n, _)| *n);
        let joined: Vec<u8> = shuffled.into_iter().flat_map(|(_, b)| b).collect();
        assert_eq!(sha256_hex(&joined), summary.sha256_hex);

        // Decrypt through the hashing reader, as restore does.
        let mut hr = HashingReader::new(&joined[..]);
        let mut out = Vec::new();
        let n = decrypt_stream(&mut hr, identity, &mut out, |_| Ok(())).unwrap();
        assert_eq!(n as usize, plain.len());
        assert_eq!(out, plain);
        assert_eq!(hr.finalize_hex(), summary.sha256_hex);
        parts.len()
    }

    #[test]
    fn age_key_mode_round_trip_multi_chunk_multi_part() {
        // age mode: user-held identity, only the public key is used for encryption.
        let id = generate_identity();
        let file = identity_file_contents(&id, "test");
        let id2 = parse_identity(file.expose_secret()).unwrap();
        let rcpt = parse_recipient(&recipient_of(&id)).unwrap();
        assert!(identity_matches(&id2, &recipient_of(&id)));

        // ~1.3 MB: 20+ age chunks, cut into 256 KiB parts -> 6 parts.
        let plain = data(1_300_000, 7);
        let parts = round_trip(&plain, &rcpt, &id2, 256 * 1024);
        assert!(parts >= 5, "expected multiple parts, got {parts}");
    }

    #[test]
    fn passphrase_mode_round_trip_multi_chunk_multi_part() {
        // passphrase mode: generated identity, wrapped with scrypt, unwrapped on "another device".
        let id = generate_identity();
        let recipient = recipient_of(&id);
        let pass = SecretString::from("o parolă lungă și sigură".to_string());
        let wrapped = wrap_identity(&id, &pass).unwrap();
        assert!(wrapped.starts_with("-----BEGIN AGE ENCRYPTED FILE-----"));
        assert!(!wrapped.contains("AGE-SECRET-KEY"));

        let unwrapped = unwrap_identity(&wrapped, &pass).unwrap();
        assert!(identity_matches(&unwrapped, &recipient));
        let wrong = unwrap_identity(&wrapped, &SecretString::from("greșit".to_string()));
        assert!(matches!(wrong, Err(AppError::WrongKey)));

        let rcpt = parse_recipient(&recipient).unwrap();
        let plain = data(3 * 65536 + 123, 11);
        let parts = round_trip(&plain, &rcpt, &unwrapped, 64 * 1024);
        assert!(parts >= 3);
    }

    #[test]
    fn edge_sizes_and_part_boundaries() {
        let id = generate_identity();
        let rcpt = id.to_public();
        for len in [0usize, 1, 65535, 65536, 65537, 131072, 200_000] {
            let plain = data(len, len as u64);
            round_trip(&plain, &rcpt, &id, 65536);
            round_trip(&plain, &rcpt, &id, 1_000_000);
        }
    }

    #[test]
    fn large_streamed_file_with_bounded_buffers() {
        // 40 MiB streamed from a reader (never materialised as one Vec), 16 MiB parts
        // as the server's minimum part size. Parts are hashed and dropped immediately.
        struct Gen(u64, u64);
        impl Read for Gen {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                let n = (self.0.min(buf.len() as u64)) as usize;
                for (i, b) in buf[..n].iter_mut().enumerate() {
                    *b = ((self.1 + i as u64) % 251) as u8;
                }
                self.1 += n as u64;
                self.0 -= n as u64;
                Ok(n)
            }
        }
        let len = 40 * 1024 * 1024u64;
        let id = generate_identity();
        let rcpt = id.to_public();
        let dir = tempfile::tempdir().unwrap();
        let ct_path = dir.path().join("ct");
        let mut ct = std::fs::File::create(&ct_path).unwrap();
        let mut max_part = 0usize;
        let mut nparts = 0;
        let sink = PartSink::new(16 * 1024 * 1024, ciphertext_size(len), |_, b| {
            max_part = max_part.max(b.len());
            nparts += 1;
            ct.write_all(&b)
        });
        let summary = encrypt_stream(Gen(len, 0), &rcpt, sink, |_| Ok(())).unwrap().finish().unwrap();
        assert_eq!(nparts, 3);
        assert_eq!(max_part, 16 * 1024 * 1024);
        assert!(summary.total_bytes <= ciphertext_size(len) && summary.total_bytes >= ciphertext_size_min(len));

        let f = std::fs::File::open(&ct_path).unwrap();
        let mut hr = HashingReader::new(f);
        struct Check(u64, u64);
        impl Write for Check {
            fn write(&mut self, b: &[u8]) -> io::Result<usize> {
                for (i, x) in b.iter().enumerate() {
                    assert_eq!(*x, ((self.1 + i as u64) % 251) as u8);
                }
                self.1 += b.len() as u64;
                self.0 += b.len() as u64;
                Ok(b.len())
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }
        let mut chk = Check(0, 0);
        decrypt_stream(&mut hr, &id, &mut chk, |_| Ok(())).unwrap();
        assert_eq!(chk.0, len);
        assert_eq!(hr.finalize_hex(), summary.sha256_hex);
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        let id = generate_identity();
        let mut ct = encrypt_bytes(&data(200_000, 3), &id.to_public()).unwrap();
        let i = ct.len() - 1000;
        ct[i] ^= 1;
        assert!(decrypt_bytes(&ct, &id).is_err());
        // Truncation is detected too (missing final chunk).
        let ct2 = encrypt_bytes(&data(200_000, 3), &id.to_public()).unwrap();
        assert!(decrypt_bytes(&ct2[..ct2.len() - 70_000], &id).is_err());
        // And the wrong identity is refused.
        assert!(matches!(decrypt_bytes(&ct2, &generate_identity()), Err(AppError::WrongKey)));
    }

    #[test]
    fn manifest_round_trip() {
        let id = generate_identity();
        let m = Manifest {
            version: MANIFEST_VERSION,
            vault_id: "v1".into(),
            files: vec![ManifestFile {
                object_id: "o1".into(),
                path: "Foto 2019/ian/IMG 0001.jpg".into(),
                name: "IMG 0001.jpg".into(),
                size: 10,
                mtime: 1_700_000_000,
                sha256: "ab".into(),
                ciphertext_size: ciphertext_size(10),
            }],
        };
        let ct = encrypt_bytes(&serde_json::to_vec(&m).unwrap(), &id.to_public()).unwrap();
        assert!(!String::from_utf8_lossy(&ct).contains("IMG 0001"));
        let back: Manifest = serde_json::from_slice(&decrypt_bytes(&ct, &id).unwrap()).unwrap();
        assert_eq!(back, m);
    }

    #[test]
    fn safe_join_rejects_traversal() {
        let root = Path::new("/restore/root");
        assert_eq!(safe_join(root, "a/b/c.txt").unwrap(), PathBuf::from("/restore/root/a/b/c.txt"));
        assert!(safe_join(root, "Filmări brute/zi 1.mov").is_ok());
        for bad in [
            "", "/etc/passwd", "../x", "a/../../x", "a/./b", "a//b", "a/", "..", ".", "a\\..\\b", "C:/x", "C:x",
            "a/b\u{0}c", "a/\nb", "a/b:stream",
        ] {
            assert!(safe_join(root, bad).is_err(), "should reject {bad:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn refuses_to_write_through_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
        let target = safe_join(&root, "link/evil.txt").unwrap();
        assert!(create_parents_safely(&root, &target).is_err());
        let ok = safe_join(&root, "real/dir/file.txt").unwrap();
        create_parents_safely(&root, &ok).unwrap();
        assert!(root.join("real/dir").is_dir());
    }
}
