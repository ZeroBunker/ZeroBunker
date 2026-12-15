import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, ChoiceChips, DataTable, Notice, Page, ProgressBar, SectionLabel, Spinner } from "@zerobunker/ui";
import type { ProviderPayment } from "../../api/providerTypes";
import { providerApi } from "../api";
import { useProvider } from "../useProvider";
import { formatBytes, formatDateTime, formatEur, formatMonth, formatNumber, percent, shortId } from "../common/format";
import { ConfirmDialog, ErrorNotice, LoadMore, Mono, PageHeader, Status, StatTile, TextArea, usePaged } from "../common/ui";
import { PricingCard } from "../components/ProfileCards";

/** "Prețuri și încasări": prices + income + payments (incl. Bitcoin payments needing review). */
export function PricingScreen() {
  const { t } = useTranslation();
  const p = useProvider();
  return (
    <Page>
      <PageHeader title={t("provider.income.title")} sub={t("provider.income.sub")} />
      <div className="kv-columns" style={{ gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          <PricingCard provider={p} />
        </div>
        <div className="kv-col-side" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <IncomeCard />
        </div>
      </div>
      <PaymentsSection />
    </Page>
  );
}

function IncomeCard() {
  const { t } = useTranslation();
  const stats = useQuery({ queryKey: ["provider", "stats"], queryFn: providerApi.stats });
  const s = stats.data;
  const months = (s?.income_by_month ?? []).slice(-12);
  const max = Math.max(0, ...months.map((m) => m.amount_cents));
  return (
    <Card as="section" gap={14}>
      <SectionLabel>{t("provider.income.statsTitle")}</SectionLabel>
      <ErrorNotice error={stats.error} />
      {stats.isLoading ? <Spinner /> : null}
      {s ? (
        <>
          <StatTile label={t("provider.income.hosted")} value={formatBytes(s.hosted_bytes)} />
          <div className="kv-stack" style={{ gap: 6 }}>
            <span className="kv-label-caps">{t("provider.income.copies")}</span>
            {Object.entries(s.copies_by_status).length === 0 ? <span className="kv-muted">{t("provider.common.none")}</span> : null}
            {Object.entries(s.copies_by_status).map(([k, n]) => (
              <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <Status ns="copy" value={k} />
                <span className="kv-mono">{formatNumber(n ?? 0)}</span>
              </div>
            ))}
          </div>
          <div className="kv-stack" style={{ gap: 6 }}>
            <span className="kv-label-caps">{t("provider.income.byMonth")}</span>
            {months.length === 0 ? <span className="kv-muted">{t("provider.income.noIncome")}</span> : null}
            <div className="pv-bars">
              {months.map((m) => (
                <div key={m.month} className="pv-bar">
                  <span className="kv-mono">{formatMonth(m.month)}</span>
                  <ProgressBar thin value={percent(m.amount_cents, max)} label={formatEur(m.amount_cents)} />
                  <span className="kv-mono">{formatEur(m.amount_cents)}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </Card>
  );
}

type Filter = "" | "needs_review" | "confirming" | "paid" | "pending" | "failed" | "expired";

function PaymentsSection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>("");
  const [method, setMethod] = useState<"" | "card" | "bitcoin">("");
  const [note, setNote] = useState("");
  const list = usePaged<ProviderPayment>("v1", providerApi.paymentsPath(filter, method), { refetchInterval: 30_000 });
  const review = usePaged<ProviderPayment>("v1", providerApi.paymentsPath("needs_review"), { refetchInterval: 30_000 });
  const [action, setAction] = useState<{ p: ProviderPayment; kind: "accept" | "reject" } | null>(null);
  const filters: Filter[] = ["", "needs_review", "confirming", "paid", "pending", "failed", "expired"];

  return (
    <section className="kv-stack" style={{ gap: 14 }}>
      <SectionLabel>{t("provider.income.paymentsTitle")}</SectionLabel>
      {review.items.length > 0 ? <Notice tone="warn">{t("provider.income.reviewNotice", { count: review.items.length })}</Notice> : null}
      <ChoiceChips<Filter>
        kind="text"
        label={t("provider.common.filterStatus")}
        value={filter}
        onChange={setFilter}
        options={filters.map((f) => ({ value: f, label: f ? t(`provider.status.payment.${f}`) : t("provider.common.all") }))}
      />
      <ChoiceChips<"" | "card" | "bitcoin">
        kind="text"
        label={t("provider.income.colMethod")}
        value={method}
        onChange={setMethod}
        options={(["", "card", "bitcoin"] as const).map((m) => ({
          value: m,
          label: m ? t(`provider.income.method.${m}`) : t("provider.common.all"),
        }))}
      />
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          minWidth={880}
          empty={list.items.length === 0 ? t("provider.income.noPayments") : undefined}
          columns={[
            { key: "date", header: t("provider.income.colDate"), width: "16%" },
            { key: "purpose", header: t("provider.income.colPurpose"), width: "16%" },
            { key: "amount", header: t("provider.income.colAmount"), width: "12%", align: "right" },
            { key: "method", header: t("provider.income.colMethod"), width: "22%" },
            { key: "status", header: t("provider.income.colStatus"), width: "14%" },
            { key: "act", header: "", width: "20%" },
          ]}
        >
          {list.items.map((x) => (
            <tr key={x.id}>
              <th scope="row" style={{ fontWeight: 400 }}>
                <div className="kv-stack" style={{ gap: 2 }}>
                  <span>{formatDateTime(x.created_at)}</span>
                  <Mono muted>{shortId(x.id)}</Mono>
                </div>
              </th>
              <td>{t(`provider.income.purpose.${x.purpose}`, { defaultValue: x.purpose })}</td>
              <td className="kv-num">{formatEur(x.amount_cents)}</td>
              <td>
                {x.method === "bitcoin" && x.bitcoin ? (
                  <div className="kv-stack" style={{ gap: 2 }}>
                    <span>{t("provider.income.btcLine", { btc: (x.bitcoin.amount_sats / 1e8).toFixed(8) })}</span>
                    <Mono muted>
                      {x.bitcoin.txid ? `${x.bitcoin.txid.slice(0, 12)}…` : t("provider.income.noTx")} ·{" "}
                      {t("provider.income.confirmations", { count: x.bitcoin.confirmations })}
                    </Mono>
                    {x.bitcoin.received_sats != null && x.bitcoin.received_sats !== x.bitcoin.amount_sats ? (
                      <Mono muted>{t("provider.income.receivedLine", { btc: (x.bitcoin.received_sats / 1e8).toFixed(8) })}</Mono>
                    ) : null}
                  </div>
                ) : x.method ? (
                  t(`provider.income.method.${x.method}`)
                ) : (
                  <span className="kv-muted">—</span>
                )}
              </td>
              <td>
                <Status ns="payment" value={x.status} />
                {x.review_reason ? (
                  <div className="kv-muted" style={{ fontSize: 12 }}>
                    {t(`provider.income.reason.${x.review_reason}`)}
                  </div>
                ) : null}
              </td>
              <td>
                {x.status === "needs_review" ? (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <Button variant="primary" onClick={() => setAction({ p: x, kind: "accept" })}>
                      {t("provider.income.accept")}
                    </Button>
                    <Button variant="secondary" onClick={() => setAction({ p: x, kind: "reject" })}>
                      {t("provider.income.reject")}
                    </Button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <LoadMore q={list} />
      <ConfirmDialog
        open={!!action}
        title={action?.kind === "accept" ? t("provider.income.acceptTitle") : t("provider.income.rejectTitle")}
        confirm={action?.kind === "accept" ? t("provider.income.accept") : t("provider.income.reject")}
        danger={action?.kind === "reject"}
        onClose={() => {
          setAction(null);
          setNote("");
        }}
        onConfirm={async () => {
          if (!action) return;
          const n = note.trim() || undefined;
          if (action.kind === "accept") await providerApi.acceptPayment(action.p.id, n);
          else await providerApi.rejectPayment(action.p.id, n);
          setNote("");
          await qc.invalidateQueries({ queryKey: ["paged", "v1"] });
          await qc.invalidateQueries({ queryKey: ["provider", "stats"] });
        }}
      >
        {action ? (
          <>
            <p className="kv-p">{action.kind === "accept" ? t("provider.income.acceptNote") : t("provider.income.rejectNote")}</p>
            {action.p.review_reason ? <Notice tone="warn">{t(`provider.income.reason.${action.p.review_reason}`)}</Notice> : null}
            {action.p.bitcoin ? (
              <dl className="pv-facts">
                <dt>{t("provider.income.colAmount")}</dt>
                <dd>{formatEur(action.p.amount_cents)}</dd>
                <dt>{t("provider.income.quoted")}</dt>
                <dd className="kv-mono">{(action.p.bitcoin.amount_sats / 1e8).toFixed(8)} BTC</dd>
                <dt>{t("provider.income.received")}</dt>
                <dd className="kv-mono">
                  {action.p.bitcoin.received_sats != null ? `${(action.p.bitcoin.received_sats / 1e8).toFixed(8)} BTC` : "—"}
                </dd>
                <dt>{t("provider.income.quoteExpiry")}</dt>
                <dd>{formatDateTime(action.p.bitcoin.expires_at)}</dd>
                <dt>{t("provider.income.address")}</dt>
                <dd className="pv-mono-sm">{action.p.bitcoin.address}</dd>
                <dt>{t("provider.income.tx")}</dt>
                <dd className="pv-mono-sm">{action.p.bitcoin.txid ?? "—"}</dd>
              </dl>
            ) : null}
            <TextArea label={t("provider.income.noteLabel")} value={note} onChange={setNote} rows={2} maxLength={500} />
            <span className="kv-muted">{t("provider.income.audited")}</span>
          </>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
