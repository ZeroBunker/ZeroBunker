import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, Checkbox, DataTable, Notice, Page, PlusIcon, SectionLabel, Spinner, StepDot, TextField } from "@zerobunker/ui";
import type { ArchiveJob, Tape, TapeCopy } from "../../api/providerTypes";
import { providerApi } from "../api";
import { pjob } from "../native";
import { formatBytes, formatDateTime, formatNumber, shortId } from "../common/format";
import { isRunning, pickFolder, useJobProgress } from "../common/jobs";
import { ProgressPanel } from "../common/ProgressPanel";
import { BackLink, cancelReasonText, ConfirmDialog, ErrorNotice, Facts, Mono, NoteDialog, OrphanedBadge, Status } from "../common/ui";
import { TapeDialog } from "../components/TapeDialog";

interface TapeRow {
  tape_id: string;
  position: string;
  notes: string;
}

export function ArchiveJobDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const job = useQuery({ queryKey: ["provider", "archive-job", id], queryFn: () => providerApi.archiveJob(id), refetchInterval: 30_000 });
  return (
    <Page gap={20}>
      <BackLink to="/provider/archive-jobs">{t("provider.archive.back")}</BackLink>
      <ErrorNotice error={job.error} />
      {job.data ? <ArchiveJobView job={job.data} /> : job.isLoading ? <Spinner /> : null}
    </Page>
  );
}

function ArchiveJobView({ job: j }: { job: ArchiveJob }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [claimErr, setClaimErr] = useState<unknown>(null);
  const [claiming, setClaiming] = useState(false);
  const [failOpen, setFailOpen] = useState(false);
  const claimed = j.status === "claimed";

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["provider", "archive-job", j.id] });
    void qc.invalidateQueries({ queryKey: ["provider", "queue"] });
    void qc.invalidateQueries({ queryKey: ["provider", "stats"] });
    void qc.invalidateQueries({ queryKey: ["paged"] });
  };

  const claim = async () => {
    setClaiming(true);
    setClaimErr(null);
    try {
      await providerApi.claimArchiveJob(j.id);
      await refresh();
    } catch (e) {
      setClaimErr(e);
    } finally {
      setClaiming(false);
    }
  };

  return (
    <>
      <div className="kv-stack" style={{ gap: 6 }}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <h1 className="kv-h1">{t("provider.jobs.copyLabel", { id: shortId(j.copy_id) })}</h1>
          <Status ns="archive" value={j.status} />
        </div>
        <div className="kv-mono kv-muted" style={{ fontSize: 13 }}>
          {t("provider.archive.meta", { size: formatBytes(j.archive_bytes), count: formatNumber(j.object_count), date: formatDateTime(j.sealed_at) })}
        </div>
      </div>

      <div className="kv-columns" style={{ gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          {j.status === "queued" || j.status === "failed" ? (
            <Card as="section" gap={14}>
              <SectionLabel>{t("provider.archive.claimTitle")}</SectionLabel>
              {j.status === "failed" && j.failure_reason ? <Notice tone="error">{t("provider.archive.failedBefore", { reason: j.failure_reason })}</Notice> : null}
              <p className="kv-p kv-muted">{t("provider.archive.claimNote")}</p>
              <ErrorNotice error={claimErr} />
              <Button variant="primary" size="lg" onClick={claim} busy={claiming} style={{ alignSelf: "flex-start" }}>
                {t("provider.archive.claim")}
              </Button>
            </Card>
          ) : null}
          {j.status === "cancelled" ? (
            <Notice tone="error">
              {t("provider.archive.cancelledNote", { date: formatDateTime(j.cancelled_at), reason: cancelReasonText(j.cancel_reason, t) })}
            </Notice>
          ) : null}
          {claimed ? <ArchiveFlow job={j} onCompleted={refresh} /> : null}
          {j.status === "done" ? (
            <Card as="section" gap={12}>
              <SectionLabel>{t("provider.archive.doneTitle")}</SectionLabel>
              <p className="kv-p">{t("provider.archive.doneNote", { date: formatDateTime(j.completed_at) })}</p>
            </Card>
          ) : null}
          {j.tapes.length > 0 ? <TapeCopiesTable copies={j.tapes} /> : null}
        </div>

        <Card as="aside" gap={16} className="kv-col-side">
          <SectionLabel>{t("provider.archive.details")}</SectionLabel>
          <Facts
            items={[
              [t("provider.archive.copyId"), <Mono>{j.copy_id}</Mono>],
              [t("provider.archive.vaultId"), <Mono>{j.vault_id}</Mono>],
              [t("provider.archive.jobId"), <Mono>{j.id}</Mono>],
              [t("provider.archive.queuedAt"), formatDateTime(j.created_at)],
              [t("provider.archive.claimedAt"), formatDateTime(j.claimed_at)],
              [t("provider.archive.completedAt"), formatDateTime(j.completed_at)],
            ]}
          />
          <span className="kv-muted" style={{ fontSize: 13 }}>
            {t("provider.archive.zeroKnowledge")}
          </span>
          {claimed ? (
            <Button variant="danger" onClick={() => setFailOpen(true)} style={{ alignSelf: "flex-start" }}>
              {t("provider.jobs.markFailed")}
            </Button>
          ) : null}
        </Card>
      </div>

      <NoteDialog
        open={failOpen}
        title={t("provider.archive.failTitle")}
        note={t("provider.archive.failNote")}
        label={t("provider.jobs.reason")}
        confirm={t("provider.jobs.markFailed")}
        danger
        onClose={() => setFailOpen(false)}
        onSubmit={async (reason) => {
          await pjob.archiveCancel(j.id);
          await providerApi.failArchiveJob(j.id, reason);
          await refresh();
        }}
      />
    </>
  );
}

export function TapeCopiesTable({ copies, title }: { copies: TapeCopy[]; title?: string }) {
  const { t } = useTranslation();
  return (
    <section className="kv-stack" style={{ gap: 12 }}>
      <SectionLabel>{title ?? t("provider.copies.title")}</SectionLabel>
      <DataTable
        compact
        minWidth={520}
        columns={[
          { key: "tape", header: t("provider.copies.tape"), width: "22%" },
          { key: "loc", header: t("provider.copies.location"), width: "20%" },
          { key: "pos", header: t("provider.copies.position"), width: "16%" },
          { key: "notes", header: t("provider.copies.notes"), width: "24%" },
          { key: "at", header: t("provider.copies.at"), width: "18%" },
        ]}
      >
        {copies.map((c) => (
          <tr key={c.id}>
            <th scope="row">
              <div className="kv-stack" style={{ gap: 4, alignItems: "flex-start" }}>
                <Link to={`/provider/tapes/${c.tape_id}`} className="kv-rowlink kv-mono">
                  {c.tape_label}
                </Link>
                <OrphanedBadge at={c.orphaned_at} />
              </div>
            </th>
            <td>{c.tape_location || "—"}</td>
            <td className="kv-mono">{c.position || "—"}</td>
            <td>{c.notes || "—"}</td>
            <td className="kv-muted">{formatDateTime(c.created_at)}</td>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}

export function FlowStep({ n, state, title, children }: { n: number; state: "done" | "current" | "pending"; title: string; children?: ReactNode }) {
  return (
    <div className={state === "pending" ? "pv-step pv-step--pending" : "pv-step"}>
      <StepDot state={state} large>
        {n}
      </StepDot>
      <div className="pv-step__body">
        <div className="pv-step__title">{title}</div>
        {state !== "pending" ? children : null}
      </div>
    </div>
  );
}

function ArchiveFlow({ job: j, onCompleted }: { job: ArchiveJob; onCompleted: () => Promise<void> }) {
  const { t } = useTranslation();
  const status = useQuery({ queryKey: ["provider", "archive-status", j.id], queryFn: () => pjob.archiveStatus(j.id) });
  const live = useJobProgress("archive", j.id, status.data?.progress ?? null);
  const saved = status.data?.saved ?? null;
  const [startErr, setStartErr] = useState<unknown>(null);
  // "Written to tape" is the provider's own note; keep it across navigation.
  const writtenKey = `kv.provider.written.${j.id}`;
  const [written, setWrittenState] = useState(() => localStorage.getItem(writtenKey) === "1");
  const setWritten = (v: boolean) => {
    if (v) localStorage.setItem(writtenKey, "1");
    else localStorage.removeItem(writtenKey);
    setWrittenState(v);
  };

  const phase = live?.phase;
  const refetchStatus = status.refetch;
  useEffect(() => {
    if (phase === "done" || phase === "failed" || phase === "cancelled") void refetchStatus();
  }, [phase, refetchStatus]);

  const verifiedCount = saved ? Object.keys(saved.verified).length : 0;
  const downloaded = !!saved && saved.objects_total === j.object_count && verifiedCount === j.object_count && j.object_count > 0;
  const running = isRunning(live);
  const downloading = running && live?.op === "download";

  const start = async (folder: string | null) => {
    setStartErr(null);
    if (!folder) return;
    try {
      await pjob.archiveDownload(j.id, folder);
    } catch (e) {
      setStartErr(e);
    }
  };
  const verifyFolder = async () => {
    setStartErr(null);
    const folder = await pickFolder(t("provider.archive.pickVerify"), saved?.bundle_dir);
    if (!folder) return;
    try {
      await pjob.archiveVerify(j.id, folder);
    } catch (e) {
      setStartErr(e);
    }
  };

  const step1 = downloaded && !downloading ? "done" : "current";
  const step2 = !downloaded ? "pending" : written ? "done" : "current";
  const step3 = downloaded && written ? "current" : "pending";

  return (
    <Card as="section" gap={20}>
      <SectionLabel>{t("provider.archive.flowTitle")}</SectionLabel>
      <div className="pv-steps">
        <FlowStep n={1} state={step1} title={t("provider.archive.step1")}>
          <p className="kv-p kv-muted">{t("provider.archive.step1Note")}</p>
          {saved && !running ? (
            <span className="kv-muted">{t("provider.archive.savedState", { done: formatNumber(verifiedCount), total: formatNumber(saved.objects_total) })}</span>
          ) : null}
          <ProgressPanel p={live} onCancel={() => void pjob.archiveCancel(j.id)} />
          <ErrorNotice error={startErr} />
          {!running ? (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              {saved?.root ? (
                <Button variant={downloaded ? "secondary" : "primary"} onClick={() => void start(saved.root)}>
                  {downloaded ? t("provider.archive.recheck") : t("provider.archive.resume")}
                </Button>
              ) : null}
              <Button variant={saved?.root ? "secondary" : "primary"} onClick={async () => void start(await pickFolder(t("provider.archive.pickFolder")))}>
                {saved?.root ? t("provider.archive.otherFolder") : t("provider.archive.chooseFolder")}
              </Button>
            </div>
          ) : null}
        </FlowStep>

        <FlowStep n={2} state={step2} title={t("provider.archive.step2")}>
          <p className="kv-p kv-muted">{t("provider.archive.step2Note")}</p>
          {saved ? <span className="pv-path">{saved.bundle_dir}</span> : null}
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <Button variant="secondary" onClick={verifyFolder} disabled={running}>
              {t("provider.archive.verifyReadBack")}
            </Button>
            {!written ? (
              <Button variant="accent-outline" onClick={() => setWritten(true)} disabled={running}>
                {t("provider.archive.writtenToTape")}
              </Button>
            ) : null}
          </div>
        </FlowStep>

        <FlowStep n={3} state={step3} title={t("provider.archive.step3")}>
          <RecordTapes job={j} onCompleted={onCompleted} disabled={running} />
        </FlowStep>
      </div>
    </Card>
  );
}

function RecordTapes({ job: j, onCompleted, disabled }: { job: ArchiveJob; onCompleted: () => Promise<void>; disabled: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tapes = useQuery({ queryKey: ["provider", "tapes", "all"], queryFn: providerApi.allTapes });
  const [rows, setRows] = useState<TapeRow[]>([{ tape_id: "", position: "", notes: "" }]);
  const [verified, setVerified] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const byId = useMemo(() => new Map((tapes.data ?? []).map((x) => [x.id, x])), [tapes.data]);

  const set = (i: number, patch: Partial<TapeRow>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const ids = rows.map((r) => r.tape_id).filter(Boolean);
  const dup = new Set(ids).size !== ids.length;
  const ok = rows.length >= 1 && rows.length <= 10 && rows.every((r) => r.tape_id) && !dup && verified;

  const tapeLabel = (x: Tape) =>
    `${x.label} · ${(x.location ?? "").trim() || t("provider.copies.noLocation")} · ${x.generation} · ${t("provider.tapes.freeOf", {
      free: formatBytes(Math.max(0, x.capacity_bytes - x.used_bytes)),
    })}`;

  return (
    <div className="kv-stack" style={{ gap: 14 }}>
      <p className="kv-p kv-muted">{t("provider.archive.step3Note")}</p>
      {rows.map((r, i) => {
        const tp = byId.get(r.tape_id);
        const tight = tp && (j.archive_bytes ?? 0) > tp.capacity_bytes - tp.used_bytes;
        return (
          <div key={i} className="kv-stack" style={{ gap: 6 }}>
            <div className="pv-copy-row">
              <div className="kv-field">
                <label className="kv-field__label--small" htmlFor={`pv-tape-${i}`}>
                  {t("provider.copies.tape")}
                </label>
                <select id={`pv-tape-${i}`} className="kv-select" value={r.tape_id} onChange={(e) => set(i, { tape_id: e.target.value })}>
                  <option value="">{t("provider.copies.pickTape")}</option>
                  {(tapes.data ?? []).map((x) => (
                    <option key={x.id} value={x.id}>
                      {tapeLabel(x)}
                    </option>
                  ))}
                </select>
              </div>
              <TextField
                smallLabel
                label={t("provider.copies.position")}
                mono
                value={r.position}
                placeholder={t("provider.copies.positionPh")}
                onChange={(e) => set(i, { position: e.target.value })}
              />
              <TextField smallLabel label={t("provider.copies.notes")} value={r.notes} onChange={(e) => set(i, { notes: e.target.value })} />
              <Button variant="ghost" aria-label={t("provider.copies.remove")} disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((_, k) => k !== i))}>
                ×
              </Button>
            </div>
            {tight ? (
              <span className="kv-danger" style={{ fontSize: 13 }}>
                {t("provider.copies.tooSmall")}
              </span>
            ) : null}
          </div>
        );
      })}
      {dup ? <span className="kv-danger">{t("provider.copies.duplicate")}</span> : null}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Button
          variant="secondary"
          icon={<PlusIcon size={16} />}
          disabled={rows.length >= 10}
          onClick={() => setRows((rs) => [...rs, { tape_id: "", position: "", notes: "" }])}
        >
          {t("provider.copies.add")}
        </Button>
        <Button variant="ghost" onClick={() => setRegisterOpen(true)}>
          {t("provider.copies.registerTape")}
        </Button>
      </div>
      <Checkbox checked={verified} onChange={setVerified} top>
        {t("provider.archive.verifiedCheck")}
      </Checkbox>
      <Button variant="primary" size="lg" disabled={!ok || disabled} onClick={() => setConfirmOpen(true)} style={{ alignSelf: "flex-start" }}>
        {t("provider.archive.complete")}
      </Button>

      <ConfirmDialog
        open={confirmOpen}
        title={t("provider.archive.completeTitle")}
        confirm={t("provider.archive.completeConfirm")}
        onClose={() => setConfirmOpen(false)}
        onConfirm={async () => {
          await providerApi.completeArchiveJob(
            j.id,
            rows.map((r) => ({ tape_id: r.tape_id, position: r.position.trim(), notes: r.notes.trim() })),
          );
          void qc.invalidateQueries({ queryKey: ["provider", "tapes"] });
          await onCompleted();
        }}
      >
        <p className="kv-p">{t("provider.archive.completeNote")}</p>
        <ul className="kv-p" style={{ margin: 0, paddingInlineStart: 20 }}>
          {rows.map((r, i) => (
            <li key={i} className="kv-mono">
              {byId.get(r.tape_id)?.label ?? r.tape_id}
              {r.position ? ` @ ${r.position}` : ""}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
      <TapeDialog
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onSaved={(tp) => {
          setRegisterOpen(false);
          void qc.invalidateQueries({ queryKey: ["provider", "tapes"] });
          setRows((rs) => {
            const i = rs.findIndex((r) => !r.tape_id);
            return i >= 0 ? rs.map((r, k) => (k === i ? { ...r, tape_id: tp.id } : r)) : rs;
          });
        }}
      />
    </div>
  );
}
