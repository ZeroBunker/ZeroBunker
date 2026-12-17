import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

const base = (size: number, p: P, viewBox = "0 0 24 24", sw = 1.8) => ({
  "aria-hidden": true,
  width: size,
  height: size,
  viewBox,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: sw,
  ...p,
});

/** Vault mark used in the title bar and nav (rect + dial). */
export function VaultIcon({ size = 18, strokeWidth, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 24 24", Number(strokeWidth ?? 1.8))}>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}
export function PlusIcon({ size = 18, ...p }: P) {
  return (
    <svg {...base(size, p)}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
export function DownloadIcon({ size = 18, ...p }: P) {
  return (
    <svg {...base(size, p)}>
      <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
    </svg>
  );
}
export function LockIcon({ size = 18, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 24 24", 2)}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
export function WarnIcon({ size = 20, ...p }: P) {
  return (
    <svg {...base(size, p)}>
      <path d="M12 3l9.5 17h-19zM12 10v4.5M12 17.5v.5" />
    </svg>
  );
}
export function CheckIcon({ size = 16, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 16 16", 1.8)}>
      <path d="M3 8.5l3.2 3.2L13 4.5" />
    </svg>
  );
}
export function StepCheckIcon({ size = 12, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 12 12", 1.6)}>
      <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
    </svg>
  );
}
/** "Back" chevron; mirrored in right-to-left languages. */
export function BackIcon({ size = 16, className, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 16 16", 1.8)} className={className ? `kv-icon-directional ${className}` : "kv-icon-directional"}>
      <path d="M10 3L5 8l5 5" />
    </svg>
  );
}
export function CloseIcon({ size = 14, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 12 12", 1.4)}>
      <path d="M2 2l8 8M10 2l-8 8" />
    </svg>
  );
}
export function FolderIcon({ size = 16, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 24 24", 1.8)}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}
export function FileIcon({ size = 16, ...p }: P) {
  return (
    <svg {...base(size, p, "0 0 24 24", 1.8)}>
      <path d="M6 3h8l4 4v14H6zM14 3v4h4" />
    </svg>
  );
}
