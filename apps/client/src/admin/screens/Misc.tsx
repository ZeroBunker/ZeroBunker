import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, DataTable, Notice, Page, SectionLabel, Select, Spinner, TextField } from "@zerobunker/ui";
import type { AdminPayment, AuditEntry } from "../../api/providerTypes";
import { adminApi } from "../api";
import { formatBytes, formatDateTime, formatEur, formatNumber, shortId } from "../../provider/common/format";
import { ConfirmDialog, ErrorNotice, LoadMore, Mono, PageHeader, Status, StatTile, useDebounced, usePaged } from "../../provider/common/ui";

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export function DashboardScreen() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["padmin", "stats"], queryFn: adminApi.stats, refetchInterval: 60_000 });
  const s = q.data;
  const sum = (o: Partial<Record<string, number>> | undefined) => Object.values(o ?? {}).reduce<number>((a, b) => a + (b ?? 0), 0);
  return (
    <Page>
      <PageHeader title={t("padmin.dashboard.title")} sub={t("padmin.dashboard.sub")} />
      <ErrorNotice error={q.error} />
      {q.isLoading ? <Spinner /> : null}
      {s ? (
        <>
          <div className="pv-stats">
            <StatTile
              to="/admin/providers?status=pending"
              label={t("padmin.dashboard.pending")}
              value={formatNumber(s.providers_by_status?.pending ?? 0)}
              note={t("padmin.dashboard.providersNote", {
                approved: s.providers_by_status?.approved ?? 0,
                delisted: s.providers_by_status?.delisted ?? 0,
                suspended: s.providers_by_status?.suspended ?? 0,
              })}
            />
            <StatTile
              to="/admin/users"
              label={t("padmin.dashboard.users")}
              value={formatNumber(s.users?.total ?? 0)}
              note={t("padmin.dashboard.usersNote", { verified: s.users?.verified ?? 0, disabled: s.users?.disabled ?? 0, deleted: s.users?.deleted ?? 0 })}
            />
            <StatTile to="/admin/vaults" label={t("padmin.dashboard.vaults")} value={formatNumber(sum(s.vaults_by_status))} />
            <StatTile label={t("padmin.dashboard.archived")} value={formatBytes(s.archived_bytes ?? 0)} />
            <StatTile label={t("padmin.dashboard.staging")} value={formatBytes(s.staging_used_bytes ?? 0)} />
            <StatTile
              to="/admin/payments"
              label={t("padmin.dashboard.payments30")}
              value={formatEur(s.payments_paid_cents_30d ?? 0)}
              note={t("padmin.dashboard.paymentsTotal", { total: formatEur(s.payments_paid_cents_total ?? 0) })}
            />
            <StatTile label={t("padmin.dashboard.incidents")} value={formatNumber(s.incidents ?? 0)} />
          </div>
          <div className="kv-columns" style={{ gap: "24px 32px" }}>
            <CountsCard title={t("padmin.dashboard.vaultsByStatus")} ns="vault" data={s.vaults_by_status} />
            <CountsCard title={t("padmin.dashboard.copiesByStatus")} ns="copy" data={s.copies_by_status} />
            <CountsCard title={t("padmin.dashboard.providersByStatus")} ns="provider" data={s.providers_by_status} />
          </div>
          <span className="kv-muted">{t("padmin.dashboard.noMoney")}</span>
        </>
      ) : null}
    </Page>
  );
}

function CountsCard({ title, ns, data }: { title: string; ns: "vault" | "copy" | "provider"; data: Partial<Record<string, number>> | undefined }) {
  const { t } = useTranslation();
  const entries = Object.entries(data ?? {});
  return (
    <Card as="section" gap={10} style={{ flex: "1 1 240px" }}>
      <SectionLabel>{title}</SectionLabel>
      {entries.length === 0 ? <span className="kv-muted">{t("provider.common.none")}</span> : null}
      {entries.map(([k, n]) => (
        <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
          <Status ns={ns} value={k} />
          <span className="kv-mono">{formatNumber(n ?? 0)}</span>
        </div>
      ))}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Payments (read-only)
// ---------------------------------------------------------------------------

const P_STATUSES = ["", "pending", "confirming", "paid", "needs_review", "failed", "expired"] as const;
const P_PURPOSES = ["", "vault", "staging_extend", "restore"] as const;

export function PaymentsScreen() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<(typeof P_STATUSES)[number]>("");
  const [purpose, setPurpose] = useState<(typeof P_PURPOSES)[number]>("");
  const list = usePaged<AdminPayment>("admin", adminApi.paymentsPath({ status, purpose }));
  return (
    <Page>
      <PageHeader title={t("padmin.payments.title")} sub={t("padmin.payments.sub")} />
      <div className="pv-toolbar">
        <Select
          label={t("padmin.payments.status")}
          value={status}
          onChange={setStatus}
          options={P_STATUSES.map((s) => ({ value: s, label: s ? t(`provider.status.payment.${s}`) : t("padmin.payments.allStatuses") }))}
        />
        <Select
          label={t("padmin.payments.purpose")}
          value={purpose}
          onChange={setPurpose}
          options={P_PURPOSES.map((s) => ({ value: s, label: s ? t(`provider.income.purpose.${s}`) : t("padmin.payments.allPurposes") }))}
        />
      </div>
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          minWidth={980}
          empty={list.items.length === 0 ? t("provider.common.none") : undefined}
          columns={[
            { key: "date", header: t("padmin.payments.date"), width: "14%" },
            { key: "user", header: t("padmin.payments.user"), width: "20%" },
            { key: "provider", header: t("padmin.payments.provider"), width: "16%" },
            { key: "purpose", header: t("padmin.payments.purpose"), width: "14%" },
            { key: "method", header: t("padmin.payments.method"), width: "10%" },
            { key: "amount", header: t("padmin.payments.amount"), width: "11%", align: "right" },
            { key: "status", header: t("padmin.payments.status"), width: "15%" },
          ]}
        >
          {list.items.map((p) => (
            <tr key={p.id}>
              <th scope="row" style={{ fontWeight: 400 }}>
                {formatDateTime(p.created_at)}
                <div>
                  <Mono muted>{shortId(p.id)}</Mono>
                </div>
              </th>
              <td style={{ overflowWrap: "anywhere" }}>
                <Link to={`/admin/users/${p.user_id}`}>{p.user_email}</Link>
              </td>
              <td>
                <Link to={`/admin/providers/${p.provider_id}`}>{shortId(p.provider_id)}</Link>
              </td>
              <td>{t(`provider.income.purpose.${p.purpose}`, { defaultValue: p.purpose })}</td>
              <td>{p.method ? t(`provider.income.method.${p.method}`) : "—"}</td>
              <td className="kv-num">{formatEur(p.amount_cents)}</td>
              <td>
                <Status ns="payment" value={p.status} />
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <LoadMore q={list} />
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Platform settings
// ---------------------------------------------------------------------------

function parseList(s: string): number[] | null {
  const parts = s.split(/[,\s]+/).filter(Boolean);
  if (!parts.length) return null;
  const n = parts.map(Number);
  if (n.some((x) => !Number.isInteger(x) || x <= 0)) return null;
  return [...new Set(n)].sort((a, b) => a - b);
}

export function PlatformScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["platform"], queryFn: adminApi.platform });
  const [tiers, setTiers] = useState("");
  const [periods, setPeriods] = useState("");
  const [max, setMax] = useState("3");
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setTiers(q.data.size_tiers_gb.join(", "));
    setPeriods(q.data.period_days.join(", "));
    setMax(String(q.data.max_providers_per_vault));
  }, [q.data]);
  const tl = parseList(tiers);
  const pl = parseList(periods);
  const mx = /^[1-3]$/.test(max.trim()) ? Number(max.trim()) : null;
  const valid = !!tl && !!pl && pl.every((d) => d <= 365) && mx !== null;
  return (
    <Page>
      <PageHeader title={t("padmin.platform.title")} sub={t("padmin.platform.sub")} />
      <ErrorNotice error={q.error} />
      {q.isLoading ? (
        <Spinner />
      ) : (
        <Card as="section" gap={16} style={{ maxWidth: 640 }}>
          <TextField label={t("padmin.platform.tiers")} mono value={tiers} onChange={(e) => setTiers(e.target.value)} hint={t("padmin.platform.tiersHint")} error={tl ? undefined : t("padmin.platform.invalid")} />
          <TextField label={t("padmin.platform.periods")} mono value={periods} onChange={(e) => setPeriods(e.target.value)} hint={t("padmin.platform.periodsHint")} error={pl ? undefined : t("padmin.platform.invalid")} />
          <TextField label={t("padmin.platform.maxProviders")} mono inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} hint={t("padmin.platform.maxProvidersHint")} error={mx === null ? t("padmin.platform.invalid") : undefined} />
          {q.data ? (
            <span className="kv-muted">
              {t("padmin.platform.bitcoin", { state: q.data.bitcoin_enabled ? t("provider.common.yes") : t("provider.common.no"), network: q.data.network })}
            </span>
          ) : null}
          {saved ? <span className="kv-success">{t("provider.common.saved")}</span> : null}
          <Button variant="primary" disabled={!valid} onClick={() => setOpen(true)} style={{ alignSelf: "flex-start" }}>
            {t("common.save")}
          </Button>
        </Card>
      )}
      <ConfirmDialog
        open={open}
        title={t("padmin.platform.confirmTitle")}
        confirm={t("common.save")}
        onClose={() => setOpen(false)}
        onConfirm={async () => {
          if (!tl || !pl || mx === null) return;
          setSaved(false);
          await adminApi.updatePlatform({ size_tiers_gb: tl, period_days: pl, max_providers_per_vault: mx });
          await qc.invalidateQueries({ queryKey: ["platform"] });
          setSaved(true);
        }}
      >
        <p className="kv-p">{t("padmin.platform.confirmNote")}</p>
        <Notice tone="info">{t("padmin.platform.priceNote")}</Notice>
      </ConfirmDialog>
    </Page>
  );
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

export function AuditScreen() {
  const { t } = useTranslation();
  const [action, setAction] = useState("");
  const [targetType, setTargetType] = useState("");
  const [targetId, setTargetId] = useState("");
  const path = useDebounced(adminApi.auditPath({ action: action.trim(), target_type: targetType.trim(), target_id: targetId.trim() }));
  const list = usePaged<AuditEntry>("admin", path);
  return (
    <Page>
      <PageHeader title={t("padmin.audit.title")} sub={t("padmin.audit.sub")} />
      <div className="pv-toolbar" style={{ alignItems: "flex-end" }}>
        <TextField smallLabel tone="surface" label={t("padmin.audit.action")} placeholder="provider.approve" value={action} onChange={(e) => setAction(e.target.value)} />
        <TextField smallLabel tone="surface" label={t("padmin.audit.targetType")} placeholder="provider" value={targetType} onChange={(e) => setTargetType(e.target.value)} />
        <TextField smallLabel tone="surface" mono label={t("padmin.audit.targetId")} value={targetId} onChange={(e) => setTargetId(e.target.value)} />
      </div>
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          compact
          minWidth={980}
          empty={list.items.length === 0 ? t("provider.common.none") : undefined}
          columns={[
            { key: "at", header: t("padmin.audit.at"), width: "15%" },
            { key: "actor", header: t("padmin.audit.actor"), width: "20%" },
            { key: "action", header: t("padmin.audit.action"), width: "18%" },
            { key: "target", header: t("padmin.audit.target"), width: "22%" },
            { key: "details", header: t("padmin.audit.details"), width: "25%" },
          ]}
        >
          {list.items.map((e) => (
            <tr key={e.id}>
              <th scope="row" style={{ fontWeight: 400 }}>
                {formatDateTime(e.created_at)}
              </th>
              <td style={{ overflowWrap: "anywhere" }}>
                {e.actor_email ?? t("padmin.audit.system")}
                <div>
                  <Mono muted>{e.ip}</Mono>
                </div>
              </td>
              <td>
                <Mono>{e.action}</Mono>
              </td>
              <td style={{ overflowWrap: "anywhere" }}>
                <button
                  type="button"
                  className="kv-link-btn"
                  onClick={() => {
                    setTargetType(e.target_type);
                    setTargetId(e.target_id);
                  }}
                >
                  {e.target_type}
                </button>{" "}
                <Mono muted>{e.target_id}</Mono>
              </td>
              <td style={{ overflowWrap: "anywhere" }}>
                <Mono muted>{e.details && Object.keys(e.details).length ? JSON.stringify(e.details) : "—"}</Mono>
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <LoadMore q={list} />
    </Page>
  );
}
