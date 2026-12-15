import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, Checkbox, Notice, SectionLabel, TextField } from "@zerobunker/ui";
import type { Provider } from "../../api/providerTypes";
import type { ProviderPricing, RestoreSpeed } from "../../api/types";
import { providerApi } from "../api";
import { MY_PROVIDER_KEY } from "../useMyProvider";
import { centsToEuroInput, COUNTRY_CODES, countryName, euroInputToCents, LANGUAGE_CODES, languageName } from "../common/format";
import { ConfirmDialog, ErrorNotice, TextArea } from "../common/ui";

const SPEEDS: RestoreSpeed[] = ["h24", "d7", "d30"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9 ()-]{6,24}$/;

/** Public profile: name, country, languages, contact (at least one public), description. */
export function ProfileCard({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState(p.public_name ?? "");
  const [country, setCountry] = useState(p.country ?? "");
  const [langs, setLangs] = useState<string[]>(p.languages ?? []);
  const [email, setEmail] = useState(p.contact_email ?? "");
  const [phone, setPhone] = useState(p.contact_phone ?? "");
  const [desc, setDesc] = useState(p.description ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    setName(p.public_name ?? "");
    setCountry(p.country ?? "");
    setLangs(p.languages ?? []);
    setEmail(p.contact_email ?? "");
    setPhone(p.contact_phone ?? "");
    setDesc(p.description ?? "");
  }, [p.public_name, p.country, p.languages, p.contact_email, p.contact_phone, p.description]);

  const emailErr = email.trim() && !EMAIL_RE.test(email.trim()) ? t("provider.profile.emailInvalid") : undefined;
  const phoneErr = phone.trim() && !PHONE_RE.test(phone.trim()) ? t("provider.profile.phoneInvalid") : undefined;
  const contactOk = !!(email.trim() || phone.trim());
  const valid = name.trim().length >= 2 && name.trim().length <= 80 && country && langs.length > 0 && contactOk && !emailErr && !phoneErr && desc.length <= 500;
  const reReview =
    (p.status === "approved" || p.status === "pending" || p.status === "delisted" || p.status === "suspended") &&
    (name.trim() !== (p.public_name ?? "") || country !== (p.country ?? ""));
  const countries = COUNTRY_CODES.map((c) => ({ c, n: countryName(c) })).sort((a, b) => (a.c === "RO" ? -1 : b.c === "RO" ? 1 : a.n.localeCompare(b.n)));

  const doSave = async () => {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const np = await providerApi.update({
        public_name: name.trim(),
        country,
        languages: langs,
        contact_email: email.trim() || null,
        contact_phone: phone.trim() || null,
        description: desc.trim() || null,
      });
      qc.setQueryData(MY_PROVIDER_KEY, np);
      await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
      setSaved(true);
    } catch (e) {
      setErr(e);
      throw e;
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    if (reReview) setConfirmOpen(true);
    else void doSave().catch(() => undefined);
  };

  return (
    <Card as="section" gap={16}>
      <div id="profile">
        <SectionLabel>{t("provider.profile.title")}</SectionLabel>
      </div>
      <form className="kv-stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
        <TextField label={t("provider.profile.publicName")} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} hint={t("provider.profile.publicNameHint")} />
        <div className="kv-field">
          <label className="kv-field__label" htmlFor="pv-country">
            {t("provider.profile.country")}
          </label>
          <select id="pv-country" className="kv-select" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">{t("provider.profile.pickCountry")}</option>
            {countries.map(({ c, n }) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
          <div className="kv-field__hint">{t("provider.profile.countryHint")}</div>
        </div>
        <div className="kv-field">
          <span className="kv-field__label" id="pv-langs">
            {t("provider.profile.languages")}
          </span>
          <div className="kv-chips" role="group" aria-labelledby="pv-langs">
            {LANGUAGE_CODES.map((l) => (
              <button
                key={l}
                type="button"
                className="kv-chip kv-chip--text"
                style={{ minWidth: 0 }}
                aria-pressed={langs.includes(l)}
                onClick={() => setLangs((ls) => (ls.includes(l) ? ls.filter((x) => x !== l) : [...ls, l]))}
              >
                {languageName(l)}
              </button>
            ))}
          </div>
        </div>
        <div className="pv-grid">
          <TextField label={t("provider.profile.email")} type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={emailErr} />
          <TextField label={t("provider.profile.phone")} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={phoneErr} />
        </div>
        <span className={contactOk ? "kv-muted" : "kv-danger"}>{t("provider.profile.contactRule")}</span>
        <TextArea
          label={t("provider.profile.description")}
          value={desc}
          onChange={setDesc}
          maxLength={500}
          hint={t("provider.profile.descriptionHint", { count: 500 - desc.length })}
        />
        {reReview ? <Notice tone="warn">{t("provider.profile.reReview")}</Notice> : null}
        <ErrorNotice error={err} />
        {saved ? <span className="kv-success">{t("provider.common.saved")}</span> : null}
        <Button type="submit" variant="primary" busy={busy} disabled={!valid} style={{ alignSelf: "flex-start" }}>
          {t("common.save")}
        </Button>
      </form>
      <ConfirmDialog
        open={confirmOpen}
        title={t("provider.profile.reReviewTitle")}
        confirm={t("provider.profile.reReviewConfirm")}
        onClose={() => setConfirmOpen(false)}
        onConfirm={doSave}
      >
        <p className="kv-p">{t("provider.profile.reReview")}</p>
      </ConfirmDialog>
    </Card>
  );
}

interface PricingDraft {
  staging: string;
  archive: string;
  tiers: Record<RestoreSpeed, { on: boolean; rate: string }>;
  days: string;
}

function draftOf(p: ProviderPricing | null): PricingDraft {
  const r = p?.restore_rates_cents_per_tb ?? {};
  return {
    staging: centsToEuroInput(p?.staging_rate_cents_per_tb_day),
    archive: centsToEuroInput(p?.archive_rate_cents_per_tb),
    tiers: {
      h24: { on: r.h24 !== undefined, rate: centsToEuroInput(r.h24) },
      d7: { on: r.d7 !== undefined, rate: centsToEuroInput(r.d7) },
      d30: { on: r.d30 !== undefined, rate: centsToEuroInput(r.d30) },
    },
    days: String(p?.restore_download_days ?? 7),
  };
}

/** Prices: staging €/TB/day, archive €/TB, restore tiers (enable + €/TB), download days. */
export function PricingCard({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [d, setD] = useState<PricingDraft>(() => draftOf(p.pricing));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => setD(draftOf(p.pricing)), [p.pricing]);

  const staging = euroInputToCents(d.staging);
  const archive = euroInputToCents(d.archive);
  const days = /^\d{1,3}$/.test(d.days.trim()) ? Number(d.days.trim()) : null;
  const tierCents = SPEEDS.map((s) => [s, d.tiers[s].on ? euroInputToCents(d.tiers[s].rate) : undefined] as const);
  const anyTier = tierCents.some(([, c]) => c !== undefined);
  const tiersValid = tierCents.every(([, c]) => c === undefined || (c !== null && c > 0));
  const valid = staging !== null && staging > 0 && archive !== null && archive > 0 && days !== null && days >= 1 && days <= 90 && anyTier && tiersValid;

  const body = (): ProviderPricing => {
    const rates: ProviderPricing["restore_rates_cents_per_tb"] = {};
    for (const [s, c] of tierCents) if (c !== undefined && c !== null) rates[s] = c;
    return {
      currency: "EUR",
      staging_rate_cents_per_tb_day: staging ?? 0,
      archive_rate_cents_per_tb: archive ?? 0,
      restore_rates_cents_per_tb: rates,
      restore_download_days: days ?? 7,
    };
  };
  const doSave = async () => {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const np = await providerApi.update({ pricing: body() });
      qc.setQueryData(MY_PROVIDER_KEY, np);
      await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
      setSaved(true);
    } catch (e) {
      setErr(e);
      throw e;
    } finally {
      setBusy(false);
    }
  };
  const setTier = (s: RestoreSpeed, patch: Partial<{ on: boolean; rate: string }>) =>
    setD((x) => ({ ...x, tiers: { ...x.tiers, [s]: { ...x.tiers[s], ...patch } } }));

  return (
    <Card as="section" gap={16}>
      <SectionLabel>{t("provider.pricing.title")}</SectionLabel>
      <Notice tone="info">{t("provider.pricing.newVaultsOnly")}</Notice>
      <form
        className="kv-stack"
        style={{ gap: 14 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (p.status === "approved" && p.pricing) setConfirmOpen(true);
          else void doSave().catch(() => undefined);
        }}
      >
        <div className="pv-grid">
          <TextField
            label={t("provider.pricing.staging")}
            mono
            inputMode="decimal"
            value={d.staging}
            onChange={(e) => setD({ ...d, staging: e.target.value })}
            hint={t("provider.pricing.perTbDay")}
            error={d.staging && (staging === null || staging <= 0) ? t("provider.pricing.invalid") : undefined}
          />
          <TextField
            label={t("provider.pricing.archive")}
            mono
            inputMode="decimal"
            value={d.archive}
            onChange={(e) => setD({ ...d, archive: e.target.value })}
            hint={t("provider.pricing.perTb")}
            error={d.archive && (archive === null || archive <= 0) ? t("provider.pricing.invalid") : undefined}
          />
        </div>
        <span className="kv-muted">{t("provider.pricing.vaultNote")}</span>
        <div className="kv-stack" style={{ gap: 0 }}>
          <span className="kv-field__label">{t("provider.pricing.restoreTitle")}</span>
          {SPEEDS.map((s) => (
            <div key={s} className="pv-tier">
              <Checkbox checked={d.tiers[s].on} onChange={(on) => setTier(s, { on })}>
                {t(`provider.pricing.${s}`)}
              </Checkbox>
              {d.tiers[s].on ? (
                <TextField
                  smallLabel
                  label={t("provider.pricing.perTb")}
                  mono
                  inputMode="decimal"
                  value={d.tiers[s].rate}
                  onChange={(e) => setTier(s, { rate: e.target.value })}
                  error={tierCents.find(([x]) => x === s)?.[1] === null ? t("provider.pricing.invalid") : undefined}
                />
              ) : (
                <span className="kv-muted">{t("provider.pricing.tierOff")}</span>
              )}
            </div>
          ))}
          <span className="kv-muted" style={{ paddingTop: 10 }}>
            {anyTier ? t("provider.pricing.restoreNote") : <span className="kv-danger">{t("provider.pricing.noTier")}</span>}
          </span>
        </div>
        <div style={{ maxWidth: 220 }}>
          <TextField
            label={t("provider.pricing.downloadDays")}
            mono
            inputMode="numeric"
            value={d.days}
            onChange={(e) => setD({ ...d, days: e.target.value })}
            hint={t("provider.pricing.downloadDaysHint")}
            error={days === null || days < 1 || days > 90 ? t("provider.pricing.invalid") : undefined}
          />
        </div>
        <ErrorNotice error={err} />
        {saved ? <span className="kv-success">{t("provider.common.saved")}</span> : null}
        <Button type="submit" variant="primary" busy={busy} disabled={!valid} style={{ alignSelf: "flex-start" }}>
          {t("common.save")}
        </Button>
      </form>
      <ConfirmDialog open={confirmOpen} title={t("provider.pricing.confirmTitle")} confirm={t("provider.pricing.confirm")} onClose={() => setConfirmOpen(false)} onConfirm={doSave}>
        <p className="kv-p">{t("provider.pricing.newVaultsOnly")}</p>
      </ConfirmDialog>
    </Card>
  );
}
