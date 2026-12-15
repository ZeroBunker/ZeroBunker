import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  buttonClass,
  Card,
  DataTable,
  Notice,
  Page,
  PageTitle,
  ProgressBar,
  Section,
  Spinner,
  StatusBadge,
} from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { Restore, Transfer, Vault } from "../api/types";
import { copiesPhrase } from "../lib/copies";
import { keptCopies, lastVerified } from "../lib/pricing";
import { countryName } from "../provider/common/format";
import { errorText } from "../lib/errors";
import { daysUntil, formatBytes, formatDate } from "../lib/format";

const STAGING: Vault["status"][] = ["pending_payment", "open", "expired"];
const SEALED: Vault["status"][] = ["sealed", "archived"];

export function VaultsScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const vaults = useQuery({ queryKey: ["vaults"], queryFn: api.vaults, refetchInterval: 15_000 });
  const restores = useQuery({ queryKey: ["restores"], queryFn: api.restores, refetchInterval: 30_000 });
  const incoming = useQuery({ queryKey: ["transfers", "incoming"], queryFn: () => api.transfers("incoming") });
  const [actionErr, setActionErr] = useState<unknown>(null);

  const list = vaults.data ?? [];
  const staging = list.filter((v) => STAGING.includes(v.status));
  const sealed = list.filter((v) => SEALED.includes(v.status));
  const restoreById = new Map<string, Restore>((restores.data ?? []).map((r) => [r.id, r]));

  // Resume interrupted uploads for open vaults (survives app restarts).
  useEffect(() => {
    for (const v of list) {
      if (v.status === "open") void native.stagingOpen(v.id, v.recipient).catch(() => undefined);
      else if (SEALED.includes(v.status)) void native.stagingForget(v.id).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.map((v) => `${v.id}:${v.status}`).join(",")]);

  const nav = useNavigate();
  const continuePayment = (v: Vault) => nav(`/vaults/${v.id}/checkout`);

  const respond = async (tr: Transfer, accept: boolean) => {
    setActionErr(null);
    try {
      if (accept) await api.acceptTransfer(tr.id);
      else await api.declineTransfer(tr.id);
      await qc.invalidateQueries({ queryKey: ["transfers"] });
      await qc.invalidateQueries({ queryKey: ["vaults"] });
    } catch (e) {
      setActionErr(e);
    }
  };

  const pendingIncoming = (incoming.data ?? []).filter((x) => x.status === "pending");

  return (
    <Page>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <PageTitle>{t("main.title")}</PageTitle>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <Link to="/restore" className={buttonClass({ variant: "secondary" })} style={{ color: "var(--kv-text)" }}>
            {t("main.haveCode")}
          </Link>
          <Link to="/new" className={buttonClass({ variant: "primary" })}>
            {t("main.newVault")}
          </Link>
        </div>
      </div>

      {actionErr ? <Notice tone="error" role="alert">{errorText(actionErr, t)}</Notice> : null}
      {vaults.error ? <Notice tone="error" role="alert">{errorText(vaults.error, t)}</Notice> : null}
      {vaults.isLoading ? <Spinner label={t("common.loading")} /> : null}

      {pendingIncoming.length > 0 ? (
        <Section title={t("main.incoming")}>
          {pendingIncoming.map((tr) => (
            <Card key={tr.id} row gap={24} style={{ justifyContent: "space-between" }}>
              <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 4 }}>
                <div className="kv-h2">{tr.vault_name}</div>
                <div className="kv-muted">
                  {t("main.incomingFrom", {
                    email: tr.from_email,
                    size: formatBytes(tr.archive_bytes),
                    date: formatDate(tr.expires_at),
                  })}
                </div>
              </div>
              <div style={{ display: "flex", gap: 12 }}>
                <Button variant="secondary" onClick={() => respond(tr, false)}>
                  {t("main.decline")}
                </Button>
                <Button variant="accent-outline" onClick={() => respond(tr, true)}>
                  {t("main.accept")}
                </Button>
              </div>
            </Card>
          ))}
        </Section>
      ) : null}

      {staging.length > 0 ? (
        <Section title={t("main.openSection")}>
          {staging.map((v) => (
            <StagingCard key={v.id} vault={v} onContinuePayment={() => continuePayment(v)} />
          ))}
        </Section>
      ) : null}

      {!vaults.isLoading && list.length === 0 ? <p className="kv-p kv-muted">{t("main.empty")}</p> : null}

      {sealed.length > 0 ? (
        <Section title={t("main.sealedSection")}>
          <DataTable
            minWidth={720}
            columns={[
              { key: "name", header: t("main.colName"), width: "28%" },
              { key: "copies", header: t("main.colCopies"), width: "17%" },
              { key: "size", header: t("main.colSize"), width: "10%", align: "right" },
              { key: "verified", header: t("main.colVerified"), width: "14%" },
              { key: "status", header: t("main.colStatus"), width: "31%" },
            ]}
          >
            {sealed.map((v) => {
              const r = v.active_restore_id ? restoreById.get(v.active_restore_id) : undefined;
              return (
                <tr key={v.id}>
                  <th scope="row">
                    <Link to={`/vaults/${v.id}`} className="kv-rowlink">
                      {v.name}
                    </Link>
                  </th>
                  <td className="kv-code">{copiesPhrase(v, t).code}</td>
                  <td className="kv-num">{formatBytes(v.archive_bytes)}</td>
                  <td className="kv-muted">{formatDate(lastVerified(v))}</td>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                      {v.active_restore_id ? (
                        <>
                          <StatusBadge tone={r?.status === "ready" ? "success" : "info"}>
                            {r?.status === "ready" ? t("status.restoreReady") : t("status.restoring")}
                          </StatusBadge>
                          <Link to={`/restores/${v.active_restore_id}`} style={{ fontWeight: 500 }} className="kv-nowrap">
                            {t("main.seeStatus")}
                          </Link>
                        </>
                      ) : (
                        <>
                          <VaultStatus vault={v} />
                          {!v.archive_code_acknowledged ? (
                            <Link to={`/vaults/${v.id}/sealed`} style={{ fontWeight: 500 }} className="kv-nowrap">
                              {t("sealed.reveal")}
                            </Link>
                          ) : (
                            <Link to={`/restore?vault=${v.id}`} style={{ fontWeight: 500 }} className="kv-nowrap">
                              {t("main.recover")}
                            </Link>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </DataTable>
        </Section>
      ) : null}

    </Page>
  );
}

function StagingCard({ vault: v, onContinuePayment }: { vault: Vault; onContinuePayment: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const pct = v.quota_bytes > 0 ? Math.round((v.used_bytes / v.quota_bytes) * 100) : 0;
  let note: string;
  const copies = keptCopies(v);
  const where = t("main.providersLine", {
    count: copies.length,
    countries: [...new Set(copies.map((c) => countryName(c.provider.country)))].join(", "),
  });
  if (v.status === "pending_payment") note = t("main.pendingPayment", { done: copies.filter((c) => c.status !== "pending_payment").length, count: copies.length });
  else if (v.status === "expired") note = t("main.expired", { date: formatDate(v.expired_at ?? v.staging_expires_at) });
  else note = `${where} ${t("main.openUntil", { count: daysUntil(v.staging_expires_at), date: formatDate(v.staging_expires_at) })}`;

  const action =
    v.status === "pending_payment" ? (
      <Button variant="accent-outline" onClick={onContinuePayment}>
        {t("main.continuePayment")}
      </Button>
    ) : (
      <Button variant="accent-outline" onClick={() => nav(`/vaults/${v.id}/staging`)}>
        {v.status === "expired" ? t("main.extend") : t("main.open")}
      </Button>
    );

  return (
    <Card row gap={24}>
      <div style={{ flex: "1 1 260px", display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="kv-h2">{v.name}</div>
        <div className={v.status === "expired" ? "kv-danger" : "kv-muted"}>{note}</div>
      </div>
      {v.status === "pending_payment" ? null : (
      <div style={{ flex: "1 1 240px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="kv-mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
          <span>{t("main.uploaded", { size: formatBytes(v.used_bytes) })}</span>
          <span className="kv-muted">{t("main.ofQuota", { size: formatBytes(v.quota_bytes) })}</span>
        </div>
        <ProgressBar value={pct} label={t("main.usedAria", { pct })} />
      </div>
      )}
      {action}
    </Card>
  );
}

/** Archived: "Disponibil" (design), with a warning when a copy was declared lost. */
function VaultStatus({ vault: v }: { vault: Vault }) {
  const { t } = useTranslation();
  const lost = v.copies.filter((c) => c.status === "lost").length;
  if (lost > 0)
    return <StatusBadge tone="warn">{t("main.copiesLost", { count: lost })}</StatusBadge>;
  if (v.status === "archived") return <StatusBadge tone="success">{t("main.available")}</StatusBadge>;
  return <StatusBadge tone="info">{t("main.archiving")}</StatusBadge>;
}
