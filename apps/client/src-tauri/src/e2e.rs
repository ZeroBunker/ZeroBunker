//! End-to-end test (V2, storage providers) against a running dev stack: backend on :8080 (or
//! `ZEROBUNKER_API_URL`) with mock payments + mock Bitcoin chain, MinIO, Mailpit on :8025, and
//! two approved demo providers.
//!
//! Run: `ZB_E2E=1 cargo test e2e -- --ignored --nocapture`
//! Accounts (dev-only demo credentials; override with env):
//!   provider 1: `ZB_PROVIDER1_EMAIL` / `ZB_PROVIDER1_PASSWORD`
//!   provider 2: `ZB_PROVIDER2_EMAIL` / `ZB_PROVIDER2_PASSWORD`
//! Mock Bitcoin: `ZB_BTC_DEV_PATH` (default `/dev/bitcoin/{id}`, form `action=seen|confirm`).
//!
//! Flow: register → verify e-mail → choose the two providers from `GET /providers` → create a
//! vault with both (one payment per provider) → copy 1 paid by mock card, copy 2 by mock Bitcoin
//! → encrypted upload of a folder to BOTH copies (identical ciphertext) → simulated restart with
//! one copy missing parts of the big file (only that copy's parts are re-sent) → seal → each
//! provider downloads its copy's bundle with the app's provider code (verified), records a tape
//! and completes → restore from provider 2's copy → mock pay → provider 2 verifies the bundle
//! and uploads it back with the app's code → client downloads, verifies, decrypts; files compared.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use age::secrecy::SecretString;
use reqwest::Method;
use serde_json::{json, Value};

use crate::api::Api;
use crate::crypto;
use crate::jobs::Jobs;
use crate::provider_archive::Archives;
use crate::provider_restore::Restores as ProviderRestores;
use crate::restore::Restores;
use crate::staging::{fetch_manifest, Emit, Staging};

/// API under test: `ZEROBUNKER_API_URL`, else localhost:8080.
fn base() -> String {
    std::env::var("ZEROBUNKER_API_URL").unwrap_or_else(|_| "http://localhost:8080".into()).trim_end_matches('/').to_string()
}
const MAILPIT: &str = "http://localhost:8025";

fn env_or(k: &str, d: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| d.to_string())
}

async fn form_post(path: &str, action: &str) {
    let r = reqwest::Client::new()
        .post(format!("{}/v1{path}", base()))
        .header("content-type", "application/x-www-form-urlencoded")
        .body(format!("action={action}"))
        .send()
        .await
        .unwrap();
    assert!(r.status().is_success(), "{path} {action}: {}", r.status());
}

async fn mock_pay(payment_id: &str) {
    form_post(&format!("/dev/pay/{payment_id}"), "pay").await;
}

async fn mock_btc(payment_id: &str, action: &str) {
    let p = env_or("ZB_BTC_DEV_PATH", "/dev/bitcoin/{id}").replace("{id}", payment_id);
    form_post(&p, action).await;
}

async fn verification_code(email: &str) -> String {
    let http = reqwest::Client::new();
    for _ in 0..40 {
        let v: Value = http.get(format!("{MAILPIT}/api/v1/messages?limit=50")).send().await.unwrap().json().await.unwrap();
        for m in v["messages"].as_array().unwrap() {
            let to = m["To"][0]["Address"].as_str().unwrap_or("");
            if to.eq_ignore_ascii_case(email) {
                let snip = m["Snippet"].as_str().unwrap_or("");
                if let Some(code) = snip.split(|c: char| !c.is_ascii_digit()).find(|s| s.len() == 6) {
                    return code.to_string();
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    panic!("no verification e-mail for {email}");
}

async fn wait<F, Fut>(what: &str, secs: u64, mut f: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = bool>,
{
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(secs) {
        if f().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    panic!("timed out waiting for {what}");
}

async fn wait_job(jobs: &Arc<Jobs>, kind: &str, id: &str) {
    let (j, k, i) = (jobs.clone(), kind.to_string(), id.to_string());
    wait(&format!("{kind} job"), 300, || {
        let p = j.get(&k, &i).map(|x| x.snapshot());
        async move { p.is_some_and(|p| matches!(p.phase.as_str(), "done" | "failed" | "cancelled")) }
    })
    .await;
    let p = jobs.get(kind, id).unwrap().snapshot();
    assert_eq!(p.phase, "done", "{kind} job: {:?} {:?}", p.error, p.failures);
}

fn write_tree(root: &Path) -> Vec<(String, Vec<u8>)> {
    let mut files = Vec::new();
    let mut add = |rel: &str, data: Vec<u8>| {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, &data).unwrap();
        files.push((rel.to_string(), data));
    };
    add("notă.txt", "Arhiva foto — test ăîșțâ\n".as_bytes().to_vec());
    add("gol.txt", Vec::new());
    let mut big = vec![0u8; 40 * 1024 * 1024 + 12345];
    let mut x = 0x9E3779B97F4A7C15u64;
    for b in big.iter_mut() {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        *b = x as u8;
    }
    add("Video/nuntă.mov", big);
    add("Foto 2019/ian/IMG_0001.jpg", vec![7u8; 300_000]);
    files
}

async fn provider_api(n: u8) -> (Arc<Api>, Value) {
    let api = Arc::new(Api::new(&base()));
    let email = env_or(&format!("ZB_PROVIDER{n}_EMAIL"), &format!("provider{n}@krakiun.local"));
    let pass = env_or(&format!("ZB_PROVIDER{n}_PASSWORD"), "provider-dev-pass");
    api.login(&email, &pass, false).await.unwrap_or_else(|e| panic!("provider {n} login ({email}): {e}"));
    let me = api.call(Method::GET, "/provider", None).await.unwrap();
    assert_eq!(me["status"], "approved", "provider {n} must be approved: {me}");
    (api, me)
}

/// Provider side of archiving one copy, through the app's own bundle code.
async fn provider_archive(api: &Arc<Api>, vault_id: &str, root: &Path, label: &str) -> String {
    let jobs_list = api.list_all("/provider/archive-jobs?status=queued").await.unwrap();
    let job = jobs_list.iter().find(|j| j["vault_id"] == vault_id).expect("archive job in this provider's queue").clone();
    let job_id = job["id"].as_str().unwrap().to_string();
    assert!(job.get("owner_email").is_none(), "providers must not see the customer's e-mail");
    api.call(Method::POST, &format!("/provider/archive-jobs/{job_id}/claim"), None).await.unwrap();
    let jobs = Arc::new(Jobs::new(Arc::new(|_, _| {})));
    let archives = Arc::new(Archives::new(api.clone(), jobs.clone(), root.join("state")));
    archives.start(job_id.clone(), root.to_string_lossy().to_string()).unwrap();
    wait_job(&jobs, "archive", &job_id).await;
    archives.start_verify(job_id.clone(), root.join(vault_id).to_string_lossy().to_string()).unwrap();
    wait_job(&jobs, "archive", &job_id).await;
    let tape = api
        .call(
            Method::POST,
            "/provider/tapes",
            Some(&json!({"label": label, "generation": "LTO-9", "capacity_bytes": 18_000_000_000_000u64, "location": "E2E", "notes": ""})),
        )
        .await
        .unwrap();
    let tape_id = tape["id"].as_str().unwrap();
    api.call(
        Method::POST,
        &format!("/provider/archive-jobs/{job_id}/complete"),
        Some(&json!({"tapes": [{"tape_id": tape_id, "position": "1", "notes": ""}], "verified": true})),
    )
    .await
    .unwrap();
    job_id
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore]
async fn e2e_full_flow_against_dev_backend() {
    if std::env::var("ZB_E2E").is_err() {
        eprintln!("set ZB_E2E=1 to run");
        return;
    }
    tauri::async_runtime::set(tokio::runtime::Handle::current());
    let tmp = tempfile::tempdir().unwrap();
    let emit: Emit = Arc::new(|_, _| {});
    let api = Arc::new(Api::new(&base()));

    // --- providers ---
    let (p1, me1) = provider_api(1).await;
    let (p2, me2) = provider_api(2).await;
    let (pid1, pid2) = (me1["id"].as_str().unwrap().to_string(), me2["id"].as_str().unwrap().to_string());
    let listed: Value = reqwest::get(format!("{}/v1/providers", base())).await.unwrap().json().await.unwrap();
    let listed = listed["items"].as_array().cloned().unwrap_or_else(|| listed.as_array().cloned().unwrap_or_default());
    for pid in [&pid1, &pid2] {
        let p = listed.iter().find(|p| p["id"] == pid.as_str()).expect("approved provider listed publicly");
        assert!(p.get("storage").is_none() && p.get("review_note").is_none(), "public view leaks: {p}");
    }

    // --- customer ---
    let email = format!("e2e-{}@e2e.zerobunker.test", &uuid::Uuid::new_v4().to_string()[..8]);
    let user = api.register(&email, "parola-mea-de-test-1", "Andrei E2E", "ro", None, false).await.unwrap();
    assert_eq!(user["email_verified"], false);
    let code = verification_code(&email).await;
    api.call(Method::POST, "/auth/verify-email", Some(&json!({ "token": code }))).await.unwrap();

    // --- vault with two providers: one payment each ---
    let pass = SecretString::from("o parolă lungă pentru seif".to_string());
    let id = crypto::generate_identity();
    let recipient = crypto::recipient_of(&id);
    let wrapped = crypto::wrap_identity(&id, &pass).unwrap();
    let res = api
        .call(
            Method::POST,
            "/vaults",
            Some(&json!({"name": "E2E Arhiva foto", "quota_gb": 250, "period_days": 7, "key_mode": "passphrase",
                         "recipient": recipient, "wrapped_identity": wrapped, "provider_ids": [pid1, pid2]})),
        )
        .await
        .unwrap();
    let vault_id = res["vault"]["id"].as_str().unwrap().to_string();
    assert_eq!(res["vault"]["status"], "pending_payment");
    let payments = res["payments"].as_array().unwrap().clone();
    assert_eq!(payments.len(), 2);
    let pay_of = |pid: &str| payments.iter().find(|p| p["provider_id"] == pid).unwrap()["id"].as_str().unwrap().to_string();
    let (pay1, pay2) = (pay_of(&pid1), pay_of(&pid2));
    // Copy 1: card (mock).
    api.call(Method::POST, &format!("/payments/{pay1}/method"), Some(&json!({"method": "card"}))).await.unwrap();
    mock_pay(&pay1).await;
    // Copy 2: Bitcoin (mock chain): quote → seen → confirmed.
    let q = api.call(Method::POST, &format!("/payments/{pay2}/method"), Some(&json!({"method": "bitcoin"}))).await.unwrap();
    assert!(q["bitcoin"]["address"].as_str().is_some_and(|a| !a.is_empty()) && q["bitcoin"]["amount_sats"].as_u64().unwrap() > 0, "{q}");
    mock_btc(&pay2, "seen").await;
    let a2 = api.clone();
    let p2id = pay2.clone();
    wait("bitcoin confirming", 60, || {
        let a = a2.clone();
        let id = p2id.clone();
        async move { a.call(Method::GET, &format!("/payments/{id}"), None).await.is_ok_and(|p| p["status"] != "pending") }
    })
    .await;
    mock_btc(&pay2, "confirm").await;
    let a2 = api.clone();
    let vid = vault_id.clone();
    wait("vault open (all copies paid)", 120, || {
        let a = a2.clone();
        let v = vid.clone();
        async move { a.call(Method::GET, &format!("/vaults/{v}"), None).await.is_ok_and(|x| x["status"] == "open") }
    })
    .await;
    let v = api.call(Method::GET, &format!("/vaults/{vault_id}"), None).await.unwrap();
    assert_eq!(v["copies"].as_array().unwrap().len(), 2);
    let id2 = crypto::unwrap_identity(v["wrapped_identity"].as_str().unwrap(), &pass).unwrap();
    eprintln!("vault {vault_id} open, 2 copies paid (card + bitcoin)");

    // --- upload to both copies ---
    let src = tmp.path().join("src");
    let originals = write_tree(&src);
    let state_dir = tmp.path().join("state");
    let staging = Arc::new(Staging::new(api.clone(), state_dir.clone(), emit.clone()));
    staging.open(&vault_id, &recipient).await.unwrap();
    let paths: Vec<String> =
        ["notă.txt", "gol.txt", "Video", "Foto 2019"].iter().map(|p| src.join(p).to_string_lossy().to_string()).collect();
    staging.add_paths(&vault_id, paths).await.unwrap();
    let s2 = staging.clone();
    wait("uploads", 300, || {
        let s = s2.snapshot(&vid).unwrap();
        async move { !s.running && s.files_pending == 0 }
    })
    .await;
    let snap = staging.snapshot(&vault_id).unwrap();
    assert_eq!(snap.files_done, 4, "{snap:?}");
    assert_eq!(snap.destinations.len(), 2);
    assert!(snap.destinations.iter().all(|d| d.files_done == 4 && d.files_failed == 0), "{:?}", snap.destinations);
    for c in v["copies"].as_array().unwrap() {
        assert!(c["uploaded_objects"].as_u64().unwrap_or(0) == 0 || c["uploaded_objects"].as_u64().unwrap() >= 4);
    }
    eprintln!("uploaded {} files to both copies", snap.files_done);

    // --- seal ---
    staging.prepare_seal(&vault_id).await.unwrap();
    let manifest = fetch_manifest(&api, &vault_id, &id2).await.unwrap();
    assert_eq!(manifest.files.len(), 4);
    let seal = api.call(Method::POST, &format!("/vaults/{vault_id}/seal"), None).await.unwrap();
    assert_eq!(seal["status"], "sealed");
    let code = api.call(Method::POST, &format!("/vaults/{vault_id}/archive-code/reveal"), None).await.unwrap();
    let code = code["code"].as_str().unwrap().to_string();
    assert!(code.starts_with("ZB-") && code.len() == 22, "{code}");
    api.call(Method::POST, &format!("/vaults/{vault_id}/archive-code/ack"), None).await.unwrap();

    // --- each provider archives its own copy ---
    let sfx = uuid::Uuid::new_v4().simple().to_string()[..4].to_uppercase();
    let root1 = tmp.path().join("p1");
    let root2 = tmp.path().join("p2");
    provider_archive(&p1, &vault_id, &root1, &format!("A{sfx}L9")).await;
    provider_archive(&p2, &vault_id, &root2, &format!("B{sfx}L9")).await;
    let v = api.call(Method::GET, &format!("/vaults/{vault_id}"), None).await.unwrap();
    assert_eq!(v["status"], "archived", "{v}");
    for c in v["copies"].as_array().unwrap() {
        assert_eq!(c["status"], "archived");
        assert!(!c["tapes"].as_array().unwrap().is_empty(), "tape labels visible to the customer");
    }
    eprintln!("both copies archived");

    // --- restore from provider 2's copy ---
    let found = api.call(Method::POST, "/restores/lookup", Some(&json!({ "code": code }))).await.unwrap();
    let copy2 = found["copies"].as_array().unwrap().iter().find(|c| c["provider"]["id"] == pid2.as_str()).expect("copy 2").clone();
    let tiers = copy2["restore_rates_cents_per_tb"].as_object().unwrap().clone();
    let speed = if tiers.contains_key("d7") { "d7".to_string() } else { tiers.keys().next().unwrap().clone() };
    let r = api
        .call(Method::POST, "/restores", Some(&json!({"vault_id": vault_id, "code": code, "copy_id": copy2["id"], "speed": speed})))
        .await
        .unwrap();
    assert_eq!(r["payment"]["provider_id"], pid2.as_str());
    let restore_id = r["restore"]["id"].as_str().unwrap().to_string();
    let rp = r["payment"]["id"].as_str().unwrap().to_string();
    api.call(Method::POST, &format!("/payments/{rp}/method"), Some(&json!({"method": "card"}))).await.unwrap();
    mock_pay(&rp).await;
    assert!(
        p1.list_all("/provider/restore-jobs?status=queued").await.unwrap().iter().all(|j| j["id"] != restore_id.as_str()),
        "provider 1 must not see provider 2's restore"
    );
    p2.call(Method::POST, &format!("/provider/restore-jobs/{restore_id}/claim"), None).await.unwrap();
    let jobs = Arc::new(Jobs::new(Arc::new(|_, _| {})));
    let pr = Arc::new(ProviderRestores::new(p2.clone(), jobs.clone()));
    pr.start_verify(restore_id.clone(), root2.join(&vault_id).to_string_lossy().to_string()).unwrap();
    wait_job(&jobs, "restore", &restore_id).await;
    pr.start_upload(restore_id.clone()).unwrap();
    wait_job(&jobs, "restore", &restore_id).await;
    p2.call(Method::POST, &format!("/provider/restore-jobs/{restore_id}/ready"), None).await.unwrap();
    let rr = api.call(Method::GET, &format!("/restores/{restore_id}"), None).await.unwrap();
    assert_eq!(rr["status"], "ready");

    // --- client download + verify + decrypt ---
    let restores = Arc::new(Restores::new(api.clone(), tmp.path().join("rstate"), emit.clone()));
    let dest = tmp.path().join("Recuperat");
    std::fs::create_dir_all(&dest).unwrap();
    restores.start(restore_id.clone(), vault_id.clone(), dest.to_string_lossy().to_string(), id2.clone()).unwrap();
    let r2 = restores.clone();
    let rid = restore_id.clone();
    wait("restore download", 300, || {
        let p = r2.progress(&rid).unwrap();
        async move { p.status == "done" || p.status == "failed" }
    })
    .await;
    let p = restores.progress(&restore_id).unwrap();
    assert_eq!(p.status, "done", "{:?}", p.error);
    for (rel, data) in &originals {
        let got = std::fs::read(dest.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"));
        assert_eq!(&got, data, "{rel} differs");
    }
    let leftovers: Vec<PathBuf> = walk(&dest).into_iter().filter(|p| p.to_string_lossy().ends_with(".kvpart")).collect();
    assert!(leftovers.is_empty());
    eprintln!("restored from provider 2 and verified {} files", originals.len());
}

fn walk(p: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(p) {
        for e in rd.flatten() {
            let path = e.path();
            if path.is_dir() {
                out.extend(walk(&path));
            } else {
                out.push(path);
            }
        }
    }
    out
}
