import type { ReactNode } from "react";
import { useUiT } from "../i18n";
import { StepCheckIcon } from "../icons";

/** Horizontal numbered steps; steps before `current` show a check. */
export function Stepper({ steps, current, label }: { steps: ReactNode[]; current: number; label: string }) {
  const t = useUiT();
  return (
    <ol aria-label={label} className="kv-stepper">
      {steps.map((s, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li
            key={i}
            className={now ? "kv-stepper__step kv-stepper__step--current" : "kv-stepper__step"}
            aria-current={now ? "step" : undefined}
          >
            <StepDot state={done ? "done" : now ? "current" : "pending"} doneLabel={t("done")}>
              {i + 1}
            </StepDot>
            {s}
          </li>
        );
      })}
    </ol>
  );
}

export function StepDot({
  state,
  children,
  large,
  doneLabel,
}: {
  state: "done" | "current" | "pending" | "next";
  children: ReactNode;
  large?: boolean;
  doneLabel?: string;
}) {
  const cls = ["kv-step-dot", large && "kv-step-dot--lg", `kv-step-dot--${state}`].filter(Boolean).join(" ");
  return (
    <span className={cls}>
      {state === "done" ? <StepCheckIcon role="img" aria-label={doneLabel} aria-hidden={undefined} /> : children}
    </span>
  );
}

/** Vertical timeline used by the restore status screen. */
export function Timeline({
  items,
  label,
}: {
  label: string;
  items: { state: "done" | "current" | "pending" | "next"; title: ReactNode; note: ReactNode }[];
}) {
  const t = useUiT();
  return (
    <ol aria-label={label} className="kv-timeline kv-card" style={{ flex: "3 1 420px", minWidth: 0 }}>
      {items.map((it, i) => (
        <li key={i}>
          <StepDot state={it.state} large doneLabel={t("done")}>
            {i + 1}
          </StepDot>
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className={it.state === "pending" ? "kv-timeline__title kv-timeline__title--pending" : "kv-timeline__title"}>
              {it.title}
            </span>
            <span className="kv-muted">{it.note}</span>
          </div>
        </li>
      ))}
    </ol>
  );
}
