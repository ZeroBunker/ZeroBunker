// Per-provider payments (V2-PROVIDERS "Vault with copies", "Bitcoin", design V2-Checkout).
// Every payment goes straight to one provider: card through that provider's Stripe checkout
// (opened in the system browser), or Bitcoin to that provider's wallet (address + exact amount +
// a QR code generated locally). The app polls GET /payments/{id}.

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { openUrl } from "@tauri-apps/plugin-opener";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Button, Card, ChoiceChips, Dialog, Notice, QrCode, Spinner, StatusBadge } from "@zerobunker/ui";
import { api } from "../api/client";
import type { Payment, PaymentMethod, PaymentStatus, ProviderPublic } from "../api/types";
import { errorText, isCode } from "../lib/errors";
import { formatEur, loc } from "../lib/format";
import { countryName } from "../provider/common/format";

const TERMINAL: PaymentStatus[] = ["paid", "failed", "expired"];

export function isSettled(p: Payment | undefined | null): boolean {
  return !!p && p.status === "paid";
}

/** Public provider info by id (from the cached public list, else GET /providers/{id}). */
export function useProviderPublic(providerId: string | null | undefined) {
  const list = useQuery({ queryKey: ["providers"], queryFn: api.providers, staleTime: 60_000 });
  const fromList = list.data?.find((p) => p.id === providerId);
  const single = useQuery({
    queryKey: ["providerPublic", providerId],
    queryFn: () => api.providerPublic(providerId!),
    enabled: !!providerId && !!list.data && !fromList,
    retry: false,
    staleTime: 60_000,
  });
  return fromList ?? single.data ?? null;
}

/** Polls one payment until it reaches a terminal state. */
export function usePayment(paymentId: string | null | undefined) {
  return useQuery({
    queryKey: ["payment", paymentId],
    queryFn: () => api.payment(paymentId!),
    enabled: !!paymentId,
    refetchInterval: (q) => (q.state.data && TERMINAL.includes(q.state.data.status) ? false : 2500),
  });
}

function btc(sats: number): string {
  return (sats / 1e8).toFixed(8);
}

function useCountdown(iso: string | null | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const h = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(h);
  }, [iso]);
  return iso ? Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000)) : 0;
}

function CopyText({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="secondary"
      onClick={() => {
        void writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? t("pay.copied") : label}
    </Button>
  );
}

/** One provider's payment: method choice, card checkout, Bitcoin quote, status. */
export function PaymentCard({
  paymentId,
  providerId,
  title,
  onDrop,
  dropBusy,
}: {
  paymentId: string;
  providerId: string;
  /** Overrides the provider name heading (e.g. restore). */
  title?: string;
  /** Present when this copy can be dropped (unpaid, another copy remains). */
  onDrop?: () => void;
  dropBusy?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = usePayment(paymentId);
  const prov: ProviderPublic | null = useProviderPublic(providerId);
  const pay = q.data;
  const offered: PaymentMethod[] = q.data?.methods_available ?? prov?.payment_methods ?? [];
  const [choice, setChoice] = useState<PaymentMethod>(offered[0] ?? "card");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const opened = useRef<string | null>(null);
  const left = useCountdown(pay?.bitcoin?.expires_at);

  useEffect(() => {
    if (pay?.method) setChoice(pay.method);
    else if (!offered.includes(choice)) setChoice(offered[0] ?? "card");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pay?.method, offered.join(",")]);

  const start = async (method: PaymentMethod) => {
    setBusy(true);
    setErr(null);
    try {
      const p = await api.setPaymentMethod(paymentId, method);
      qc.setQueryData(["payment", paymentId], p);
      if (method === "card" && p.checkout_url) {
        opened.current = p.id;
        await openUrl(p.checkout_url);
      }
    } catch (e) {
      setErr(
        isCode(e, "bitcoin_address_busy")
          ? new Error(t("pay.addressBusy"))
          : isCode(e, "provider_suspended")
            ? new Error(t("pay.suspended"))
            : isCode(e, "method_unavailable")
              ? new Error(t("pay.methodUnavailable"))
              : isCode(e, "rate_unavailable")
                ? new Error(t("pay.rateUnavailable"))
                : isCode(e, "payment_in_progress")
                  ? new Error(t("pay.inProgress"))
                  : e,
      );
      void qc.invalidateQueries({ queryKey: ["payment", paymentId] });
    } finally {
      setBusy(false);
    }
  };

  const heading = title ?? prov?.public_name ?? t("pay.provider");
  const status = pay?.status;
  // An expired restore payment cannot be retried: a new restore is created instead.
  const retryable = (status === "failed" || status === "expired") && pay?.purpose !== "restore";
  const quoteExpired = pay?.method === "bitcoin" && status === "pending" && !!pay.bitcoin && left === 0;
  const chooseable = !!pay && offered.length > 0 && (status === "pending" || retryable) && !quoteExpired;
  const showChips = chooseable && offered.length > 1 && (pay?.method === null || retryable || status === "pending");

  return (
    <Card padding="18px 20px" gap={14}>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <div className="kv-stack" style={{ gap: 2 }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>{heading}</span>
          {prov ? <span className="kv-muted">{countryName(prov.country)}</span> : null}
        </div>
        <span className="kv-mono" style={{ fontSize: 20 }}>
          {pay ? formatEur(pay.amount_cents) : "—"}
        </span>
      </div>
      {!pay ? (
        q.error ? (
          <Notice tone="error">{errorText(q.error, t)}</Notice>
        ) : (
          <Spinner />
        )
      ) : status === "paid" ? (
        <StatusBadge tone="success" icon>
          {pay.method === "bitcoin" ? t("pay.paidBitcoin") : t("pay.paidCard")}
        </StatusBadge>
      ) : status === "needs_review" ? (
        <Notice role="status">
          {t("pay.needsReview")}
          {pay.bitcoin ? (
            <span className="kv-mono" style={{ display: "block", marginTop: 6, fontSize: 13 }}>
              {t("pay.received", { got: btc(pay.bitcoin.received_sats), want: btc(pay.bitcoin.amount_sats) })}
            </span>
          ) : null}
        </Notice>
      ) : status === "confirming" ? (
        <div className="kv-stack" style={{ gap: 6 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <Spinner />
            <span>{t("pay.confirming")}</span>
          </div>
          {pay.bitcoin ? (
            <span className="kv-muted kv-mono" style={{ fontSize: 13, overflowWrap: "anywhere" }}>
              {t("pay.confirmationsOf", { count: pay.bitcoin.confirmations, total: pay.bitcoin.required_confirmations })}
              {pay.bitcoin.txid ? ` · ${pay.bitcoin.txid}` : ""}
            </span>
          ) : null}
        </div>
      ) : (
        <>
          {status === "failed" || status === "expired" ? (
            <Notice tone="error" role="alert">
              {pay.purpose === "restore" ? t("pay.restoreExpired") : status === "failed" ? t("pay.failed") : t("pay.expired")}
            </Notice>
          ) : null}
          {offered.length === 0 && status === "pending" ? <Notice>{t("pay.suspended")}</Notice> : null}
          {showChips ? (
            <ChoiceChips<PaymentMethod>
              kind="text"
              label={t("pay.method")}
              options={offered.map((m) => ({ value: m, label: m === "card" ? t("pay.card") : t("pay.bitcoin") }))}
              value={choice}
              onChange={setChoice}
            />
          ) : null}
          {pay.method === "bitcoin" && pay.bitcoin && status === "pending" && choice === "bitcoin" ? (
            quoteExpired ? (
              <div className="kv-stack" style={{ gap: 10 }}>
                <Notice>{t("pay.quoteExpired")}</Notice>
                <Button variant="primary" busy={busy} onClick={() => void start("bitcoin")}>
                  {t("pay.newQuote")}
                </Button>
              </div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
                <QrCode
                  value={pay.bitcoin.uri || `bitcoin:${pay.bitcoin.address}?amount=${btc(pay.bitcoin.amount_sats)}`}
                  label={t("pay.qrLabel")}
                />
                <div className="kv-stack" style={{ gap: 10, flex: "1 1 240px", minWidth: 0 }}>
                  <div>
                    {t("pay.sendPrefix")} <strong className="kv-mono">{btc(pay.bitcoin.amount_sats)} BTC</strong> {t("pay.sendTo")}
                  </div>
                  <div className="kv-copyrow">{pay.bitcoin.address}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <CopyText value={pay.bitcoin.address} label={t("pay.copyAddress")} />
                    <CopyText value={btc(pay.bitcoin.amount_sats)} label={t("pay.copyAmount")} />
                  </div>
                  <div className="kv-muted" style={{ fontSize: 13 }}>
                    {t("pay.quoteValid", {
                      time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`,
                      rate: new Intl.NumberFormat(loc(), { maximumFractionDigits: 0 }).format(pay.bitcoin.rate / 100),
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <Spinner />
                    <span className="kv-muted">{t("pay.waitingNetwork")}</span>
                  </div>
                  <div className="kv-muted" style={{ fontSize: 13 }}>
                    {t("pay.exactAmount")}
                  </div>
                </div>
              </div>
            )
          ) : chooseable ? (
            choice === "card" ? (
              <div className="kv-stack" style={{ gap: 8 }}>
                <Button
                  variant="primary"
                  busy={busy}
                  onClick={() =>
                    pay.method === "card" && pay.checkout_url && status === "pending"
                      ? void openUrl(pay.checkout_url)
                      : void start("card")
                  }
                >
                  {t("pay.payAmount", { amount: formatEur(pay.amount_cents) })}
                </Button>
                {pay.method === "card" && status === "pending" ? (
                  <span className="kv-muted">{t("pay.cardWaiting")}</span>
                ) : null}
              </div>
            ) : (
              <Button variant="primary" busy={busy} onClick={() => void start("bitcoin")}>
                {t("pay.showBitcoin")}
              </Button>
            )
          ) : null}
          {onDrop ? (
            <div>
              <button type="button" className="kv-link-btn" disabled={dropBusy} onClick={onDrop}>
                {t("pay.drop")}
              </button>
            </div>
          ) : null}
        </>
      )}
      {err ? <p className="kv-p kv-danger">{errorText(err, t)}</p> : null}
    </Card>
  );
}

/**
 * Dialog for one or more payments created outside the vault checkout (restore, extension).
 * `onAllPaid` fires once every payment is `paid`.
 */
export function PaymentsDialog({
  payments,
  onAllPaid,
  onClose,
  title,
  note,
}: {
  payments: Payment[] | null;
  onAllPaid: () => void;
  onClose: () => void;
  title?: string;
  note?: string;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const ids = useMemo(() => (payments ?? []).map((p) => p.id), [payments]);
  const [tick, setTick] = useState(0);
  const fired = useRef(false);
  const cb = useRef(onAllPaid);
  cb.current = onAllPaid;

  useEffect(() => {
    fired.current = false;
    for (const p of payments ?? []) qc.setQueryData(["payment", p.id], p);
  }, [payments, qc]);

  useEffect(() => {
    if (!ids.length) return;
    const h = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(h);
  }, [ids]);

  useEffect(() => {
    if (!ids.length || fired.current) return;
    const all = ids.every((id) => qc.getQueryData<Payment>(["payment", id])?.status === "paid");
    if (all) {
      fired.current = true;
      cb.current();
    }
  }, [tick, ids, qc]);

  if (!payments || payments.length === 0) return null;
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={title ?? t("pay.title")}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t("common.close")}
        </Button>
      }
    >
      {note ? <p className="kv-p kv-muted">{note}</p> : null}
      {payments.length > 1 ? <p className="kv-p kv-muted">{t("pay.separate", { count: payments.length })}</p> : null}
      {payments.map((p) => (
        <PaymentCard key={p.id} paymentId={p.id} providerId={p.provider_id} />
      ))}
    </Dialog>
  );
}
