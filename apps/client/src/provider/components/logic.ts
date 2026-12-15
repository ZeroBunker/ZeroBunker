import type { Provider } from "../../api/providerTypes";
import type { PaymentMethod, ProviderPricing } from "../../api/types";

export interface Readiness {
  profile: boolean;
  pricing: boolean;
  storage: boolean;
  payment: boolean;
  all: boolean;
}

export function pricingValid(p: ProviderPricing | null | undefined): boolean {
  if (!p) return false;
  const tiers = Object.values(p.restore_rates_cents_per_tb).filter((v) => typeof v === "number" && v > 0);
  return (
    (p.staging_rate_cents_per_tb_day ?? 0) > 0 &&
    (p.archive_rate_cents_per_tb ?? 0) > 0 &&
    tiers.length > 0 &&
    p.restore_download_days > 0
  );
}

export function hasContact(p: { contact_email?: string | null; contact_phone?: string | null }): boolean {
  return !!(p.contact_email?.trim() || p.contact_phone?.trim());
}

/** What `POST /provider/submit` still needs: the server's `missing_for_submit` (authoritative);
 * the client mirror is only a fallback for an older response without it. */
export function readiness(p: Provider): Readiness {
  if (Array.isArray(p.missing_for_submit)) {
    const m = new Set(p.missing_for_submit);
    const profile = !m.has("profile");
    const pricing = !m.has("pricing");
    const storage = !m.has("storage");
    const payment = !m.has("payments");
    return { profile, pricing, storage, payment, all: m.size === 0 };
  }
  return mirror(p);
}

function mirror(p: Provider): Readiness {
  const profile = !!p.public_name?.trim() && !!p.country && (p.languages?.length ?? 0) > 0 && hasContact(p);
  const pricing = pricingValid(p.pricing);
  const storage = !!p.storage?.configured && !!p.storage.last_check?.ok;
  const payment = (!!p.payments?.stripe.configured && !!p.payments.stripe.last_check?.ok) || !!p.payments?.bitcoin.configured;
  return { profile, pricing, storage, payment, all: profile && pricing && storage && payment };
}

export function paymentMethods(p: Provider): PaymentMethod[] {
  if (p.payment_methods) return p.payment_methods;
  const m: PaymentMethod[] = [];
  if (p.payments?.stripe.configured) m.push("card");
  if (p.payments?.bitcoin.configured) m.push("bitcoin");
  return m;
}

/** "····1234" from a hint ("…" + last 4 characters; just "…" for short values). */
export function dots(hint: string | null | undefined): string {
  const tail = (hint ?? "").replace(/^…/, "").slice(-4);
  return `····${tail}`;
}
