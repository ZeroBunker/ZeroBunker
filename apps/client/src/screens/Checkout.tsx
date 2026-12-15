import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Notice, Page, PageTitle, Spinner } from "@zerobunker/ui";
import { api } from "../api/client";
import type { Payment, VaultCopy } from "../api/types";
import { PaymentCard } from "../components/Payments";
import { StorageSteps } from "../components/Steps";
import { errorText, isCode } from "../lib/errors";
import { liveCopies } from "../lib/pricing";

/** Design V2-Checkout: one payment per chosen provider; the vault opens when all are confirmed. */
export function CheckoutScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const vault = useQuery({
    queryKey: ["vault", id],
    queryFn: () => api.vault(id),
    refetchInterval: (q) => (q.state.data?.status === "pending_payment" ? 3000 : false),
  });
  const [dropping, setDropping] = useState<VaultCopy | null>(null);
  const [dropBusy, setDropBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const v = vault.data;
  const copies = v ? liveCopies(v) : [];
  const payments = useQueries({
    queries: copies.map((c) => ({
      queryKey: ["payment", c.payment_id],
      queryFn: () => api.payment(c.payment_id!),
      enabled: !!c.payment_id,
      refetchInterval: (q: { state: { data?: Payment } }) =>
        q.state.data && ["paid", "failed", "expired"].includes(q.state.data.status) ? false : 2500,
    })),
  });
  const paidCount = copies.filter((c, i) => c.status !== "pending_payment" || payments[i]?.data?.status === "paid").length;
  const n = copies.length;

  const drop = async () => {
    if (!dropping) return;
    setDropBusy(true);
    setErr(null);
    try {
      const nv = await api.dropCopy(id, dropping.id);
      setDropping(null);
      qc.setQueryData(["vault", id], nv);
      await qc.invalidateQueries({ queryKey: ["vaults"] });
    } catch (e) {
      setErr(
        isCode(e, "copy_paid")
          ? new Error(t("checkout.dropPaid"))
          : isCode(e, "payment_in_progress")
            ? new Error(t("checkout.dropInProgress"))
            : isCode(e, "last_copy")
              ? new Error(t("checkout.dropLast"))
              : e,
      );
    } finally {
      setDropBusy(false);
    }
  };

  if (!v) {
    return (
      <Page>
        <StorageSteps current={2} />
        {vault.error ? <Notice tone="error">{errorText(vault.error, t)}</Notice> : <Spinner label={t("common.loading")} />}
      </Page>
    );
  }

  const open = v.status === "open";
  const dead = v.status === "deleted" || v.status === "expired";
  return (
    <Page>
      <StorageSteps current={2} />
      <div className="kv-stack" style={{ gap: 8 }}>
        <PageTitle>{t("checkout.title")}</PageTitle>
        <p className="kv-p kv-muted">
          {n === 1 ? t("checkout.intro1") : t("checkout.introN", { count: n })} <strong>{v.name}</strong>
        </p>
      </div>
      {dead ? <Notice tone="error">{t("checkout.dead")}</Notice> : null}
      <div className="kv-stack" style={{ gap: 12, maxWidth: 760 }}>
        {copies.map((c) =>
          c.payment_id ? (
            <PaymentCard
              key={c.id}
              paymentId={c.payment_id}
              providerId={c.provider.id}
              title={c.provider.public_name}
              onDrop={
                v.status === "pending_payment" && c.status === "pending_payment" && c.payment_status !== "paid" && n > 1
                  ? () => setDropping(c)
                  : undefined
              }
              dropBusy={dropBusy}
            />
          ) : null,
        )}
      </div>
      <div className="kv-stack" style={{ gap: 12, maxWidth: 760 }}>
        <p className="kv-p">
          {n === 1 ? t("checkout.opensWhen1") : t("checkout.opensWhenN", { count: n })}{" "}
          <span className="kv-muted">{t("checkout.confirmedOf", { done: paidCount, count: n })}</span>
        </p>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Button variant="primary" size="lg" disabled={!open} onClick={() => nav(`/vaults/${id}/staging`)}>
            {t("checkout.openVault")}
          </Button>
          <Link to="/" className="kv-btn kv-btn--secondary kv-btn--lg">
            {t("checkout.later")}
          </Link>
        </div>
      </div>
      <Dialog
        open={dropping !== null}
        onClose={() => setDropping(null)}
        title={t("checkout.dropTitle", { name: dropping?.provider.public_name ?? "" })}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDropping(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" busy={dropBusy} onClick={() => void drop()}>
              {t("checkout.dropConfirm")}
            </Button>
          </>
        }
      >
        <p className="kv-p">{t("checkout.dropBody", { remaining: n - 1 })}</p>
        {err ? <p className="kv-p kv-danger">{errorText(err, t)}</p> : null}
      </Dialog>
    </Page>
  );
}
