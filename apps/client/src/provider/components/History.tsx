import { useTranslation } from "react-i18next";
import { Card, SectionLabel } from "@zerobunker/ui";
import type { ProviderHistory } from "../../api/types";
import { formatBytes, formatDate, formatMonth } from "../common/format";

/** Public history (design V2-Operator "Istoricul tău public"); computed by the server. */
export function HistoryCard({ history, title, note }: { history: ProviderHistory; title?: string; note?: string | false }) {
  const { t } = useTranslation();
  const n = history.incidents.length;
  return (
    <Card as="section" gap={12}>
      <SectionLabel>{title ?? t("provider.history.title")}</SectionLabel>
      <dl className="pv-history">
        <div>
          <dt>{t("provider.history.firstVault")}</dt>
          <dd>{history.first_vault_at ? formatMonth(history.first_vault_at) : t("provider.history.noneYet")}</dd>
        </div>
        <div>
          <dt>{t("provider.history.sealedTotal")}</dt>
          <dd>{formatBytes(history.sealed_bytes_total)}</dd>
        </div>
        <div>
          <dt>{t("provider.history.verifications")}</dt>
          <dd>{t("provider.history.verificationsValue", { done: history.verifications_done, expected: history.verifications_expected })}</dd>
        </div>
        <div>
          <dt>{t("provider.history.lost")}</dt>
          <dd className={n > 0 ? "kv-danger" : undefined}>{n === 0 ? t("provider.history.noIncidents") : t("provider.history.incidents", { count: n })}</dd>
        </div>
      </dl>
      {n > 0 ? (
        <ul className="kv-stack" style={{ gap: 10, margin: 0, paddingInlineStart: 18 }}>
          {history.incidents.map((i) => (
            <li key={i.id}>
              <div className="kv-stack" style={{ gap: 4 }}>
                <span>
                  <strong style={{ fontWeight: 600 }}>{formatDate(i.occurred_at)}</strong> · {i.summary} ·{" "}
                  {t("provider.history.copiesAffected", { count: i.vault_copies_affected })}
                </span>
                {/^https:\/\//.test(i.report_url_or_text) ? (
                  <span className="kv-muted pv-mono-sm" style={{ overflowWrap: "anywhere" }}>
                    {t("provider.history.publicReport")}: {i.report_url_or_text}
                  </span>
                ) : (
                  <span className="kv-muted" style={{ whiteSpace: "pre-wrap" }}>
                    {i.report_url_or_text}
                  </span>
                )}
                {i.admin_note ? (
                  <span className="kv-muted">
                    {t("provider.history.adminNote")}: {i.admin_note}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {note === false ? null : <div className="kv-muted">{note ?? t("provider.history.note")}</div>}
    </Card>
  );
}
