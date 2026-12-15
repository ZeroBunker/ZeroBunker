// Provider-side and platform-admin types (server/docs/ARCHITECTURE.md v2, api/openapi.yaml). Secrets are never
// returned by the API: only `configured` + a short hint.
import type { Payment, PaymentMethod, ProviderHistory, ProviderPricing, RestoreSpeed, VaultCopy, VaultStatus } from "./types";

export type ProviderStatus = "draft" | "pending" | "approved" | "rejected" | "suspended" | "delisted";

export interface CheckResult {
  ok: boolean;
  at: string;
  error?: string | null;
}

export interface ProviderStorage {
  configured: boolean;
  endpoint: string | null;
  region: string | null;
  bucket: string | null;
  force_path_style: boolean;
  access_key_hint: string | null;
  last_check: CheckResult | null;
}

export interface ProviderPayments {
  stripe: { configured: boolean; key_hint: string | null; last_check: CheckResult | null };
  bitcoin: { configured: boolean; kind: "xpub" | "address" | null; hint: string | null; network?: string | null };
}

export interface ProviderVerification {
  last_verified_at: string | null;
  next_due_at: string | null;
  overdue: boolean;
}

/** GET /provider (own) and GET /admin/v1/providers/{id} (full view, never secrets). */
export interface Provider {
  id: string;
  owner_user_id: string;
  status: ProviderStatus;
  review_note: string | null;
  public_name: string;
  country: string;
  languages: string[];
  description: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  pricing: ProviderPricing | null;
  storage: ProviderStorage;
  payments: ProviderPayments;
  verification: ProviderVerification;
  history: ProviderHistory;
  created_at: string;
  submitted_at: string | null;
  approved_at: string | null;
  /** What `POST /provider/submit` still needs (server-computed). */
  missing_for_submit: SubmitPart[];
  /** Convenience (may be derived client-side from `payments`). */
  payment_methods?: PaymentMethod[];
}

export type SubmitPart = "profile" | "pricing" | "storage" | "payments";

/** GET /admin/v1/providers[/{id}]: provider + owner identity. */
export interface AdminProvider extends Provider {
  owner_email: string;
  deleted_at: string | null;
}

// ---------------------------------------------------------------------------
// Provider operations (/v1/provider/...). Tape, archive-job and restore-job shapes follow v1
// (ARCHITECTURE.md "Admin") but belong to one provider and one vault copy; a provider never sees
// vault names, owner identity or e-mail (V2-PROVIDERS "Provider operations").
// ---------------------------------------------------------------------------

export interface List<T> {
  items: T[];
  next_cursor: string | null;
}

/** PUT /provider body (partial). */
export interface ProviderProfileInput {
  public_name?: string;
  country?: string;
  languages?: string[];
  description?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  pricing?: ProviderPricing;
}

export interface TapeCopy {
  id: string;
  tape_id: string;
  /** Provider's own tape label (unique per provider). */
  tape_label: string;
  tape_location?: string | null;
  vault_id: string;
  copy_id: string;
  archive_bytes: number | null;
  position: string;
  notes: string;
  verified_at: string | null;
  created_at: string;
  /** The vault's owner deleted the account: dead data until the tape is recycled. */
  orphaned_at: string | null;
}

export interface Tape {
  id: string;
  label: string;
  generation: string;
  capacity_bytes: number;
  used_bytes: number;
  copy_count: number;
  orphaned_bytes: number;
  orphaned_copy_count: number;
  location: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  copies?: TapeCopy[];
}

export interface TapeInput {
  label: string;
  generation: string;
  capacity_bytes: number;
  location: string;
  notes: string;
}

export type CancelReason = "account_deleted" | "copy_lost" | string;

export type ArchiveJobStatus = "queued" | "claimed" | "done" | "failed" | "cancelled";
export const ARCHIVE_JOB_STATUSES: ArchiveJobStatus[] = ["queued", "claimed", "failed", "done", "cancelled"];

export interface ArchiveJob {
  id: string;
  vault_id: string;
  copy_id: string;
  /** Status of the vault copy this job archives (e.g. "lost" after a declared loss). */
  copy_status: string;
  status: ArchiveJobStatus;
  archive_bytes: number | null;
  object_count: number;
  sealed_at: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  completed_at: string | null;
  failure_reason: string | null;
  cancel_reason: CancelReason | null;
  cancelled_at: string | null;
  created_at: string;
  tapes: TapeCopy[];
}

export type RestoreJobStatus = "pending_payment" | "queued" | "in_progress" | "ready" | "expired" | "failed" | "cancelled";
export const RESTORE_JOB_STATUSES: RestoreJobStatus[] = ["queued", "in_progress", "ready", "failed", "expired", "cancelled"];

export interface RestoreJob {
  id: string;
  vault_id: string;
  copy_id: string;
  copy_status: string;
  status: RestoreJobStatus;
  speed: RestoreSpeed;
  price_cents: number;
  bytes: number;
  paid_at: string | null;
  due_at: string | null;
  ready_at: string | null;
  download_expires_at: string | null;
  created_at: string;
  claimed_by: string | null;
  claimed_at: string | null;
  failure_reason: string | null;
  cancel_reason: CancelReason | null;
  cancelled_at: string | null;
}

export interface RestoreJobObject {
  id: string;
  kind: "data";
  size: number;
  sha256: string;
  status: "pending" | "uploading" | "complete";
}

export interface RestoreJobDetail extends RestoreJob {
  /** Tape copies of this vault copy. */
  tapes: TapeCopy[];
  objects: RestoreJobObject[];
}

/** GET /provider/stats. */
export interface ProviderStats {
  hosted_bytes: number;
  staging_used_bytes: number;
  copies_by_status: Partial<Record<string, number>>;
  income_by_month: { month: string; amount_cents: number; payments: number }[];
  archive_jobs: { queued: number; claimed: number; failed: number };
  restore_jobs: { queued: number; in_progress: number; overdue: number };
  tapes: number;
  payments_needing_review: number;
}

/** GET /provider/copies item: a vault copy hosted by this provider. */
export interface HostedCopy {
  id: string;
  vault_id: string;
  status: string;
  quota_bytes: number;
  archive_bytes: number | null;
  total_cents: number;
  created_at: string;
  opened_at: string | null;
  sealed_at: string | null;
  archived_at: string | null;
  lost_at: string | null;
  orphaned: boolean;
  tapes: TapeCopy[];
}

/** Bitcoin quote details as the provider sees them (superset of the customer view). */
export interface ProviderBitcoin {
  address: string;
  amount_sats: number;
  rate: number;
  expires_at: string;
  txid?: string | null;
  confirmations: number;
  received_sats?: number | null;
  required_confirmations?: number;
  network?: string;
  uri?: string;
  status?: string;
}

/** GET /provider/payments item: payment + review fields (no customer identity). */
export type ProviderPayment = Omit<Payment, "bitcoin"> & {
  bitcoin?: ProviderBitcoin | null;
  review_reason?: "underpaid" | "late" | "superseded_quote" | null;
  reviewed_at: string | null;
  review_note: string | null;
  extension_id?: string | null;
};

/** POST /provider/verification body. */
export type VerificationInput =
  | { all_available: true }
  | { lost: { vault_copy_id: string; summary: string; report: string }[] };

// ---- Local (Rust) job progress -------------------------------------------------

export type JobPhase = "idle" | "preparing" | "downloading" | "verifying" | "uploading" | "done" | "failed" | "cancelled";
export const RUNNING_PHASES: JobPhase[] = ["preparing", "downloading", "verifying", "uploading"];

export interface JobProgress {
  kind: "archive" | "restore";
  job_id: string;
  op: "download" | "verify" | "upload";
  phase: JobPhase;
  folder: string;
  files_total: number;
  files_done: number;
  files_skipped: number;
  bytes_total: number;
  bytes_done: number;
  current: string[];
  failures: { id: string; reason: string }[];
  extra_files: string[];
  server_verified: number;
  error: string | null;
  started_at_ms: number;
  finished_at_ms: number | null;
}

export interface ArchiveSaved {
  job_id: string;
  vault_id: string;
  root: string;
  bundle_dir: string;
  objects_total: number;
  verified: Record<string, unknown>;
}

export interface ArchiveStatusInfo {
  progress: JobProgress | null;
  saved: ArchiveSaved | null;
}

export interface RestoreStatusInfo {
  progress: JobProgress | null;
  verified_folder: string | null;
}

// ---------------------------------------------------------------------------
// Platform admin (/admin/v1)
// ---------------------------------------------------------------------------

export interface AdminUser {
  provider?: { id: string; status: ProviderStatus } | null;
  id: string;
  email: string;
  name: string;
  locale: "ro" | "en";
  role: "user" | "admin";
  email_verified: boolean;
  created_at: string;
  disabled: boolean;
  vault_count: number;
  deleted_at: string | null;
}

export interface AdminVault {
  id: string;
  name: string;
  status: VaultStatus;
  key_mode: "passphrase" | "age";
  quota_bytes: number;
  used_bytes: number;
  object_count: number;
  period_days: number;
  staging_expires_at: string | null;
  archive_bytes: number | null;
  sealed_at: string | null;
  archived_at: string | null;
  archive_code_hint: string | null;
  active_restore_id: string | null;
  created_at: string;
  owner_id: string;
  owner_email: string;
  purged_at: string | null;
  deleted_at: string | null;
  owner_deleted_at: string | null;
  total_price_cents?: number;
  copies: VaultCopy[];
}

/** Restore as returned in the admin vault detail (customer `restore` shape). */
export interface AdminRestore {
  id: string;
  vault_id: string;
  copy_id: string;
  provider: { id: string; public_name: string; country: string } | null;
  status: string;
  speed: RestoreSpeed;
  price_cents: number;
  bytes: number;
  paid_at: string | null;
  due_at: string | null;
  ready_at: string | null;
  failure_reason: string | null;
  created_at: string;
}

export interface AdminVaultDetail {
  vault: AdminVault;
  archive_jobs: (ArchiveJob & { provider_id?: string })[];
  restores: AdminRestore[];
}

export interface AdminPayment extends Payment {
  user_id: string;
  user_email: string;
  card_gateway?: string | null;
  card_ref?: string | null;
  reviewed_at?: string | null;
}

export interface AdminStats {
  users?: { total: number; verified: number; disabled: number; deleted: number };
  providers_by_status?: Partial<Record<ProviderStatus, number>>;
  vaults_by_status?: Partial<Record<VaultStatus, number>>;
  copies_by_status?: Partial<Record<string, number>>;
  vaults_by_copies?: Partial<Record<string, number>>;
  staging_used_bytes?: number;
  archived_bytes?: number;
  orphaned_tape_bytes?: number;
  payments_paid_cents_total?: number;
  payments_paid_cents_30d?: number;
  archive_jobs?: Partial<Record<string, number>>;
  restore_jobs?: Partial<Record<string, number>>;
  incidents?: number;
  tapes?: number;
  payments_needing_review?: number;
}

export interface AuditEntry {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown> | null;
  ip: string | null;
  created_at: string;
}

/** PUT /admin/v1/platform. */
export interface PlatformInput {
  size_tiers_gb: number[];
  period_days: number[];
  max_providers_per_vault: number;
}
