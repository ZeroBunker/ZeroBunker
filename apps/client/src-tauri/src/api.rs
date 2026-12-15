//! HTTP client for the ZeroBunker API (`/v1`), owned by the Rust side.
//!
//! * The access token lives only in memory here; the refresh token lives in the OS
//!   keychain (when "keep me signed in" is on) or only in memory (when it is off).
//!   Neither is ever handed to the webview.
//! * Requests transparently refresh the access token when it is about to expire or
//!   when the server answers 401, with a single in-flight refresh.

use std::sync::Arc;
use std::time::{Duration, Instant};

use reqwest::Method;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use tokio::sync::Mutex;

use crate::error::{AppError, AppResult};

const KEYCHAIN_SERVICE: &str = "com.zerobunker.app";

/// Platform-admin API prefix (absolute: not under `/v1`).
pub const ADMIN: &str = "/admin/v1";
/// Provider operations API, relative to `/v1`.
pub const PROVIDER: &str = "/provider";

#[derive(Default)]
struct Session {
    access: Option<String>,
    access_expires: Option<Instant>,
    refresh: Option<String>,
    remember: bool,
}

pub struct Api {
    pub http: reqwest::Client,
    base: String,
    session: Mutex<Session>,
    on_signed_out: std::sync::Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl Api {
    pub fn new(base: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("ZeroBunker/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(20))
            .pool_idle_timeout(Duration::from_secs(60))
            .build()
            .expect("http client");
        Api {
            http,
            base: base.trim_end_matches('/').to_string(),
            session: Mutex::new(Session::default()),
            on_signed_out: std::sync::Mutex::new(None),
        }
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn set_on_signed_out(&self, f: Arc<dyn Fn() + Send + Sync>) {
        *self.on_signed_out.lock().unwrap() = Some(f);
    }

    fn url(&self, path: &str) -> String {
        if path.starts_with("/admin/v1/") || path == ADMIN {
            format!("{}{}", self.base, path)
        } else {
            format!("{}/v1{}", self.base, path)
        }
    }

    fn keychain_entry(&self) -> Option<keyring::Entry> {
        keyring::Entry::new(KEYCHAIN_SERVICE, &format!("refresh_token@{}", self.base)).ok()
    }

    fn keychain_store(&self, token: &str) {
        if let Some(e) = self.keychain_entry() {
            if let Err(err) = e.set_password(token) {
                log::warn!("keychain store failed: {err}");
            }
        }
    }

    fn keychain_load(&self) -> Option<String> {
        self.keychain_entry().and_then(|e| e.get_password().ok())
    }

    fn keychain_clear(&self) {
        if let Some(e) = self.keychain_entry() {
            let _ = e.delete_credential();
        }
    }

    // -- raw request -------------------------------------------------------

    async fn send(&self, method: Method, path: &str, body: Option<&Value>, access: Option<&str>) -> AppResult<(u16, Value)> {
        let mut rb = self.http.request(method, self.url(path)).timeout(Duration::from_secs(60));
        if let Some(t) = access {
            rb = rb.bearer_auth(t);
        }
        if let Some(b) = body {
            rb = rb.json(b);
        }
        let resp = rb.send().await?;
        let status = resp.status().as_u16();
        let bytes = resp.bytes().await?;
        let value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(Value::Null)
        };
        if (200..300).contains(&status) {
            Ok((status, value))
        } else {
            let code = value
                .pointer("/error/code")
                .and_then(Value::as_str)
                .unwrap_or("http_error")
                .to_string();
            let message = value
                .pointer("/error/message")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("HTTP {status}"));
            Err(AppError::Api { status, code, message })
        }
    }

    // -- tokens --------------------------------------------------------------

    /// Applies an auth response `{user,access_token,refresh_token,expires_in}` and
    /// returns only the user (tokens stay here).
    async fn apply_auth(&self, v: Value, remember: Option<bool>) -> AppResult<Value> {
        let access = v.get("access_token").and_then(Value::as_str).map(str::to_string);
        let refresh = v.get("refresh_token").and_then(Value::as_str).map(str::to_string);
        let expires_in = v.get("expires_in").and_then(Value::as_u64).unwrap_or(900);
        let (Some(access), Some(refresh)) = (access, refresh) else {
            return Err(AppError::Internal("auth response without tokens".into()));
        };
        let mut s = self.session.lock().await;
        if let Some(r) = remember {
            s.remember = r;
        }
        s.access = Some(access);
        s.access_expires = Some(Instant::now() + Duration::from_secs(expires_in));
        if s.remember {
            self.keychain_store(&refresh);
        } else {
            self.keychain_clear();
        }
        s.refresh = Some(refresh);
        Ok(v.get("user").cloned().unwrap_or(Value::Null))
    }

    /// Returns a valid access token, refreshing if needed. `force` refreshes even
    /// if the current token looks valid (after a 401 with `stale` as the token used).
    async fn access_token(&self, stale: Option<&str>) -> AppResult<String> {
        let mut s = self.session.lock().await;
        let fresh = match (&s.access, s.access_expires) {
            (Some(a), Some(exp)) => exp > Instant::now() + Duration::from_secs(30) && stale != Some(a.as_str()),
            _ => false,
        };
        if fresh {
            return Ok(s.access.clone().unwrap());
        }
        // Someone else may have refreshed while we waited for the lock.
        if let (Some(a), Some(st)) = (&s.access, stale) {
            if a != st && s.access_expires.is_some_and(|e| e > Instant::now() + Duration::from_secs(30)) {
                return Ok(a.clone());
            }
        }
        let Some(refresh) = s.refresh.clone() else {
            return Err(AppError::Unauthenticated);
        };
        match self.send(Method::POST, "/auth/refresh", Some(&json!({ "refresh_token": refresh })), None).await {
            Ok((_, v)) => {
                let access = v.get("access_token").and_then(Value::as_str).map(str::to_string);
                let new_refresh = v.get("refresh_token").and_then(Value::as_str).map(str::to_string);
                let expires_in = v.get("expires_in").and_then(Value::as_u64).unwrap_or(900);
                let (Some(access), Some(new_refresh)) = (access, new_refresh) else {
                    return Err(AppError::Internal("refresh response without tokens".into()));
                };
                if s.remember {
                    self.keychain_store(&new_refresh);
                }
                s.refresh = Some(new_refresh);
                s.access = Some(access.clone());
                s.access_expires = Some(Instant::now() + Duration::from_secs(expires_in));
                Ok(access)
            }
            Err(AppError::Api { status, .. }) if status == 401 || status == 403 || status == 400 => {
                *s = Session::default();
                self.keychain_clear();
                drop(s);
                if let Some(cb) = self.on_signed_out.lock().unwrap().clone() {
                    cb();
                }
                Err(AppError::Unauthenticated)
            }
            Err(e) => Err(e),
        }
    }

    // -- public API ------------------------------------------------------------

    /// Authenticated JSON request with transparent refresh.
    pub async fn call(&self, method: Method, path: &str, body: Option<&Value>) -> AppResult<Value> {
        let token = self.access_token(None).await?;
        match self.send(method.clone(), path, body, Some(&token)).await {
            Err(AppError::Api { status: 401, .. }) => {
                let token2 = self.access_token(Some(&token)).await?;
                Ok(self.send(method, path, body, Some(&token2)).await?.1)
            }
            other => Ok(other?.1),
        }
    }

    pub async fn call_as<T: DeserializeOwned>(&self, method: Method, path: &str, body: Option<&Value>) -> AppResult<T> {
        let v = self.call(method, path, body).await?;
        serde_json::from_value(v).map_err(|e| AppError::Internal(format!("unexpected response for {path}: {e}")))
    }

    /// Unauthenticated request (forgot/reset password, pricing...).
    pub async fn call_public(&self, method: Method, path: &str, body: Option<&Value>) -> AppResult<Value> {
        Ok(self.send(method, path, body, None).await?.1)
    }

    /// Follows `next_cursor` and returns all items of a list endpoint.
    pub async fn list_all(&self, path: &str) -> AppResult<Vec<Value>> {
        let mut items = Vec::new();
        let mut cursor: Option<String> = None;
        let sep = if path.contains('?') { '&' } else { '?' };
        for _ in 0..1000 {
            let p = match &cursor {
                Some(c) => format!("{path}{sep}limit=200&cursor={}", urlencode(c)),
                None => format!("{path}{sep}limit=200"),
            };
            let v = self.call(Method::GET, &p, None).await?;
            if let Some(arr) = v.get("items").and_then(Value::as_array) {
                items.extend(arr.iter().cloned());
            } else if let Some(arr) = v.as_array() {
                items.extend(arr.iter().cloned());
                break;
            }
            cursor = v.get("next_cursor").and_then(Value::as_str).map(str::to_string);
            if cursor.is_none() {
                break;
            }
        }
        Ok(items)
    }

    /// Typed variant of `list_all`.
    pub async fn list_all_as<T: DeserializeOwned>(&self, path: &str) -> AppResult<Vec<T>> {
        self.list_all(path)
            .await?
            .into_iter()
            .map(|it| serde_json::from_value(it).map_err(|e| AppError::Internal(format!("unexpected item in {path}: {e}"))))
            .collect()
    }

    pub async fn login(&self, email: &str, password: &str, remember: bool) -> AppResult<Value> {
        let (_, v) = self
            .send(Method::POST, "/auth/login", Some(&json!({ "email": email, "password": password })), None)
            .await?;
        self.apply_auth(v, Some(remember)).await
    }

    /// `provider`: `{public_name, country}` when the person registers as a storage provider
    /// (the server then also creates a provider in `draft`).
    pub async fn register(
        &self,
        email: &str,
        password: &str,
        name: &str,
        locale: &str,
        provider: Option<&Value>,
        remember: bool,
    ) -> AppResult<Value> {
        let mut body = json!({ "email": email, "password": password, "name": name, "locale": locale });
        if let Some(p) = provider {
            body["provider"] = p.clone();
        }
        let (_, v) = self.send(Method::POST, "/auth/register", Some(&body), None).await?;
        self.apply_auth(v, Some(remember)).await
    }

    /// Restores a session from the keychain at startup. Returns the user or null.
    pub async fn restore_session(&self) -> AppResult<Value> {
        {
            let mut s = self.session.lock().await;
            if s.refresh.is_none() {
                match self.keychain_load() {
                    Some(r) => {
                        s.refresh = Some(r);
                        s.remember = true;
                    }
                    None => return Ok(Value::Null),
                }
            }
        }
        match self.call(Method::GET, "/me", None).await {
            Ok(user) => Ok(user),
            Err(AppError::Unauthenticated) => Ok(Value::Null),
            Err(e) => Err(e),
        }
    }

    /// Deletes the account (`POST /me/delete`). On success the local session is dropped from
    /// memory and the keychain without calling /auth/logout: the server deleted every session.
    pub async fn delete_account(&self, password: &str) -> AppResult<()> {
        self.call(Method::POST, "/me/delete", Some(&json!({ "password": password }))).await?;
        *self.session.lock().await = Session::default();
        self.keychain_clear();
        Ok(())
    }

    pub async fn logout(&self) -> AppResult<()> {
        let refresh = {
            let mut s = self.session.lock().await;
            let r = s.refresh.take();
            *s = Session::default();
            r
        };
        self.keychain_clear();
        if let Some(r) = refresh {
            // Best effort: the local session is gone either way.
            let _ = self.send(Method::POST, "/auth/logout", Some(&json!({ "refresh_token": r })), None).await;
        }
        Ok(())
    }
}

pub fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Network errors, 5xx, 429 and storage 403s (expired presigned URL) are worth retrying.
pub fn retryable(e: &AppError) -> bool {
    match e {
        AppError::Network(_) => true,
        AppError::Api { status, .. } => *status >= 500 || *status == 429 || *status == 403,
        _ => false,
    }
}

/// Retries an async operation with exponential backoff on network/5xx errors.
pub async fn with_retry<T, F, Fut>(attempts: u32, mut f: F) -> AppResult<T>
where
    F: FnMut(u32) -> Fut,
    Fut: std::future::Future<Output = AppResult<T>>,
{
    let mut delay = Duration::from_millis(500);
    let mut last = None;
    for i in 0..attempts {
        match f(i).await {
            Ok(v) => return Ok(v),
            Err(e) => {
                if !retryable(&e) {
                    return Err(e);
                }
                last = Some(e);
                tokio::time::sleep(delay).await;
                delay = (delay * 2).min(Duration::from_secs(20));
            }
        }
    }
    Err(last.unwrap_or_else(|| AppError::Internal("retry".into())))
}
