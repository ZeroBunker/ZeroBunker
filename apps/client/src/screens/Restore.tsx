import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, CheckIcon, Notice, OptionCard, Page, PageTitle, SectionLabel, SummaryTotal, TextField } from "@zerobunker/ui";
import { api } from "../api/client";
import type { Payment, Restore, RestoreLookup, RestoreSpeed } from "../api/types";
import { PaymentsDialog } from "../components/Payments";
import { countryName } from "../provider/common/format";
import { errorText, isCode, isStatus } from "../lib/errors";
import { formatBytes, formatDate, formatEur, formatRate, isCompleteCode, normalizeCode } from "../lib/format";
import { enabledSpeeds, restorePrice } from "../lib/pricing";

export function RestoreScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [code, setCode] = useState("");
  const [found, setFound] = useState<RestoreLookup | null>(null);
  const [copyId, setCopyId] = useState<string | null>(null);
  const [lookupErr, setLookupErr] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [speed, setSpeed] = useState<RestoreSpeed>("d7");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [pending, setPending] = useState<{ restore: Restore; payment: Payment } | null>(null);
  const lastLooked = useRef("");

  const lookup = async (c: string) => {
    if (!isCompleteCode(c) || lastLooked.current === c) return;
    lastLooked.current = c;
    setLooking(true);
    setLookupErr(null);
    setFound(null);
    try {
      const r = await api.lookupCode(c);
      setFound(r);
      const usable = r.copies.filter((c) => c.available);
      setCopyId((usable.find((c) => c.status === "archived") ?? usable[0])?.id ?? null);
    } catch (e) {
      lastLooked.current = "";
      setLookupErr(
        isCode(e, "code_not_found") || isStatus(e, 404) ? t("restore.notFound") : isCode(e, "rate_limited") ? t("restore.rateLimited") : errorText(e, t),
      );
    } finally {
      setLooking(false);
    }
  };

  useEffect(() => {
    if (isCompleteCode(code)) void lookup(code);
    else {
      setFound(null);
      lastLooked.current = "";
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const offered = found?.copies ?? [];
  const usable = offered.filter((c) => c.available);
  const copy = usable.find((c) => c.id === copyId) ?? null;
  const rates = copy?.restore_rates_cents_per_tb ?? {};
  const vaultFound = found?.vault ?? null;
  // Only the tiers that copy's provider enabled are offered.
  const available = copy ? enabledSpeeds(rates) : [];
  const effective: RestoreSpeed | null = available.includes(speed) ? speed : (available.includes("d7") ? "d7" : (available[0] ?? null));
  useEffect(() => {
    if (effective && effective !== speed) setSpeed(effective);
  }, [effective, speed]);

  const pay = async () => {
    if (!vaultFound || !copy || !effective) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.createRestore(vaultFound.id, code, copy.id, effective);
      setPending(res);
    } catch (e) {
      setErr(
        isCode(e, "restore_active")
          ? new Error(t("restore.activeExists"))
          : isCode(e, "copy_unavailable", "provider_suspended")
            ? new Error(t("restore.copyUnavailable"))
          : isCode(e, "rate_limited")
            ? new Error(t("restore.rateLimited"))
            : isCode(e, "restore_speed_unavailable")
              ? new Error(t("restore.speedUnavailable"))
              : e,
      );
    } finally {
      setBusy(false);
    }
  };

  const speeds = available.map((s) => ({
    id: s,
    title: t(`restore.${s}`),
    note: t(`restore.${s}Note`),
    term: t(`restoreStatus.term_${s}`),
    rate: rates[s] ?? 0,
    price: copy?.restore_prices_cents[s] ?? (vaultFound ? restorePrice(rates, vaultFound.archive_bytes, s) : null),
  }));
  const chosen = speeds.find((s) => s.id === effective) ?? null;
  const single = speeds.length === 1 ? speeds[0] : null;

  return (
    <Page>
      <PageTitle>{t("restore.title")}</PageTitle>
      <div className="kv-columns">
        <div className="kv-col-main" style={{ gap: 28 }}>
          <div className="kv-stack" style={{ gap: 8 }}>
            <TextField
              id="archive-code"
              label={t("restore.code")}
              code
              tone="surface"
              placeholder="ZB-XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value ? normalizeCode(e.target.value) : "")}
              error={lookupErr ?? undefined}
              autoFocus
            />
            {vaultFound ? (
              <div className="kv-success" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <CheckIcon />
                {t("restore.found", {
                  name: vaultFound.name,
                  size: formatBytes(vaultFound.archive_bytes),
                  copies: usable.length === 1 ? t("common.copies_1") : t("common.copies_n", { count: usable.length }),
                  date: formatDate(vaultFound.sealed_at),
                })}
              </div>
            ) : looking ? (
              <div className="kv-muted">{t("common.loading")}</div>
            ) : null}
          </div>
          {found && usable.length === 0 ? <Notice tone="error">{t("restore.noCopies")}</Notice> : null}
          {offered.some((c) => !c.available) ? (
            <Notice>
              {offered
                .filter((c) => !c.available)
                .map((c) => t("restore.copySuspended", { name: c.provider.public_name }))
                .join(" ")}
            </Notice>
          ) : null}
          {usable.length > 1 ? (
            <div className="kv-stack" style={{ gap: 10 }}>
              <div style={{ fontWeight: 600 }}>{t("restore.copyQ")}</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                {usable.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="kv-option"
                    aria-pressed={c.id === copyId}
                    onClick={() => setCopyId(c.id)}
                  >
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span className="kv-option__title">{c.provider.public_name}</span>
                      <span className="kv-muted">
                        {countryName(c.provider.country)}
                        {c.last_verified_at
                          ? ` · ${t("restore.verifiedOn", { date: formatDate(c.last_verified_at) })}`
                          : c.status === "sealed"
                            ? ` · ${t("restore.notYetArchived")}`
                            : ""}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {copy && speeds.length === 0 ? <Notice tone="error">{t("restore.noTiers")}</Notice> : null}
          {single ? (
            // One tier only: no choice to make, state the term and the price plainly.
            <Card padding={20} gap={6}>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: "6px 20px" }}>
                <span style={{ fontWeight: 600 }}>{t("restore.singleTerm", { term: single.term })}</span>
                <span className="kv-mono" style={{ fontWeight: 600 }}>{single.price !== null ? formatEur(single.price) : "—"}</span>
              </div>
              <span className="kv-muted">{t("restore.singleRate", { rate: formatRate(single.rate) })}</span>
            </Card>
          ) : speeds.length > 1 ? (
            <div className="kv-stack" style={{ gap: 10 }}>
              <div style={{ fontWeight: 600 }}>{t("restore.speedQ")}</div>
              <div className="kv-stack" style={{ gap: 10 }}>
                {speeds.map((s) => (
                  <OptionCard
                    key={s.id}
                    selected={s.id === effective}
                    onSelect={() => setSpeed(s.id)}
                    title={s.title}
                    note={s.note}
                    price={s.price !== null ? formatEur(s.price) : "—"}
                    rate={t("restore.rate", { rate: formatRate(s.rate) })}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>
        <Card as="aside" padding={24} gap={18} className="kv-col-side">
          <SectionLabel>{t("restore.summary")}</SectionLabel>
          <div className="kv-summary-row">
            <span>{t("restore.archive")}</span>
            <span className="kv-mono">{vaultFound ? formatBytes(vaultFound.archive_bytes) : "—"}</span>
          </div>
          <div className="kv-summary-row">
            <span>{t("restore.provider")}</span>
            <span>{copy ? copy.provider.public_name : "—"}</span>
          </div>
          <div className="kv-summary-row">
            <span>{t("restore.term")}</span>
            <span>{chosen ? chosen.title : "—"}</span>
          </div>
          <SummaryTotal label={t("restore.total")} value={chosen?.price != null ? formatEur(chosen.price) : "—"} />
          <Button variant="primary" size="lg" block onClick={pay} busy={busy} disabled={!vaultFound || !copy || !chosen}>
            {t("restore.pay")}
          </Button>
          {err ? <Notice tone="error" role="alert">{errorText(err, t)}</Notice> : null}
          <div className="kv-muted">{t("restore.note")}</div>
        </Card>
      </div>
      <PaymentsDialog
        payments={pending ? [pending.payment] : null}
        title={t("restore.payTitle")}
        onClose={() => {
          const id = pending?.restore.id;
          setPending(null);
          if (id) nav(`/restores/${id}`);
        }}
        onAllPaid={() => {
          const id = pending?.restore.id;
          setPending(null);
          void qc.invalidateQueries({ queryKey: ["vaults"] });
          void qc.invalidateQueries({ queryKey: ["restores"] });
          if (id) nav(`/restores/${id}`);
        }}
      />
    </Page>
  );
}
