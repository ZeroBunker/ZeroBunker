import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "filled" | "accent-outline" | "soft" | "ghost" | "danger";

export interface ButtonStyle {
  variant?: ButtonVariant;
  size?: "md" | "lg";
  block?: boolean;
}

/** Class names for a button look; use on router links too. */
export function buttonClass({ variant = "secondary", size = "md", block }: ButtonStyle = {}, extra?: string) {
  return ["kv-btn", `kv-btn--${variant}`, size === "lg" && "kv-btn--lg", block && "kv-btn--block", extra]
    .filter(Boolean)
    .join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, ButtonStyle {
  busy?: boolean;
  icon?: ReactNode;
}

export function Button({ variant, size, block, busy, icon, className, children, disabled, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={buttonClass({ variant, size, block }, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className="kv-spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
