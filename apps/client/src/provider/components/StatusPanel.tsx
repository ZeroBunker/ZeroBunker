import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, buttonClass, Card, SectionLabel } from "@zerobunker/ui";
import type { Provider } from "../../api/providerTypes";
import { providerApi } from "../api";
import { MY_PROVIDER_KEY } from "../useMyProvider";
import { formatDate, formatDateTime } from "../common/format";
import { ConfirmDialog, Status } from "../common/ui";
import { readiness } from "./logic";

const HEADLINE_TONE: Record<string, string> = {
  draft: "pv-headline--info",
  pending: "pv-headline--warn",
  approved: "pv-headline--success",
  rejected: "pv-headline--danger",
  suspended: "pv-headline--danger",
  delisted: "pv-headline--warn",
};

/** The provider's listing status, prominent: what it means, the platform's note, and the next step. */
export function StatusPanel({ provider: p, compact }: { provider: Provider; compact?: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const r = readiness(p);
  const canSubmit = p.status === "draft" || p.status === "rejected";
  const items: [boolean, string, string][] = [
    [r.profile, t("provider.panel.reqProfile"), "/provider/settings#profile"],
    [r.pricing, t("provider.panel.reqPricing"), "/provider/pricing"],
    [r.storage, t("provider.panel.reqStorage"), "/provider/settings#storage"],
    [r.payment, t("provider.panel.reqPayment"), "/provider/settings#payments"],
  ];
  if (compact && p.status === "approved") return null;
  return (
    <Card as="section" gap={14} tone={p.status === "approved" ? undefined : "warn"}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
        <SectionLabel>{t("provider.panel.label")}</SectionLabel>
        <Status ns="provider" value={p.status} />
      </div>
      <div className={`pv-headline ${HEADLINE_TONE[p.status] ?? ""}`}>{t(`provider.panel.title.${p.status}`)}</div>
      <p className="kv-p" style={{ margin: 0 }}>
        {t(`provider.panel.note.${p.status}`, {
          submitted: formatDateTime(p.submitted_at),
          approved: formatDate(p.approved_at),
          due: formatDate(p.verification?.next_due_at),
        })}
      </p>
      {p.review_note && (p.status === "rejected" || p.status === "suspended") ? (
        <div className="kv-stack" style={{ gap: 4 }}>
          <span className="kv-label-caps">{t("provider.panel.reviewNote")}</span>
          <span style={{ whiteSpace: "pre-wrap" }}>{p.review_note}</span>
        </div>
      ) : null}
      {canSubmit ? (
        <>
          <ul className="pv-checklist" aria-label={t("provider.panel.checklist")}>
            {items.map(([ok, label, to]) => (
              <li key={label}>
                <span className={ok ? "pv-checklist__mark pv-ok" : "pv-checklist__mark pv-missing"} aria-hidden="true">
                  {ok ? "✓" : "○"}
                </span>
                <span className={ok ? undefined : "kv-muted"}>
                  {label}
                  <span className="kv-sr-only">{ok ? t("provider.panel.done") : t("provider.panel.missing")}</span>
                </span>
                {!ok ? (
                  <Link to={to} style={{ marginInlineStart: "auto" }}>
                    {t("provider.panel.complete")}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
          <Button variant="primary" size="lg" disabled={!r.all} onClick={() => setOpen(true)} style={{ alignSelf: "flex-start" }}>
            {p.status === "rejected" ? t("provider.panel.resubmit") : t("provider.panel.submit")}
          </Button>
          {!r.all ? <span className="kv-muted">{t("provider.panel.submitBlocked")}</span> : null}
        </>
      ) : null}
      {p.status === "delisted" ? (
        <Link to="/provider/verification" className={buttonClass({ variant: "primary" })} style={{ alignSelf: "flex-start" }}>
          {t("provider.panel.verifyNow")}
        </Link>
      ) : null}
      <ConfirmDialog
        open={open}
        title={t("provider.panel.submitTitle")}
        confirm={t("provider.panel.submitConfirm")}
        onClose={() => setOpen(false)}
        onConfirm={async () => {
          const np = await providerApi.submit();
          qc.setQueryData(MY_PROVIDER_KEY, np);
          await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
        }}
      >
        <p className="kv-p">{t("provider.panel.submitNote")}</p>
      </ConfirmDialog>
    </Card>
  );
}
