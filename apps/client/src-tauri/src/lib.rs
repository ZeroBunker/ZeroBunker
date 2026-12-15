//! ZeroBunker desktop app — Rust side (customer and storage provider modes). Platform
//! administration is a separate app (ZeroBunker Admin).
//!
//! The webview never sees tokens, passphrase-derived keys, secret keys or file bytes:
//! * `api`     — HTTP client + session (keychain-backed refresh token, transparent refresh)
//! * `crypto`  — age encryption, key wrapping, manifest, path safety
//! * `staging` — encrypted multipart uploads with persistence
//! * `restore` — verified download + decrypt
//! * `bundle`, `verify`, `jobs`, `provider_archive`, `provider_restore` — the storage
//!   provider's tape workflows (verified bundle download, verified restore upload)
//! * `commands` — the Tauri command surface used by the UI

// The contract mandates classic age X25519 recipients; age 0.13 marks them
// deprecated in favour of post-quantum hybrid keys (see report / contract note).
#![allow(deprecated)]

mod api;
mod bundle;
mod commands;
mod crypto;
#[cfg(test)]
mod e2e;
mod error;
mod jobs;
mod multiput;
mod pdf;
mod provider_archive;
mod provider_restore;
mod restore;
mod staging;
mod verify;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{Emitter, Manager};

/// Release builds talk to the public ZeroBunker server; debug builds to a local dev server.
#[cfg(not(debug_assertions))]
pub const DEFAULT_API_BASE: &str = "https://api.zerobunker.eu";
#[cfg(debug_assertions)]
pub const DEFAULT_API_BASE: &str = "http://localhost:8080";

pub struct AppState {
    pub api: Arc<api::Api>,
    pub staging: Arc<staging::Staging>,
    pub restores: Arc<restore::Restores>,
    /// Provider tape jobs (progress registry, archive downloads, restore uploads).
    pub jobs: Arc<jobs::Jobs>,
    pub archives: Arc<provider_archive::Archives>,
    pub provider_restores: Arc<provider_restore::Restores>,
    /// Identities unlocked in this session, by vault id. Memory only.
    pub keys: Mutex<HashMap<String, age::x25519::Identity>>,
}

/// API base URL: `ZEROBUNKER_API_URL` env var, else `api_base_url` in
/// `<app config dir>/config.json`, else http://localhost:8080.
fn api_base(config_dir: &std::path::Path) -> String {
    if let Ok(v) = std::env::var("ZEROBUNKER_API_URL") {
        if !v.trim().is_empty() {
            return v.trim().to_string();
        }
    }
    std::fs::read(config_dir.join("config.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .and_then(|v| v.get("api_base_url").and_then(|s| s.as_str()).map(str::to_string))
        .unwrap_or_else(|| DEFAULT_API_BASE.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let config_dir = app.path().app_config_dir().unwrap_or_else(|_| PathBuf::from("."));
            let data_dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            let _ = std::fs::create_dir_all(&data_dir);

            let api = Arc::new(api::Api::new(&api_base(&config_dir)));
            let h = handle.clone();
            api.set_on_signed_out(Arc::new(move || {
                let _ = h.emit("auth-signed-out", ());
            }));
            let h = handle.clone();
            let emit: staging::Emit = Arc::new(move |event: &str, payload: serde_json::Value| {
                let _ = h.emit(event, payload);
            });
            let staging = Arc::new(staging::Staging::new(api.clone(), data_dir.join("staging"), emit.clone()));
            let restores = Arc::new(restore::Restores::new(api.clone(), data_dir.join("restores"), emit.clone()));
            let jobs = Arc::new(jobs::Jobs::new(emit));
            let archives = Arc::new(provider_archive::Archives::new(api.clone(), jobs.clone(), data_dir.join("provider-archive")));
            let provider_restores = Arc::new(provider_restore::Restores::new(api.clone(), jobs.clone()));
            app.manage(AppState {
                api,
                staging,
                restores,
                jobs,
                archives,
                provider_restores,
                keys: Mutex::new(HashMap::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::auth_login,
            commands::auth_register,
            commands::auth_restore,
            commands::auth_logout,
            commands::account_delete,
            commands::api_request,
            commands::provider_set_storage,
            commands::provider_set_stripe,
            commands::provider_set_bitcoin,
            commands::pjob_archive_download,
            commands::pjob_archive_verify,
            commands::pjob_archive_status,
            commands::pjob_archive_cancel,
            commands::pjob_restore_verify,
            commands::pjob_restore_upload,
            commands::pjob_restore_status,
            commands::pjob_restore_cancel,
            commands::keys_create_passphrase,
            commands::keys_generate_age,
            commands::keys_check_recipient,
            commands::vault_unlock_passphrase,
            commands::vault_unlock_key_file,
            commands::vault_is_unlocked,
            commands::vault_lock,
            commands::vault_manifest,
            commands::staging_open,
            commands::staging_add_paths,
            commands::staging_snapshot,
            commands::staging_pause_item,
            commands::staging_resume_item,
            commands::staging_cancel_item,
            commands::staging_delete_item,
            commands::staging_prepare_seal,
            commands::staging_import_manifest,
            commands::staging_forget,
            commands::restore_download,
            commands::restore_progress,
            commands::restore_cancel,
            commands::save_code_pdf,
            commands::print_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ZeroBunker");
}
