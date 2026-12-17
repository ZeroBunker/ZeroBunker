import { currentLanguage, i18next, intlLocale, isRtl } from "@zerobunker/ui";

/** The Intl locale of the active interface language (e.g. "de-DE", "ar"). */
export const loc = () => intlLocale(i18next.resolvedLanguage ?? i18next.language);

/** Decimal units per the contract (1 GB = 10^9, 1 TB = 10^12): "412 GB", "2,1 TB", "2,1 To", "2,1 ТБ". */
export function formatBytes(bytes: number | null | undefined, locale = loc()): string {
  const s = formatBytesRaw(bytes, locale);
  // In RTL text a size with a Latin unit ("86 TB" in Hebrew) would be reordered to "TB 86".
  return locale === loc() && isRtl(currentLanguage()) ? `\u2068${s}\u2069` : s;
}

function formatBytesRaw(bytes: number | null | undefined, locale: string): string {
  const b = Math.max(0, bytes ?? 0);
  const units: [number, string][] = [
    [1e12, "terabyte"],
    [1e9, "gigabyte"],
    [1e6, "megabyte"],
    [1e3, "kilobyte"],
  ];
  for (const [size, unit] of units) {
    if (b >= size) {
      const v = b / size;
      const digits = v >= 100 || Number.isInteger(v) ? 0 : 1;
      return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: digits }).format(v);
    }
  }
  return new Intl.NumberFormat(locale, { style: "unit", unit: "byte", unitDisplay: "short" }).format(b);
}

/** Tier label from GB: 250 → "250 GB", 1000 → "1 TB". */
export function formatTier(gb: number): string {
  return formatBytes(gb * 1e9);
}

/** Integer cents → "20,60 €" (ro), "€20.60" (en), "20,60 €" (de)… per the active language. */
export function formatEur(cents: number | null | undefined): string {
  return new Intl.NumberFormat(loc(), { style: "currency", currency: "EUR" }).format((cents ?? 0) / 100);
}

/** Rate in cents → "50" (€/TB) */
export function formatRate(cents: number): string {
  return new Intl.NumberFormat(loc(), { maximumFractionDigits: 2 }).format(cents / 100);
}

/** "02.11.2026" (ro), "02/11/2026" (en-GB), "2026/11/02" (ja)… */
export function formatDate(iso: string | null | undefined, locale = loc()): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

/** "14.12.2026, 09:12" */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return new Intl.DateTimeFormat(loc(), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function daysUntil(iso: string | null | undefined): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

/** "ZB-91DE" → "ZB-91DE-••••-••••" */
export function maskedCode(hint: string | null | undefined): string {
  return hint ? `${hint}-••••-••••` : "ZB-••••-••••-••••";
}

/** Normalizes user input to ZB-XXXX-XXXX-XXXX-XXXX (Crockford base32, case-insensitive, I/L→1, O→0). */
export function normalizeCode(raw: string): string {
  const s = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  const body = s.startsWith("ZB") ? s.slice(2) : s;
  const groups = body.slice(0, 16).match(/.{1,4}/g) ?? [];
  return ["ZB", ...groups].join("-");
}

export function isCompleteCode(code: string): boolean {
  return /^ZB-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(code);
}
