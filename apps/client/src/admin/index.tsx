import "../provider/section.css";
import { Navigate, NavLink, Route, Routes } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Notice, Page, VaultIcon } from "@zerobunker/ui";
import { useSession } from "../state/session";
import { adminApi } from "./api";
import { CardIcon, DashboardIcon, GearIcon, ListIcon, StoreIcon, UsersIcon } from "../provider/components/icons";
import { ProviderDetailScreen, ProvidersScreen } from "./screens/Providers";
import { UserDetailScreen, UsersScreen } from "./screens/Users";
import { VaultDetailScreen, VaultsScreen } from "./screens/Vaults";
import { AuditScreen, DashboardScreen, PaymentsScreen, PlatformScreen } from "./screens/Misc";

/** Platform admin, mounted at "/admin/*" for `role = admin` accounts. */
export function AdminSection() {
  const { t } = useTranslation();
  const { user } = useSession();
  if (user?.role !== "admin") {
    return (
      <Page>
        <Notice tone="error">{t("padmin.notAdmin")}</Notice>
      </Page>
    );
  }
  return (
    <Routes>
      <Route index element={<DashboardScreen />} />
      <Route path="providers" element={<ProvidersScreen />} />
      <Route path="providers/:id" element={<ProviderDetailScreen />} />
      <Route path="users" element={<UsersScreen />} />
      <Route path="users/:id" element={<UserDetailScreen />} />
      <Route path="vaults" element={<VaultsScreen />} />
      <Route path="vaults/:id" element={<VaultDetailScreen />} />
      <Route path="payments" element={<PaymentsScreen />} />
      <Route path="platform" element={<PlatformScreen />} />
      <Route path="audit" element={<AuditScreen />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}

/** Nav links of the platform-admin section (rendered inside the app's <Nav>). */
export function AdminNavItems() {
  const { t } = useTranslation();
  const { user } = useSession();
  const stats = useQuery({ queryKey: ["padmin", "stats"], queryFn: adminApi.stats, refetchInterval: 60_000, enabled: user?.role === "admin", retry: false });
  const pending = stats.data?.providers_by_status?.pending ?? 0;
  return (
    <>
      <NavLink to="/admin" end className="kv-nav__item">
        <DashboardIcon />
        {t("padmin.nav.dashboard")}
      </NavLink>
      <NavLink to="/admin/providers" className="kv-nav__item">
        <StoreIcon />
        {t("padmin.nav.providers")}
        {pending ? <span className="pv-nav-count">{pending}</span> : null}
      </NavLink>
      <NavLink to="/admin/users" className="kv-nav__item">
        <UsersIcon />
        {t("padmin.nav.users")}
      </NavLink>
      <NavLink to="/admin/vaults" className="kv-nav__item">
        <VaultIcon />
        {t("padmin.nav.vaults")}
      </NavLink>
      <NavLink to="/admin/payments" className="kv-nav__item">
        <CardIcon />
        {t("padmin.nav.payments")}
      </NavLink>
      <NavLink to="/admin/platform" className="kv-nav__item">
        <GearIcon />
        {t("padmin.nav.platform")}
      </NavLink>
      <NavLink to="/admin/audit" className="kv-nav__item">
        <ListIcon />
        {t("padmin.nav.audit")}
      </NavLink>
    </>
  );
}
