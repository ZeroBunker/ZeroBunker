import { useQuery } from "@tanstack/react-query";
import { call } from "../api/client";
import { isCode, isStatus } from "../lib/errors";
import type { Provider } from "../api/providerTypes";

export const MY_PROVIDER_KEY = ["provider", "me"] as const;

/** The provider record owned by the signed-in account, or null when the account is not a provider
 * (GET /provider -> 404). */
export async function fetchMyProvider(): Promise<Provider | null> {
  try {
    return await call<Provider>("api_request", { method: "GET", path: "/provider", body: null });
  } catch (e) {
    if (isStatus(e, 404) || isCode(e, "not_found", "no_provider")) return null;
    throw e;
  }
}

export function useMyProvider(enabled = true) {
  return useQuery({ queryKey: MY_PROVIDER_KEY, queryFn: fetchMyProvider, enabled, staleTime: 15_000 });
}
