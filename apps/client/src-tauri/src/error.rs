//! Error type shared by every Tauri command.
//!
//! Serialized to the webview as `{ code, message, status }`, mirroring the API
//! error shape (`{"error":{"code","message"}}`) so the UI can treat both the same.
//! Messages never contain passphrases, secret keys or tokens.

use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// Error returned by the ZeroBunker API (HTTP status + contract error body).
    #[error("{message}")]
    Api {
        status: u16,
        code: String,
        message: String,
    },
    #[error("network error: {0}")]
    Network(String),
    #[error("not signed in")]
    Unauthenticated,
    #[error("{0}")]
    Crypto(String),
    #[error("wrong key or passphrase")]
    WrongKey,
    #[error("{0}")]
    Io(String),
    #[error("{0}")]
    Invalid(String),
    #[error("integrity check failed: {0}")]
    Integrity(String),
    #[error("cancelled")]
    Cancelled,
    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &str {
        match self {
            AppError::Api { code, .. } => code,
            AppError::Network(_) => "network",
            AppError::Unauthenticated => "unauthenticated",
            AppError::Crypto(_) => "crypto",
            AppError::WrongKey => "wrong_key",
            AppError::Io(_) => "io",
            AppError::Invalid(_) => "invalid",
            AppError::Integrity(_) => "integrity",
            AppError::Cancelled => "cancelled",
            AppError::Internal(_) => "internal",
        }
    }

    pub fn status(&self) -> u16 {
        match self {
            AppError::Api { status, .. } => *status,
            AppError::Unauthenticated => 401,
            _ => 0,
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("AppError", 3)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.serialize_field("status", &self.status())?;
        st.end()
    }
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        if e.kind() == std::io::ErrorKind::Interrupted && e.to_string() == "cancelled" {
            return AppError::Cancelled;
        }
        AppError::Io(e.to_string())
    }
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        // Presigned URLs carry signatures (no user secrets); strip them anyway, and
        // include the cause chain so "error sending request" is actionable.
        let e = e.without_url();
        let mut msg = e.to_string();
        let mut src = std::error::Error::source(&e);
        while let Some(s) = src {
            msg.push_str(": ");
            msg.push_str(&s.to_string());
            src = s.source();
        }
        AppError::Network(msg)
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        AppError::Internal(format!("json: {e}"))
    }
}

impl From<tauri::Error> for AppError {
    fn from(e: tauri::Error) -> Self {
        AppError::Internal(e.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
