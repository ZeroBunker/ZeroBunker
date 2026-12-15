// DEV ONLY: lets `npm run dev -w @zerobunker/client` render in a plain browser (no Tauri, no
// server) with fixture data shaped like V2-PROVIDERS.md, for visual review of the screens.
// Loaded from main.tsx only when import.meta.env.DEV and the page is not inside Tauri.
// `?as=client|provider|admin` picks the account; `?ready=1` shows a ready restore.

import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const now = Date.now();
const iso = (days: number) => new Date(now + days * 86_400_000).toISOString();
const params = new URLSearchParams(location.search);
const as = params.get("as") ?? "provider";

const pricing = (staging: number, archive: number, tiers: Record<string, number>) => ({
  currency: "EUR",
  staging_rate_cents_per_tb_day: staging,
  archive_rate_cents_per_tb: archive,
  restore_rates_cents_per_tb: tiers,
  restore_download_days: 7,
});
const hist = (first: string, tb: number, done: number, exp: number, incidents: unknown[] = []) => ({
  first_vault_at: first,
  sealed_bytes_total: tb * 1e12,
  verifications_done: done,
  verifications_expected: exp,
  incidents,
});

const providers = [
  { id: "p-kv", public_name: "Krakiun Vault", country: "RO", languages: ["ro", "en"], description: "serviciul principal", contact_email: "vault@krakiun.example", contact_phone: "+40 000 000 000", pricing: pricing(50, 5000, { h24: 6000, d7: 3000, d30: 1500 }), payment_methods: ["card", "bitcoin"], history: hist("2024-03-01", 86, 33, 33) },
  { id: "p-aa", public_name: "Alpen Archiv", country: "CH", languages: ["de", "en"], description: null, contact_email: "info@alpenarchiv.example", contact_phone: "+41 000 000 000", pricing: pricing(70, 6500, { d7: 3500 }), payment_methods: ["card", "bitcoin"], history: hist("2024-09-01", 140, 27, 27) },
  { id: "p-td", public_name: "Tirreno Dati", country: "IT", languages: ["it"], description: null, contact_email: "ciao@tirrenodati.example", contact_phone: null, pricing: pricing(55, 5200, { d7: 3000, d30: 1600 }), payment_methods: ["card"], history: hist("2025-01-01", 52, 23, 23) },
  { id: "p-fc", public_name: "Fjord Cold", country: "NO", languages: ["no", "en"], description: null, contact_email: "post@fjordcold.example", contact_phone: "+47 000 000 00", pricing: pricing(60, 5800, { h24: 7000, d7: 3200 }), payment_methods: ["card", "bitcoin"], history: hist("2024-06-01", 210, 29, 30, [{ id: "i1", occurred_at: "2025-11-04T00:00:00Z", summary: "O casetă deteriorată la transport", report_url_or_text: "O casetă LTO-9 s-a deteriorat la mutarea între depozite. O copie afectată; clientul a fost anunțat.", vault_copies_affected: 1 }]) },
  { id: "p-bk", public_name: "Baltic Keep", country: "EE", languages: ["et", "en"], description: null, contact_email: null, contact_phone: "+372 000 0000", pricing: pricing(45, 4400, { d30: 1200 }), payment_methods: ["bitcoin"], history: hist("2026-10-01", 3, 2, 2) },
];
const brief = (id: string) => {
  const p = providers.find((x) => x.id === id)!;
  return { id: p.id, public_name: p.public_name, country: p.country };
};
const copy = (id: string, pid: string, status: string, extra: Record<string, unknown> = {}) => {
  const p = providers.find((x) => x.id === pid)!;
  return {
    id,
    provider: brief(pid),
    status,
    price: { staging_cents: 350, archive_cents: p.pricing.archive_rate_cents_per_tb, total_cents: 350 + p.pricing.archive_rate_cents_per_tb },
    rates: p.pricing,
    payment_id: `pay-${id}`,
    uploaded_bytes: 412e9,
    uploaded_objects: 1200,
    archived_at: null,
    tapes: [],
    ...extra,
  };
};
const vaultBase = { key_mode: "age", recipient: "age1qyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqszqgpqyqs3290gq", wrapped_identity: null, object_count: 0, archive_code_acknowledged: true, active_restore_id: null, period_days: 7, expired_at: null, purge_at: null, sealed_at: null, archived_at: null, archive_bytes: null, archive_code_hint: null, created_at: iso(-3) };
const vaults = [
  { ...vaultBase, id: "v-open", name: "Arhiva foto 2019–2024", status: "open", quota_bytes: 1e12, used_bytes: 412e9, staging_expires_at: iso(5), copies: [copy("c1", "p-kv", "open"), copy("c2", "p-aa", "open"), copy("c3", "p-td", "open")] },
  { ...vaultBase, id: "v-pay", name: "Backup server 2026", status: "pending_payment", quota_bytes: 1e12, used_bytes: 0, staging_expires_at: null, copies: [copy("c4", "p-kv", "open"), copy("c5", "p-aa", "pending_payment"), copy("c6", "p-td", "pending_payment")] },
  { ...vaultBase, id: "v-a1", name: "Proiecte client 2023", status: "archived", quota_bytes: 1e12, used_bytes: 640e9, archive_bytes: 640e9, staging_expires_at: null, sealed_at: iso(-40), archived_at: iso(-35), archive_code_hint: "ZB-7F3A", copies: [copy("c7", "p-kv", "archived", { tapes: [{ label: "RO-000131", verified_at: iso(-14) }] }), copy("c8", "p-aa", "archived", { tapes: [{ label: "CH-000688", verified_at: iso(-14) }] }), copy("c9", "p-td", "archived", { tapes: [{ label: "IT-000052", verified_at: iso(-13) }] })] },
  { ...vaultBase, id: "v-a2", name: "Backup contabilitate", status: "archived", quota_bytes: 250e9, used_bytes: 85e9, archive_bytes: 85e9, staging_expires_at: null, sealed_at: iso(-60), archived_at: iso(-55), archive_code_hint: "ZB-91DE", copies: [copy("c10", "p-kv", "archived", { tapes: [{ label: "RO-000101", verified_at: iso(-14) }] })] },
  { ...vaultBase, id: "v-a3", name: "Filmări brute 2022", status: "archived", quota_bytes: 3e12, used_bytes: 2.1e12, archive_bytes: 2.1e12, staging_expires_at: null, sealed_at: iso(-90), archived_at: iso(-80), archive_code_hint: "ZB-2C81", active_restore_id: "r1", copies: [copy("c11", "p-kv", "archived", { tapes: [{ label: "RO-000090", verified_at: iso(-14) }] }), copy("c12", "p-fc", "archived", { tapes: [{ label: "NO-000412", verified_at: iso(-12) }] })] },
  { ...vaultBase, id: "v-s", name: "Arhiva foto 2019–2024 (sigilat)", status: "sealed", quota_bytes: 1e12, used_bytes: 412e9, archive_bytes: 412e9, staging_expires_at: null, sealed_at: iso(0), archive_code_hint: "ZB-7F3A", archive_code_acknowledged: false, copies: [copy("c13", "p-kv", "sealed"), copy("c14", "p-aa", "sealed"), copy("c15", "p-td", "archived", { tapes: [{ label: "IT-000077", verified_at: null }] })] },
];
const payment = (id: string, pid: string, status: string, method: string | null, extra: Record<string, unknown> = {}) => ({
  id, provider_id: pid, purpose: "vault", vault_id: "v-pay", vault_copy_id: id.replace("pay-", ""), restore_id: null,
  amount_cents: 5350, currency: "EUR", method, status, checkout_url: method === "card" ? "http://localhost:8080/v1/dev/pay/x" : null,
  bitcoin: null, methods_available: providers.find((x) => x.id === pid)!.payment_methods, review_reason: null, extension_id: null, expires_at: iso(0.04), created_at: iso(0), paid_at: status === "paid" ? iso(0) : null, ...extra,
});
const payments: Record<string, ReturnType<typeof payment>> = {
  "pay-c4": payment("pay-c4", "p-kv", "paid", "card"),
  "pay-c5": payment("pay-c5", "p-aa", "pending", "bitcoin", { bitcoin: { address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", amount_sats: 5945, rate: 9000000, expires_at: iso(0.02), txid: null, confirmations: 0, received_sats: 0, required_confirmations: 2, network: "testnet", status: "open", uri: "bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=0.00005945" } }),
  "pay-c6": payment("pay-c6", "p-td", "pending", null),
};
const user = { id: "u1", email: "andrei@exemplu.ro", name: "Andrei Popescu", locale: "ro", role: as === "admin" ? "admin" : "user", email_verified: true, provider: as === "client" ? null : { id: "p-kv", status: "approved" }, created_at: iso(-400) };
const myProvider = {
  id: "p-kv", owner_user_id: "u1", status: params.get("pstatus") ?? "approved", review_note: params.get("pstatus") === "rejected" ? "Verificarea stocării a eșuat." : null,
  public_name: "Krakiun Vault", country: "RO", languages: ["ro", "en"], description: "serviciul principal", contact_email: "vault@krakiun.example", contact_phone: "+40 000 000 000",
  pricing: providers[0]!.pricing,
  storage: { configured: true, endpoint: "https://fsn1.your-objectstorage.com", region: "fsn1", bucket: "zb-staging", force_path_style: false, access_key_hint: "Q7XZ", last_check: { ok: true, at: iso(-1) } },
  payments: { stripe: { configured: true, key_hint: "a1B2", last_check: { ok: true, at: iso(-1) } }, bitcoin: { configured: false, kind: null, hint: null } },
  verification: { last_verified_at: iso(-14), next_due_at: iso(17), overdue: false },
  history: providers[0]!.history, created_at: iso(-600), submitted_at: iso(-590), approved_at: iso(-580),
};
const restore = { id: "r1", vault_id: "v-a3", vault_copy_id: "c12", provider: brief("p-fc"), vault_name: "Filmări brute 2022", status: params.get("ready") ? "ready" : "in_progress", speed: "d7", price_cents: 6300, bytes: 2.1e12, paid_at: iso(-1), due_at: iso(6), ready_at: params.get("ready") ? iso(0) : null, download_expires_at: params.get("ready") ? iso(7) : null, created_at: iso(-1) };
const list = <T,>(items: T[]) => ({ items, next_cursor: null });
const snap = {
  vault_id: "v-open", running: true, total_bytes: 412e9, done_bytes: 380e9, files_total: 1200, files_done: 1100, files_pending: 100, manifest_dirty: false, manifest_uploaded: true, unknown_server_objects: 0, last_error: null,
  items: [
    { id: "i1", name: "Foto 2019", is_dir: true, file_count: 400, files_done: 400, files_failed: 0, total_bytes: 96e9, done_bytes: 96e9, status: "done", error: null },
    { id: "i2", name: "Foto 2020–2022", is_dir: true, file_count: 600, files_done: 600, files_failed: 0, total_bytes: 214e9, done_bytes: 214e9, status: "done", error: null },
    { id: "i3", name: "Video nuntă.mov", is_dir: false, file_count: 1, files_done: 1, files_failed: 0, total_bytes: 12e9, done_bytes: 12e9, status: "done", error: null },
    { id: "i4", name: "Foto 2023–2024", is_dir: true, file_count: 199, files_done: 99, files_failed: 0, total_bytes: 90e9, done_bytes: 58e9, status: "uploading", error: null },
  ],
  destinations: [
    { copy_id: "c1", files_total: 1200, files_done: 1200, total_bytes: 412e9, done_bytes: 412e9, files_failed: 0, last_error: null },
    { copy_id: "c2", files_total: 1200, files_done: 1040, total_bytes: 412e9, done_bytes: 358e9, files_failed: 0, last_error: null },
    { copy_id: "c3", files_total: 1200, files_done: 1200, total_bytes: 412e9, done_bytes: 412e9, files_failed: 0, last_error: null },
  ],
};

function api(method: string, path: string): unknown {
  const p = path.split("?")[0]!;
  if (p === "/me") return user;
  if (p === "/platform") return { size_tiers_gb: [250, 500, 1000, 2000, 5000], period_days: [7, 14, 30], max_providers_per_vault: 3, bitcoin_enabled: true, network: "testnet" };
  if (p === "/providers") return list(providers);
  if (p.startsWith("/providers/")) return providers.find((x) => x.id === p.split("/")[2]);
  if (p === "/provider") {
    if (as === "client") throw { code: "not_found", message: "not a provider", status: 404 };
    return myProvider;
  }
  if (p === "/provider/stats") return { hosted_bytes: 86e12, copies_by_status: { archived: 412, sealed: 3 }, income_by_month: [{ month: "2026-10", amount_cents: 182000 }, { month: "2026-11", amount_cents: 241500 }, { month: "2026-12", amount_cents: 96000 }] };
  if (p === "/vaults") return list(vaults);
  if (p.startsWith("/vaults/") && p.split("/").length === 3) return vaults.find((v) => v.id === p.split("/")[2]);
  if (p.startsWith("/payments/")) {
    const id = p.split("/")[2]!;
    if (p.endsWith("/method")) return { ...payments[id], method: "card", checkout_url: "http://localhost:8080/v1/dev/pay/x" };
    return payments[id];
  }
  if (p === "/payments") return list(Object.values(payments));
  if (p === "/restores") return list([restore]);
  if (p === "/restores/r1") return restore;
  if (p === "/restores/lookup")
    return { vault: { id: "v-a3", name: "Filmări brute 2022", archive_bytes: 2.1e12, sealed_at: iso(-90) }, copies: [{ id: "c11", copy_id: "c11", provider: brief("p-kv"), status: "archived", available: true, unavailable_reason: null, restore_rates_cents_per_tb: providers[0]!.pricing.restore_rates_cents_per_tb, restore_prices_cents: { h24: 12600, d7: 6300, d30: 3150 }, restore_download_days: 7, last_verified_at: iso(-14) }, { id: "c12", copy_id: "c12", provider: brief("p-fc"), status: "archived", available: true, unavailable_reason: null, restore_rates_cents_per_tb: providers[3]!.pricing.restore_rates_cents_per_tb, restore_prices_cents: { h24: 14700, d7: 6720 }, restore_download_days: 7, last_verified_at: iso(-12) }] };
  if (p.endsWith("/archive-code/reveal")) return { code: "ZB-7F3A-92QD-X4LM-08TR" };
  if (p.startsWith("/transfers")) return list([]);
  if (p === "/me/deletion-preview") return { deletable: false, reason: "provider_has_copies", provider_has_copies: true, vaults: 6, archived_vaults: 3, sealed_vaults: 1, staging_vaults: 1, unpaid_vaults: 1, restores_in_progress: 1, restores_ready: 0, pending_payments: 2, transfers_outgoing: 0, transfers_incoming: 0 };
  if (method === "GET") return list([]);
  return {};
}

function admin(path: string): unknown {
  const p = path.split("?")[0]!;
  if (p === "/stats") return { users: { total: 214, verified: 190, disabled: 2, deleted: 5 }, providers_by_status: { approved: 5, pending: 2, draft: 3 }, vaults_by_status: { open: 12, sealed: 4, archived: 160 }, archived_bytes: 491e12 };
  if (p === "/providers") return list([{ ...myProvider, id: "p-new", public_name: "Nordic Tape AB", country: "SE", status: "pending", submitted_at: iso(-1) }, myProvider]);
  if (p.startsWith("/providers/")) return { ...myProvider, id: "p-new", public_name: "Nordic Tape AB", country: "SE", status: "pending" };
  return list([]);
}

// `?real=1`: forward the API commands to a real dev server (http://localhost:8080, CORS allows :1420)
// so the screens can be checked against real data. Tokens live in this page's memory only (dev).
let token: string | null = sessionStorage.getItem("dev.token");
async function real(base: string, method: string, path: string, body: unknown): Promise<unknown> {
  const r = await fetch(`http://localhost:8080${base}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === null || body === undefined || method === "GET" ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  const json = text ? JSON.parse(text) : null;
  if (!r.ok) throw { code: json?.error?.code ?? "internal", message: json?.error?.message ?? r.statusText, status: r.status };
  return json;
}
async function realAuth(path: string, body: unknown) {
  const r = (await real("/v1", "POST", path, body)) as { user: unknown; access_token: string };
  token = r.access_token;
  sessionStorage.setItem("dev.token", token);
  return r.user;
}

function installReal() {
  mockWindows("main");
  mockIPC(async (cmd, payload) => {
    const a = (payload ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "auth_restore":
        if (!token) return null;
        try {
          return await real("/v1", "GET", "/me", null);
        } catch {
          return null;
        }
      case "auth_login":
        return realAuth("/auth/login", { email: a.email, password: a.password });
      case "auth_register":
        return realAuth("/auth/register", { email: a.email, password: a.password, name: a.name, locale: a.locale, provider: a.provider ?? undefined });
      case "auth_logout":
        token = null;
        sessionStorage.removeItem("dev.token");
        return null;
      case "api_request":
        return real("/v1", String(a.method), String(a.path), a.body);
      case "admin_request":
        return real("/admin/v1", String(a.method), String(a.path), a.body);
      case "provider_set_storage":
        return real("/v1", "PUT", "/provider/storage", { endpoint: a.endpoint, region: a.region, bucket: a.bucket, access_key: a.accessKey || undefined, secret_key: a.secretKey || undefined, force_path_style: a.forcePathStyle });
      case "provider_set_stripe":
        return real("/v1", "PUT", "/provider/payments/stripe", { restricted_key: a.restrictedKey });
      case "provider_set_bitcoin":
        return real("/v1", "PUT", "/provider/payments/bitcoin", a.kind === "xpub" ? { xpub: a.value } : { address: a.value });
      case "keys_check_recipient":
        return a.recipient;
      case "app_info":
        return { api_base_url: "http://localhost:8080 (browser dev)", version: "dev" };
      case "staging_open":
      case "staging_snapshot":
        return { ...snap, vault_id: a.vaultId, items: [], destinations: [], files_done: 0, files_pending: 0, running: false };
      case "vault_is_unlocked":
        return false;
      default:
        if (cmd.startsWith("plugin:event")) return 0;
        if (cmd === "plugin:opener|open_url") {
          window.open(String((a as { url?: string }).url), "_blank");
          return null;
        }
        return null;
    }
  });
}

export function installMockBackend() {
  if (params.get("real")) return installReal();
  mockWindows("main");
  mockIPC((cmd, payload) => {
    const a = (payload ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "auth_restore":
        return params.get("out") ? null : user;
      case "auth_login":
      case "auth_register":
        return user;
      case "app_info":
        return { api_base_url: "mock", version: "dev" };
      case "api_request":
        return api(String(a.method), String(a.path));
      case "admin_request":
        return admin(String(a.path));
      case "staging_open":
      case "staging_snapshot":
      case "staging_add_paths":
        return snap;
      case "vault_is_unlocked":
        return false;
      case "restore_progress":
        return null;
      case "pjob_archive_status":
        return { progress: null, saved: null };
      case "pjob_restore_status":
        return { progress: null, verified_folder: null };
      default:
        if (cmd.startsWith("plugin:event")) return 0;
        if (cmd.startsWith("plugin:")) return null;
        return null;
    }
  });
}
