import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChoiceChips, DataTable, Page, Spinner, StatusBadge } from "@zerobunker/ui";
import { ARCHIVE_JOB_STATUSES, type ArchiveJob, type ArchiveJobStatus, type RestoreJob, type RestoreJobStatus } from "../../api/providerTypes";
import { providerApi } from "../api";
import { byDueDate, formatBytes, formatDateTime, formatNumber, formatRelative, isOverdue, shortId } from "../common/format";
import { cancelReasonText, ErrorNotice, LoadMore, Mono, PageHeader, Status, usePaged } from "../common/ui";

/** A vault copy as the provider knows it: opaque ids only (no names, no owner). */
export function CopyRef({ vaultId, copyId, to }: { vaultId: string; copyId: string; to?: string }) {
  const { t } = useTranslation();
  const body = (
    <span className="kv-stack" style={{ gap: 2 }}>
      <span>{t("provider.jobs.copyLabel", { id: shortId(copyId) })}</span>
      <Mono muted>{t("provider.jobs.vaultLabel", { id: shortId(vaultId) })}</Mono>
    </span>
  );
  return to ? (
    <Link to={to} className="kv-rowlink">
      {body}
    </Link>
  ) : (
    body
  );
}

type AFilter = ArchiveJobStatus | "all";
const A_FILTERS: AFilter[] = [...ARCHIVE_JOB_STATUSES, "all"];

export function ArchiveJobsScreen() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const f = (A_FILTERS.includes(sp.get("status") as AFilter) ? sp.get("status") : "queued") as AFilter;
  const q = usePaged<ArchiveJob>("v1", providerApi.archiveJobsPath(f === "all" ? "" : f), { refetchInterval: 30_000 });
  return (
    <Page>
      <PageHeader title={t("provider.archive.title")} sub={t("provider.archive.sub")} />
      <ChoiceChips<AFilter>
        kind="text"
        label={t("provider.common.filterStatus")}
        value={f}
        onChange={(v) => setSp({ status: v }, { replace: true })}
        options={A_FILTERS.map((v) => ({ value: v, label: v === "all" ? t("provider.common.all") : t(`provider.status.archive.${v}`) }))}
      />
      <ErrorNotice error={q.error} />
      {q.isLoading ? <Spinner /> : <ArchiveJobTable jobs={q.items} />}
      <LoadMore q={q} />
    </Page>
  );
}

export function ArchiveJobTable({ jobs }: { jobs: ArchiveJob[] }) {
  const { t } = useTranslation();
  return (
    <DataTable
      minWidth={760}
      empty={jobs.length === 0 ? t("provider.common.none") : undefined}
      columns={[
        { key: "copy", header: t("provider.archive.colCopy"), width: "28%" },
        { key: "size", header: t("provider.archive.colSize"), width: "14%", align: "right" },
        { key: "objects", header: t("provider.archive.colObjects"), width: "12%", align: "right" },
        { key: "sealed", header: t("provider.archive.colSealed"), width: "20%" },
        { key: "status", header: t("provider.archive.colStatus"), width: "26%" },
      ]}
    >
      {jobs.map((j) => (
        <tr key={j.id}>
          <th scope="row">
            <CopyRef vaultId={j.vault_id} copyId={j.copy_id} to={`/provider/archive-jobs/${j.id}`} />
          </th>
          <td className="kv-num">{formatBytes(j.archive_bytes)}</td>
          <td className="kv-num">{formatNumber(j.object_count)}</td>
          <td className="kv-muted">{formatDateTime(j.sealed_at)}</td>
          <td>
            <div className="kv-stack" style={{ gap: 2 }}>
              <Status ns="archive" value={j.status} />
              {j.status === "failed" && j.failure_reason ? (
                <span className="kv-muted" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                  {j.failure_reason}
                </span>
              ) : null}
              {j.status === "cancelled" ? (
                <span className="kv-muted" style={{ fontSize: 12 }}>
                  {cancelReasonText(j.cancel_reason, t)}
                </span>
              ) : null}
            </div>
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

type RFilter = "active" | RestoreJobStatus | "all";
const R_FILTERS: RFilter[] = ["active", "queued", "in_progress", "ready", "failed", "expired", "cancelled", "all"];

export async function restoreQueue(): Promise<RestoreJob[]> {
  const [q, p] = await Promise.all([providerApi.restoreJobs("queued"), providerApi.restoreJobs("in_progress")]);
  return [...q, ...p].sort(byDueDate);
}

export function RestoreJobsScreen() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const f = (R_FILTERS.includes(sp.get("status") as RFilter) ? sp.get("status") : "active") as RFilter;
  const active = useQuery({ queryKey: ["provider", "queue", "restore"], queryFn: restoreQueue, refetchInterval: 30_000, enabled: f === "active" });
  const paged = usePaged<RestoreJob>("v1", providerApi.restoreJobsPath(f === "all" || f === "active" ? "" : f), { enabled: f !== "active" });
  const items = f === "active" ? (active.data ?? []) : [...paged.items].sort(byDueDate);
  const loading = f === "active" ? active.isLoading : paged.isLoading;
  return (
    <Page>
      <PageHeader title={t("provider.restore.title")} sub={t("provider.restore.sub")} />
      <ChoiceChips<RFilter>
        kind="text"
        label={t("provider.common.filterStatus")}
        value={f}
        onChange={(v) => setSp({ status: v }, { replace: true })}
        options={R_FILTERS.map((v) => ({
          value: v,
          label: v === "all" ? t("provider.common.all") : v === "active" ? t("provider.restore.active") : t(`provider.status.restore.${v}`),
        }))}
      />
      <ErrorNotice error={f === "active" ? active.error : paged.error} />
      {loading ? <Spinner /> : <RestoreJobTable jobs={items} />}
      {f !== "active" ? <LoadMore q={paged} /> : null}
    </Page>
  );
}

export function RestoreJobTable({ jobs }: { jobs: RestoreJob[] }) {
  const { t } = useTranslation();
  const now = Date.now();
  return (
    <DataTable
      minWidth={820}
      empty={jobs.length === 0 ? t("provider.common.none") : undefined}
      columns={[
        { key: "due", header: t("provider.restore.colDue"), width: "22%" },
        { key: "copy", header: t("provider.restore.colCopy"), width: "26%" },
        { key: "speed", header: t("provider.restore.colSpeed"), width: "12%" },
        { key: "size", header: t("provider.restore.colSize"), width: "12%", align: "right" },
        { key: "status", header: t("provider.restore.colStatus"), width: "28%" },
      ]}
    >
      {jobs.map((r) => {
        const overdue = isOverdue(r, now);
        return (
          <tr key={r.id} className={overdue ? "pv-row-overdue" : undefined}>
            <th scope="row">
              <Link to={`/provider/restore-jobs/${r.id}`} className="kv-rowlink" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className={overdue ? "kv-danger" : undefined}>{formatDateTime(r.due_at)}</span>
                {r.status === "queued" || r.status === "in_progress" ? (
                  <span className={overdue ? "kv-danger" : "kv-muted"} style={{ fontSize: 12, fontWeight: 400 }}>
                    {overdue ? t("provider.restore.overdueBy", { rel: formatRelative(r.due_at, now) }) : formatRelative(r.due_at, now)}
                  </span>
                ) : null}
              </Link>
            </th>
            <td>
              <CopyRef vaultId={r.vault_id} copyId={r.copy_id} />
            </td>
            <td>{t(`provider.speed.${r.speed}`)}</td>
            <td className="kv-num">{formatBytes(r.bytes)}</td>
            <td>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Status ns="restore" value={r.status} />
                {overdue ? <StatusBadge tone="danger">{t("provider.restore.overdue")}</StatusBadge> : null}
                {r.status === "queued" && r.copy_status === "sealed" ? (
                  <span className="kv-muted" style={{ fontSize: 12 }}>
                    {t("provider.restore.waitsArchive")}
                  </span>
                ) : null}
              </div>
            </td>
          </tr>
        );
      })}
    </DataTable>
  );
}
