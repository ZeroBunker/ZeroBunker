import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  BackIcon,
  Button,
  buttonClass,
  Card,
  Checkbox,
  CheckIcon,
  DataTable,
  Dialog,
  Notice,
  Page,
  SectionLabel,
  Spinner,
  TextField,
} from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { Manifest, Vault } from "../api/types";
import { UnlockDialog } from "../components/UnlockDialog";
import { errorText, isCode } from "../lib/errors";
import { formatBytes, formatDate, formatDateTime, maskedCode } from "../lib/format";
import { keptCopies } from "../lib/pricing";
import { countryName } from "../provider/common/format";
import type { CopyStatus } from "../api/types";
import { StatusBadge, type StatusTone } from "@zerobunker/ui";

const MAX_ROWS = 1000;

const COPY_TONE: Record<CopyStatus, StatusTone> = {
  pending_payment: "muted",
  open: "info",
  sealed: "info",
  archived: "success",
  lost: "danger",
  cancelled: "muted",
};

export function VaultDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const vault = useQuery({ queryKey: ["vault", id], queryFn: () => api.vault(id) });
  const v = vault.data;
  if (vault.error) return <Page><Notice tone="error">{errorText(vault.error, t)}</Notice></Page>;
  if (!v) return <Page><Spinner /></Page>;
  if (v.status === "open" || v.status === "expired") return <Navigate to={`/vaults/${v.id}/staging`} replace />;
  if (v.status === "pending_payment" || v.status === "deleted") return <Navigate to="/" replace />;
  return <DetailView vault={v} />;
}

function DetailView({ vault: v }: { vault: Vault }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [transferOpen, setTransferOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [mErr, setMErr] = useState<unknown>(null);
  const [loadingManifest, setLoadingManifest] = useState(false);
  const outgoing = useQuery({ queryKey: ["transfers", "outgoing"], queryFn: () => api.transfers("outgoing") });
  const pendingTransfer = (outgoing.data ?? []).find((x) => x.vault_id === v.id && x.status === "pending");

  useEffect(() => {
    void native.isUnlocked(v.id).then(setUnlocked);
  }, [v.id]);

  useEffect(() => {
    if (!unlocked) return;
    setLoadingManifest(true);
    setMErr(null);
    native
      .manifest(v.id)
      .then(setManifest)
      .catch((e) => setMErr(e))
      .finally(() => setLoadingManifest(false));
  }, [unlocked, v.id]);

  const archived = v.status === "archived";
  const totalPlain = manifest?.files.reduce((s, f) => s + f.size, 0) ?? 0;

  return (
    <Page gap={20} padding="24px 40px 32px">
      <Link to="/" style={{ alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, fontWeight: 500, textDecoration: "none" }}>
        <BackIcon />
        {t("detail.back")}
      </Link>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 className="kv-h1">{v.name}</h1>
        <div className="kv-mono kv-muted" style={{ fontSize: 13 }}>
          {t("detail.meta", { code: maskedCode(v.archive_code_hint), size: formatBytes(v.archive_bytes), date: formatDate(v.sealed_at) })}
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          <Card as="section" gap={12}>
            <SectionLabel>{t("detail.statusTitle")}</SectionLabel>
            <div
              className={archived ? "kv-success" : "kv-info"}
              style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: "var(--kv-font-display)", fontSize: 20, fontWeight: 600 }}
            >
              {archived ? <CheckIcon size={20} /> : null}
              {archived ? t("detail.st_archived") : t("detail.st_sealed")}
            </div>
            {archived && v.archived_at ? <span className="kv-muted">{t("detail.archivedAt", { date: formatDate(v.archived_at) })}</span> : null}

            {/* Integrity "Verifică acum" and the deposit certificate are hidden in v1 (owner decision). */}
          </Card>

          <Card as="section" gap={12}>
            <SectionLabel>{t("detail.copiesTitle")}</SectionLabel>
            <DataTable
              compact
              minWidth={480}
              columns={[
                { key: "prov", header: t("detail.colProvider"), width: "38%" },
                { key: "tapes", header: t("detail.colTapes"), width: "34%" },
                { key: "st", header: t("detail.colCopyStatus"), width: "28%" },
              ]}
            >
              {v.copies
                .filter((c) => c.status !== "cancelled")
                .map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      {c.provider.public_name}
                      <div className="kv-muted" style={{ fontWeight: 400, fontSize: 12 }}>
                        {countryName(c.provider.country)}
                      </div>
                    </th>
                    <td className="kv-code">
                      {c.tapes.length ? c.tapes.map((tp) => tp.label).join(", ") : "—"}
                      {c.tapes.some((tp) => tp.verified_at) ? (
                        <div className="kv-muted" style={{ fontSize: 12 }}>
                          {t("detail.verifiedAt", {
                            date: formatDate(
                              c.tapes.map((tp) => tp.verified_at).filter(Boolean).sort().reverse()[0] ?? null,
                            ),
                          })}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <StatusBadge tone={COPY_TONE[c.status]}>{t(`copyStatus.${c.status}`)}</StatusBadge>
                    </td>
                  </tr>
                ))}
            </DataTable>
            <span className="kv-muted">{t("detail.copiesNote", { count: keptCopies(v).length })}</span>
          </Card>

          <Card as="section" gap={12}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <SectionLabel>{t("detail.contents")}</SectionLabel>
              {manifest ? (
                <span className="kv-mono kv-muted" style={{ fontSize: 13 }}>
                  {t("detail.files", { count: manifest.files.length, size: formatBytes(totalPlain) })}
                </span>
              ) : null}
            </div>
            {!unlocked ? (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "12px 20px" }}>
                <span className="kv-muted" style={{ flex: "1 1 280px" }}>{t("detail.contentsLocked")}</span>
                <Button variant="secondary" onClick={() => setUnlockOpen(true)}>
                  {t("detail.unlock")}
                </Button>
              </div>
            ) : loadingManifest ? (
              <Spinner />
            ) : mErr ? (
              <p className="kv-p kv-danger">{isCode(mErr, "no_manifest") ? t("detail.noManifest") : errorText(mErr, t)}</p>
            ) : manifest ? (
              <DataTable
                compact
                minWidth={480}
                style={{ maxHeight: 420, overflow: "auto" }}
                columns={[
                  { key: "path", header: t("detail.colPath"), width: "60%" },
                  { key: "size", header: t("detail.colSize"), width: "15%", align: "right" },
                  { key: "mtime", header: t("detail.colModified"), width: "25%" },
                ]}
              >
                {manifest.files.slice(0, MAX_ROWS).map((f) => (
                  <tr key={f.object_id}>
                    <th scope="row" style={{ overflowWrap: "anywhere", fontWeight: 400 }}>{f.path}</th>
                    <td className="kv-num">{formatBytes(f.size)}</td>
                    <td className="kv-muted">{formatDateTime(new Date(f.mtime * 1000).toISOString())}</td>
                  </tr>
                ))}
                {manifest.files.length > MAX_ROWS ? (
                  <tr>
                    <td colSpan={3} className="kv-muted">… +{manifest.files.length - MAX_ROWS}</td>
                  </tr>
                ) : null}
              </DataTable>
            ) : null}
          </Card>
        </div>

        <Card as="aside" gap={12} className="kv-col-side" style={{ flex: "2 1 300px" }}>
          <SectionLabel>{t("detail.actions")}</SectionLabel>
          {v.active_restore_id ? (
            <Link to={`/restores/${v.active_restore_id}`} className={buttonClass({ variant: "primary", size: "lg", block: true })}>
              {t("detail.seeRestore")}
            </Link>
          ) : (
            <Link to={`/restore?vault=${v.id}`} className={buttonClass({ variant: "primary", size: "lg", block: true })}>
              {t("detail.restore")}
            </Link>
          )}
          <Button variant="secondary" size="lg" onClick={() => setTransferOpen(true)} disabled={!!pendingTransfer || !!v.active_restore_id}>
            {t("detail.transfer")}
          </Button>
          <p className="kv-p kv-muted">{t("detail.transferNote")}</p>
          {pendingTransfer ? (
            <div className="kv-stack" style={{ gap: 8 }}>
              <span>{t("detail.pendingTransfer", { email: pendingTransfer.to_email })}</span>
              <button
                type="button"
                className="kv-link-btn"
                style={{ alignSelf: "flex-start" }}
                onClick={async () => {
                  await api.cancelTransfer(pendingTransfer.id);
                  void qc.invalidateQueries({ queryKey: ["transfers"] });
                }}
              >
                {t("main.cancelTransfer")}
              </button>
            </div>
          ) : null}
        </Card>
      </div>

      <TransferDialog
        vault={v}
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        onSent={() => {
          setTransferOpen(false);
          void qc.invalidateQueries({ queryKey: ["transfers"] });
        }}
      />
      <UnlockDialog
        vault={v}
        open={unlockOpen}
        onClose={() => setUnlockOpen(false)}
        onUnlocked={() => {
          setUnlockOpen(false);
          setUnlocked(true);
        }}
      />
    </Page>
  );
}

function TransferDialog({ vault, open, onClose, onSent }: { vault: Vault; open: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.createTransfer(vault.id, email.trim());
      setEmail("");
      setAck(false);
      onSent();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("transfer.title")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("transfer.cancel")}
          </Button>
          <Button variant="primary" style={{ padding: "0 20px" }} onClick={send} busy={busy} disabled={!ack || !email.includes("@")}>
            {t("transfer.send")}
          </Button>
        </>
      }
    >
      <p className="kv-p kv-muted">{t("transfer.body", { name: vault.name })}</p>
      <TextField
        id="tr-email"
        label={t("transfer.email")}
        type="email"
        placeholder={t("transfer.emailPlaceholder")}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        gap={6}
        error={err ? errorText(err, t) : undefined}
      />
      <Checkbox checked={ack} onChange={setAck} top>
        {t("transfer.ack")}
      </Checkbox>
      <p className="kv-p kv-muted" style={{ fontSize: 13 }}>
        {t("transfer.note")}
      </p>
    </Dialog>
  );
}
