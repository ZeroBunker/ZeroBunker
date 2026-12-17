import { useId, type InputHTMLAttributes, type ReactNode } from "react";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: ReactNode;
  /** Visually hidden label (still announced). */
  hiddenLabel?: string;
  labelAside?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** `bg` (default, inputs inside cards) or `surface` (inputs on the window ground). */
  tone?: "bg" | "surface";
  mono?: boolean;
  code?: boolean;
  smallLabel?: boolean;
  gap?: number;
}

export function TextField({
  label,
  hiddenLabel,
  labelAside,
  hint,
  error,
  tone = "bg",
  mono,
  code,
  smallLabel,
  gap,
  id,
  className,
  style,
  ...rest
}: TextFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errId = error ? `${inputId}-err` : undefined;
  const cls = [
    "kv-input",
    tone === "surface" && "kv-input--surface",
    mono && "kv-input--mono",
    code && "kv-input--code",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const labelEl = label ? (
    <label htmlFor={inputId} className={smallLabel ? "kv-field__label--small" : "kv-field__label"}>
      {label}
    </label>
  ) : null;
  return (
    <div className="kv-field" style={gap !== undefined ? { gap } : undefined}>
      {labelAside ? (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
          {labelEl}
          {labelAside}
        </div>
      ) : (
        labelEl
      )}
      <input
        id={inputId}
        className={cls}
        aria-label={hiddenLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errId].filter(Boolean).join(" ") || undefined}
        style={style}
        {...rest}
      />
      {hint ? (
        <div id={hintId} className="kv-field__hint">
          {hint}
        </div>
      ) : null}
      {error ? (
        <div id={errId} className="kv-field__error" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  children,
  top,
  large,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
  top?: boolean;
  large?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={["kv-check", top && "kv-check--top", large && "kv-check--lg"].filter(Boolean).join(" ")}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {top ? <span>{children}</span> : children}
    </label>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  /** `lang` marks an option written in another language (e.g. language names in a switcher). */
  options: { value: T; label: string; lang?: string }[];
  label: string;
}) {
  return (
    <select className="kv-select" aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value} lang={o.lang}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
