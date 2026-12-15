import { Navigate, NavLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AppShell, Button, DownloadIcon, Nav, NavAccount, Notice, Page, PlusIcon, Segmented, Spinner, VaultIcon } from "@zerobunker/ui";
import { useSession } from "./state/session";
import { LoginScreen } from "./screens/Login";
import { RegisterScreen } from "./screens/Register";
import { VerifyScreen } from "./screens/Verify";
import { ForgotScreen } from "./screens/Forgot";
import { VaultsScreen } from "./screens/Vaults";
import { NewVaultScreen } from "./screens/NewVault";
import { CheckoutScreen } from "./screens/Checkout";
import { StagingScreen } from "./screens/Staging";
import { SealedScreen } from "./screens/Sealed";
import { VaultDetailScreen } from "./screens/VaultDetail";
import { RestoreScreen } from "./screens/Restore";
import { RestoreStatusScreen } from "./screens/RestoreStatus";
import { AccountScreen } from "./screens/Account";
import { ProviderNavItems, ProviderSection, useMyProvider } from "./provider";

type Mode = "client" | "provider";

function modeOf(path: string): Mode {
  return path.startsWith("/provider") ? "provider" : "client";
}

/** Customer navigation. "Verifică copiile" (design) is not in this version. */
function ClientNavItems() {
  const { t } = useTranslation();
  const loc = useLocation();
  const isVaults = loc.pathname === "/" || loc.pathname.startsWith("/vaults");
  return (
    <>
      <NavLink to="/" className="kv-nav__item" aria-current={isVaults ? "page" : undefined}>
        <VaultIcon />
        {t("nav.vaults")}
      </NavLink>
      <NavLink to="/new" className="kv-nav__item">
        <PlusIcon />
        {t("nav.newVault")}
      </NavLink>
      <NavLink to="/restore" className="kv-nav__item" aria-current={loc.pathname.startsWith("/restore") ? "page" : undefined}>
        <DownloadIcon />
        {t("nav.restore")}
      </NavLink>
    </>
  );
}

/** Platform admins use the separate ZeroBunker Admin app; here they only get a pointer to it. */
function AdminAccountNotice() {
  const { t } = useTranslation();
  const { signOut } = useSession();
  return (
    <AppShell>
      <Page centered>
        <div style={{ width: "100%", maxWidth: 480, display: "flex", flexDirection: "column", gap: 20 }}>
          <Notice tone="info" role="status">
            {t("adminAccount.notice")}
          </Notice>
          <Button variant="secondary" onClick={() => void signOut()} style={{ alignSelf: "flex-start" }}>
            {t("adminAccount.signOut")}
          </Button>
        </div>
      </Page>
    </AppShell>
  );
}

function SignedInLayout() {
  const { t } = useTranslation();
  const { user, status } = useSession();
  const loc = useLocation();
  const provider = useMyProvider(status === "in" && !!user?.provider && user.role !== "admin");
  if (status === "out") return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!user) return null;
  if (user.role === "admin") return <AdminAccountNotice />;
  const isProvider = !!user.provider || !!provider.data;
  const mode = modeOf(loc.pathname);
  const modes: { mode: Mode; to: string; label: string }[] = [
    { mode: "client", to: "/", label: t("nav.modeClient") },
    ...(isProvider ? [{ mode: "provider" as const, to: "/provider", label: t("nav.modeProvider") }] : []),
  ];
  return (
    <AppShell
      nav={
        <Nav
          footer={
            <NavLink to="/account" className="kv-nav__account" aria-label={t("nav.accountLabel", { name: user.name })}>
              <NavAccount name={user.name} email={user.email} />
            </NavLink>
          }
        >
          {modes.length > 1 ? (
            <Segmented label={t("nav.modeLabel")}>
              {modes.map((m) => (
                <NavLink key={m.mode} to={m.to} aria-current={m.mode === mode ? "page" : undefined}>
                  {m.label}
                </NavLink>
              ))}
            </Segmented>
          ) : null}
          {mode === "provider" ? <ProviderNavItems /> : <ClientNavItems />}
        </Nav>
      }
    >
      <Outlet />
    </AppShell>
  );
}

function SignedOutLayout() {
  const { status, user } = useSession();
  // A fresh (unverified) account goes to the e-mail code step first.
  if (status === "in") return <Navigate to={user && !user.email_verified ? "/verify" : "/"} replace />;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}

export function App() {
  const { status } = useSession();
  if (status === "loading") {
    return (
      <AppShell>
        <Page centered>
          <Spinner />
        </Page>
      </AppShell>
    );
  }
  return (
    <Routes>
      <Route element={<SignedOutLayout />}>
        <Route path="/login" element={<LoginScreen />} />
        <Route path="/register" element={<RegisterScreen />} />
        <Route path="/forgot" element={<ForgotScreen />} />
      </Route>
      <Route path="/verify" element={<VerifyRoute />} />
      <Route element={<SignedInLayout />}>
        <Route path="/" element={<VaultsScreen />} />
        <Route path="/new" element={<NewVaultScreen />} />
        <Route path="/vaults/:id" element={<VaultDetailScreen />} />
        <Route path="/vaults/:id/checkout" element={<CheckoutScreen />} />
        <Route path="/vaults/:id/staging" element={<StagingScreen />} />
        <Route path="/vaults/:id/sealed" element={<SealedScreen />} />
        <Route path="/restore" element={<RestoreScreen />} />
        <Route path="/restores/:id" element={<RestoreStatusScreen />} />
        <Route path="/account" element={<AccountScreen />} />
        <Route path="/provider/*" element={<ProviderSection />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function VerifyRoute() {
  const { status } = useSession();
  if (status === "out") return <Navigate to="/login" replace />;
  return (
    <AppShell>
      <VerifyScreen />
    </AppShell>
  );
}
