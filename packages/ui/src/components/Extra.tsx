import { useMemo, type ReactNode } from "react";
import { encode } from "uqr";

/** QR code drawn locally as SVG (no network). Dark modules on a white quiet zone so it scans in both themes. */
export function QrCode({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const path = useMemo(() => {
    const { data, size: n } = encode(value, { ecc: "M", border: 2 });
    let d = "";
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (data[y]?.[x]) d += `M${x} ${y}h1v1h-1z`;
    }
    return { d, n };
  }, [value]);
  return (
    <svg
      role="img"
      aria-label={label}
      className="kv-qr"
      width={size}
      height={size}
      viewBox={`0 0 ${path.n} ${path.n}`}
      shapeRendering="crispEdges"
    >
      <rect width={path.n} height={path.n} fill="#ffffff" />
      <path d={path.d} fill="#000000" />
    </svg>
  );
}

/** A large selectable card (provider choice, copy choice). The toggle is a real button. */
export function PickCard({
  selected,
  children,
  className,
}: {
  selected: boolean;
  children: ReactNode;
  className?: string;
}) {
  return <div className={`kv-pick${selected ? " kv-pick--on" : ""}${className ? ` ${className}` : ""}`}>{children}</div>;
}

/** Definition grid used for small facts (provider history, payment details). */
export function FactGrid({ items }: { items: { label: ReactNode; value: ReactNode; tone?: "warn" }[] }) {
  return (
    <dl className="kv-facts">
      {items.map((it, i) => (
        <div key={i}>
          <dt>{it.label}</dt>
          <dd className={it.tone === "warn" ? "kv-facts__warn" : undefined}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Heading for a group of nav items (customer / provider / platform). */
export function NavGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="kv-nav__group" role="group" aria-label={typeof label === "string" ? label : undefined}>
      <div className="kv-nav__group-label" aria-hidden="true">
        {label}
      </div>
      {children}
    </div>
  );
}

/** Segmented switch (mode switch in the nav). Options are links or buttons rendered by the caller. */
export function Segmented({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv-segmented" role="group" aria-label={label}>
      {children}
    </div>
  );
}
