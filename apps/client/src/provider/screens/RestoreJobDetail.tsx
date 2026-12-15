import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, DataTable, Notice, Page, SectionLabel, Spinner, StatusBadge } from "@zerobunker/ui";
import type { RestoreJobDetail } from "../../api/providerTypes";
import { isCode } from "../../lib/errors";
import { providerApi } from "../api";
import { pjob } from "../native";
import { formatBytes, formatDateTime, formatEur, formatNumber, formatRelative, isOverdue, shortId } from "../common/format";
import { isRunning, pickFolder, useJobProgress } from "../common/jobs";
import { ProgressPanel } from "../common/ProgressPanel";
import { BackLink, cancelReasonText, ConfirmDialog, ErrorNotice, Facts, Mono, NoteDialog, Status } from "../common/ui";
import { FlowStep, TapeCopiesTable } from "./ArchiveJobDetail";

export function RestoreJobDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const job = useQuery({ queryKey: ["provider", "restore-job", id], queryFn: () => providerApi.restoreJob(id), refetchInterval: 30_000 });
  return (
    <Page gap={20}>
      <BackLink to="/provider/restore-jobs">{t("provider.restore.back")}</BackLink>
      <ErrorNotice error={job.error} />
      {job.data ? <RestoreJobView job={job.data} /> : job.isLoading ? <Spinner /> : null}
    </Page>
  );
}

function RestoreJobView({ job: r }: { job: RestoreJobDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [claimErr, setClaimErr] = useState<unknown>(null);
  const [claiming, setClaiming] = useState(false);
  const [failOpen, setFailOpen] = useState(false);
  const overdue = isOverdue(r);
  const active = r.status === "queued" || r.status === "in_progress";

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["provider", "restore-job", r.id] });
    void qc.invalidateQueries({ queryKey: ["provider", "queue"] });
    void qc.invalidateQueries({ queryKey: ["paged"] });
  };

  const claim = async () => {
    setClaiming(true);
    setClaimErr(null);
    try {
      await providerApi.claimRestoreJob(r.id);
      await refresh();
    } catch (e) {
      setClaimErr(isCode(e, "vault_not_archived") ? new Error(t("provider.restore.notArchived")) : e);
    } finally {
      setClaiming(false);
    }
  };

  return (
    <>
      <div className="kv-stack" style={{ gap: 6 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <h1 className="kv-h1">{t("provider.jobs.copyLabel", { id: shortId(r.copy_id) })}</h1>
          <Status ns="restore" value={r.status} />
          {overdue ? <StatusBadge tone="danger">{t("provider.restore.overdue")}</StatusBadge> : null}
        </div>
        <div className={overdue ? "kv-mono kv-danger" : "kv-mono kv-muted"} style={{ fontSize: 13 }}>
          {t("provider.restore.meta", {
            speed: t(`provider.speed.${r.speed}`),
            size: formatBytes(r.bytes),
            due: formatDateTime(r.due_at),
            rel: active ? formatRelative(r.due_at) : "",
          })}
        </div>
      </div>

      <div className="kv-columns" style={{ gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          {r.status === "queued" ? (
            <Card as="section" gap={14}>
              <SectionLabel>{t("provider.restore.claimTitle")}</SectionLabel>
              {r.copy_status === "sealed" ? <Notice tone="warn">{t("provider.restore.notArchived")}</Notice> : null}
              <p className="kv-p kv-muted">{t("provider.restore.claimNote")}</p>
              <ErrorNotice error={claimErr} />
              <Button variant="primary" size="lg" onClick={claim} busy={claiming} style={{ alignSelf: "flex-start" }}>
                {t("provider.restore.claim")}
              </Button>
            </Card>
          ) : null}
          {r.status === "in_progress" ? <RestoreFlow job={r} onChanged={refresh} /> : null}
          {r.status === "ready" ? (
            <Card as="section" gap={12}>
              <SectionLabel>{t("provider.restore.readyTitle")}</SectionLabel>
              <p className="kv-p">{t("provider.restore.readyNote", { date: formatDateTime(r.ready_at), until: formatDateTime(r.download_expires_at) })}</p>
            </Card>
          ) : null}
          {r.status === "failed" && r.failure_reason ? <Notice tone="error">{t("provider.restore.failedNote", { reason: r.failure_reason })}</Notice> : null}
          {r.status === "cancelled" ? (
            <Notice tone="error">{t("provider.restore.cancelledNote", { date: formatDateTime(r.cancelled_at), reason: cancelReasonText(r.cancel_reason, t) })}</Notice>
          ) : null}
          {(r.tapes ?? []).length > 0 ? <TapeCopiesTable copies={(r.tapes ?? [])} /> : <Notice tone="warn">{t("provider.restore.noCopies")}</Notice>}
          {r.objects.length > 0 ? <ObjectsTable job={r} /> : null}
        </div>

        <Card as="aside" gap={16} className="kv-col-side">
          <SectionLabel>{t("provider.restore.details")}</SectionLabel>
          <Facts
            items={[
              [t("provider.archive.copyId"), <Mono>{r.copy_id}</Mono>],
              [t("provider.archive.vaultId"), <Mono>{r.vault_id}</Mono>],
              [t("provider.restore.price"), formatEur(r.price_cents)],
              [t("provider.restore.paidAt"), formatDateTime(r.paid_at)],
              [t("provider.restore.due"), <span className={overdue ? "kv-danger" : undefined}>{formatDateTime(r.due_at)}</span>],
              [t("provider.restore.claimedAt"), formatDateTime(r.claimed_at)],
              [t("provider.restore.jobId"), <Mono>{r.id}</Mono>],
            ]}
          />
          {active ? (
            <Button variant="danger" onClick={() => setFailOpen(true)} style={{ alignSelf: "flex-start" }}>
              {t("provider.jobs.markFailed")}
            </Button>
          ) : null}
        </Card>
      </div>

      <NoteDialog
        open={failOpen}
        title={t("provider.restore.failTitle")}
        note={t("provider.restore.failNote")}
        label={t("provider.jobs.reason")}
        confirm={t("provider.jobs.markFailed")}
        danger
        onClose={() => setFailOpen(false)}
        onSubmit={async (reason) => {
          await pjob.restoreCancel(r.id);
          await providerApi.failRestoreJob(r.id, reason);
          await refresh();
        }}
      />
    </>
  );
}

function ObjectsTable({ job: r }: { job: RestoreJobDetail }) {
  const { t } = useTranslation();
  const done = r.objects.filter((o) => o.status === "complete").length;
  return (
    <section className="kv-stack" style={{ gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <SectionLabel>{t("provider.restore.objects")}</SectionLabel>
        <span className="kv-mono kv-muted" style={{ fontSize: 13 }}>
          {t("provider.restore.objectsDone", { done: formatNumber(done), total: formatNumber(r.objects.length) })}
        </span>
      </div>
      <DataTable
        compact
        minWidth={480}
        style={{ maxHeight: 360, overflow: "auto" }}
        columns={[
          { key: "id", header: t("provider.restore.colObject"), width: "36%" },
          { key: "size", header: t("provider.restore.colSize"), width: "16%", align: "right" },
          { key: "sha", header: "SHA-256", width: "24%" },
          { key: "st", header: t("provider.restore.colStatus"), width: "24%" },
        ]}
      >
        {r.objects.slice(0, 500).map((o) => (
          <tr key={o.id}>
            <th scope="row" className="pv-mono-sm" style={{ fontWeight: 400 }}>
              {o.id}
            </th>
            <td className="kv-num">{formatBytes(o.size)}</td>
            <td className="pv-mono-sm kv-muted" title={o.sha256}>
              {o.sha256.slice(0, 10)}…
            </td>
            <td>
              <StatusBadge tone={o.status === "complete" ? "success" : o.status === "uploading" ? "info" : "muted"} icon>
                {t(`provider.status.object.${o.status}`)}
              </StatusBadge>
            </td>
          </tr>
        ))}
      </DataTable>
      {r.objects.length > 500 ? <span className="kv-muted">… +{r.objects.length - 500}</span> : null}
    </section>
  );
}

function RestoreFlow({ job: r, onChanged }: { job: RestoreJobDetail; onChanged: () => Promise<void> }) {
  const { t } = useTranslation();
  const status = useQuery({ queryKey: ["provider", "restore-status", r.id], queryFn: () => pjob.restoreStatus(r.id) });
  const live = useJobProgress("restore", r.id, status.data?.progress ?? null);
  const verifiedFolder = status.data?.verified_folder ?? null;
  const [err, setErr] = useState<unknown>(null);
  const [readyOpen, setReadyOpen] = useState(false);
  const running = isRunning(live);
  const allComplete = r.objects.length > 0 && r.objects.every((o) => o.status === "complete");

  const phase = live?.phase;
  const refetchStatus = status.refetch;
  useEffect(() => {
    if (phase === "done" || phase === "failed" || phase === "cancelled") {
      void refetchStatus();
      void onChanged();
    }
    // Re-run only on phase changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, refetchStatus]);

  const verify = async () => {
    setErr(null);
    const folder = await pickFolder(t("provider.restore.pickFolder"), verifiedFolder ?? undefined);
    if (!folder) return;
    try {
      await pjob.restoreVerify(r.id, folder);
    } catch (e) {
      setErr(e);
    }
  };
  const upload = async () => {
    setErr(null);
    try {
      await pjob.restoreUpload(r.id);
    } catch (e) {
      setErr(e);
    }
  };

  const verified = !!verifiedFolder || allComplete;
  const s1 = verified ? "done" : "current";
  const s2 = verified ? "done" : "current";
  const s3 = allComplete ? "done" : verified ? "current" : "pending";
  const s4 = allComplete ? "current" : "pending";
  const verifyRun = live && live.op === "verify" ? live : null;
  const uploadRun = live && live.op === "upload" ? live : null;

  return (
    <Card as="section" gap={20}>
      <SectionLabel>{t("provider.restore.flowTitle")}</SectionLabel>
      <div className="pv-steps">
        <FlowStep n={1} state={s1} title={t("provider.restore.step1")}>
          <p className="kv-p kv-muted">{t("provider.restore.step1Note", { vault: r.vault_id })}</p>
          {(r.tapes ?? []).map((c) => (
            <span key={c.id} className="kv-mono" style={{ fontSize: 13 }}>
              {c.tape_label}
              {c.tape_location ? ` · ${c.tape_location}` : ""}
              {c.position ? ` @ ${c.position}` : ""}
              {c.notes ? ` — ${c.notes}` : ""}
            </span>
          ))}
        </FlowStep>
        <FlowStep n={2} state={s2} title={t("provider.restore.step2")}>
          <p className="kv-p kv-muted">{t("provider.restore.step2Note")}</p>
          {verifiedFolder ? <span className="pv-path">{verifiedFolder}</span> : null}
          <ProgressPanel p={verifyRun} onCancel={() => void pjob.restoreCancel(r.id)} />
          {!running && !allComplete ? (
            <Button variant={verified ? "secondary" : "primary"} onClick={verify} style={{ alignSelf: "flex-start" }}>
              {verified ? t("provider.restore.verifyAgain") : t("provider.restore.chooseFolder")}
            </Button>
          ) : null}
        </FlowStep>
        <FlowStep n={3} state={s3} title={t("provider.restore.step3")}>
          <p className="kv-p kv-muted">{t("provider.restore.step3Note")}</p>
          <ProgressPanel p={uploadRun} onCancel={() => void pjob.restoreCancel(r.id)} />
          {uploadRun && uploadRun.phase === "done" ? (
            <span className="kv-success">{t("provider.restore.serverVerified", { count: uploadRun.server_verified })}</span>
          ) : null}
          {!running && !allComplete && verifiedFolder ? (
            <Button variant="primary" onClick={upload} style={{ alignSelf: "flex-start" }}>
              {uploadRun ? t("provider.restore.uploadResume") : t("provider.restore.upload")}
            </Button>
          ) : null}
        </FlowStep>
        <FlowStep n={4} state={s4} title={t("provider.restore.step4")}>
          <p className="kv-p kv-muted">{t("provider.restore.step4Note")}</p>
          <Button variant="primary" size="lg" disabled={!allComplete || running} onClick={() => setReadyOpen(true)} style={{ alignSelf: "flex-start" }}>
            {t("provider.restore.markReady")}
          </Button>
        </FlowStep>
      </div>
      <ErrorNotice error={err} />
      <ConfirmDialog
        open={readyOpen}
        title={t("provider.restore.readyConfirmTitle")}
        confirm={t("provider.restore.markReady")}
        onClose={() => setReadyOpen(false)}
        onConfirm={async () => {
          await providerApi.readyRestoreJob(r.id);
          await onChanged();
        }}
      >
        <p className="kv-p">{t("provider.restore.readyConfirmNote")}</p>
      </ConfirmDialog>
    </Card>
  );
}
