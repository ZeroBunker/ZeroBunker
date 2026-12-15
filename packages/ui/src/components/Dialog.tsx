import { useEffect, useId, useRef, type ReactNode } from "react";
import { useUiT } from "../i18n";
import { CloseIcon } from "../icons";

/** Modal dialog over the window content (not the title bar). Escape and the × close it. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
  wide,
  showClose,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
  showClose?: boolean;
}) {
  const t = useUiT();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("input, button, select, textarea, [tabindex]");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="kv-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={wide ? "kv-dialog kv-dialog--wide" : "kv-dialog"}
      >
        <div className="kv-dialog__head">
          <h2 id={titleId} className="kv-h2">
            {title}
          </h2>
          {showClose ? (
            <button
              type="button"
              className="kv-icon-btn"
              style={{ margin: "-10px -12px -10px 0" }}
              aria-label={t("dialogClose")}
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          ) : null}
        </div>
        {children}
        {actions ? <div className="kv-dialog__actions">{actions}</div> : null}
      </div>
    </div>
  );
}
