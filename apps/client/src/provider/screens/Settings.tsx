import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Page } from "@zerobunker/ui";
import { useProvider } from "../useProvider";
import { PageHeader } from "../common/ui";
import { ProfileCard } from "../components/ProfileCards";
import { PaymentAccountsCard, StorageCard } from "../components/SecretCards";
import { StatusPanel } from "../components/StatusPanel";

/** Onboarding and settings: status + submit, public profile, staging storage, payment accounts. */
export function SettingsScreen() {
  const { t } = useTranslation();
  const p = useProvider();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash]);
  return (
    <Page>
      <PageHeader title={t("provider.settings.title")} sub={t("provider.settings.sub")} />
      <StatusPanel provider={p} />
      <div className="kv-columns" style={{ gap: "24px 32px" }}>
        <div className="kv-col-main" style={{ gap: 20 }}>
          <ProfileCard provider={p} />
          <StorageCard provider={p} />
        </div>
        <div className="kv-col-side" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <PaymentAccountsCard provider={p} />
        </div>
      </div>
    </Page>
  );
}
