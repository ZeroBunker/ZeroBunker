import { useCallback } from "react";
import { useUiT } from "../i18n";
import { VaultIcon } from "../icons";

type WindowAction = "minimize" | "toggleMaximize" | "close";

function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

async function windowAction(action: WindowAction) {
  if (!inTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  if (action === "minimize") await w.minimize();
  else if (action === "toggleMaximize") await w.toggleMaximize();
  else await w.close();
}

export interface TitleBarProps {
  /** Overrides the default tagline ("Zero Knowledge Cold Storage"). */
  tagline?: string;
}

/**
 * 40 px custom title bar for frameless Tauri windows. The bar is a drag region
 * (double-click maximizes); the three buttons call the Tauri window API.
 * Needs core:window:allow-minimize / allow-toggle-maximize / allow-close / allow-start-dragging.
 */
export function TitleBar({ tagline }: TitleBarProps) {
  const t = useUiT();
  const act = useCallback((a: WindowAction) => () => void windowAction(a), []);
  return (
    <header data-tauri-drag-region className="kv-titlebar">
      <div className="kv-titlebar__brand">
        <VaultIcon size={16} strokeWidth={2} />
        <span>{t("brand")}</span>
        <span className="kv-titlebar__tagline">{tagline ?? t("tagline")}</span>
      </div>
      <div className="kv-titlebar__buttons">
        <button type="button" className="kv-titlebar__btn" aria-label={t("minimize")} onClick={act("minimize")}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.2">
            <path d="M2 6h8" />
          </svg>
        </button>
        <button type="button" className="kv-titlebar__btn" aria-label={t("maximize")} onClick={act("toggleMaximize")}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.2">
            <rect x="2" y="2" width="8" height="8" />
          </svg>
        </button>
        <button
          type="button"
          className="kv-titlebar__btn kv-titlebar__btn--close"
          aria-label={t("close")}
          onClick={act("close")}
        >
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.2">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>
    </header>
  );
}
