import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, FolderIcon, Notice, ProgressBar, Spinner } from "@zerobunker/ui";
import type { JobProgress } from "../../api/providerTypes";
import { formatBytes, formatNumber, percent } from "./format";
import { isRunning, reveal } from "./jobs";
import { Mono } from "./ui";

/** Bytes per second over the last ~10 s of progress events. */
function useRate(p: JobProgress | null): number | null {
  const samples = useRef<{ t: number; b: number }[]>([]);
  const [rate, setRate] = useState<number | null>(null);
  const running = isRunning(p);
  const bytes = p?.bytes_done ?? 0;
  const phase = p?.phase;
  useEffect(() => {
    samples.current = [];
    setRate(null);
  }, [phase]);
  useEffect(() => {
    if (!running) return;
    const now = Date.now();
    const s = samples.current;
    s.push({ t: now, b: bytes });
    while (s.length > 2 && now - s[0]!.t > 10_000) s.shift();
    if (s.length >= 2) {
      const first = s[0]!;
      const dt = (now - first.t) / 1000;
      if (dt > 0.5) setRate(Math.max(0, (bytes - first.b) / dt));
    }
  }, [bytes, running]);
  return running ? rate : null;
}

function duration(s: number): string {
  if (!Number.isFinite(s)) return "—";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${Math.max(1, Math.round(s))} s`;
}

export function ProgressPanel({ p, onCancel }: { p: JobProgress | null; onCancel?: () => void }) {
  const { t } = useTranslation();
  const rate = useRate(p);
  if (!p) return null;
  const running = isRunning(p);
  const pct = percent(p.bytes_done, p.bytes_total);
  const eta = rate && rate > 0 ? (p.bytes_total - p.bytes_done) / rate : null;
  return (
    <div className="kv-stack" style={{ gap: 10 }} aria-live="polite">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 500 }}>
          {running ? <Spinner /> : null}
          {t(`provider.progress.phase.${p.phase}` as "provider.progress.phase.done")}
        </span>
        <span className="kv-mono kv-muted" style={{ fontSize: 13 }}>
          {t("provider.progress.bytes", { done: formatBytes(p.bytes_done), total: formatBytes(p.bytes_total) })}
          {" · "}
          {t("provider.progress.files", { done: formatNumber(p.files_done), total: formatNumber(p.files_total) })}
        </span>
      </div>
      <ProgressBar value={p.phase === "done" ? 100 : pct} label={t("provider.progress.aria", { pct: Math.round(pct) })} />
      {running ? (
        <div className="kv-mono kv-muted" style={{ fontSize: 12, display: "flex", flexWrap: "wrap", gap: "4px 16px" }}>
          <span>{rate !== null ? t("provider.progress.rate", { rate: formatBytes(rate) }) : t("provider.progress.measuring")}</span>
          {eta !== null ? <span>{t("provider.progress.eta", { eta: duration(eta) })}</span> : null}
          {p.current.length ? <span>{t("provider.progress.current", { count: p.current.length })}</span> : null}
        </div>
      ) : null}
      {p.files_skipped > 0 ? <span className="kv-muted">{t("provider.progress.skipped", { count: p.files_skipped })}</span> : null}
      {p.folder ? (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <span className="pv-path" style={{ flex: "1 1 300px" }}>
            {p.folder}
          </span>
          <Button variant="ghost" icon={<FolderIcon />} onClick={() => reveal(p.folder)}>
            {t("provider.progress.reveal")}
          </Button>
        </div>
      ) : null}
      {p.extra_files.length > 0 ? (
        <Notice tone="warn">
          {t("provider.progress.extraFiles", { count: p.extra_files.length })} <Mono>{p.extra_files.slice(0, 5).join(", ")}</Mono>
        </Notice>
      ) : null}
      {p.error ? (
        <Notice tone="error" role="alert">
          {p.error}
        </Notice>
      ) : null}
      {p.failures.length > 0 ? (
        <Notice tone="error" role="alert">
          <div className="kv-stack" style={{ gap: 6 }}>
            <strong>{t("provider.progress.failures", { count: p.failures.length })}</strong>
            {p.failures.slice(0, 20).map((f) => (
              <div key={f.id} style={{ overflowWrap: "anywhere" }}>
                <Mono>{f.id}</Mono> — {f.reason}
              </div>
            ))}
            {p.failures.length > 20 ? <span>… +{p.failures.length - 20}</span> : null}
          </div>
        </Notice>
      ) : null}
      {running && onCancel ? (
        <Button variant="secondary" onClick={onCancel} style={{ alignSelf: "flex-start" }}>
          {t("provider.progress.cancel")}
        </Button>
      ) : null}
    </div>
  );
}
