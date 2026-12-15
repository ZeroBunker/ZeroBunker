//! Tauri commands. Everything secret stays on this side: the UI gets users,
//! JSON from the API (never tokens), public keys, wrapped (encrypted) identities and
//! progress snapshots.

use age::secrecy::SecretString;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use zeroize::Zeroize;

use crate::api::ADMIN;
use crate::crypto;
use crate::jobs::Progress;
use crate::provider_archive::ArchiveStatus;
use crate::error::{AppError, AppResult};
use crate::pdf;
use crate::restore::RestoreProgress;
use crate::staging::{is_safe_id, Snapshot};
use crate::AppState;

fn check_id(id: &str) -> AppResult<()> {
    if is_safe_id(id) {
        Ok(())
    } else {
        Err(AppError::Invalid("bad id".into()))
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> AppResult<T> + Send + 'static) -> AppResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::Internal(e.to_string()))?
}

// ---------------------------------------------------------------------------
// App / auth
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn app_info(state: State<'_, AppState>) -> Value {
    json!({ "api_base_url": state.api.base(), "version": env!("CARGO_PKG_VERSION") })
}

#[tauri::command]
pub async fn auth_login(state: State<'_, AppState>, email: String, password: String, remember: bool) -> AppResult<Value> {
    state.api.login(&email, &password, remember).await
}

#[tauri::command]
pub async fn auth_register(
    state: State<'_, AppState>,
    email: String,
    password: String,
    name: String,
    locale: String,
    remember: bool,
    provider: Option<RegisterProvider>,
) -> AppResult<Value> {
    let provider = provider.map(|p| json!({ "public_name": p.public_name.trim(), "country": p.country.trim() }));
    state.api.register(&email, &password, &name, &locale, provider.as_ref(), remember).await
}

/// Registering as a storage provider: the public name and country of the draft provider.
#[derive(Deserialize)]
pub struct RegisterProvider {
    public_name: String,
    country: String,
}

#[tauri::command]
pub async fn auth_restore(state: State<'_, AppState>) -> AppResult<Value> {
    state.api.restore_session().await
}

#[tauri::command]
pub async fn auth_logout(state: State<'_, AppState>) -> AppResult<()> {
    state.keys.lock().unwrap().clear();
    state.api.logout().await
}

/// Deletes the account, then wipes everything this app kept for it: the session (memory and
/// keychain), unlocked identities, saved upload state and saved restore-download state.
/// Nothing is wiped if the server refuses (wrong password, rate limit...).
#[tauri::command]
pub async fn account_delete(state: State<'_, AppState>, password: String) -> AppResult<()> {
    state.api.delete_account(&password).await?;
    state.keys.lock().unwrap().clear();
    state.staging.forget_all();
    state.restores.forget_all();
    Ok(())
}

/// Generic API call for the typed TS client. Token-issuing endpoints are not
/// reachable from here (they go through the auth_* commands so tokens stay in Rust).
#[tauri::command]
pub async fn api_request(state: State<'_, AppState>, method: String, path: String, body: Option<Value>) -> AppResult<Value> {
    if !path.starts_with('/') || path.contains("..") || path.contains("//") || path.contains('#') || path.contains('\\') {
        return Err(AppError::Invalid("bad path".into()));
    }
    let bare = path.split('?').next().unwrap_or("");
    const TOKEN_PATHS: [&str; 5] = ["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout", "/me/delete"];
    if TOKEN_PATHS.contains(&bare) {
        return Err(AppError::Invalid("use the auth commands".into()));
    }
    if bare.starts_with("/admin") {
        return Err(AppError::Invalid("use admin_request".into()));
    }
    let method = parse_method(&method)?;
    if method == Method::PUT && SECRET_PATHS.contains(&bare.trim_end_matches('/')) {
        return Err(AppError::Invalid("use the provider credential commands".into()));
    }
    const PUBLIC: [&str; 2] = ["/auth/password/forgot", "/auth/password/reset"];
    if PUBLIC.contains(&bare) {
        state.api.call_public(method, &path, body.as_ref()).await
    } else {
        state.api.call(method, &path, body.as_ref()).await
    }
}

/// Provider endpoints whose PUT body carries a secret: only the dedicated commands below
/// may call them, so secrets never travel through the generic JSON passthrough.
const SECRET_PATHS: [&str; 3] = ["/provider/storage", "/provider/payments/stripe", "/provider/payments/bitcoin"];

fn parse_method(method: &str) -> AppResult<Method> {
    Ok(match method.to_ascii_uppercase().as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PATCH" => Method::PATCH,
        "PUT" => Method::PUT,
        "DELETE" => Method::DELETE,
        _ => return Err(AppError::Invalid("bad method".into())),
    })
}

/// Validates a path relative to `/admin/v1` coming from the webview.
pub fn admin_path(path: &str) -> AppResult<String> {
    let ok = path.starts_with('/')
        && !path.contains("..")
        && !path.contains("://")
        && !path.contains('#')
        && !path.contains('\\')
        && !path.chars().any(|c| c.is_control() || c == ' ');
    if !ok {
        return Err(AppError::Invalid("bad path".into()));
    }
    Ok(format!("{ADMIN}{path}"))
}

/// Platform-admin API call (`role = admin`; the server enforces it). Paths are relative to
/// `/admin/v1`.
#[tauri::command]
pub async fn admin_request(state: State<'_, AppState>, method: String, path: String, body: Option<Value>) -> AppResult<Value> {
    let full = admin_path(&path)?;
    let method = parse_method(&method)?;
    state.api.call(method, &full, body.as_ref()).await
}

// ---------------------------------------------------------------------------
// Provider credentials (write-only). The values go straight to the API: they are not
// stored, not logged, not echoed in errors (API errors carry only the server's message),
// and the request body is wiped from memory after sending.
// ---------------------------------------------------------------------------

/// Sends a secret-bearing body, then zeroizes every string in it.
async fn put_secret(state: &AppState, path: &str, mut body: Value) -> AppResult<Value> {
    let res = state.api.call(Method::PUT, path, Some(&body)).await;
    wipe_json(&mut body);
    // Never surface local error details that could quote the request.
    res.map_err(|e| match e {
        AppError::Api { .. } | AppError::Unauthenticated | AppError::Network(_) => e,
        _ => AppError::Internal("the request could not be sent".into()),
    })
}

fn wipe_json(v: &mut Value) {
    match v {
        Value::String(s) => s.zeroize(),
        Value::Object(m) => m.values_mut().for_each(wipe_json),
        Value::Array(a) => a.iter_mut().for_each(wipe_json),
        _ => {}
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn provider_set_storage(
    state: State<'_, AppState>,
    endpoint: String,
    region: String,
    bucket: String,
    mut access_key: String,
    mut secret_key: String,
    force_path_style: bool,
) -> AppResult<Value> {
    let body = json!({
        "endpoint": endpoint.trim(),
        "region": region.trim(),
        "bucket": bucket.trim(),
        "access_key": access_key.trim(),
        "secret_key": secret_key.trim(),
        "force_path_style": force_path_style,
    });
    access_key.zeroize();
    secret_key.zeroize();
    put_secret(&state, "/provider/storage", body).await
}

#[tauri::command]
pub async fn provider_set_stripe(state: State<'_, AppState>, mut restricted_key: String) -> AppResult<Value> {
    let body = json!({ "restricted_key": restricted_key.trim() });
    restricted_key.zeroize();
    put_secret(&state, "/provider/payments/stripe", body).await
}

/// `kind`: "xpub" (an extended public key; xpub/ypub/zpub) or "address" (a single address).
#[tauri::command]
pub async fn provider_set_bitcoin(state: State<'_, AppState>, kind: String, mut value: String) -> AppResult<Value> {
    let body = match kind.as_str() {
        "xpub" => json!({ "xpub": value.trim() }),
        "address" => json!({ "address": value.trim() }),
        _ => {
            value.zeroize();
            return Err(AppError::Invalid("kind must be xpub or address".into()));
        }
    };
    value.zeroize();
    put_secret(&state, "/provider/payments/bitcoin", body).await
}

// ---------------------------------------------------------------------------
// Provider tape jobs (archive: download → verify; restore: verify → upload)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn pjob_archive_download(state: State<'_, AppState>, job_id: String, folder: String) -> AppResult<()> {
    state.archives.start(job_id, folder)
}

#[tauri::command]
pub fn pjob_archive_verify(state: State<'_, AppState>, job_id: String, folder: String) -> AppResult<()> {
    state.archives.start_verify(job_id, folder)
}

#[tauri::command]
pub fn pjob_archive_status(state: State<'_, AppState>, job_id: String) -> ArchiveStatus {
    state.archives.status(&job_id)
}

#[tauri::command]
pub fn pjob_archive_cancel(state: State<'_, AppState>, job_id: String) {
    state.jobs.cancel("archive", &job_id);
}

#[tauri::command]
pub fn pjob_restore_verify(state: State<'_, AppState>, job_id: String, folder: String) -> AppResult<()> {
    state.provider_restores.start_verify(job_id, folder)
}

#[tauri::command]
pub fn pjob_restore_upload(state: State<'_, AppState>, job_id: String) -> AppResult<()> {
    state.provider_restores.start_upload(job_id)
}

#[tauri::command]
pub fn pjob_restore_status(state: State<'_, AppState>, job_id: String) -> Value {
    let progress: Option<Progress> = state.jobs.get("restore", &job_id).map(|j| j.snapshot());
    json!({ "progress": progress, "verified_folder": state.provider_restores.verified_folder(&job_id) })
}

#[tauri::command]
pub fn pjob_restore_cancel(state: State<'_, AppState>, job_id: String) {
    state.jobs.cancel("restore", &job_id);
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

#[derive(Serialize)]
pub struct PassphraseKeys {
    recipient: String,
    wrapped_identity: String,
}

/// passphrase mode: fresh identity, wrapped with the passphrase. The passphrase and
/// the identity are dropped when this returns.
#[tauri::command]
pub async fn keys_create_passphrase(passphrase: String) -> AppResult<PassphraseKeys> {
    if passphrase.chars().count() < 12 {
        return Err(AppError::Invalid("passphrase too short".into()));
    }
    let pass = SecretString::from(passphrase);
    blocking(move || {
        let id = crypto::generate_identity();
        let wrapped = crypto::wrap_identity(&id, &pass)?;
        // Self-check before the user relies on it.
        let back = crypto::unwrap_identity(&wrapped, &pass)?;
        if !crypto::identity_matches(&back, &crypto::recipient_of(&id)) {
            return Err(AppError::Crypto("key wrap self-check failed".into()));
        }
        Ok(PassphraseKeys { recipient: crypto::recipient_of(&id), wrapped_identity: wrapped })
    })
    .await
}

#[derive(Serialize)]
pub struct GeneratedKey {
    recipient: String,
    path: String,
}

/// age mode, "generate one": generates an identity and makes the user save the secret
/// key file through a native save dialog. Returns null if the user cancelled (the
/// identity is then discarded). The secret key never enters the webview.
#[tauri::command]
pub async fn keys_generate_age(app: AppHandle, label: String) -> AppResult<Option<GeneratedKey>> {
    let safe: String = label
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let file_name = format!("zerobunker-{}.agekey.txt", safe.trim_matches('-'));
    blocking(move || {
        let Some(fp) = app.dialog().file().set_file_name(&file_name).blocking_save_file() else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
        let id = crypto::generate_identity();
        let contents = crypto::identity_file_contents(&id, &label);
        write_secret_file(&path, age::secrecy::ExposeSecret::expose_secret(&contents).as_bytes())?;
        // Read back to make sure what is on disk is usable.
        let back = std::fs::read_to_string(&path)?;
        let parsed = crypto::parse_identity(&back)?;
        if !crypto::identity_matches(&parsed, &crypto::recipient_of(&id)) {
            return Err(AppError::Io("the saved key file could not be verified".into()));
        }
        Ok(Some(GeneratedKey { recipient: crypto::recipient_of(&id), path: path.to_string_lossy().to_string() }))
    })
    .await
}

fn write_secret_file(path: &std::path::Path, data: &[u8]) -> AppResult<()> {
    use std::io::Write;
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(data)?;
    f.sync_all()?;
    Ok(())
}

/// Validates and normalizes an age public key.
#[tauri::command]
pub fn keys_check_recipient(recipient: String) -> AppResult<String> {
    Ok(crypto::parse_recipient(&recipient)?.to_string())
}

#[tauri::command]
pub async fn vault_unlock_passphrase(
    state: State<'_, AppState>,
    vault_id: String,
    recipient: String,
    wrapped_identity: String,
    passphrase: String,
) -> AppResult<()> {
    check_id(&vault_id)?;
    let pass = SecretString::from(passphrase);
    let id = blocking(move || crypto::unwrap_identity(&wrapped_identity, &pass)).await?;
    if !crypto::identity_matches(&id, &recipient) {
        return Err(AppError::WrongKey);
    }
    state.keys.lock().unwrap().insert(vault_id, id);
    Ok(())
}

/// Lets the user pick their age key file (native dialog). Returns false if cancelled.
#[tauri::command]
pub async fn vault_unlock_key_file(app: AppHandle, state: State<'_, AppState>, vault_id: String, recipient: String) -> AppResult<bool> {
    check_id(&vault_id)?;
    let id = blocking(move || {
        let Some(fp) = app.dialog().file().blocking_pick_file() else {
            return Ok(None);
        };
        let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
        let meta = std::fs::metadata(&path)?;
        if meta.len() > 64 * 1024 {
            return Err(AppError::Invalid("that file is too large to be an age key".into()));
        }
        let text = SecretString::from(std::fs::read_to_string(&path)?);
        Ok(Some(crypto::parse_identity(age::secrecy::ExposeSecret::expose_secret(&text))?))
    })
    .await?;
    let Some(id) = id else { return Ok(false) };
    if !crypto::identity_matches(&id, &recipient) {
        return Err(AppError::WrongKey);
    }
    state.keys.lock().unwrap().insert(vault_id, id);
    Ok(true)
}

#[tauri::command]
pub fn vault_is_unlocked(state: State<'_, AppState>, vault_id: String) -> bool {
    state.keys.lock().unwrap().contains_key(&vault_id)
}

#[tauri::command]
pub fn vault_lock(state: State<'_, AppState>, vault_id: String) {
    state.keys.lock().unwrap().remove(&vault_id);
}

fn identity(state: &AppState, vault_id: &str) -> AppResult<age::x25519::Identity> {
    state
        .keys
        .lock()
        .unwrap()
        .get(vault_id)
        .cloned()
        .ok_or_else(|| AppError::Invalid("vault is locked".into()))
}

/// Decrypted manifest (paths, names, sizes, mtimes) for browsing.
#[tauri::command]
pub async fn vault_manifest(state: State<'_, AppState>, vault_id: String) -> AppResult<Value> {
    check_id(&vault_id)?;
    let id = identity(&state, &vault_id)?;
    state.restores.manifest_listing(&vault_id, &id).await
}

// ---------------------------------------------------------------------------
// Staging
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn staging_open(state: State<'_, AppState>, vault_id: String, recipient: String) -> AppResult<Snapshot> {
    state.staging.open(&vault_id, &recipient).await
}

#[tauri::command]
pub async fn staging_add_paths(state: State<'_, AppState>, vault_id: String, paths: Vec<String>) -> AppResult<Snapshot> {
    state.staging.add_paths(&vault_id, paths).await
}

#[tauri::command]
pub fn staging_snapshot(state: State<'_, AppState>, vault_id: String) -> AppResult<Snapshot> {
    state.staging.snapshot(&vault_id)
}

#[tauri::command]
pub fn staging_pause_item(state: State<'_, AppState>, vault_id: String, item_id: String) -> AppResult<Snapshot> {
    state.staging.pause_item(&vault_id, &item_id)
}

#[tauri::command]
pub fn staging_resume_item(state: State<'_, AppState>, vault_id: String, item_id: String) -> AppResult<Snapshot> {
    state.staging.resume_item(&vault_id, &item_id)
}

#[tauri::command]
pub async fn staging_cancel_item(state: State<'_, AppState>, vault_id: String, item_id: String) -> AppResult<Snapshot> {
    state.staging.cancel_item(&vault_id, &item_id).await
}

#[tauri::command]
pub async fn staging_delete_item(state: State<'_, AppState>, vault_id: String, item_id: String) -> AppResult<Snapshot> {
    state.staging.delete_item(&vault_id, &item_id).await
}

#[tauri::command]
pub async fn staging_prepare_seal(state: State<'_, AppState>, vault_id: String) -> AppResult<Snapshot> {
    state.staging.prepare_seal(&vault_id).await
}

#[tauri::command]
pub async fn staging_import_manifest(state: State<'_, AppState>, vault_id: String) -> AppResult<Snapshot> {
    let id = identity(&state, &vault_id)?;
    state.staging.import_manifest(&vault_id, &id).await
}

#[tauri::command]
pub fn staging_forget(state: State<'_, AppState>, vault_id: String) {
    state.staging.forget(&vault_id);
}

// ---------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn restore_download(state: State<'_, AppState>, restore_id: String, vault_id: String, dest: String) -> AppResult<()> {
    let id = identity(&state, &vault_id)?;
    state.restores.start(restore_id, vault_id, dest, id)
}

#[tauri::command]
pub fn restore_progress(state: State<'_, AppState>, restore_id: String) -> Option<RestoreProgress> {
    state.restores.progress(&restore_id)
}

#[tauri::command]
pub fn restore_cancel(state: State<'_, AppState>, restore_id: String) {
    state.restores.cancel(&restore_id);
}

// ---------------------------------------------------------------------------
// Archive code sheet
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct PdfLine {
    text: String,
    size: f32,
    #[serde(default)]
    mono: bool,
    #[serde(default)]
    gap: f32,
}

/// Renders the archive-code sheet to a PDF chosen by the user. Returns false if cancelled.
#[tauri::command]
pub async fn save_code_pdf(app: AppHandle, file_name: String, lines: Vec<PdfLine>) -> AppResult<bool> {
    let safe: String = file_name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ' ' { c } else { '-' })
        .collect();
    blocking(move || {
        let Some(fp) = app.dialog().file().add_filter("PDF", &["pdf"]).set_file_name(&safe).blocking_save_file() else {
            return Ok(false);
        };
        let path = fp.into_path().map_err(|e| AppError::Io(e.to_string()))?;
        let lines: Vec<pdf::Line> = lines
            .into_iter()
            .map(|l| pdf::Line { text: l.text, size: l.size.clamp(6.0, 48.0), mono: l.mono, gap_before: l.gap.clamp(0.0, 200.0) })
            .collect();
        write_secret_file(&path, &pdf::render(&lines))?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub fn print_window(window: WebviewWindow) -> AppResult<()> {
    Ok(window.print()?)
}

#[cfg(test)]
mod tests {
    use super::{admin_path, SECRET_PATHS};

    #[test]
    fn webview_paths_stay_under_the_admin_api() {
        assert_eq!(admin_path("/stats").unwrap(), "/admin/v1/stats");
        assert_eq!(admin_path("/vaults?status=open&q=a%20b").unwrap(), "/admin/v1/vaults?status=open&q=a%20b");
        for bad in ["stats", "/../v1/auth/refresh", "/x#y", "http://evil/x", "/a b", "/a\\b", "/a\nb"] {
            assert!(admin_path(bad).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn secret_paths_are_the_credential_endpoints() {
        assert_eq!(SECRET_PATHS.len(), 3);
        assert!(SECRET_PATHS.iter().all(|p| p.starts_with("/provider/")));
    }
}
