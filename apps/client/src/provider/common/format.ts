import { loc } from "../../lib/format";

export { formatBytes, formatDate, formatDateTime, formatEur } from "../../lib/format";

export function formatNumber(n: number | null | undefined): string {
  return new Intl.NumberFormat(loc()).format(n ?? 0);
}

/** "03.2024" */
export function formatMonth(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 7 ? `${iso}-01T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(loc(), { month: "2-digit", year: "numeric" }).format(d);
}

/** Relative time: "in 5 h", "3 days ago". */
export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(loc(), { numeric: "auto" });
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), "minute");
  if (abs < 48 * 3_600_000) return rtf.format(Math.round(diff / 3_600_000), "hour");
  return rtf.format(Math.round(diff / 86_400_000), "day");
}

export function shortId(id: string | null | undefined): string {
  return id ? id.slice(0, 8) : "—";
}

/** Cents → euros for inputs (50 → "0.5" / "0,5"). */
export function centsToEuroInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const s = String(cents / 100);
  return decimalComma() ? s.replace(".", ",") : s;
}

/** Whether the active language writes decimals with a comma (inputs keep Latin digits either way). */
function decimalComma(): boolean {
  return new Intl.NumberFormat(loc()).formatToParts(1.5).find((p) => p.type === "decimal")?.value === ",";
}

/** "0,5" / "0.5" → 50 cents; null if not a valid non-negative amount with ≤ 2 decimals. */
export function euroInputToCents(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** Plain euro amount for rates: 50 → "0,50" */
export function formatRateEur(cents: number | null | undefined): string {
  return new Intl.NumberFormat(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((cents ?? 0) / 100);
}

/** Rate without forced decimals: 5000 → "50", 50 → "0,5". */
export function formatRateShort(cents: number | null | undefined): string {
  return new Intl.NumberFormat(loc(), { maximumFractionDigits: 2 }).format((cents ?? 0) / 100);
}

export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, (part / whole) * 100) : 0;
}

export function isOverdue(r: { status: string; due_at: string | null }, now = Date.now()): boolean {
  return (r.status === "queued" || r.status === "in_progress") && !!r.due_at && new Date(r.due_at).getTime() < now;
}

export function byDueDate<T extends { due_at: string | null; created_at: string }>(a: T, b: T): number {
  const da = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  const db = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
  return da - db || a.created_at.localeCompare(b.created_at);
}

// ---- Countries and languages ------------------------------------------------

/** ISO 3166-1 alpha-2 codes offered in the country picker (Europe first, then others). */
export const COUNTRY_CODES = [
  "RO", "AT", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GB", "GR", "HR", "HU", "IE",
  "IS", "IT", "LI", "LT", "LU", "LV", "MD", "MT", "NL", "NO", "PL", "PT", "RS", "SE", "SI", "SK", "UA",
  "AE", "AU", "BR", "CA", "IL", "IN", "JP", "KR", "MX", "NZ", "SG", "TR", "US", "ZA",
];

export function countryName(code: string | null | undefined): string {
  if (!code) return "—";
  try {
    return new Intl.DisplayNames([loc()], { type: "region" }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export const LANGUAGE_CODES = ["ro", "en", "de", "fr", "it", "es", "pt", "nl", "pl", "hu", "cs", "sv", "no", "da", "fi", "el", "bg", "uk", "ru", "tr"];

export function languageName(code: string): string {
  try {
    const n = new Intl.DisplayNames([loc()], { type: "language" }).of(code);
    return n ? n.charAt(0).toLocaleUpperCase(loc()) + n.slice(1) : code;
  } catch {
    return code;
  }
}
