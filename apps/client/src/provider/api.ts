// Provider operations API (/v1/provider/..., V2-PROVIDERS "Provider operations"). Scoped by the
// server to the caller's own provider. Secrets (storage keys, Stripe key, Bitcoin xpub/address)
// are NOT sent from here: they go through dedicated Rust commands (see `secrets` below), which
// pass them straight to the API and never store or log them.
import { call } from "../api/client";
import type {
  ArchiveJob,
  ArchiveJobStatus,
  HostedCopy,
  Provider,
  ProviderPayment,
  ProviderProfileInput,
  ProviderStats,
  RestoreJob,
  RestoreJobDetail,
  RestoreJobStatus,
  Tape,
  TapeInput,
  VerificationInput,
} from "../api/providerTypes";
import type { Platform, ProviderPublic } from "../api/types";
import { enc, listAll, request, withQuery } from "./common/request";

const r = <T,>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) =>
  request<T>("v1", method, path, body);

export const providerApi = {
  me: () => r<Provider>("GET", "/provider"),
  update: (patch: ProviderProfileInput) => r<Provider>("PUT", "/provider", patch),
  submit: () => r<Provider>("POST", "/provider/submit"),
  removeStripe: () => r<Provider | null>("DELETE", "/provider/payments/stripe"),
  removeBitcoin: () => r<Provider | null>("DELETE", "/provider/payments/bitcoin"),
  verify: (body: VerificationInput) => r<Provider>("POST", "/provider/verification", body),
  stats: () => r<ProviderStats>("GET", "/provider/stats"),
  create: () => r<Provider>("POST", "/provider"),
  checkStorage: () => r<Provider>("POST", "/provider/storage/check"),
  hostedCopies: () => listAll<HostedCopy>("v1", "/provider/copies"),

  paymentsPath: (status: string, method = "", purpose = "") => withQuery("/provider/payments", { status, method, purpose }),
  acceptPayment: (id: string, note?: string) =>
    r<ProviderPayment>("POST", `/provider/payments/${enc(id)}/accept`, note ? { note } : {}),
  rejectPayment: (id: string, note?: string) =>
    r<ProviderPayment>("POST", `/provider/payments/${enc(id)}/reject`, note ? { note } : {}),

  tapesPath: (q: string) => withQuery("/provider/tapes", { q }),
  allTapes: () => listAll<Tape>("v1", "/provider/tapes"),
  tape: (id: string) => r<Tape>("GET", `/provider/tapes/${enc(id)}`),
  createTape: (t: TapeInput) => r<Tape>("POST", "/provider/tapes", t),
  updateTape: (id: string, t: Partial<TapeInput>) => r<Tape>("PATCH", `/provider/tapes/${enc(id)}`, t),

  archiveJobsPath: (status: ArchiveJobStatus | "") => withQuery("/provider/archive-jobs", { status }),
  archiveJobs: (status: ArchiveJobStatus) => listAll<ArchiveJob>("v1", `/provider/archive-jobs?status=${status}`),
  archiveJob: (id: string) => r<ArchiveJob>("GET", `/provider/archive-jobs/${enc(id)}`),
  claimArchiveJob: (id: string) => r<ArchiveJob>("POST", `/provider/archive-jobs/${enc(id)}/claim`),
  completeArchiveJob: (id: string, tapes: { tape_id: string; position?: string; notes?: string }[]) =>
    r<ArchiveJob>("POST", `/provider/archive-jobs/${enc(id)}/complete`, { tapes, verified: true }),
  failArchiveJob: (id: string, reason: string) => r<ArchiveJob>("POST", `/provider/archive-jobs/${enc(id)}/fail`, { reason }),

  restoreJobsPath: (status: RestoreJobStatus | "") => withQuery("/provider/restore-jobs", { status }),
  restoreJobs: (status: RestoreJobStatus) => listAll<RestoreJob>("v1", `/provider/restore-jobs?status=${status}`),
  restoreJob: (id: string) => r<RestoreJobDetail>("GET", `/provider/restore-jobs/${enc(id)}`),
  claimRestoreJob: (id: string) => r<RestoreJob>("POST", `/provider/restore-jobs/${enc(id)}/claim`),
  readyRestoreJob: (id: string) => r<RestoreJob>("POST", `/provider/restore-jobs/${enc(id)}/ready`),
  failRestoreJob: (id: string, reason: string) => r<RestoreJob>("POST", `/provider/restore-jobs/${enc(id)}/fail`, { reason }),

  // Public (customer-facing) views, used for the "as customers see you" preview.
  publicProvider: (id: string) => r<ProviderPublic>("GET", `/providers/${enc(id)}`),
  platform: () => r<Platform>("GET", "/platform"),
};

/** Write-only secrets, through Rust. The caller must drop the values from its state right after. */
export const secrets = {
  setStorage: (v: {
    endpoint: string;
    region: string;
    bucket: string;
    /** Empty access + secret = keep the stored keys (endpoint/bucket/region change only). */
    accessKey: string;
    secretKey: string;
    forcePathStyle: boolean;
  }) => call<Provider>("provider_set_storage", v),
  setStripe: (restrictedKey: string) => call<Provider>("provider_set_stripe", { restrictedKey }),
  setBitcoin: (kind: "xpub" | "address", value: string) => call<Provider>("provider_set_bitcoin", { kind, value }),
};
