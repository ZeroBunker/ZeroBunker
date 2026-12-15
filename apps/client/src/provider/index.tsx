import "./section.css";
import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Notice, Page, Spinner } from "@zerobunker/ui";
import type { ProviderPayment } from "../api/providerTypes";
import { providerApi } from "./api";
import { page } from "./common/request";
import { isOverdue } from "./common/format";
import { ErrorNotice } from "./common/ui";
import { ArchiveIcon, CardIcon, DashboardIcon, GearIcon, ShieldIcon, TapeIcon, UploadIcon } from "./components/icons";
import { useMyProvider } from "./useMyProvider";
import { OverviewScreen } from "./screens/Overview";
import { SettingsScreen } from "./screens/Settings";
import { PricingScreen } from "./screens/Pricing";
import { VerificationScreen } from "./screens/Verification";
import { ArchiveJobsScreen, RestoreJobsScreen, restoreQueue } from "./screens/Jobs";
import { ArchiveJobDetailScreen } from "./screens/ArchiveJobDetail";
import { RestoreJobDetailScreen } from "./screens/RestoreJobDetail";
import { TapeDetailScreen, TapesScreen } from "./screens/Tapes";

export { useMyProvider } from "./useMyProvider";

/** Provider mode, mounted at "/provider/*" for accounts that own a provider record. */
export function ProviderSection() {
  const { t } = useTranslation();
  const q = useMyProvider();
  if (q.isLoading) {
    return (
      <Page centered>
        <Spinner />
      </Page>
    );
  }
  if (q.error) {
    return (
      <Page>
        <ErrorNotice error={q.error} />
      </Page>
    );
  }
  if (!q.data) {
    return (
      <Page>
        <Notice tone="info">{t("provider.notProvider")}</Notice>
      </Page>
    );
  }
  return (
    <Routes>
      <Route index element={<OverviewScreen />} />
      <Route path="settings" element={<SettingsScreen />} />
      <Route path="pricing" element={<PricingScreen />} />
      <Route path="verification" element={<VerificationScreen />} />
      <Route path="archive-jobs" element={<ArchiveJobsScreen />} />
      <Route path="archive-jobs/:id" element={<ArchiveJobDetailScreen />} />
      <Route path="restore-jobs" element={<RestoreJobsScreen />} />
      <Route path="restore-jobs/:id" element={<RestoreJobDetailScreen />} />
      <Route path="tapes" element={<TapesScreen />} />
      <Route path="tapes/:id" element={<TapeDetailScreen />} />
      <Route path="*" element={<Navigate to="/provider" replace />} />
    </Routes>
  );
}

function Count({ n, danger }: { n: number | undefined; danger?: boolean }) {
  if (!n) return null;
  return <span className={danger ? "pv-nav-count pv-nav-count--danger" : "pv-nav-count"}>{n}</span>;
}

/** Nav links of provider mode (rendered inside the app's <Nav>). */
export function ProviderNavItems() {
  const { t } = useTranslation();
  const prov = useMyProvider();
  const enabled = !!prov.data;
  const archive = useQuery({
    queryKey: ["provider", "queue", "archive"],
    queryFn: () => providerApi.archiveJobs("queued"),
    refetchInterval: 60_000,
    enabled,
    retry: false,
  });
  const restore = useQuery({ queryKey: ["provider", "queue", "restore"], queryFn: restoreQueue, refetchInterval: 60_000, enabled, retry: false });
  const review = useQuery({
    queryKey: ["provider", "queue", "review"],
    queryFn: () => page<ProviderPayment>("v1", providerApi.paymentsPath("needs_review"), null, 50),
    refetchInterval: 60_000,
    enabled,
    retry: false,
  });
  const p = prov.data;
  const overdueRestores = (restore.data ?? []).some((r) => isOverdue(r));
  const verifyDue = !!p && (p.verification?.overdue || p.status === "delisted");
  const setupNeeded = !!p && p.status !== "approved" && p.status !== "pending";
  return (
    <>
      <NavLink to="/provider" end className="kv-nav__item">
        <DashboardIcon />
        {t("provider.nav.overview")}
      </NavLink>
      <NavLink to="/provider/archive-jobs" className="kv-nav__item">
        <ArchiveIcon />
        {t("provider.nav.archiveJobs")}
        <Count n={archive.data?.length} />
      </NavLink>
      <NavLink to="/provider/restore-jobs" className="kv-nav__item">
        <UploadIcon />
        {t("provider.nav.restoreJobs")}
        <Count n={restore.data?.length} danger={overdueRestores} />
      </NavLink>
      <NavLink to="/provider/tapes" className="kv-nav__item">
        <TapeIcon />
        {t("provider.nav.tapes")}
      </NavLink>
      <NavLink to="/provider/verification" className="kv-nav__item">
        <ShieldIcon />
        {t("provider.nav.verification")}
        {verifyDue ? <Count n={1} danger /> : null}
      </NavLink>
      <NavLink to="/provider/pricing" className="kv-nav__item">
        <CardIcon />
        {t("provider.nav.pricing")}
        <Count n={review.data?.items.length} />
      </NavLink>
      <NavLink to="/provider/settings" className="kv-nav__item">
        <GearIcon />
        {t("provider.nav.settings")}
        {setupNeeded ? <Count n={1} /> : null}
      </NavLink>
    </>
  );
}
