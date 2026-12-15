import type { ReactNode } from "react";

export interface ChoiceOption<T> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

/**
 * Toggle-button group (aria-pressed), as in the size / period / key-mode pickers.
 * `kind`: `mono` (52 px, JetBrains Mono), `mono-wide` (min 120 px) or `text` (44 px, Inter).
 */
export function ChoiceChips<T extends string | number>({
  options,
  value,
  onChange,
  kind = "mono",
  label,
}: {
  options: ChoiceOption<T>[];
  value: T;
  onChange: (v: T) => void;
  kind?: "mono" | "mono-wide" | "text";
  label?: string;
}) {
  const cls = ["kv-chip", kind === "mono-wide" && "kv-chip--wide", kind === "text" && "kv-chip--text"]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="kv-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={cls}
          aria-pressed={o.value === value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Large option card (restore speed): title + note on the left, price + rate on the right. */
export function OptionCard({
  selected,
  onSelect,
  title,
  note,
  price,
  rate,
}: {
  selected: boolean;
  onSelect: () => void;
  title: ReactNode;
  note: ReactNode;
  price: ReactNode;
  rate: ReactNode;
}) {
  return (
    <button type="button" className="kv-option" aria-pressed={selected} onClick={onSelect}>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="kv-option__title">{title}</span>
        <span className="kv-muted">{note}</span>
      </span>
      <span
        className="kv-mono kv-nowrap"
        style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}
      >
        <span className="kv-option__price">{price}</span>
        <span className="kv-muted" style={{ fontSize: 12 }}>
          {rate}
        </span>
      </span>
    </button>
  );
}
