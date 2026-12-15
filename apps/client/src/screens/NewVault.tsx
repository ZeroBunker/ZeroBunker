import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BackIcon,
  Button,
  Card,
  Checkbox,
  ChoiceChips,
  Dialog,
  FactGrid,
  Notice,
  Page,
  PageTitle,
  PickCard,
  SectionLabel,
  Select,
  Spinner,
  SummaryRow,
  SummaryTotal,
  TextField,
} from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { KeyMode, ProviderPublic } from "../api/types";
import { StorageSteps } from "../components/Steps";
import { errorText, isCode } from "../lib/errors";
import { formatBytes, formatEur, formatTier } from "../lib/format";
import { copyPrice } from "../lib/pricing";
import { countryName, formatMonth } from "../provider/common/format";
import { useSession } from "../state/session";

type SortKey = "price" | "country" | "history";

export function NewVaultScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { user } = useSession();
  const platform = useQuery({ queryKey: ["platform"], queryFn: api.platform });
  const providers = useQuery({ queryKey: ["providers"], queryFn: api.providers });

  const [step, setStep] = useState<0 | 1>(0);
  const [name, setName] = useState("");
  const [gb, setGb] = useState<number | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [mode, setMode] = useState<KeyMode>("passphrase");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [recipient, setRecipient] = useState("");
  const [generatedPath, setGeneratedPath] = useState<string | null>(null);
  const [savedOffline, setSavedOffline] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [sort, setSort] = useState<SortKey>("price");
  const [report, setReport] = useState<ProviderPublic | null>(null);
  const [busy, setBusy] = useState<"key" | "create" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ name?: string; pass?: string; key?: string }>({});

  const p = platform.data;
  const maxProviders = Math.max(1, Math.min(3, p?.max_providers_per_vault ?? 3));
  useEffect(() => {
    if (!p) return;
    if (gb === null) setGb(p.size_tiers_gb.includes(1000) ? 1000 : (p.size_tiers_gb[0] ?? 1000));
    if (days === null) setDays(p.period_days[0] ?? 7);
  }, [p, gb, days]);

  const list = useMemo(() => {
    const items = [...(providers.data ?? [])];
    const price = (x: ProviderPublic) => copyPrice(x.pricing, gb ?? 1000, days ?? 7).total;
    items.sort((a, b) =>
      sort === "price"
        ? price(a) - price(b)
        : sort === "country"
          ? countryName(a.country).localeCompare(countryName(b.country))
          : b.history.sealed_bytes_total - a.history.sealed_bytes_total,
    );
    return items;
  }, [providers.data, sort, gb, days]);
  const chosen = useMemo(
    () => picked.map((id) => providers.data?.find((x) => x.id === id)).filter((x): x is ProviderPublic => !!x),
    [picked, providers.data],
  );

  const generate = async () => {
    setFieldErr({});
    setErr(null);
    try {
      const r = await native.generateAgeKey(name || "vault");
      if (!r) {
        setFieldErr({ key: t("newVault.generateCancelled") });
        return;
      }
      setRecipient(r.recipient);
      setGeneratedPath(r.path);
      setSavedOffline(false);
    } catch (e) {
      setFieldErr({ key: errorText(e, t) });
    }
  };

  /** Step 1 -> 2: validate the form locally (keys are made only when the vault is created). */
  const toProviders = async () => {
    const fe: typeof fieldErr = {};
    if (!name.trim()) fe.name = t("newVault.nameRequired");
    if (mode === "passphrase") {
      if (pass.length < 12) fe.pass = t("newVault.passphraseShort");
      else if (pass !== pass2) fe.pass = t("newVault.passphraseMismatch");
    } else {
      try {
        await native.checkRecipient(recipient);
      } catch {
        fe.key = t("newVault.invalidKey");
      }
    }
    setFieldErr(fe);
    if (Object.keys(fe).length) return;
    setErr(null);
    setStep(1);
  };

  const toggle = (id: string) => {
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < maxProviders ? [...cur, id] : cur));
  };

  const create = async () => {
    if (gb === null || days === null || picked.length === 0) return;
    setErr(null);
    try {
      let keys: { recipient: string; wrapped_identity: string | null };
      if (mode === "passphrase") {
        setBusy("key");
        const k = await native.createPassphraseKeys(pass);
        keys = { recipient: k.recipient, wrapped_identity: k.wrapped_identity };
      } else {
        keys = { recipient: await native.checkRecipient(recipient), wrapped_identity: null };
      }
      setBusy("create");
      const res = await api.createVault({
        name: name.trim(),
        quota_gb: gb,
        period_days: days,
        key_mode: mode,
        recipient: keys.recipient,
        wrapped_identity: keys.wrapped_identity,
        provider_ids: picked,
      });
      setPass("");
      setPass2("");
      await qc.invalidateQueries({ queryKey: ["vaults"] });
      nav(`/vaults/${res.vault.id}/checkout`);
    } catch (e) {
      if (isCode(e, "provider_unavailable")) void qc.invalidateQueries({ queryKey: ["providers"] });
      setErr(isCode(e, "provider_unavailable") ? t("providers.unavailable") : errorText(e, t));
    } finally {
      setBusy(null);
    }
  };

  const ageNeedsAck = mode === "age" && generatedPath !== null && !savedOffline;
  const keyLabel = mode === "age" ? t("newVault.keyLabelAge") : t("newVault.keyLabelPass");
  const n = chosen.length;
  const total = chosen.reduce((s, x) => s + copyPrice(x.pricing, gb ?? 0, days ?? 0).total, 0);
  const methods = (x: ProviderPublic) =>
    x.payment_methods.map((m) => (m === "card" ? t("providers.methodCard") : t("providers.methodBitcoin"))).join(", ");

  const verifiedBanner =
    user && !user.email_verified ? (
      <Notice role="status">
        {t("verify.needed")}{" "}
        <Link to="/verify" style={{ fontWeight: 500 }}>
          {t("verify.verifyNow")}
        </Link>
      </Notice>
    ) : null;

  if (step === 1) {
    return (
      <Page>
        <StorageSteps current={1} />
        <div className="kv-stack" style={{ gap: 8 }}>
          <PageTitle>{t("providers.title")}</PageTitle>
          <p className="kv-p kv-muted">{t("providers.intro", { max: maxProviders })}</p>
        </div>
        {verifiedBanner}
        {providers.error ? <Notice tone="error">{errorText(providers.error, t)}</Notice> : null}
        <div className="kv-columns" style={{ alignItems: "flex-start" }}>
          <div className="kv-col-main" style={{ gap: 10, flex: "3 1 440px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <button type="button" className="kv-link-btn" onClick={() => setStep(0)}>
                <BackIcon /> {t("providers.back")}
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className="kv-muted">{t("providers.sortBy")}</span>
                <Select<SortKey>
                  label={t("providers.sortBy")}
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: "price", label: t("providers.sortPrice") },
                    { value: "country", label: t("providers.sortCountry") },
                    { value: "history", label: t("providers.sortHistory") },
                  ]}
                />
              </div>
            </div>
            {providers.isLoading ? <Spinner label={t("common.loading")} /> : null}
            {providers.data && providers.data.length === 0 ? <Notice>{t("providers.none")}</Notice> : null}
            {list.map((x) => {
              const on = picked.includes(x.id);
              const pr = copyPrice(x.pricing, gb ?? 0, days ?? 0);
              const h = x.history;
              const lost = h.incidents.length;
              const full = !on && picked.length >= maxProviders;
              return (
                <PickCard key={x.id} selected={on}>
                  <div className="kv-pick__head">
                    <div style={{ flex: "1 1 180px", display: "flex", flexDirection: "column", gap: 2 }}>
                      <span className="kv-pick__name">{x.public_name}</span>
                      <span className="kv-muted">
                        {countryName(x.country)}
                        {x.description ? ` · ${x.description}` : ""}
                      </span>
                    </div>
                    <div className="kv-mono" style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 13 }}>
                      <span>{t("providers.totalNow", { amount: formatEur(pr.total) })}</span>
                      <span className="kv-muted">
                        {t("providers.split", { staging: formatEur(pr.staging), archive: formatEur(pr.archive) })}
                      </span>
                    </div>
                    <Button
                      variant={on ? "primary" : "secondary"}
                      className="kv-pick__btn"
                      aria-pressed={on}
                      disabled={full}
                      title={full ? t("providers.max", { max: maxProviders }) : undefined}
                      onClick={() => toggle(x.id)}
                    >
                      {on ? t("providers.picked") : t("providers.pick")}
                    </Button>
                  </div>
                  <FactGrid
                    items={[
                      { label: t("providers.firstVault"), value: formatMonth(h.first_vault_at) },
                      { label: t("providers.sealedTotal"), value: formatBytes(h.sealed_bytes_total) },
                      {
                        label: t("providers.checks"),
                        value: t("providers.checksValue", { done: h.verifications_done, expected: h.verifications_expected }),
                      },
                      {
                        label: t("providers.lost"),
                        tone: lost > 0 ? "warn" : undefined,
                        value:
                          lost === 0 ? (
                            t("providers.noIncident")
                          ) : (
                            <>
                              {t("providers.incidents", { count: lost })}{" "}
                              <button type="button" className="kv-link-btn" onClick={() => setReport(x)}>
                                {t("providers.publicReport")}
                              </button>
                            </>
                          ),
                      },
                    ]}
                  />
                  <div className="kv-muted" style={{ fontSize: 13 }}>
                    {[x.contact_email, x.contact_phone].filter(Boolean).join(" · ")}
                    {" · "}
                    {t("providers.payWith", { methods: methods(x) })}
                    {x.languages.length ? ` · ${x.languages.map((l) => l.toUpperCase()).join(", ")}` : ""}
                  </div>
                </PickCard>
              );
            })}
          </div>
          <Card as="aside" padding={24} gap={14} className="kv-col-side" style={{ flex: "2 1 300px" }}>
            <SectionLabel>
              {n === 0 ? t("providers.countNone") : n === 1 ? t("providers.count1") : t("providers.countN", { count: n })}
            </SectionLabel>
            {chosen.map((x) => {
              const pr = copyPrice(x.pricing, gb ?? 0, days ?? 0);
              return (
                <div key={x.id} className="kv-stack" style={{ gap: 2 }}>
                  <SummaryRow label={`${x.public_name}, ${countryName(x.country)}`} value={formatEur(pr.total)} />
                  <span className="kv-muted" style={{ fontSize: 13 }}>
                    {t("providers.split", { staging: formatEur(pr.staging), archive: formatEur(pr.archive) })}
                  </span>
                </div>
              );
            })}
            <SummaryTotal label={t("newVault.totalNow")} value={formatEur(total)} />
            <div className="kv-muted">{t("providers.totalNote", { size: formatTier(gb ?? 0), days: days ?? 0 })}</div>
            <Button
              variant="primary"
              size="lg"
              block
              onClick={create}
              busy={busy !== null}
              disabled={n === 0 || !user?.email_verified}
            >
              {busy === "key" ? t("newVault.preparingKey") : t("providers.continue")}
            </Button>
            {err ? <div className="kv-field__error" role="alert">{err}</div> : null}
            <div className="kv-muted kv-divider-top">{t("newVault.onceNote")}</div>
          </Card>
        </div>
        <Dialog
          open={report !== null}
          onClose={() => setReport(null)}
          title={t("providers.reportTitle", { name: report?.public_name ?? "" })}
          actions={
            <Button variant="secondary" onClick={() => setReport(null)}>
              {t("common.close")}
            </Button>
          }
        >
          {report?.history.incidents.map((inc) => (
            <div key={inc.id} className="kv-stack" style={{ gap: 4 }}>
              <strong>
                {formatMonth(inc.occurred_at)} · {inc.summary}
              </strong>
              <p className="kv-p" style={{ whiteSpace: "pre-wrap" }}>
                {inc.report_url_or_text}
              </p>
              <span className="kv-muted">{t("providers.affected", { count: inc.vault_copies_affected })}</span>
              {inc.admin_note ? <span className="kv-muted">{t("providers.adminNote", { note: inc.admin_note })}</span> : null}
            </div>
          ))}
        </Dialog>
      </Page>
    );
  }

  return (
    <Page>
      <StorageSteps current={0} />
      <PageTitle>{t("newVault.title")}</PageTitle>
      {platform.error ? <Notice tone="error">{errorText(platform.error, t)}</Notice> : null}
      {verifiedBanner}
      {!p ? (
        platform.isLoading ? <Spinner label={t("common.loading")} /> : null
      ) : (
        <div className="kv-columns">
          <div className="kv-col-main" style={{ gap: 28 }}>
            <TextField
              id="vault-name"
              label={t("newVault.name")}
              tone="surface"
              value={name}
              placeholder={t("newVault.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
              error={fieldErr.name}
              maxLength={100}
            />
            <div className="kv-stack" style={{ gap: 10 }}>
              <div style={{ fontWeight: 600 }}>{t("newVault.size")}</div>
              <ChoiceChips
                label={t("newVault.size")}
                options={p.size_tiers_gb.map((v) => ({ value: v, label: formatTier(v) }))}
                value={gb ?? 0}
                onChange={setGb}
              />
            </div>
            <div className="kv-stack" style={{ gap: 10 }}>
              <div style={{ fontWeight: 600 }}>{t("newVault.period")}</div>
              <ChoiceChips
                kind="mono-wide"
                label={t("newVault.period")}
                options={p.period_days.map((v) => ({ value: v, label: t("common.days", { count: v }) }))}
                value={days ?? 0}
                onChange={setDays}
              />
              <p className="kv-p kv-muted" style={{ maxWidth: 520 }}>
                {t("newVault.periodNote")}
              </p>
            </div>
            <div className="kv-stack" style={{ gap: 10 }}>
              <div style={{ fontWeight: 600 }}>{t("newVault.key")}</div>
              <ChoiceChips<KeyMode>
                kind="text"
                label={t("newVault.keyType")}
                options={[
                  { value: "age", label: t("newVault.modeAge") },
                  { value: "passphrase", label: t("newVault.modePassphrase") },
                ]}
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  setFieldErr({});
                }}
              />
              {mode === "passphrase" ? (
                <div className="kv-stack" style={{ gap: 10, maxWidth: 420 }}>
                  <TextField
                    hiddenLabel={t("newVault.passphraseAria")}
                    type="password"
                    tone="surface"
                    autoComplete="new-password"
                    value={pass}
                    onChange={(e) => setPass(e.target.value)}
                  />
                  <TextField
                    hiddenLabel={t("newVault.passphraseConfirm")}
                    placeholder={t("newVault.passphraseConfirm")}
                    type="password"
                    tone="surface"
                    autoComplete="new-password"
                    value={pass2}
                    onChange={(e) => setPass2(e.target.value)}
                    hint={t("newVault.passphraseHint")}
                    error={fieldErr.pass}
                  />
                </div>
              ) : (
                <div className="kv-stack" style={{ gap: 10, maxWidth: 520 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                    <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                      <TextField
                        hiddenLabel={t("newVault.agePublicAria")}
                        placeholder="age1…"
                        tone="surface"
                        mono
                        autoComplete="off"
                        spellCheck={false}
                        value={recipient}
                        onChange={(e) => {
                          setRecipient(e.target.value);
                          setGeneratedPath(null);
                        }}
                      />
                    </div>
                    <Button variant="secondary" onClick={generate}>
                      {t("newVault.generate")}
                    </Button>
                  </div>
                  {fieldErr.key ? (
                    <div className="kv-field__error" role="alert">
                      {fieldErr.key}
                    </div>
                  ) : null}
                  {generatedPath ? (
                    <>
                      <div className="kv-success" style={{ overflowWrap: "anywhere" }}>
                        {t("newVault.generated", { path: generatedPath })}
                      </div>
                      <Checkbox checked={savedOffline} onChange={setSavedOffline} top>
                        {t("newVault.generatedCheck")}
                      </Checkbox>
                    </>
                  ) : null}
                </div>
              )}
              <p className="kv-p kv-muted">{t("newVault.keepIt")}</p>
            </div>
          </div>

          <Card as="aside" padding={24} gap={18} className="kv-col-side">
            <SectionLabel>{t("newVault.summary")}</SectionLabel>
            <SummaryRow label={t("newVault.sumSpace")} value={formatTier(gb ?? 0)} />
            <SummaryRow label={t("newVault.sumTime")} value={t("common.days", { count: days ?? 0 })} />
            <SummaryRow label={t("newVault.sumCrypto")} value={keyLabel} />
            <div className="kv-muted kv-divider-top">{t("newVault.priceLater")}</div>
            <Button variant="primary" size="lg" block onClick={toProviders} disabled={ageNeedsAck || !user?.email_verified}>
              {t("newVault.chooseProviders")}
            </Button>
          </Card>
        </div>
      )}
    </Page>
  );
}
