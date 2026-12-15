import type { CSSProperties, ElementType, ReactNode } from "react";

export function Card({
  children,
  padding = "20px 24px",
  gap,
  tone,
  as: Tag = "div",
  style,
  className,
  row,
}: {
  children: ReactNode;
  padding?: string | number;
  gap?: number;
  tone?: "accent" | "warn";
  as?: ElementType;
  style?: CSSProperties;
  className?: string;
  /** Lay children out as a wrapping row instead of a column. */
  row?: boolean;
}) {
  const cls = ["kv-card", tone && `kv-card--${tone}`, className].filter(Boolean).join(" ");
  return (
    <Tag
      className={cls}
      style={{
        padding,
        display: "flex",
        flexDirection: row ? "row" : "column",
        flexWrap: row ? "wrap" : undefined,
        alignItems: row ? "center" : undefined,
        gap,
        ...style,
      }}
    >
      {children}
    </Tag>
  );
}

/** Small uppercase heading used above sections and inside cards. */
export function SectionLabel({ children, as: Tag = "h2" }: { children: ReactNode; as?: ElementType }) {
  return <Tag className="kv-label-caps">{children}</Tag>;
}

export function Section({ title, children, gap = 12 }: { title: ReactNode; children: ReactNode; gap?: number }) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap }}>
      <SectionLabel>{title}</SectionLabel>
      {children}
    </section>
  );
}

export function PageTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h1 className="kv-h1" id={id}>
      {children}
    </h1>
  );
}

/** "label …… value" line used in price summaries. */
export function SummaryRow({ label, value, muted }: { label: ReactNode; value: ReactNode; muted?: boolean }) {
  return (
    <div className={muted ? "kv-summary-row kv-muted" : "kv-summary-row"}>
      <span>{label}</span>
      <span className="kv-mono kv-nowrap">{value}</span>
    </div>
  );
}

export function SummaryTotal({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="kv-summary-total">
      <span style={{ fontWeight: 600 }}>{label}</span>
      <span className="kv-big-amount">{value}</span>
    </div>
  );
}

/** Settings-style row (label, value, action), as on the Account screen. */
export function DetailRow({
  label,
  value,
  action,
  last,
}: {
  label: ReactNode;
  value: ReactNode;
  action?: ReactNode;
  last?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "8px 16px",
        minHeight: 64,
        padding: "10px 24px",
        borderBottom: last ? undefined : "1px solid var(--kv-line-subtle)",
      }}
    >
      <span className="kv-muted" style={{ flex: "0 0 120px" }}>
        {label}
      </span>
      <span style={{ flex: "1 1 200px", fontWeight: 500, minWidth: 0 }}>{value}</span>
      {action}
    </div>
  );
}
