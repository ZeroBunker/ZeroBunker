import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, ChoiceChips, DataTable, Page, SectionLabel, Spinner } from "@zerobunker/ui";
import type { AdminProvider, ProviderStatus } from "../../api/providerTypes";
import { adminApi } from "../api";
import { countryName, formatDate, formatDateTime, formatRateEur, formatRateShort, languageName } from "../../provider/common/format";
import { BackLink, ErrorNotice, Facts, LoadMore, Mono, NoteDialog, ConfirmDialog, PageHeader, Status, TextArea, usePaged } from "../../provider/common/ui";
import { CheckLine } from "../../provider/components/SecretCards";
import { HistoryCard } from "../../provider/components/History";
import { dots, readiness } from "../../provider/components/logic";

type Filter = ProviderStatus | "all";
const FILTERS: Filter[] = ["pending", "approved", "draft", "rejected", "suspended", "delisted", "all"];

export function ProvidersScreen() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const f = (FILTERS.includes(sp.get("status") as Filter) ? sp.get("status") : "pending") as Filter;
  const list = usePaged<AdminProvider>("admin", adminApi.providersPath(f === "all" ? "" : f), { refetchInterval: 30_000 });
  return (
    <Page>
      <PageHeader title={t("padmin.providers.title")} sub={t("padmin.providers.sub")} />
      <ChoiceChips<Filter>
        kind="text"
        label={t("provider.common.filterStatus")}
        value={f}
        onChange={(v) => setSp({ status: v }, { replace: true })}
        options={FILTERS.map((v) => ({ value: v, label: v === "all" ? t("provider.common.all") : t(`provider.status.provider.${v}`) }))}
      />
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          minWidth={820}
          empty={list.items.length === 0 ? t("provider.common.none") : undefined}
          columns={[
            { key: "name", header: t("padmin.providers.colName"), width: "26%" },
            { key: "country", header: t("padmin.providers.colCountry"), width: "16%" },
            { key: "status", header: t("padmin.providers.colStatus"), width: "16%" },
            { key: "checks", header: t("padmin.providers.colChecks"), width: "22%" },
            { key: "submitted", header: t("padmin.providers.colSubmitted"), width: "20%" },
          ]}
        >
          {list.items.map((p) => {
            const r = readiness(p);
            return (
              <tr key={p.id}>
                <th scope="row">
                  <Link to={`/admin/providers/${p.id}`} className="kv-rowlink">
                    {p.public_name || <span className="kv-muted">{t("padmin.providers.unnamed")}</span>}
                  </Link>
                </th>
                <td>{countryName(p.country)}</td>
                <td>
                  <Status ns="provider" value={p.status} />
                </td>
                <td className={r.storage && r.payment ? "kv-success" : "kv-muted"}>
                  {t("padmin.providers.checksValue", {
                    storage: r.storage ? "✓" : "—",
                    payment: r.payment ? "✓" : "—",
                  })}
                </td>
                <td className="kv-muted">{formatDateTime(p.submitted_at)}</td>
              </tr>
            );
          })}
        </DataTable>
      )}
      <LoadMore q={list} />
    </Page>
  );
}

type Action = "approve" | "reject" | "suspend" | "reinstate";

export function ProviderDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["padmin", "provider", id], queryFn: () => adminApi.provider(id) });
  const [action, setAction] = useState<Action | null>(null);
  const [annotate, setAnnotate] = useState<string | null>(null);
  const [approveNote, setApproveNote] = useState("");
  const p = q.data;
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["padmin", "provider", id] });
    await qc.invalidateQueries({ queryKey: ["paged", "admin"] });
    await qc.invalidateQueries({ queryKey: ["padmin", "stats"] });
  };
  return (
    <Page gap={20}>
      <BackLink to="/admin/providers">{t("padmin.providers.back")}</BackLink>
      <ErrorNotice error={q.error} />
      {!p ? (
        q.isLoading ? <Spinner /> : null
      ) : (
        <>
          <PageHeader
            title={
              <span style={{ display: "inline-flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                {p.public_name || t("padmin.providers.unnamed")} <Status ns="provider" value={p.status} />
              </span>
            }
            sub={`${countryName(p.country)} · ${t("padmin.providers.created", { date: formatDate(p.created_at) })}`}
            actions={
              <>
                {p.status === "pending" ? (
                  <>
                    <Button variant="primary" onClick={() => setAction("approve")}>
                      {t("padmin.providers.approve")}
                    </Button>
                    <Button variant="danger" onClick={() => setAction("reject")}>
                      {t("padmin.providers.reject")}
                    </Button>
                  </>
                ) : null}
                {p.status === "approved" || p.status === "delisted" ? (
                  <Button variant="danger" onClick={() => setAction("suspend")}>
                    {t("padmin.providers.suspend")}
                  </Button>
                ) : null}
                {p.status === "suspended" ? (
                  <Button variant="primary" onClick={() => setAction("reinstate")}>
                    {t("padmin.providers.reinstate")}
                  </Button>
                ) : null}
              </>
            }
          />
          {p.review_note ? (
            <Card gap={6}>
              <SectionLabel>{t("padmin.providers.reviewNote")}</SectionLabel>
              <span style={{ whiteSpace: "pre-wrap" }}>{p.review_note}</span>
            </Card>
          ) : null}
          <div className="kv-columns" style={{ gap: "24px 32px" }}>
            <div className="kv-col-main" style={{ gap: 20 }}>
              <Card as="section" gap={14}>
                <SectionLabel>{t("padmin.providers.profile")}</SectionLabel>
                <Facts
                  items={[
                    [t("provider.listing.publicName"), p.public_name || "—"],
                    [t("provider.listing.country"), `${countryName(p.country)} (${p.country || "—"})`],
                    [t("provider.listing.languages"), p.languages?.map(languageName).join(", ") || "—"],
                    [t("provider.listing.email"), p.contact_email || "—"],
                    [t("provider.listing.phone"), p.contact_phone || "—"],
                    [t("provider.listing.description"), p.description || "—"],
                  ]}
                />
              </Card>
              <Card as="section" gap={14}>
                <SectionLabel>{t("padmin.providers.pricing")}</SectionLabel>
                {p.pricing ? (
                  <Facts
                    items={[
                      [t("provider.listing.staging"), t("provider.listing.perTbDay", { v: formatRateEur(p.pricing.staging_rate_cents_per_tb_day) })],
                      [t("provider.listing.archive"), t("provider.listing.perTb", { v: formatRateShort(p.pricing.archive_rate_cents_per_tb) })],
                      ...(["h24", "d7", "d30"] as const).map(
                        (s) =>
                          [
                            t(`provider.pricing.${s}`),
                            p.pricing?.restore_rates_cents_per_tb[s] !== undefined
                              ? t("provider.listing.perTb", { v: formatRateShort(p.pricing.restore_rates_cents_per_tb[s]) })
                              : t("provider.pricing.tierOff"),
                          ] as [string, string],
                      ),
                      [t("provider.pricing.downloadDays"), String(p.pricing.restore_download_days)],
                    ]}
                  />
                ) : (
                  <span className="kv-muted">{t("padmin.providers.noPricing")}</span>
                )}
              </Card>
              <HistoryCard history={p.history} note={false} />
              {p.history.incidents.length > 0 ? (
                <Card as="section" gap={10}>
                  <SectionLabel>{t("padmin.providers.incidents")}</SectionLabel>
                  {p.history.incidents.map((i) => (
                    <div key={i.id} style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
                      <span>
                        {formatDate(i.occurred_at)} · {i.summary}
                        {i.admin_note ? <span className="kv-muted"> · {i.admin_note}</span> : null}
                      </span>
                      <Button variant="secondary" onClick={() => setAnnotate(i.id)}>
                        {t("padmin.providers.annotate")}
                      </Button>
                    </div>
                  ))}
                </Card>
              ) : null}
            </div>
            <Card as="aside" gap={16} className="kv-col-side">
              <SectionLabel>{t("padmin.providers.checks")}</SectionLabel>
              <div className="kv-stack" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{t("provider.storage.title")}</span>
                {p.storage.configured ? (
                  <>
                    <Mono>{p.storage.endpoint}</Mono>
                    <Mono muted>
                      {p.storage.region} · {p.storage.bucket} · {t("provider.secret.configured", { hint: dots(p.storage.access_key_hint) })}
                    </Mono>
                    <CheckLine check={p.storage.last_check} />
                  </>
                ) : (
                  <span className="kv-muted">{t("provider.storage.none")}</span>
                )}
              </div>
              <div className="kv-stack pv-divider" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{t("provider.payments.stripe")}</span>
                {p.payments.stripe.configured ? (
                  <>
                    <Mono>{t("provider.secret.configured", { hint: dots(p.payments.stripe.key_hint) })}</Mono>
                    <CheckLine check={p.payments.stripe.last_check} />
                  </>
                ) : (
                  <span className="kv-muted">{t("provider.payments.stripeOff")}</span>
                )}
              </div>
              <div className="kv-stack pv-divider" style={{ gap: 6 }}>
                <span style={{ fontWeight: 600 }}>{t("provider.payments.bitcoin")}</span>
                {p.payments.bitcoin.configured ? (
                  <Mono>
                    {p.payments.bitcoin.kind === "address" ? t("provider.payments.btcAddressKind") : t("provider.payments.btcXpubKind")} ·{" "}
                    {t("provider.secret.configured", { hint: dots(p.payments.bitcoin.hint) })}
                  </Mono>
                ) : (
                  <span className="kv-muted">{t("provider.payments.bitcoinOff")}</span>
                )}
              </div>
              <div className="pv-divider">
                <Facts
                  items={[
                    [t("padmin.providers.verifiedAt"), formatDate(p.verification?.last_verified_at)],
                    [t("padmin.providers.nextDue"), <span className={p.verification?.overdue ? "kv-danger" : undefined}>{formatDate(p.verification?.next_due_at)}</span>],
                    [t("padmin.providers.submitted"), formatDateTime(p.submitted_at)],
                    [t("padmin.providers.approved"), formatDateTime(p.approved_at)],
                    [t("padmin.providers.owner"), <Link to={`/admin/users/${p.owner_user_id}`}>{p.owner_email || p.owner_user_id.slice(0, 8)}</Link>],
                    ...(p.deleted_at ? [[t("padmin.providers.deletedAt"), formatDateTime(p.deleted_at)] as [string, string]] : []),
                    [t("padmin.providers.id"), <Mono>{p.id}</Mono>],
                  ]}
                />
              </div>
              <span className="kv-muted" style={{ fontSize: 13 }}>
                {t("padmin.providers.noSecrets")}
              </span>
            </Card>
          </div>

          <ConfirmDialog
            open={action === "approve" || action === "reinstate"}
            title={action === "approve" ? t("padmin.providers.approveTitle") : t("padmin.providers.reinstateTitle")}
            confirm={action === "approve" ? t("padmin.providers.approve") : t("padmin.providers.reinstate")}
            onClose={() => setAction(null)}
            onConfirm={async () => {
              if (action === "approve") await adminApi.approve(p.id, approveNote.trim() || undefined);
              else await adminApi.reinstate(p.id);
              await refresh();
            }}
          >
            <p className="kv-p">{action === "approve" ? t("padmin.providers.approveNote") : t("padmin.providers.reinstateNote")}</p>
            {action === "approve" ? (
              <TextArea label={t("padmin.providers.approveNoteLabel")} value={approveNote} onChange={setApproveNote} rows={2} maxLength={1000} />
            ) : null}
          </ConfirmDialog>
          <NoteDialog
            open={action === "reject" || action === "suspend"}
            title={action === "reject" ? t("padmin.providers.rejectTitle") : t("padmin.providers.suspendTitle")}
            note={action === "reject" ? t("padmin.providers.rejectNote") : t("padmin.providers.suspendNote")}
            label={t("padmin.providers.noteLabel")}
            confirm={action === "reject" ? t("padmin.providers.reject") : t("padmin.providers.suspend")}
            danger
            onClose={() => setAction(null)}
            onSubmit={async (note) => {
              if (action === "reject") await adminApi.reject(p.id, note);
              else await adminApi.suspend(p.id, note);
              await refresh();
            }}
          />
          <NoteDialog
            open={!!annotate}
            title={t("padmin.providers.annotateTitle")}
            note={t("padmin.providers.annotateNote")}
            label={t("padmin.providers.noteLabel")}
            confirm={t("padmin.providers.annotate")}
            onClose={() => setAnnotate(null)}
            onSubmit={async (note) => {
              if (annotate) await adminApi.annotateIncident(p.id, annotate, note);
              await refresh();
            }}
          />
        </>
      )}
    </Page>
  );
}
