import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  Button,
  Card,
  ChoiceChips,
  DataTable,
  Dialog,
  FileIcon,
  FolderIcon,
  LockIcon,
  Notice,
  Page,
  PageTitle,
  ProgressBar,
  Spinner,
  StatusBadge,
  SummaryRow,
  type StatusTone,
} from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { Payment, StagingItem, StagingSnapshot, Vault } from "../api/types";
import { PaymentsDialog } from "../components/Payments";
import { StorageSteps } from "../components/Steps";
import { UnlockDialog } from "../components/UnlockDialog";
import { errorText, isCode } from "../lib/errors";
import { daysUntil, formatBytes, formatDate, formatEur } from "../lib/format";
import { liveCopies } from "../lib/pricing";
import { countryName } from "../provider/common/format";

export function StagingScreen() {
  const { id = "" } = useParams();
  const vault = useQuery({ queryKey: ["vault", id], queryFn: () => api.vault(id), refetchInterval: 5_000 });
  const v = vault.data;
  if (vault.error) return <ErrorPage error={vault.error} />;
  if (!v) return <Page><Spinner /></Page>;
  if (v.status === "sealed" || v.status === "archived")
    return <Navigate to={`/vaults/${v.id}/sealed`} replace />;
  if (v.status === "pending_payment" || v.status === "deleted") return <Navigate to="/" replace />;
  return <StagingView vault={v} />;
}

function ErrorPage({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return (
    <Page>
      <Notice tone="error" role="alert">{errorText(error, t)}</Notice>
    </Page>
  );
}

function StagingView({ vault: v }: { vault: Vault }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const platform = useQuery({ queryKey: ["platform"], queryFn: api.platform });
  const [snap, setSnap] = useState<StagingSnapshot | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [over, setOver] = useState(false);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [sealing, setSealing] = useState(false);
  const [confirmSeal, setConfirmSeal] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<StagingItem | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [deleteVaultOpen, setDeleteVaultOpen] = useState(false);
  const isOpen = v.status === "open";

  useEffect(() => {
    let alive = true;
    if (isOpen) {
      native
        .stagingOpen(v.id, v.recipient)
        .then((s) => alive && setSnap(s))
        .catch((e) => alive && setErr(e));
    }
    const un = listen<StagingSnapshot>("staging-progress", (e) => {
      if (e.payload.vault_id === v.id) setSnap(e.payload);
    });
    return () => {
      alive = false;
      void un.then((f) => f());
    };
  }, [v.id, v.recipient, isOpen]);

  const add = useCallback(
    async (paths: string[]) => {
      if (!paths.length || !isOpen) return;
      setErr(null);
      try {
        setSnap(await native.stagingAdd(v.id, paths));
      } catch (e) {
        setErr(e);
      }
    },
    [v.id, isOpen],
  );

  // Native drag & drop: the webview receives paths only, never file contents.
  useEffect(() => {
    const un = getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === "enter" || p.type === "over") setOver(true);
      else if (p.type === "leave") setOver(false);
      else if (p.type === "drop") {
        setOver(false);
        void add(p.paths);
      }
    });
    return () => {
      void un.then((f) => f());
    };
  }, [add]);

  const pickFiles = async () => {
    const r = await openDialog({ multiple: true, directory: false });
    if (r) await add(Array.isArray(r) ? r : [r]);
  };
  const pickFolder = async () => {
    const r = await openDialog({ multiple: true, directory: true });
    if (r) await add(Array.isArray(r) ? r : [r]);
  };

  const act = async (fn: () => Promise<StagingSnapshot>) => {
    setErr(null);
    try {
      setSnap(await fn());
    } catch (e) {
      setErr(e);
    }
  };

  // Sealing is free (archiving was paid with the vault) and immediate: the server seals,
  // generates the archive code and queues the archive job in one step.
  const seal = async () => {
    setConfirmSeal(false);
    setSealing(true);
    setErr(null);
    try {
      setSnap(await native.stagingPrepareSeal(v.id));
      const sealed = await api.seal(v.id);
      qc.setQueryData(["vault", v.id], sealed);
      await qc.invalidateQueries({ queryKey: ["vaults"] });
      nav(`/vaults/${v.id}/sealed`);
    } catch (e) {
      setErr(e);
    } finally {
      setSealing(false);
    }
  };

  /** Re-open the payments of an extension that is still waiting. */
  const payExtension = async () => {
    const ext = v.pending_extension;
    if (!ext) return;
    try {
      const all = await api.payments();
      setPayments(all.filter((p) => p.extension_id === ext.id && p.status !== "paid"));
    } catch (e) {
      setErr(e);
    }
  };

  const deleteVault = async () => {
    try {
      await api.deleteVault(v.id);
      await native.stagingForget(v.id);
      await qc.invalidateQueries({ queryKey: ["vaults"] });
      nav("/", { replace: true });
    } catch (e) {
      setErr(e);
      setDeleteVaultOpen(false);
    }
  };

  const p = platform.data;
  const copies = liveCopies(v);
  const dests = snap?.destinations ?? [];
  const failedDest = dests.some((d) => d.files_failed > 0);
  const used = v.used_bytes;
  const pct = v.quota_bytes ? Math.round((used / v.quota_bytes) * 100) : 0;
  const pending = snap?.files_pending ?? 0;
  const busyUploading = (snap?.running ?? false) || pending > 0;
  const canSeal = isOpen && !!snap && !busyUploading && snap.files_done > 0 && snap.unknown_server_objects === 0 && !failedDest;

  return (
    <Page gap={24}>
      <StorageSteps current={3} />
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "8px 16px" }}>
        <PageTitle>{v.name}</PageTitle>
        <span className={isOpen ? "kv-muted" : "kv-danger"}>
          {isOpen ? t("staging.remaining", { count: daysUntil(v.staging_expires_at) }) : t("staging.expiredTitle")}
        </span>
      </div>

      {err ? <Notice tone="error" role="alert">{errorText(err, t)}</Notice> : null}
      {snap?.last_error && pending > 0 && !snap.running ? (
        <Notice tone="error" role="alert">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
            <span>{t("staging.connectionLost", { error: snap.last_error })}</span>
            <Button variant="secondary" onClick={() => act(() => native.stagingOpen(v.id, v.recipient))}>
              {t("staging.resumeAll")}
            </Button>
          </div>
        </Notice>
      ) : null}
      {snap && snap.unknown_server_objects > 0 ? (
        <Notice role="status">
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
            <span>{t("staging.unknownObjects", { count: snap.unknown_server_objects })}</span>
            <Button variant="secondary" onClick={() => setUnlockOpen(true)}>
              {t("staging.unlockImport")}
            </Button>
          </div>
        </Notice>
      ) : null}

      <div className="kv-columns">
        <div className="kv-col-main" style={{ gap: 20 }}>
          {isOpen ? (
            <div className={over ? "kv-dropzone kv-dropzone--over" : "kv-dropzone"}>
              <div style={{ fontWeight: 600, fontSize: 16 }}>{t("staging.drop")}</div>
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 12 }}>
                <Button variant="filled" onClick={pickFiles}>
                  {t("staging.pickFiles")}
                </Button>
                <Button variant="filled" onClick={pickFolder}>
                  {t("staging.pickFolder")}
                </Button>
                {/* "Adaugă modele AI din catalog" is hidden in v1 (owner decision). */}
              </div>
            </div>
          ) : null}
          <DataTable
            compact
            minWidth={480}
            columns={[
              { key: "item", header: t("staging.colItem"), width: "54%" },
              { key: "size", header: t("staging.colSize"), width: "20%", align: "right" },
              { key: "status", header: t("staging.colStatus"), width: "26%" },
            ]}
            empty={snap && snap.items.length === 0 ? t("staging.empty") : undefined}
          >
            {(snap?.items ?? []).map((it) => (
              <ItemRow
                key={it.id}
                item={it}
                onPause={() => act(() => native.stagingPause(v.id, it.id))}
                onResume={() => act(() => native.stagingResume(v.id, it.id))}
                onCancel={() => act(() => native.stagingCancel(v.id, it.id))}
                onDelete={() => setConfirmDelete(it)}
              />
            ))}
          </DataTable>
        </div>

        <aside className="kv-col-side" style={{ gap: 20 }}>
          <Card gap={10}>
            <div className="kv-mono" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <span style={{ fontSize: 22, fontWeight: 500 }}>{formatBytes(used)}</span>
              <span className="kv-muted" style={{ fontSize: 13 }}>
                {t("staging.quotaOf", { quota: formatBytes(v.quota_bytes) })}
              </span>
            </div>
            <ProgressBar value={pct} label={t("main.usedAria", { pct })} />
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span className="kv-muted">{t("staging.expires", { date: formatDate(v.staging_expires_at) })}</span>
              {v.pending_extension ? (
                <button type="button" className="kv-link-btn" onClick={() => void payExtension()}>
                  {t("staging.extensionWaiting", { count: v.pending_extension.days })}
                </button>
              ) : (
                <button type="button" className="kv-link-btn" onClick={() => setExtendOpen(true)}>
                  {t("staging.extend")}
                </button>
              )}
            </div>
          </Card>
          {copies.length > 0 ? (
            <Card gap={10}>
              {copies.map((c) => {
                const d = dests.find((x) => x.copy_id === c.id);
                const pctc = d && d.total_bytes ? Math.floor((d.done_bytes / d.total_bytes) * 100) : 100;
                const upToDate = !d || (d.files_done >= d.files_total && d.files_failed === 0);
                return (
                  <div key={c.id} className="kv-stack" style={{ gap: 4 }}>
                    <div className="kv-summary-row">
                      <span>
                        {c.provider.public_name}, {countryName(c.provider.country)}
                      </span>
                      <span className={d && d.files_failed > 0 ? "kv-danger kv-nowrap" : upToDate ? "kv-success kv-nowrap" : "kv-muted kv-nowrap"}>
                        {d && d.files_failed > 0
                          ? t("staging.destFailed", { count: d.files_failed })
                          : upToDate
                            ? t("staging.destUpToDate")
                            : t("staging.destCopying", { pct: pctc })}
                      </span>
                    </div>
                    {d && d.files_failed > 0 && d.last_error ? (
                      <span className="kv-danger" style={{ fontSize: 12 }}>
                        {d.last_error}
                      </span>
                    ) : null}
                  </div>
                );
              })}
              {failedDest ? (
                <Button variant="secondary" onClick={() => act(() => native.stagingOpen(v.id, v.recipient))}>
                  {t("staging.resumeAll")}
                </Button>
              ) : null}
            </Card>
          ) : null}
          <Card padding={24} gap={14}>
            <h2 className="kv-h2">{t("staging.doneQ")}</h2>
            <p className="kv-p kv-muted">{t("staging.sealNote")}</p>
            <div className="kv-stack" style={{ gap: 8, paddingTop: 14, borderTop: "1px solid var(--kv-line)" }}>
              {copies.map((c) => (
                <div key={c.id} className="kv-summary-row">
                  <span>{t("staging.archivePaidAt", { name: c.provider.public_name, amount: formatEur(c.price.archive_cents) })}</span>
                  <span className="kv-success kv-nowrap">{t("staging.archivePaid")}</span>
                </div>
              ))}
            </div>
            <Button
              variant="primary"
              size="lg"
              block
              icon={<LockIcon />}
              onClick={() => setConfirmSeal(true)}
              busy={sealing}
              disabled={!canSeal}
            >
              {t("staging.seal")}
            </Button>
            {busyUploading ? (
              <div className="kv-muted">{t("staging.waitUploads", { count: pending })}</div>
            ) : snap && snap.files_done === 0 ? (
              <div className="kv-muted">{t("staging.sealEmpty")}</div>
            ) : null}
          </Card>
          <button
            type="button"
            className="kv-link-btn kv-danger"
            style={{ alignSelf: "flex-start", color: "var(--kv-danger)" }}
            onClick={() => setDeleteVaultOpen(true)}
          >
            {t("staging.deleteVault")}
          </button>
        </aside>
      </div>

      <Dialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title={t("staging.deleteConfirmTitle", { name: confirmDelete?.name ?? "" })}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const it = confirmDelete;
                setConfirmDelete(null);
                if (it) void act(() => native.stagingDelete(v.id, it.id));
              }}
            >
              {t("staging.deleteItem")}
            </Button>
          </>
        }
      >
        <p className="kv-p kv-muted">{t("staging.deleteConfirm")}</p>
      </Dialog>

      <Dialog
        open={confirmSeal}
        onClose={() => setConfirmSeal(false)}
        title={t("staging.sealConfirmTitle", { name: v.name })}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmSeal(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" icon={<LockIcon />} onClick={seal} disabled={!canSeal}>
              {t("staging.seal")}
            </Button>
          </>
        }
      >
        <p className="kv-p kv-muted">{t("staging.sealConfirmBody", { size: formatBytes(used) })}</p>
        <p className="kv-p kv-muted">{t("staging.sealConfirmPaid")}</p>
      </Dialog>

      <Dialog
        open={deleteVaultOpen}
        onClose={() => setDeleteVaultOpen(false)}
        title={t("staging.deleteVaultTitle")}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDeleteVaultOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" onClick={deleteVault}>
              {t("staging.deleteVault")}
            </Button>
          </>
        }
      >
        <p className="kv-p kv-muted">{t("staging.deleteVaultBody")}</p>
      </Dialog>

      {extendOpen && p ? (
        <ExtendDialog
          periods={p.period_days}
          price={(d) =>
            copies.reduce(
              (sum, c) => sum + Math.max(50, Math.ceil((v.quota_bytes * c.rates.staging_rate_cents_per_tb_day * d) / 1e12)),
              0,
            )
          }
          perCopy={copies.length}
          onClose={() => setExtendOpen(false)}
          onPay={async (days) => {
            const r = await api.extendVault(v.id, days).catch((e: unknown) => {
              throw isCode(e, "extension_pending") ? new Error(t("staging.extensionPending")) : e;
            });
            setExtendOpen(false);
            setPayments(r.payments);
          }}
        />
      ) : null}

      <UnlockDialog
        vault={v}
        open={unlockOpen}
        onClose={() => setUnlockOpen(false)}
        onUnlocked={() => {
          setUnlockOpen(false);
          void act(() => native.stagingImport(v.id));
        }}
      />

      <PaymentsDialog
        payments={payments}
        title={t("staging.extendTitle")}
        note={t("staging.extendNote")}
        onClose={() => setPayments(null)}
        onAllPaid={() => {
          setPayments(null);
          void qc.invalidateQueries({ queryKey: ["vault", v.id] });
          void qc.invalidateQueries({ queryKey: ["vaults"] });
        }}
      />
    </Page>
  );
}

function ItemRow({
  item: it,
  onPause,
  onResume,
  onCancel,
  onDelete,
}: {
  item: StagingItem;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const pct = it.total_bytes ? Math.floor((it.done_bytes / it.total_bytes) * 100) : it.status === "done" ? 100 : 0;
  const tone: StatusTone =
    it.status === "done" ? "muted" : it.status === "failed" ? "danger" : it.status === "uploading" ? "info" : "muted";
  const label =
    it.status === "uploading" ? t("staging.st_uploading", { pct }) : t(`staging.st_${it.status}` as "staging.st_done");
  const action = (text: string, fn: () => void) => (
    <button type="button" className="kv-link-btn" style={{ textDecoration: "none" }} onClick={fn}>
      {text}
    </button>
  );
  return (
    <tr>
      <th scope="row">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span className="kv-muted" style={{ display: "inline-flex" }}>
            {it.is_dir ? <FolderIcon /> : <FileIcon />}
          </span>
          <span style={{ overflowWrap: "anywhere" }}>{it.name}</span>
        </div>
        {it.is_dir && it.status !== "done" ? (
          <div className="kv-muted" style={{ fontSize: 12, fontWeight: 400, marginTop: 2 }}>
            {t("staging.files", { done: it.files_done, count: it.file_count })}
          </div>
        ) : null}
        {it.error && it.status === "failed" ? (
          <div className="kv-danger" style={{ fontSize: 12, fontWeight: 400, marginTop: 2 }}>
            {it.error}
          </div>
        ) : null}
      </th>
      <td className="kv-num">{formatBytes(it.total_bytes)}</td>
      <td>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <StatusBadge tone={tone}>{label}</StatusBadge>
            <div style={{ display: "flex", gap: 12, fontSize: 13 }}>
              {it.status === "uploading" || it.status === "queued" ? action(t("staging.pause"), onPause) : null}
              {it.status === "paused" || it.status === "failed" ? action(t("staging.resume"), onResume) : null}
              {it.status !== "done" ? action(t("staging.cancelItem"), onCancel) : null}
              {it.status === "done" ? action(t("staging.deleteItem"), onDelete) : null}
            </div>
          </div>
          {it.status !== "done" && it.status !== "queued" ? <ProgressBar thin value={pct} label={label} /> : null}
        </div>
      </td>
    </tr>
  );
}

function ExtendDialog({
  periods,
  price,
  perCopy,
  onClose,
  onPay,
}: {
  perCopy: number;
  periods: number[];
  price: (days: number) => number;
  onClose: () => void;
  onPay: (days: number) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [days, setDays] = useState(periods[0] ?? 7);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("staging.extendTitle")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setErr(null);
              try {
                await onPay(days);
              } catch (e) {
                setErr(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("staging.extendPay", { amount: formatEur(price(days)) })}
          </Button>
        </>
      }
    >
      <ChoiceChips
        kind="mono-wide"
        options={periods.map((d) => ({ value: d, label: t("common.days", { count: d }) }))}
        value={days}
        onChange={setDays}
      />
      <SummaryRow label={t("pay.amount")} value={formatEur(price(days))} />
      {perCopy > 1 ? <p className="kv-p kv-muted">{t("staging.extendSplit", { count: perCopy })}</p> : null}
      {err ? <p className="kv-p kv-danger">{errorText(err, t)}</p> : null}
    </Dialog>
  );
}
