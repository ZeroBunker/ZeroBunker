// Request helpers of the provider section. Every call goes through Rust (`api_request`, /v1 paths):
// tokens never reach the webview.
import { call } from "../../api/client";
import type { List } from "../../api/providerTypes";

export type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export function request<T>(method: Method, path: string, body?: unknown): Promise<T> {
  return call<T>("api_request", { method, path, body: body ?? null });
}

/** Builds `path?k=v&...`, skipping empty values. */
export function withQuery(path: string, q: Record<string, string | number | null | undefined>): string {
  const parts = Object.entries(q)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length ? `${path}${path.includes("?") ? "&" : "?"}${parts.join("&")}` : path;
}

export function page<T>(path: string, cursor: string | null, limit = 50): Promise<List<T>> {
  return request<List<T>>("GET", withQuery(path, { limit, cursor }));
}

/** Follows `next_cursor` (small lists: tapes, work queues). */
export async function listAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 500; i++) {
    const p: List<T> = await page<T>(path, cursor, 200);
    out.push(...p.items);
    cursor = p.next_cursor;
    if (!cursor) break;
  }
  return out;
}

export const enc = (s: string) => encodeURIComponent(s);
