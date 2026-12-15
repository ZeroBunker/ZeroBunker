// Types mirroring server/docs/V2-PROVIDERS.md (+ ARCHITECTURE.md for what V2 leaves unchanged). Money: integer euro cents.
// Sizes: bytes. Timestamps: RFC 3339 UTC strings. IDs: UUID strings.

export type Locale = "ro" | "en";

export interface User {
  id: string;
  email: string;
  name: string;
  locale: Locale;
  role: "user" | "admin";
  email_verified: boolean;
  /** The provider this account owns, if any (provider mode). */
  provider: { id: string; status: string } | null;
  created_at: string;
}

/** GET /me/deletion-preview: what deleting the account would do right now. */
export interface DeletionPreview {
  /** false for platform admins and for providers that still host copies. */
  deletable: boolean;
  reason: null | "admin_account" | "provider_has_copies";
  provider_has_copies: boolean;
  /** Vaults not deleted yet; the next four split them by state. */
  vaults: number;
  /** On tape: become permanently unrecoverable. */
  archived_vaults: number;
  /** Sealed (archiving paid) but not on tape yet. */
  sealed_vaults: number;
  /** Open or expired: data in temporary space. */
  staging_vaults: number;
  unpaid_vaults: number;
  /** Paid restores queued or in progress: cancelled without refund. */
  restores_in_progress: number;
  /** Restores ready to download: the prepared copies are deleted. */
  restores_ready: number;
  pending_payments: number;
  transfers_outgoing: number;
  transfers_incoming: number;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export interface List<T> {
  items: T[];
  next_cursor: string | null;
}

/** GET /platform: platform limits (replaces v1 GET /pricing). */
export interface Platform {
  size_tiers_gb: number[];
  period_days: number[];
  max_providers_per_vault: number;
  bitcoin_enabled: boolean;
  network: "mainnet" | "testnet";
  currency: "EUR";
  min_charge_cents: number;
  bitcoin_confirmations: number;
  bitcoin_quote_minutes: number;
}

export type RestoreRates = Partial<Record<RestoreSpeed, number>>;

/** A provider's prices (V2-PROVIDERS "Provider.pricing"). */
export interface ProviderPricing {
  currency: "EUR";
  /** null only on a provider's own draft price list (public lists and copies always carry rates). */
  staging_rate_cents_per_tb_day: number;
  archive_rate_cents_per_tb: number;
  /** Only the ENABLED restore tiers (non-empty subset of h24, d7, d30). */
  restore_rates_cents_per_tb: RestoreRates;
  restore_download_days: number;
}

export type PaymentMethod = "card" | "bitcoin";

export interface ProviderIncident {
  id: string;
  occurred_at: string;
  summary: string;
  report_url_or_text: string;
  vault_copies_affected: number;
  /** Platform admin's annotation, when present. */
  admin_note: string | null;
  annotated_at: string | null;
}

export interface ProviderHistory {
  first_vault_at: string | null;
  sealed_bytes_total: number;
  verifications_done: number;
  verifications_expected: number;
  incidents: ProviderIncident[];
}

/** GET /providers: the public view of an approved provider. */
export interface ProviderPublic {
  id: string;
  public_name: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** BCP-47 tags. */
  languages: string[];
  description: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  pricing: ProviderPricing;
  payment_methods: PaymentMethod[];
  history: ProviderHistory;
  /** Approved now (GET /providers/{id} also serves providers that were approved before). */
  listed: boolean;
  approved_at: string | null;
}

export interface ProviderBrief {
  id: string;
  public_name: string;
  country: string;
}

export type VaultStatus =
  | "pending_payment"
  | "open"
  | "sealed"
  | "archived"
  | "expired"
  | "deleted";

export type CopyStatus = "pending_payment" | "open" | "sealed" | "archived" | "lost" | "cancelled";

export interface VaultCopy {
  id: string;
  provider: ProviderBrief;
  status: CopyStatus;
  /** Snapshot at creation. */
  price: { staging_cents: number; archive_cents: number; total_cents: number };
  /** Provider pricing snapshot at creation, incl. restore tiers. */
  rates: ProviderPricing;
  payment_id: string | null;
  payment_status: PaymentStatus | null;
  payment_methods: PaymentMethod[];
  uploaded_bytes: number;
  uploaded_objects: number;
  opened_at: string | null;
  archived_at: string | null;
  lost_at: string | null;
  /** Customer-visible tape ids, once archived. */
  tapes: { label: string; verified_at: string | null }[];
}

export type KeyMode = "passphrase" | "age";

export interface Vault {
  id: string;
  name: string;
  status: VaultStatus;
  key_mode: KeyMode;
  recipient: string;
  wrapped_identity: string | null;
  quota_bytes: number;
  used_bytes: number;
  object_count: number;
  staging_expires_at: string | null;
  /** Actual bytes sealed (null until seal). */
  archive_bytes: number | null;
  sealed_at: string | null;
  archived_at: string | null;
  archive_code_hint: string | null;
  archive_code_acknowledged: boolean;
  active_restore_id: string | null;
  created_at: string;
  period_days: number;
  expired_at: string | null;
  /** When an expired vault's staging data will be deleted. */
  purge_at: string | null;
  /** Sum of the non-cancelled copies' prices. */
  total_price_cents: number;
  pending_extension: Extension | null;
  copies: VaultCopy[];
}

export interface Extension {
  id: string;
  days: number;
  status: "pending" | "applied" | "cancelled";
  created_at: string;
  applied_at: string | null;
}

export interface CreateVaultRequest {
  name: string;
  quota_gb: number;
  period_days: number;
  key_mode: KeyMode;
  recipient: string;
  wrapped_identity?: string | null;
  /** 1..max_providers_per_vault distinct approved providers. */
  provider_ids: string[];
}

export type PaymentPurpose = "vault" | "staging_extend" | "restore";
export type PaymentStatus = "pending" | "confirming" | "paid" | "failed" | "expired" | "needs_review";

export interface BitcoinQuote {
  address: string;
  amount_sats: number;
  /** Integer euro CENTS per BTC used for the quote. */
  rate: number;
  expires_at: string;
  txid: string | null;
  confirmations: number;
  received_sats: number;
  required_confirmations: number;
  network: "mainnet" | "testnet";
  /** BIP21 URI (for the QR code). */
  uri: string;
  status: "open" | "seen" | "confirmed" | "expired" | "superseded" | "reviewed";
}

export interface Payment {
  id: string;
  provider_id: string;
  purpose: PaymentPurpose;
  vault_id: string | null;
  vault_copy_id: string | null;
  restore_id: string | null;
  extension_id: string | null;
  amount_cents: number;
  currency: string;
  method: PaymentMethod | null;
  status: PaymentStatus;
  checkout_url: string | null;
  bitcoin: BitcoinQuote | null;
  /** Empty while the provider is suspended. */
  methods_available: PaymentMethod[];
  review_reason: null | "underpaid" | "late" | "superseded_quote";
  expires_at: string | null;
  created_at: string;
  paid_at: string | null;
}

export interface StoredObject {
  id: string;
  kind: "data" | "manifest";
  size: number;
  sha256: string | null;
  status: "uploading" | "complete";
  created_at: string;
}

export type RestoreSpeed = "h24" | "d7" | "d30";
export type RestoreStatus = "pending_payment" | "queued" | "in_progress" | "ready" | "expired" | "failed" | "cancelled";

export interface Restore {
  id: string;
  vault_id: string;
  /** The copy (and provider) restored from. */
  copy_id: string;
  vault_copy_id: string;
  provider: ProviderBrief;
  payment_id: string | null;
  failure_reason: string | null;
  vault_name: string;
  status: RestoreStatus;
  speed: RestoreSpeed;
  price_cents: number;
  bytes: number;
  paid_at: string | null;
  due_at: string | null;
  ready_at: string | null;
  download_expires_at: string | null;
  created_at: string;
}

export interface RestoreLookup {
  vault: { id: string; name: string; archive_bytes: number; sealed_at: string; status: VaultStatus };
  /** Copies to restore from (lost and cancelled ones are not offered). */
  copies: {
    id: string;
    copy_id: string;
    provider: ProviderBrief;
    status: "sealed" | "archived";
    available: boolean;
    unavailable_reason: null | "provider_suspended";
    restore_rates_cents_per_tb: RestoreRates;
    restore_prices_cents: RestoreRates;
    restore_download_days: number;
    last_verified_at: string | null;
  }[];
}

export type TransferStatus = "pending" | "accepted" | "declined" | "cancelled" | "expired";

export interface Transfer {
  id: string;
  vault_id: string;
  vault_name: string;
  archive_bytes: number;
  from_email: string;
  to_email: string;
  status: TransferStatus;
  created_at: string;
  expires_at: string;
}

// ---- Rust-side (non-HTTP) shapes ----

export interface StagingItem {
  id: string;
  name: string;
  is_dir: boolean;
  file_count: number;
  files_done: number;
  files_failed: number;
  total_bytes: number;
  done_bytes: number;
  status: "queued" | "uploading" | "paused" | "failed" | "done";
  error: string | null;
}

export interface StagingSnapshot {
  vault_id: string;
  running: boolean;
  items: StagingItem[];
  total_bytes: number;
  done_bytes: number;
  files_total: number;
  files_done: number;
  files_pending: number;
  manifest_dirty: boolean;
  manifest_uploaded: boolean;
  /** Per destination (vault copy): the same ciphertext goes to every open copy. */
  destinations: StagingDestination[];
  unknown_server_objects: number;
  last_error: string | null;
}

export interface StagingDestination {
  copy_id: string;
  files_total: number;
  files_done: number;
  total_bytes: number;
  done_bytes: number;
  /** Files whose upload to this copy failed and are waiting for a retry. */
  files_failed: number;
  last_error: string | null;
}

export interface ManifestFile {
  object_id: string;
  path: string;
  name: string;
  size: number;
  mtime: number;
  sha256: string;
  ciphertext_size: number;
}

export interface Manifest {
  version: number;
  vault_id: string;
  files: ManifestFile[];
}

export interface RestoreProgress {
  restore_id: string;
  status: "idle" | "preparing" | "downloading" | "done" | "failed" | "cancelled";
  dest: string;
  files_total: number;
  files_done: number;
  bytes_total: number;
  bytes_done: number;
  current: string | null;
  verified: number;
  error: string | null;
}
