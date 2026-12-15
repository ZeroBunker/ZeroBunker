import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, DataTable, Notice, Page, SectionLabel, Select, Spinner } from "@zerobunker/ui";
import type { AdminVault } from "../../api/providerTypes";
import { adminApi } from "../api";
import { formatBytes, formatDate, formatDateTime, formatEur } from "../../provider/common/format";
import { BackLink, cancelReasonText, ErrorNotice, Facts, LoadMore, Mono, PageHeader, SearchBox, Status, useDebounced, usePaged } from "../../provider/common/ui";
import { VaultTable } from "./Users";

const STATUSES = ["", "pending_payment", "open", "sealed", "archived", "expired", "deleted"] as const;
type S = (typeof STATUSES)[number];

export function VaultsScreen() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<S>("");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePaged<AdminVault>("admin", adminApi.vaultsPath(status, q));
  return (
    <Page>
      <PageHeader title={t("padmin.vaults.title")} sub={t("padmin.vaults.sub")} />
      <div className="pv-toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder={t("padmin.vaults.search")} />
        <Select<S>
          label={t("padmin.vaults.status")}
          value={status}
          onChange={setStatus}
          options={STATUSES.map((s) => ({ value: s, label: s ? t(`provider.status.vault.${s}`) : t("padmin.vaults.allStatuses") }))}
        />
      </div>
      <ErrorNotice error={list.error} />
      {list.isLoading ? <Spinner /> : <VaultTable vaults={list.items} owner />}
      <LoadMore q={list} />
    </Page>
  );
}

export function VaultDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["padmin", "vault", id], queryFn: () => adminApi.vault(id) });
  const v = q.data?.vault;
  const detail = q.data;
  return (
    <Page gap={20}>
      <BackLink to="/admin/vaults">{t("padmin.vaults.back")}</BackLink>
      <ErrorNotice error={q.error} />
      {!v ? (
        q.isLoading ? <Spinner /> : null
      ) : (
        <>
          <PageHeader
            title={
              <span style={{ display: "inline-flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                {v.name || t("padmin.vaults.nameErased")} <Status ns="vault" value={v.status} />
              </span>
            }
            sub={<Mono muted>{v.id}</Mono>}
          />
          {v.owner_deleted_at ? <Notice tone="info">{t("padmin.vaults.ownerDeletedNote", { date: formatDateTime(v.owner_deleted_at) })}</Notice> : null}
          <div className="kv-columns" style={{ gap: "24px 32px" }}>
            <div className="kv-col-main" style={{ gap: 12 }}>
              <SectionLabel>{t("padmin.vaults.copiesTitle")}</SectionLabel>
              <DataTable
                minWidth={760}
                empty={(v.copies ?? []).length === 0 ? t("provider.common.none") : undefined}
                columns={[
                  { key: "prov", header: t("padmin.vaults.provider"), width: "24%" },
                  { key: "status", header: t("padmin.vaults.status"), width: "14%" },
                  { key: "price", header: t("padmin.vaults.paid"), width: "22%" },
                  { key: "up", header: t("padmin.vaults.uploaded"), width: "14%", align: "right" },
                  { key: "tapes", header: t("padmin.vaults.tapes"), width: "26%" },
                ]}
              >
                {(v.copies ?? []).map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <Link to={`/admin/providers/${c.provider.id}`} className="kv-rowlink">
                        {c.provider.public_name}
                      </Link>{" "}
                      <span className="kv-muted">{c.provider.country}</span>
                    </th>
                    <td>
                      <Status ns="copy" value={c.status} />
                    </td>
                    <td>
                      {formatEur(c.price.total_cents)}{" "}
                      <span className="kv-muted" style={{ fontSize: 12 }}>
                        ({formatEur(c.price.staging_cents)} + {formatEur(c.price.archive_cents)})
                      </span>
                    </td>
                    <td className="kv-num">{formatBytes(c.uploaded_bytes)}</td>
                    <td className="kv-mono">{c.tapes.map((x) => x.label).join(", ") || "—"}</td>
                  </tr>
                ))}
              </DataTable>
              <SectionLabel>{t("padmin.vaults.jobsTitle")}</SectionLabel>
              <DataTable
                compact
                minWidth={640}
                empty={(detail?.archive_jobs ?? []).length === 0 ? t("provider.common.none") : undefined}
                columns={[
                  { key: "copy", header: t("padmin.vaults.copy"), width: "30%" },
                  { key: "st", header: t("padmin.vaults.status"), width: "20%" },
                  { key: "tapes", header: t("padmin.vaults.tapes"), width: "30%" },
                  { key: "at", header: t("padmin.vaults.doneAt"), width: "20%" },
                ]}
              >
                {(detail?.archive_jobs ?? []).map((j) => (
                  <tr key={j.id}>
                    <th scope="row" style={{ fontWeight: 400 }}>
                      <Mono>{j.copy_id.slice(0, 8)}</Mono>
                    </th>
                    <td>
                      <Status ns="archive" value={j.status} />
                      {j.cancel_reason ? <div className="kv-muted" style={{ fontSize: 12 }}>{cancelReasonText(j.cancel_reason, t)}</div> : null}
                    </td>
                    <td className="kv-mono">{j.tapes.map((x) => x.tape_label).join(", ") || "—"}</td>
                    <td className="kv-muted">{formatDateTime(j.completed_at)}</td>
                  </tr>
                ))}
              </DataTable>
              <SectionLabel>{t("padmin.vaults.restoresTitle")}</SectionLabel>
              <DataTable
                compact
                minWidth={640}
                empty={(detail?.restores ?? []).length === 0 ? t("provider.common.none") : undefined}
                columns={[
                  { key: "prov", header: t("padmin.vaults.provider"), width: "28%" },
                  { key: "st", header: t("padmin.vaults.status"), width: "22%" },
                  { key: "price", header: t("padmin.vaults.paid"), width: "20%", align: "right" },
                  { key: "at", header: t("padmin.vaults.created"), width: "30%" },
                ]}
              >
                {(detail?.restores ?? []).map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.provider?.public_name ?? <Mono>{r.copy_id.slice(0, 8)}</Mono>}</th>
                    <td>
                      <Status ns="restore" value={r.status} />
                      {r.failure_reason ? <div className="kv-muted" style={{ fontSize: 12 }}>{cancelReasonText(r.failure_reason, t)}</div> : null}
                    </td>
                    <td className="kv-num">{formatEur(r.price_cents)}</td>
                    <td className="kv-muted">{formatDateTime(r.created_at)}</td>
                  </tr>
                ))}
              </DataTable>
            </div>
            <Card as="aside" gap={16} className="kv-col-side">
              <SectionLabel>{t("padmin.vaults.details")}</SectionLabel>
              <Facts
                items={[
                  [t("padmin.vaults.owner"), <Link to={`/admin/users/${v.owner_id}`}>{v.owner_email}</Link>],
                  [t("padmin.vaults.keyMode"), t(`padmin.vaults.keyMode_${v.key_mode}`)],
                  [t("padmin.vaults.quota"), `${formatBytes(v.used_bytes)} / ${formatBytes(v.quota_bytes)}`],
                  [t("padmin.vaults.archiveBytes"), formatBytes(v.archive_bytes)],
                  [t("padmin.vaults.period"), t("padmin.vaults.days", { count: v.period_days })],
                  [t("padmin.vaults.stagingUntil"), formatDateTime(v.staging_expires_at)],
                  [t("padmin.vaults.sealedAt"), formatDateTime(v.sealed_at)],
                  [t("padmin.vaults.archivedAt"), formatDateTime(v.archived_at)],
                  [t("padmin.vaults.codeHint"), v.archive_code_hint ? <Mono>{v.archive_code_hint}</Mono> : "—"],
                  [t("padmin.vaults.created"), formatDate(v.created_at)],
                ]}
              />
            </Card>
          </div>
        </>
      )}
    </Page>
  );
}
