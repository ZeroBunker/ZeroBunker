import type { ProviderPricing, RestoreRates, RestoreSpeed, Vault } from "../api/types";

// Contract: price = ceil(bytes * rate_cents_per_tb / 1e12); the 50-cent minimum applies to each
// payment total. These are previews; the server's amounts (payment.amount_cents) are authoritative.

const TB = 1e12;

export function priceFor(bytes: number, rateCentsPerTb: number): number {
  return Math.max(50, Math.ceil((bytes * rateCentsPerTb) / TB));
}

/** One provider's share of a new vault, paid once at creation: staging rent for the period +
 * archiving of the rented size, at that provider's prices (V2-PROVIDERS "Vault with copies"). */
export function copyPrice(p: ProviderPricing, quotaGb: number, days: number): { staging: number; archive: number; total: number } {
  const bytes = quotaGb * 1e9;
  const staging = Math.ceil((bytes * p.staging_rate_cents_per_tb_day * days) / TB);
  const archive = Math.ceil((bytes * p.archive_rate_cents_per_tb) / TB);
  return { staging, archive, total: Math.max(50, staging + archive) };
}

/** What the owner paid at creation across all non-cancelled copies. */
export function vaultPaidCents(v: Vault): number {
  return v.copies.filter((c) => c.status !== "cancelled").reduce((s, c) => s + c.price.total_cents, 0);
}

export function restorePrice(rates: RestoreRates, bytes: number, speed: RestoreSpeed): number | null {
  const rate = rates[speed];
  return rate === undefined || rate === null ? null : priceFor(bytes, rate);
}

export const SPEEDS: RestoreSpeed[] = ["h24", "d7", "d30"];

/** Enabled restore tiers, fastest first. */
export function enabledSpeeds(rates: RestoreRates): RestoreSpeed[] {
  return SPEEDS.filter((s) => rates[s] !== undefined && rates[s] !== null);
}

/** Copies that still count (not dropped). */
export function liveCopies(v: Vault) {
  return v.copies.filter((c) => c.status !== "cancelled");
}

/** Copies that hold (or will hold) the data: not dropped, not lost. */
export function keptCopies(v: Vault) {
  return v.copies.filter((c) => c.status !== "cancelled" && c.status !== "lost");
}

/** Last provider tape verification over all copies (null when none yet). */
export function lastVerified(v: Vault): string | null {
  let best: string | null = null;
  for (const c of v.copies)
    for (const tp of c.tapes) if (tp.verified_at && (!best || tp.verified_at > best)) best = tp.verified_at;
  return best;
}
