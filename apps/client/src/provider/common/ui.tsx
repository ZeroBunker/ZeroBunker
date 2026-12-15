import { AppError } from "../../api/client";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BackIcon, Button, Dialog, Notice, PageTitle, StatusBadge, type StatusTone } from "@zerobunker/ui";
import type { List } from "../../api/providerTypes";
import { errorText } from "../../lib/errors";
import { page, type Base } from "./request";

export function PageHeader({ title, actions, sub }: { title: ReactNode; actions?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="pv-header">
      <div className="kv-stack" style={{ gap: 8, minWidth: 0 }}>
        <PageTitle>{title}</PageTitle>
        {sub ? <p className="kv-p kv-muted" style={{ margin: 0 }}>{sub}</p> : null}
      </div>
      {actions ? <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>{actions}</div> : null}
    </div>
  );
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="pv-back">
      <BackIcon />
      {children}
    </Link>
  );
}

/** Label/value grid. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="pv-facts">
      {items.map(([k, v], i) => (
        <div key={i} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const KNOWN_ERRORS = new Set([
  "invalid_endpoint", "storage_check_failed", "storage_in_use", "storage_not_configured", "invalid_stripe_key",
  "stripe_check_failed", "invalid_bitcoin_key", "invalid_bitcoin_address", "wrong_network", "last_payment_method",
  "provider_incomplete", "invalid_state", "provider_exists", "provider_suspended", "label_taken", "unknown_tape",
  "job_not_claimed", "already_complete", "sha256_mismatch", "size_mismatch", "objects_missing", "vault_not_archived",
  "cannot_disable_self", "account_deleted", "rate_limited",
]);
/** Server checks whose message carries a useful detail (shown after the translated text). */
const WITH_DETAIL = new Set(["storage_check_failed", "stripe_check_failed", "invalid_endpoint"]);

/** Translated message for the API errors of the provider and admin sections. */
export function pvErrorText(e: unknown, t: TFunction<"app">): string {
  if (e instanceof AppError && KNOWN_ERRORS.has(e.code)) {
    const base = t(`provider.errors.${e.code}` as "provider.errors.invalid_state");
    return WITH_DETAIL.has(e.code) && e.message ? `${base} (${e.message})` : base;
  }
  return errorText(e, t);
}

export function ErrorNotice({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <Notice tone="error" role="alert">
      {pvErrorText(error, t)}
    </Notice>
  );
}

export function Mono({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return <span className={muted ? "pv-mono-sm kv-muted" : "pv-mono-sm"}>{children}</span>;
}

/** Cursor-paginated list ("Load more"). `path` may carry filters. */
export function usePaged<T>(base: Base, path: string, opts: { refetchInterval?: number; enabled?: boolean } = {}) {
  const q = useInfiniteQuery({
    queryKey: ["paged", base, path],
    queryFn: ({ pageParam }) => page<T>(base, path, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last: List<T>) => last.next_cursor,
    refetchInterval: opts.refetchInterval,
    enabled: opts.enabled ?? true,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return { ...q, items };
}

export function LoadMore({ q }: { q: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown } }) {
  const { t } = useTranslation();
  if (!q.hasNextPage) return null;
  return (
    <Button variant="secondary" onClick={() => void q.fetchNextPage()} busy={q.isFetchingNextPage} style={{ alignSelf: "center" }}>
      {t("provider.common.loadMore")}
    </Button>
  );
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setV(value), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return v;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const id = useId();
  return (
    <div className="kv-field">
      <input
        id={id}
        type="search"
        className="kv-input kv-input--surface"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const TONES: Record<string, StatusTone> = {
  queued: "warn",
  claimed: "info",
  done: "success",
  failed: "danger",
  cancelled: "muted",
  pending_payment: "muted",
  in_progress: "info",
  ready: "success",
  expired: "muted",
  open: "info",
  sealed: "warn",
  archived: "success",
  deleted: "muted",
  lost: "danger",
  pending: "muted",
  confirming: "info",
  paid: "success",
  needs_review: "warn",
  draft: "muted",
  approved: "success",
  rejected: "danger",
  suspended: "danger",
  delisted: "warn",
};

export type StatusNs = "archive" | "restore" | "vault" | "copy" | "payment" | "provider";

/** Translated status badge. */
export function Status({ value, ns }: { value: string; ns: StatusNs }) {
  const { t } = useTranslation();
  return (
    <StatusBadge tone={TONES[value] ?? "neutral"} icon>
      {t(`provider.status.${ns}.${value}` as "provider.status.vault.open", { defaultValue: value })}
    </StatusBadge>
  );
}

export function OrphanedBadge({ at }: { at: string | null | undefined }) {
  const { t } = useTranslation();
  if (!at) return null;
  return (
    <span title={t("provider.tapes.orphanedHint")}>
      <StatusBadge tone="danger">{t("provider.tapes.orphaned")}</StatusBadge>
    </span>
  );
}

export function cancelReasonText(reason: string | null | undefined, t: TFunction<"app">): string {
  if (!reason) return "—";
  return reason === "account_deleted" || reason === "copy_lost" ? t(`provider.cancelReason.${reason}`) : reason;
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirm,
  danger,
  disabled,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  confirm: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => {
    if (open) setErr(null);
  }, [open]);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={title}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={run} busy={busy} disabled={disabled}>
            {confirm}
          </Button>
        </>
      }
    >
      <div className="kv-stack" style={{ gap: 12 }}>
        {children}
        <ErrorNotice error={err} />
      </div>
    </Dialog>
  );
}

export function TextArea({
  label,
  value,
  onChange,
  maxLength = 2000,
  hint,
  rows,
}: {
  label: ReactNode;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  hint?: ReactNode;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="kv-field">
      <label htmlFor={id} className="kv-field__label">
        {label}
      </label>
      <textarea id={id} className="kv-input pv-textarea" rows={rows} maxLength={maxLength} value={value} onChange={(e) => onChange(e.target.value)} />
      {hint ? <div className="kv-field__hint">{hint}</div> : null}
    </div>
  );
}

/** Confirm with a mandatory text (reason / note), 1-2000 chars. */
export function NoteDialog({
  open,
  title,
  note,
  label,
  confirm,
  danger,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: ReactNode;
  note: ReactNode;
  label: ReactNode;
  confirm: ReactNode;
  danger?: boolean;
  onSubmit: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  useEffect(() => {
    if (open) setText("");
  }, [open]);
  const v = text.trim();
  return (
    <ConfirmDialog
      open={open}
      title={title}
      confirm={confirm}
      danger={danger}
      onConfirm={() => (v ? onSubmit(v) : Promise.reject(new Error(t("provider.common.textRequired"))))}
      onClose={onClose}
    >
      <p className="kv-p kv-muted">{note}</p>
      <TextArea label={label} value={text} onChange={setText} />
    </ConfirmDialog>
  );
}

/** A big number with a label (dashboard tiles). */
export function StatTile({ label, value, note, to }: { label: ReactNode; value: ReactNode; note?: ReactNode; to?: string }) {
  const body = (
    <>
      <span className="kv-label-caps">{label}</span>
      <span className="pv-stat__value">{value}</span>
      {note ? <span className="pv-stat__note">{note}</span> : null}
    </>
  );
  return to ? (
    <Link to={to} className="kv-card pv-stat">
      {body}
    </Link>
  ) : (
    <div className="kv-card pv-stat">{body}</div>
  );
}

/** "Label ........ value [Modifică]" row, as in the V2-Operator listing card. */
export function ListingRow({ label, value, action }: { label: ReactNode; value: ReactNode; action?: ReactNode }) {
  return (
    <div className="pv-listing-row">
      <span className="pv-listing-row__label">{label}</span>
      <span className="pv-listing-row__value">{value}</span>
      {action}
    </div>
  );
}
