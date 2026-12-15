// Typed API client. Every call goes through Rust (`api_request`), which holds the tokens,
// attaches the bearer token and refreshes it transparently. Paths are relative to /v1.

import { invoke } from "@tauri-apps/api/core";
import type {
  CreateVaultRequest,
  DeletionPreview,
  Extension,
  List,
  Locale,
  Manifest,
  Payment,
  PaymentMethod,
  Platform,
  ProviderPublic,
  Restore,
  RestoreLookup,
  RestoreProgress,
  RestoreSpeed,
  StagingSnapshot,
  StoredObject,
  Transfer,
  User,
  Vault,
} from "./types";

/** Error shape for both API errors (`{error:{code,message}}` + HTTP status) and local errors. */
export class AppError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    const o = e as { code: string; message: string; status?: number };
    return new AppError(o.code, o.message, o.status ?? 0);
  }
  return new AppError("internal", String(e));
}

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

function req<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return call<T>("api_request", { method, path, body: body ?? null });
}

/** Lists: follows `next_cursor` to return every item. */
async function listAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  const sep = path.includes("?") ? "&" : "?";
  for (let i = 0; i < 1000; i++) {
    const page: List<T> = await req<List<T>>(
      "GET",
      cursor ? `${path}${sep}limit=200&cursor=${encodeURIComponent(cursor)}` : `${path}${sep}limit=200`,
    );
    out.push(...page.items);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

const id = (s: string) => encodeURIComponent(s);

export const api = {
  // ---- Auth and account (token-issuing calls stay in Rust) ----
  login: (email: string, password: string, remember: boolean) =>
    call<User>("auth_login", { email, password, remember }),
  /** `provider` set = "furnizor" account: the server also creates a provider record in `draft`. */
  register: (
    email: string,
    password: string,
    name: string,
    locale: Locale,
    remember: boolean,
    provider?: { public_name: string; country: string },
  ) => call<User>("auth_register", { email, password, name, locale, remember, provider: provider ?? null }),
  restoreSession: () => call<User | null>("auth_restore"),
  logout: () => call<void>("auth_logout"),
  verifyEmail: (token: string) => req<null>("POST", "/auth/verify-email", { token }),
  resendVerification: () => req<null>("POST", "/auth/resend-verification"),
  forgotPassword: (email: string) => req<null>("POST", "/auth/password/forgot", { email }),
  resetPassword: (email: string, token: string, password: string) =>
    req<null>("POST", "/auth/password/reset", { email, token, password }),
  me: () => req<User>("GET", "/me"),
  updateMe: (patch: { name?: string; locale?: Locale }) => req<User>("PATCH", "/me", patch),
  changePassword: (current_password: string, new_password: string) =>
    req<null>("POST", "/me/password", { current_password, new_password }),
  deletionPreview: () => req<DeletionPreview>("GET", "/me/deletion-preview"),
  /** POST /me/delete through Rust, which on success also wipes the session (memory + keychain),
   * unlocked identities and saved upload/restore state. */
  deleteAccount: (password: string) => call<void>("account_delete", { password }),

  // ---- Platform limits and the public provider list ----
  platform: () => req<Platform>("GET", "/platform"),
  providers: async (): Promise<ProviderPublic[]> => (await req<List<ProviderPublic>>("GET", "/providers")).items,
  /** Turns this (customer) account into a draft provider. */
  becomeProvider: () => req<unknown>("POST", "/provider"),
  providerPublic: (providerId: string) => req<ProviderPublic>("GET", `/providers/${id(providerId)}`),

  // ---- Vaults ----
  /** One payment per chosen provider. */
  createVault: (body: CreateVaultRequest) => req<{ vault: Vault; payments: Payment[] }>("POST", "/vaults", body),
  /** Drop an unpaid copy while the vault waits for payment (at least one other copy must remain). */
  dropCopy: (vaultId: string, copyId: string) => req<Vault>("DELETE", `/vaults/${id(vaultId)}/copies/${id(copyId)}`),
  vaults: () => listAll<Vault>("/vaults"),
  vault: (vaultId: string) => req<Vault>("GET", `/vaults/${id(vaultId)}`),
  renameVault: (vaultId: string, name: string) => req<Vault>("PATCH", `/vaults/${id(vaultId)}`, { name }),
  deleteVault: (vaultId: string) => req<null>("DELETE", `/vaults/${id(vaultId)}`),
  extendVault: (vaultId: string, days: number) =>
    req<{ extension: Extension; payments: Payment[] }>("POST", `/vaults/${id(vaultId)}/extend`, { days }),
  objects: (vaultId: string) => listAll<StoredObject>(`/vaults/${id(vaultId)}/objects`),

  // ---- Seal and archive code ----
  /** Free and immediate (archiving is paid at creation): returns the sealed vault. */
  seal: (vaultId: string) => req<Vault>("POST", `/vaults/${id(vaultId)}/seal`),
  revealCode: (vaultId: string) => req<{ code: string }>("POST", `/vaults/${id(vaultId)}/archive-code/reveal`),
  ackCode: (vaultId: string) => req<null>("POST", `/vaults/${id(vaultId)}/archive-code/ack`),

  // ---- Payments ----
  payments: () => listAll<Payment>("/payments"),
  payment: (paymentId: string) => req<Payment>("GET", `/payments/${id(paymentId)}`),
  /** Card -> payment with checkout_url; Bitcoin -> payment with a quote. Also restarts a failed/expired payment. */
  setPaymentMethod: (paymentId: string, method: PaymentMethod) =>
    req<Payment>("POST", `/payments/${id(paymentId)}/method`, { method }),

  // ---- Restores ----
  lookupCode: (code: string) => req<RestoreLookup>("POST", "/restores/lookup", { code }),
  createRestore: (vault_id: string, code: string, copy_id: string, speed: RestoreSpeed) =>
    req<{ restore: Restore; payment: Payment }>("POST", "/restores", { vault_id, code, copy_id, speed }),
  restores: () => listAll<Restore>("/restores"),
  restore: (restoreId: string) => req<Restore>("GET", `/restores/${id(restoreId)}`),

  // ---- Transfers ----
  createTransfer: (vaultId: string, email: string) => req<Transfer>("POST", `/vaults/${id(vaultId)}/transfers`, { email }),
  transfers: (direction: "incoming" | "outgoing") => listAll<Transfer>(`/transfers?direction=${direction}`),
  acceptTransfer: (transferId: string) => req<Transfer | null>("POST", `/transfers/${id(transferId)}/accept`),
  declineTransfer: (transferId: string) => req<Transfer | null>("POST", `/transfers/${id(transferId)}/decline`),
  cancelTransfer: (transferId: string) => req<null>("DELETE", `/transfers/${id(transferId)}`),
};

/** Local (Rust) operations: keys, encrypted upload, restore download, documents. */
export const native = {
  appInfo: () => call<{ api_base_url: string; version: string }>("app_info"),

  createPassphraseKeys: (passphrase: string) =>
    call<{ recipient: string; wrapped_identity: string }>("keys_create_passphrase", { passphrase }),
  generateAgeKey: (label: string) => call<{ recipient: string; path: string } | null>("keys_generate_age", { label }),
  checkRecipient: (recipient: string) => call<string>("keys_check_recipient", { recipient }),

  unlockWithPassphrase: (v: Vault, passphrase: string) =>
    call<void>("vault_unlock_passphrase", {
      vaultId: v.id,
      recipient: v.recipient,
      wrappedIdentity: v.wrapped_identity ?? "",
      passphrase,
    }),
  unlockWithKeyFile: (v: Vault) => call<boolean>("vault_unlock_key_file", { vaultId: v.id, recipient: v.recipient }),
  isUnlocked: (vaultId: string) => call<boolean>("vault_is_unlocked", { vaultId }),
  lock: (vaultId: string) => call<void>("vault_lock", { vaultId }),
  manifest: (vaultId: string) => call<Manifest>("vault_manifest", { vaultId }),

  stagingOpen: (vaultId: string, recipient: string) => call<StagingSnapshot>("staging_open", { vaultId, recipient }),
  stagingAdd: (vaultId: string, paths: string[]) => call<StagingSnapshot>("staging_add_paths", { vaultId, paths }),
  stagingSnapshot: (vaultId: string) => call<StagingSnapshot>("staging_snapshot", { vaultId }),
  stagingPause: (vaultId: string, itemId: string) => call<StagingSnapshot>("staging_pause_item", { vaultId, itemId }),
  stagingResume: (vaultId: string, itemId: string) => call<StagingSnapshot>("staging_resume_item", { vaultId, itemId }),
  stagingCancel: (vaultId: string, itemId: string) => call<StagingSnapshot>("staging_cancel_item", { vaultId, itemId }),
  stagingDelete: (vaultId: string, itemId: string) => call<StagingSnapshot>("staging_delete_item", { vaultId, itemId }),
  stagingPrepareSeal: (vaultId: string) => call<StagingSnapshot>("staging_prepare_seal", { vaultId }),
  stagingImport: (vaultId: string) => call<StagingSnapshot>("staging_import_manifest", { vaultId }),
  stagingForget: (vaultId: string) => call<void>("staging_forget", { vaultId }),

  restoreDownload: (restoreId: string, vaultId: string, dest: string) =>
    call<void>("restore_download", { restoreId, vaultId, dest }),
  restoreProgress: (restoreId: string) => call<RestoreProgress | null>("restore_progress", { restoreId }),
  restoreCancel: (restoreId: string) => call<void>("restore_cancel", { restoreId }),

  saveCodePdf: (fileName: string, lines: { text: string; size: number; mono?: boolean; gap?: number }[]) =>
    call<boolean>("save_code_pdf", { fileName, lines }),
  print: () => call<void>("print_window"),
};
