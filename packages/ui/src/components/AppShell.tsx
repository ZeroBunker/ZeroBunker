import type { ReactNode } from "react";
import { useUiT } from "../i18n";
import { TitleBar } from "./TitleBar";

/** Window frame: title bar + optional left nav + content. */
export function AppShell({ nav, children }: { nav?: ReactNode; children: ReactNode }) {
  return (
    <div className="kv-window">
      <TitleBar />
      <div className="kv-body">
        {nav}
        {children}
      </div>
    </div>
  );
}

/** Left navigation column. Put router links with className="kv-nav__item" inside. */
export function Nav({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  const t = useUiT();
  return (
    <nav aria-label={t("navigation")} className="kv-nav">
      {children}
      {footer}
    </nav>
  );
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** Contents of the account link at the bottom of the nav (avatar, name, e-mail). */
export function NavAccount({ name, email }: { name: string; email: string }) {
  return (
    <>
      <span aria-hidden="true" className="kv-avatar">
        {initials(name)}
      </span>
      <span className="kv-nav__who">
        <span className="kv-nav__name">{name}</span>
        <span className="kv-nav__email">{email}</span>
      </span>
    </>
  );
}

/** Main content column. */
export function Page({
  children,
  gap = 28,
  padding,
  centered,
  labelledBy,
}: {
  children: ReactNode;
  gap?: number;
  padding?: string;
  centered?: boolean;
  labelledBy?: string;
}) {
  return (
    <main
      className={centered ? "kv-main kv-main--centered" : "kv-main"}
      style={{ gap, padding }}
      aria-labelledby={labelledBy}
    >
      {children}
    </main>
  );
}
