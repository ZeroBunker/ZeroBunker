import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { buttonClass, Card, Page, SectionLabel } from "@zerobunker/ui";
import type { Provider } from "../../api/providerTypes";
import { providerApi } from "../api";
import { useProvider } from "../useProvider";
import { countryName, formatBytes, formatDate, formatRateEur, formatRateShort, languageName } from "../common/format";
import { ListingRow, PageHeader, StatTile } from "../common/ui";
import { HistoryCard } from "../components/History";
import { PaymentAccountsCard } from "../components/SecretCards";
import { StatusPanel } from "../components/StatusPanel";

/** "Casete găzduite": the provider's home (design V2-Operator). */
export function OverviewScreen() {
  const { t } = useTranslation();
  const p = useProvider();
  const stats = useQuery({ queryKey: ["provider", "stats"], queryFn: providerApi.stats, retry: false });
  const archiveQueued = useQuery({ queryKey: ["provider", "queue", "archive"], queryFn: () => providerApi.archiveJobs("queued"), retry: false });
  const restoreQueued = useQuery({ queryKey: ["provider", "queue", "restore-q"], queryFn: () => providerApi.restoreJobs("queued"), retry: false });
  const restoreActive = useQuery({ queryKey: ["provider", "queue", "restore-ip"], queryFn: () => providerApi.restoreJobs("in_progress"), retry: false });

  return (
    <Page>
      <PageHeader title={t("provider.overview.title")} sub={t("provider.overview.sub")} />
      <StatusPanel provider={p} compact />
      <div className="pv-stats">
        <StatTile label={t("provider.overview.hosted")} value={formatBytes(stats.data?.hosted_bytes ?? 0)} />
        <StatTile to="/provider/archive-jobs" label={t("provider.overview.toArchive")} value={archiveQueued.data?.length ?? "—"} />
        <StatTile
          to="/provider/restore-jobs"
          label={t("provider.overview.toRestore")}
          value={(restoreQueued.data?.length ?? 0) + (restoreActive.data?.length ?? 0)}
        />
      </div>
      <div className="kv-columns" style={{ gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          <VerificationCard provider={p} />
          <ListingCard provider={p} />
          <HistoryCard history={p.history} />
        </div>
        <div className="kv-col-side" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <PaymentAccountsCard provider={p} title={t("provider.overview.income")} />
        </div>
      </div>
    </Page>
  );
}

export function VerificationCard({ provider: p, hideAction }: { provider: Provider; hideAction?: boolean }) {
  const { t } = useTranslation();
  const v = p.verification;
  const overdue = v?.overdue || p.status === "delisted";
  const neverYet = !v?.last_verified_at;
  return (
    <Card as="section" gap={12}>
      <SectionLabel>{t("provider.verification.title")}</SectionLabel>
      <div className={`pv-headline ${overdue ? "pv-headline--danger" : neverYet ? "pv-headline--info" : "pv-headline--success"}`}>
        {overdue ? t("provider.verification.overdue") : neverYet ? t("provider.verification.notYet") : t("provider.verification.allOk")}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "12px 20px" }}>
        <span className="kv-muted" style={{ flex: "1 1 280px" }}>
          {neverYet
            ? t("provider.verification.firstDue", { next: formatDate(v?.next_due_at) })
            : t("provider.verification.lastNext", { last: formatDate(v?.last_verified_at), next: formatDate(v?.next_due_at) })}
        </span>
        {!hideAction ? (
          <Link to="/provider/verification" className={buttonClass({ variant: overdue ? "primary" : "secondary" })}>
            {t("provider.verification.verifyNow")}
          </Link>
        ) : null}
      </div>
    </Card>
  );
}

/** "Cum apari în listă". */
export function ListingCard({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const pr = p.pricing;
  const edit = (to: string) => (
    <Link to={to} className={buttonClass({ variant: "secondary" })}>
      {t("provider.common.edit")}
    </Link>
  );
  const restore = pr
    ? (["h24", "d7", "d30"] as const)
        .map((s) => pr.restore_rates_cents_per_tb[s])
        .filter((x): x is number => x !== undefined)
        .map((c) => formatRateShort(c))
        .join(" / ")
    : "";
  return (
    <Card as="section" padding="8px 24px 12px" className="pv-listing">
      <SectionLabel>{t("provider.listing.title")}</SectionLabel>
      <ListingRow label={t("provider.listing.publicName")} value={p.public_name || "—"} action={edit("/provider/settings#profile")} />
      <ListingRow label={t("provider.listing.country")} value={countryName(p.country)} action={edit("/provider/settings#profile")} />
      <ListingRow
        label={t("provider.listing.languages")}
        value={p.languages?.length ? p.languages.map(languageName).join(", ") : "—"}
        action={edit("/provider/settings#profile")}
      />
      <ListingRow label={t("provider.listing.email")} value={p.contact_email || "—"} action={edit("/provider/settings#profile")} />
      <ListingRow label={t("provider.listing.phone")} value={p.contact_phone || "—"} action={edit("/provider/settings#profile")} />
      <ListingRow
        label={t("provider.listing.staging")}
        value={pr?.staging_rate_cents_per_tb_day != null ? t("provider.listing.perTbDay", { v: formatRateEur(pr.staging_rate_cents_per_tb_day) }) : "—"}
        action={edit("/provider/pricing")}
      />
      <ListingRow
        label={t("provider.listing.archive")}
        value={pr?.archive_rate_cents_per_tb != null ? t("provider.listing.perTb", { v: formatRateShort(pr.archive_rate_cents_per_tb) }) : "—"}
        action={edit("/provider/pricing")}
      />
      <ListingRow label={t("provider.listing.restore")} value={restore ? t("provider.listing.perTb", { v: restore }) : "—"} action={edit("/provider/pricing")} />
      {p.description ? <ListingRow label={t("provider.listing.description")} value={<span style={{ fontWeight: 400 }}>{p.description}</span>} /> : null}
      <div className="kv-muted" style={{ paddingTop: 12 }}>
        {t("provider.listing.contactRule")}
      </div>
    </Card>
  );
}
