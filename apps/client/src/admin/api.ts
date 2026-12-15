// Platform admin API (/admin/v1, role admin; V2-PROVIDERS "Platform admin"). Admins cannot read
// provider secrets, move money or operate a provider's jobs.
import type {
  AdminStats,
  AdminUser,
  AdminVaultDetail,
  AuditEntry,
  PlatformInput,
  AdminProvider,
  Provider,
} from "../api/providerTypes";
import type { Platform } from "../api/types";
import { enc, request, withQuery } from "../provider/common/request";

const a = <T,>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: unknown) => request<T>("admin", method, path, body);

export const adminApi = {
  stats: () => a<AdminStats>("GET", "/stats"),

  providersPath: (status: string, q = "") => withQuery("/providers", { status, q }),
  provider: (id: string) => a<AdminProvider>("GET", `/providers/${enc(id)}`),
  approve: (id: string, note?: string) => a<AdminProvider>("POST", `/providers/${enc(id)}/approve`, note ? { note } : {}),
  reject: (id: string, note: string) => a<Provider>("POST", `/providers/${enc(id)}/reject`, { note }),
  suspend: (id: string, note: string) => a<Provider>("POST", `/providers/${enc(id)}/suspend`, { note }),
  reinstate: (id: string) => a<Provider>("POST", `/providers/${enc(id)}/reinstate`),
  annotateIncident: (id: string, iid: string, note: string) =>
    a<unknown>("POST", `/providers/${enc(id)}/incidents/${enc(iid)}/annotate`, { note }),

  usersPath: (q: string) => withQuery("/users", { q }),
  user: (id: string) => a<AdminUser>("GET", `/users/${enc(id)}`),
  setUserDisabled: (id: string, disabled: boolean) => a<AdminUser>("PATCH", `/users/${enc(id)}`, { disabled }),

  vaultsPath: (status: string, q: string, provider_id = "") => withQuery("/vaults", { status, q, provider_id }),
  vault: (id: string) => a<AdminVaultDetail>("GET", `/vaults/${enc(id)}`),

  paymentsPath: (f: { status?: string; purpose?: string; method?: string; provider_id?: string; user_id?: string; vault_id?: string }) =>
    withQuery("/payments", f),

  auditPath: (f: { action?: string; target_type?: string; target_id?: string }) => withQuery("/audit-log", f),

  platform: () => request<Platform>("v1", "GET", "/platform"),
  updatePlatform: (p: PlatformInput) => a<Platform>("PUT", "/platform", p),
};

export type { AuditEntry };
