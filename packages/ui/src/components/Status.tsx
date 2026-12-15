import type { ReactNode } from "react";
import { CheckIcon, WarnIcon } from "../icons";

export type StatusTone = "neutral" | "muted" | "info" | "success" | "warn" | "danger";

/** Colored status text, as used in the vault and upload tables. */
export function StatusBadge({ tone = "neutral", children, icon }: { tone?: StatusTone; children: ReactNode; icon?: boolean }) {
  return (
    <span className={`kv-status kv-status--${tone}`}>
      {icon && tone === "success" ? <CheckIcon /> : null}
      {children}
    </span>
  );
}

export function Pill({ children }: { children: ReactNode }) {
  return <span className="kv-pill">{children}</span>;
}

export function ProgressBar({ value, label, thin }: { value: number; label: string; thin?: boolean }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={thin ? "kv-progress kv-progress--thin" : "kv-progress"}
    >
      <div className="kv-progress__fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Warning / error / info box (warning style from the sealed screen). */
export function Notice({
  tone = "warn",
  children,
  role,
}: {
  tone?: "warn" | "error" | "info";
  children: ReactNode;
  role?: "alert" | "status";
}) {
  return (
    <div className={tone === "warn" ? "kv-notice" : `kv-notice kv-notice--${tone}`} role={role}>
      <WarnIcon />
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <span className="kv-spinner" role={label ? "status" : undefined} aria-label={label} />;
}
