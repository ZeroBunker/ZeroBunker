import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { Button, Card, Notice, Page, ProgressBar, SectionLabel, Spinner, Timeline } from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { Payment, Restore, RestoreProgress, Vault } from "../api/types";
import { PaymentsDialog } from "../components/Payments";
import { errorText } from "../lib/errors";
import { formatBytes, formatDate, formatEur, maskedCode } from "../lib/format";

export function RestoreStatusScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const restore = useQuery({
    queryKey: ["restore", id],
    queryFn: () => api.restore(id),
    refetchInterval: (q) => (q.state.data?.status === "pending_payment" ? 2_000 : 15_000),
  });
  const r = restore.data;
  const vault = useQuery({ queryKey: ["vault", r?.vault_id], queryFn: () => api.vault(r!.vault_id), enabled: !!r });
  if (restore.error) return <Page><Notice tone="error">{errorText(restore.error, t)}</Notice></Page>;
  if (!r) return <Page><Spinner /></Page>;
  return <StatusView restore={r} vault={vault.data ?? null} />;
}

function StatusView({ restore: r, vault: v }: { restore: Restore; vault: Vault | null }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const copy = v?.copies.find((c) => c.id === r.vault_copy_id) ?? null;
  const providerName = r.provider?.public_name ?? copy?.provider.public_name ?? null;
  const failure = r.failure_reason === "copy_lost" ? t("restoreStatus.copyLost") : null;
  const [payment, setPayment] = useState<Payment | null>(null);
  const [err, setErr] = useState<unknown>(null);

  const ready = r.status === "ready";
  const working = r.status === "queued" || r.status === "in_progress";
  const term = t(`restoreStatus.term_${r.speed}`);
  const heading =
    r.status === "ready"
      ? t("restoreStatus.ready")
      : r.status === "pending_payment"
        ? t("restoreStatus.pendingPayment")
        : r.status === "failed" || r.status === "cancelled"
          ? t(r.status === "failed" ? "restoreStatus.failed" : "restoreStatus.cancelled")
          : r.status === "expired"
            ? t("restoreStatus.expired")
            : t("restoreStatus.inProgress");

  const pay = async () => {
    setErr(null);
    try {
      const pays = await api.payments();
      const p = pays.find((x) => x.id === r.payment_id) ?? pays.find((x) => x.restore_id === r.id && x.status !== "paid");
      if (p) setPayment(p);
      else setErr(new Error(t("pay.expired")));
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Page>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="kv-h1">{heading}</h1>
        <div className="kv-muted">
          <Trans
            i18nKey="restoreStatus.meta"
            values={{ name: r.vault_name, size: formatBytes(r.bytes), code: maskedCode(v?.archive_code_hint) }}
            components={{ mono: <span className="kv-mono" /> }}
          />
          {providerName ? ` · ${t("restoreStatus.from", { name: providerName })}` : null}
        </div>
      </div>
      {err ? <Notice tone="error" role="alert">{errorText(err, t)}</Notice> : null}
      {failure ? <Notice tone="error">{failure}</Notice> : null}
      <div className="kv-columns">
        <Timeline
          label={t("restoreStatus.stepsLabel")}
          items={[
            r.paid_at
              ? {
                  state: "done",
                  title: t("restoreStatus.s1"),
                  note: t("restoreStatus.s1Note", { date: formatDate(r.paid_at), amount: formatEur(r.price_cents), term }),
                }
              : { state: "current", title: t("restoreStatus.s1Pending"), note: formatEur(r.price_cents) },
            {
              state: ready || r.status === "expired" ? "done" : working ? "current" : "pending",
              title: t("restoreStatus.s2"),
              note: ready
                ? t("restoreStatus.s2Done", { date: formatDate(r.ready_at) })
                : r.status === "in_progress"
                  ? t("restoreStatus.s2Now")
                  : r.status === "queued"
                    ? t("restoreStatus.s2Queued")
                    : "",
            },
            {
              state: ready ? "current" : "pending",
              title: t("restoreStatus.s3"),
              note: ready ? t("restoreStatus.s3Ready") : t("restoreStatus.s3Next", { date: formatDate(r.due_at) }),
            },
          ]}
        />
        <Card as="aside" padding={24} gap={16} className="kv-col-side">
          {r.status === "pending_payment" ? (
            <>
              <SectionLabel>{t("pay.title")}</SectionLabel>
              <div className="kv-big-amount">{formatEur(r.price_cents)}</div>
              <Button variant="primary" size="lg" block onClick={pay}>
                {t("restoreStatus.payNow")}
              </Button>
            </>
          ) : ready && v ? (
            <DownloadPanel restore={r} vault={v} downloadDays={copy?.rates.restore_download_days} />
          ) : working ? (
            <>
              <SectionLabel>{t("restoreStatus.dueBy")}</SectionLabel>
              <div className="kv-mono kv-info" style={{ fontSize: 28, fontWeight: 500 }}>
                {formatDate(r.due_at)}
              </div>
              <p className="kv-p kv-muted">{t("restoreStatus.canClose")}</p>
            </>
          ) : (
            <p className="kv-p kv-muted">{heading}</p>
          )}
        </Card>
      </div>
      <PaymentsDialog
        payments={payment ? [payment] : null}
        title={t("restore.payTitle")}
        onClose={() => setPayment(null)}
        onAllPaid={() => {
          setPayment(null);
          void qc.invalidateQueries({ queryKey: ["restore", r.id] });
        }}
      />
    </Page>
  );
}

function DownloadPanel({ restore: r, vault: v, downloadDays }: { restore: Restore; vault: Vault; downloadDays?: number }) {
  const { t } = useTranslation();
  const storageKey = `kv.restoreDest.${r.id}`;
  const [dest, setDest] = useState<string | null>(() => localStorage.getItem(storageKey));
  const [pass, setPass] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [progress, setProgress] = useState<RestoreProgress | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void native.isUnlocked(v.id).then(setUnlocked);
    void native.restoreProgress(r.id).then((p) => p && setProgress(p));
    const un = listen<RestoreProgress>("restore-progress", (e) => {
      if (e.payload.restore_id === r.id) setProgress(e.payload);
    });
    return () => {
      void un.then((f) => f());
    };
  }, [r.id, v.id]);

  const choose = async () => {
    const d = await openDialog({ directory: true, multiple: false });
    if (typeof d === "string") {
      setDest(d);
      localStorage.setItem(storageKey, d);
    }
  };

  const pickKey = async () => {
    setErr(null);
    try {
      if (await native.unlockWithKeyFile(v)) setUnlocked(true);
    } catch (e) {
      setErr(e);
    }
  };

  const start = async () => {
    if (!dest) return;
    setBusy(true);
    setErr(null);
    try {
      if (!unlocked) {
        await native.unlockWithPassphrase(v, pass);
        setPass("");
        setUnlocked(true);
      }
      await native.restoreDownload(r.id, v.id, dest);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const running = progress && (progress.status === "preparing" || progress.status === "downloading");
  const done = progress?.status === "done";
  const pct = progress && progress.bytes_total ? (progress.bytes_done / progress.bytes_total) * 100 : 0;

  if (done && progress) {
    return (
      <>
        <SectionLabel>{t("restoreStatus.whereTo")}</SectionLabel>
        <Notice tone="info">{t("restoreStatus.doneTitle", { count: progress.files_total })}</Notice>
        <Button variant="secondary" onClick={() => void revealItemInDir(progress.dest)}>
          {t("restoreStatus.open")}
        </Button>
      </>
    );
  }

  return (
    <>
      <SectionLabel>{t("restoreStatus.whereTo")}</SectionLabel>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "0 6px 0 14px",
          minHeight: 48,
          border: "1px solid var(--kv-line-strong)",
          borderRadius: 8,
        }}
      >
        <span className={dest ? "kv-mono" : "kv-muted"} style={{ fontSize: 13, overflowWrap: "anywhere" }}>
          {dest ?? t("restoreStatus.noFolder")}
        </span>
        <Button variant="soft" onClick={choose} disabled={!!running}>
          {dest ? t("restoreStatus.change") : t("restoreStatus.choose")}
        </Button>
      </div>
      {!unlocked ? (
        v.key_mode === "passphrase" ? (
          <div className="kv-field" style={{ gap: 6 }}>
            <label htmlFor="rs-key" className="kv-field__label--small">
              {t("restoreStatus.vaultKey")}
            </label>
            <input id="rs-key" className="kv-input" type="password" autoComplete="off" value={pass} onChange={(e) => setPass(e.target.value)} />
          </div>
        ) : (
          <div className="kv-field" style={{ gap: 6 }}>
            <span className="kv-field__label--small">{t("restoreStatus.vaultKey")}</span>
            <Button variant="secondary" onClick={pickKey}>
              {t("restoreStatus.pickKeyFile")}
            </Button>
          </div>
        )
      ) : (
        <div className="kv-success" style={{ fontSize: 13 }}>
          {t("restoreStatus.keyFileLoaded")}
        </div>
      )}
      {running && progress ? (
        <div className="kv-stack" style={{ gap: 8 }}>
          <div>{t("restoreStatus.downloading", { done: progress.files_done, total: progress.files_total })}</div>
          <ProgressBar value={pct} label={t("restoreStatus.downloading", { done: progress.files_done, total: progress.files_total })} />
          {progress.current ? (
            <div className="kv-muted kv-mono" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
              {t("restoreStatus.current", { path: progress.current })}
            </div>
          ) : null}
          <Button variant="secondary" onClick={() => void native.restoreCancel(r.id)}>
            {t("restoreStatus.cancelDownload")}
          </Button>
        </div>
      ) : (
        <Button
          variant="primary"
          size="lg"
          block
          onClick={start}
          busy={busy}
          disabled={!dest || (!unlocked && v.key_mode === "passphrase" && !pass) || (!unlocked && v.key_mode === "age")}
        >
          {progress && (progress.status === "failed" || progress.status === "cancelled" || progress.files_done > 0)
            ? t("restoreStatus.resumeDownload")
            : t("restoreStatus.download", { size: formatBytes(r.bytes) })}
        </Button>
      )}
      {progress?.status === "failed" && progress.error ? (
        <p className="kv-p kv-danger">{t("restoreStatus.downloadFailed", { error: progress.error })}</p>
      ) : null}
      {err ? <p className="kv-p kv-danger">{errorText(err, t)}</p> : null}
      <p className="kv-p kv-muted">
        {r.download_expires_at
          ? t("restoreStatus.availableUntil", { date: formatDate(r.download_expires_at) })
          : t("restoreStatus.availableFor", { count: downloadDays ?? 7 })}
      </p>
    </>
  );
}
