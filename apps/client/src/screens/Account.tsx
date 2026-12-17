import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Checkbox,
  currentLanguage,
  DataTable,
  DetailRow,
  LANGUAGE_INFO,
  languageOptions,
  Dialog,
  Notice,
  Page,
  PageTitle,
  Section,
  Select,
  setLanguage,
  Spinner,
  StatusBadge,
  TextField,
  useTheme,
  type Language,
  type ThemeMode,
} from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { DeletionPreview, PaymentStatus } from "../api/types";
import { errorText, isCode, isStatus } from "../lib/errors";
import { formatDate, formatEur } from "../lib/format";
import { serverLocale } from "../lib/locale";
import { useProviderPublic } from "../components/Payments";
import { useSession, useUser } from "../state/session";

const PAY_TONE: Record<PaymentStatus, "muted" | "success" | "danger" | "neutral"> = {
  pending: "muted",
  confirming: "neutral",
  needs_review: "neutral",
  paid: "success",
  failed: "danger",
  expired: "muted",
};

function ProviderName({ id }: { id: string }) {
  const p = useProviderPublic(id);
  return <>{p?.public_name ?? "—"}</>;
}

export function AccountScreen() {
  const { t } = useTranslation();
  const lang = currentLanguage();
  const nav = useNavigate();
  const user = useUser();
  const { setUser, signOut } = useSession();
  const { mode, setMode } = useTheme();
  const payments = useQuery({ queryKey: ["payments"], queryFn: api.payments });
  const info = useQuery({ queryKey: ["appInfo"], queryFn: native.appInfo });
  const [dialog, setDialog] = useState<"name" | "password" | "delete" | null>(null);
  const [langErr, setLangErr] = useState<unknown>(null);

  const changeLanguage = async (lng: Language) => {
    setLangErr(null);
    await setLanguage(lng);
    // The server only knows ro/en (it picks the e-mail language); the exact choice stays on this computer.
    const locale = serverLocale(lng);
    if (locale === user.locale) return;
    try {
      setUser(await api.updateMe({ locale }));
    } catch (e) {
      setLangErr(e);
    }
  };

  const editBtn = (label: string, onClick: () => void) => (
    <Button variant="secondary" style={{ padding: "0 16px" }} onClick={onClick}>
      {label}
    </Button>
  );

  return (
    <Page>
      <PageTitle>{t("account.title")}</PageTitle>
      <div style={{ maxWidth: 720, display: "flex", flexDirection: "column", gap: 28 }}>
        <Section title={t("account.profile")}>
          <div className="kv-card">
            <DetailRow label={t("account.name")} value={user.name} action={editBtn(t("account.edit"), () => setDialog("name"))} />
            <DetailRow
              label={t("account.email")}
              value={
                <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 8, alignItems: "baseline" }}>
                  <span style={{ overflowWrap: "anywhere" }}>{user.email}</span>
                  <StatusBadge tone={user.email_verified ? "success" : "warn"}>
                    <span style={{ fontSize: 12, fontWeight: 400 }}>
                      {user.email_verified ? t("account.emailVerified") : t("account.emailUnverified")}
                    </span>
                  </StatusBadge>
                </span>
              }
              action={user.email_verified ? undefined : editBtn(t("verify.verifyNow"), () => nav("/verify"))}
            />
            <DetailRow
              label={t("account.password")}
              value="••••••••••••"
              action={editBtn(t("account.change"), () => setDialog("password"))}
              last
            />
          </div>
        </Section>

        <Section title={t("account.preferences")}>
          <div className="kv-card">
            <DetailRow
              label={t("account.language")}
              value={<span lang={lang}>{LANGUAGE_INFO[lang].name}</span>}
              action={
                <Select<Language>
                  label={t("account.language")}
                  value={lang}
                  onChange={changeLanguage}
                  options={languageOptions()}
                />
              }
            />
            <DetailRow
              label={t("account.theme")}
              value={mode === "system" ? t("account.themeSystem") : mode === "dark" ? t("account.themeDark") : t("account.themeLight")}
              action={
                <Select<ThemeMode>
                  label={t("account.theme")}
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: "system", label: t("account.themeSystem") },
                    { value: "dark", label: t("account.themeDark") },
                    { value: "light", label: t("account.themeLight") },
                  ]}
                />
              }
              last
            />
          </div>
          {langErr ? <p className="kv-p kv-danger">{errorText(langErr, t)}</p> : null}
        </Section>

        <Section title={t("account.payments")}>
          <DataTable
            minWidth={520}
            columns={[
              { key: "date", header: t("account.payDate"), width: "22%" },
              { key: "purpose", header: t("account.payPurpose"), width: "38%" },
              { key: "amount", header: t("account.payAmount"), width: "18%", align: "right" },
              { key: "status", header: t("account.payStatus"), width: "22%" },
            ]}
            empty={payments.data && payments.data.length === 0 ? t("account.noPayments") : undefined}
          >
            {(payments.data ?? []).map((p) => (
              <tr key={p.id}>
                <td className="kv-muted">{formatDate(p.paid_at ?? p.created_at)}</td>
                <th scope="row">
                  {t(`account.purpose_${p.purpose}` as "account.purpose_vault")}
                  <span className="kv-muted" style={{ display: "block", fontWeight: 400, fontSize: 13 }}>
                    {t("account.payTo")} <ProviderName id={p.provider_id} />
                    {p.method ? ` · ${p.method === "card" ? t("pay.card") : t("pay.bitcoin")}` : ""}
                  </span>
                </th>
                <td className="kv-num">{formatEur(p.amount_cents)}</td>
                <td>
                  <StatusBadge tone={PAY_TONE[p.status]}>{t(`account.pay_${p.status}` as "account.pay_paid")}</StatusBadge>
                </td>
              </tr>
            ))}
          </DataTable>
        </Section>

        {!user.provider && user.role !== "admin" ? <BecomeProvider /> : null}

        <section className="kv-card" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "20px 24px" }}>
          <div className="kv-muted" style={{ flex: "1 1 260px" }}>
            {t("account.loggedIn")}
          </div>
          <Button variant="secondary" onClick={() => void signOut().then(() => nav("/login", { replace: true }))}>
            {t("account.logout")}
          </Button>
        </section>

        <section
          aria-labelledby="account-delete-title"
          className="kv-card"
          style={{ marginTop: 20, borderColor: "var(--kv-danger)", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "20px 24px" }}
        >
          <div style={{ flex: "1 1 320px", display: "flex", flexDirection: "column", gap: 6 }}>
            <h2 id="account-delete-title" className="kv-label-caps kv-danger" style={{ margin: 0 }}>
              {t("account.deleteTitle")}
            </h2>
            <p className="kv-p kv-muted" style={{ margin: 0 }}>
              {t("account.deleteIntro")}
            </p>
          </div>
          <Button variant="danger" onClick={() => setDialog("delete")}>
            {t("account.deleteOpen")}
          </Button>
        </section>

        {info.data ? (
          <div className="kv-muted kv-mono" style={{ fontSize: 12 }}>
            {t("account.server", { url: info.data.api_base_url })} · v{info.data.version}
          </div>
        ) : null}
      </div>

      {dialog === "name" ? <NameDialog initial={user.name} onClose={() => setDialog(null)} /> : null}
      {dialog === "password" ? <PasswordDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "delete" ? <DeleteAccountDialog onClose={() => setDialog(null)} /> : null}
    </Page>
  );
}

function NameDialog({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { setUser } = useSession();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      setUser(await api.updateMe({ name: name.trim() }));
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("account.renameTitle")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={save} busy={busy} disabled={!name.trim()}>{t("common.save")}</Button>
        </>
      }
    >
      <TextField label={t("account.name")} value={name} onChange={(e) => setName(e.target.value)} error={err ? errorText(err, t) : undefined} gap={6} />
    </Dialog>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const save = async () => {
    if (next.length < 10) {
      setErr(t("register.tooShort"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api.changePassword(current, next);
      setCurrent("");
      setNext("");
      setDone(true);
    } catch (e) {
      setErr(isCode(e, "invalid_credentials") || isStatus(e, 401, 403) ? t("account.wrongPassword") : errorText(e, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("account.passwordTitle")}
      actions={
        done ? (
          <Button variant="primary" onClick={onClose}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={save} busy={busy} disabled={!current || !next}>{t("common.save")}</Button>
          </>
        )
      }
    >
      {done ? (
        <p className="kv-p kv-success">{t("account.passwordChanged")}</p>
      ) : (
        <>
          <TextField label={t("account.currentPassword")} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} gap={6} />
          <TextField
            label={t("account.newPassword")}
            type="password"
            autoComplete="new-password"
            hint={t("register.passwordHint")}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={err ?? undefined}
            gap={6}
          />
        </>
      )}
    </Dialog>
  );
}

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { accountDeleted } = useSession();
  const preview = useQuery({ queryKey: ["deletionPreview"], queryFn: api.deletionPreview, staleTime: 0, gcTime: 0 });
  const [password, setPassword] = useState("");
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const p = preview.data;

  const confirm = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.deleteAccount(password);
      setPassword("");
      qc.clear();
      accountDeleted();
      nav("/login", { replace: true });
    } catch (e) {
      setErr(
        isCode(e, "invalid_credentials")
          ? t("account.deleteWrongPassword")
          : isCode(e, "rate_limited")
            ? t("account.deleteRateLimited")
            : isCode(e, "admin_not_deletable")
              ? t("account.deleteNotAllowed")
              : isCode(e, "provider_has_copies")
                ? t("account.deleteProviderHasCopies")
              : errorText(e, t),
      );
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      wide
      onClose={busy ? () => undefined : onClose}
      title={t("account.deleteDialogTitle")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" onClick={confirm} busy={busy} disabled={!p?.deletable || !password || !ack}>
            {t("account.deleteConfirm")}
          </Button>
        </>
      }
    >
      {preview.isPending ? (
        <div className="kv-muted" style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <Spinner /> {t("account.deleteLoading")}
        </div>
      ) : preview.isError ? (
        <p className="kv-p kv-danger">{errorText(preview.error, t)}</p>
      ) : p && !p.deletable ? (
        <Notice tone="info">
          {p.reason === "provider_has_copies"
            ? t("account.deleteProviderHasCopies")
            : t("account.deleteNotAllowed")}
        </Notice>
      ) : p ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <DeletionSummary p={p} />
          <Notice tone="error">
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {p.archived_vaults > 0 ? <strong>{t("account.delTape")}</strong> : null}
              <span>
                {t("account.delNoRefund")}
                {p.restores_in_progress > 0 || p.sealed_vaults > 0 || p.staging_vaults > 0 ? ` ${t("account.delNoRefundInProgress")}` : null}
              </span>
              <span>{t("account.delKept")}</span>
              <span>{t("account.delLocal")}</span>
            </div>
          </Notice>
          <TextField
            label={t("account.deletePassword")}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={err ?? undefined}
            gap={6}
          />
          <Checkbox top checked={ack} onChange={setAck} disabled={busy}>
            {t("account.deleteAck")}
          </Checkbox>
        </div>
      ) : null}
    </Dialog>
  );
}

/** Concrete counts for this account; sub-rows (indented) split the vaults by what deletion means. */
function DeletionSummary({ p }: { p: DeletionPreview }) {
  const { t } = useTranslation();
  const rows: { label: string; n: number; sub?: boolean; danger?: boolean; always?: boolean }[] = [
    { label: t("account.delVaults"), n: p.vaults, always: true },
    { label: t("account.delArchived"), n: p.archived_vaults, sub: true, danger: true },
    { label: t("account.delSealed"), n: p.sealed_vaults, sub: true },
    { label: t("account.delStaging"), n: p.staging_vaults, sub: true },
    { label: t("account.delUnpaid"), n: p.unpaid_vaults, sub: true },
    { label: t("account.delRestoresInProgress"), n: p.restores_in_progress, danger: true },
    { label: t("account.delRestoresReady"), n: p.restores_ready },
    { label: t("account.delTransfers"), n: p.transfers_outgoing + p.transfers_incoming },
    { label: t("account.delPayments"), n: p.pending_payments },
  ];
  const shown = rows.filter((r) => r.always || r.n > 0);
  return (
    <section aria-label={t("account.deleteWhat")} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 className="kv-label-caps" style={{ margin: 0 }}>
        {t("account.deleteWhat")}
      </h3>
      <div className="kv-card" style={{ padding: "4px 20px" }}>
        {shown.map((r, i) => (
          <div
            key={r.label}
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 16,
              padding: "10px 0",
              paddingInlineStart: r.sub ? 20 : 0,
              borderBottom: i < shown.length - 1 ? "1px solid var(--kv-line)" : undefined,
            }}
          >
            <span className={r.danger ? "kv-danger" : r.sub ? "kv-muted" : undefined}>{r.label}</span>
            <strong className={r.danger ? "kv-num kv-danger" : "kv-num"}>{r.n}</strong>
          </div>
        ))}
      </div>
    </section>
  );
}

/** A customer account can become a (draft) provider later: POST /provider. */
function BecomeProvider() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { refreshUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.becomeProvider();
      await refreshUser();
      await qc.invalidateQueries({ queryKey: ["provider", "me"] });
      nav("/provider/settings");
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={t("account.providerTitle")}>
      <div className="kv-card" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 16, padding: "20px 24px" }}>
        <div className="kv-muted" style={{ flex: "1 1 260px" }}>
          {t("account.providerIntro")}
        </div>
        <Button variant="secondary" busy={busy} onClick={() => void go()}>
          {t("account.becomeProvider")}
        </Button>
        {err ? <p className="kv-p kv-danger" style={{ flexBasis: "100%" }}>{errorText(err, t)}</p> : null}
      </div>
    </Section>
  );
}
