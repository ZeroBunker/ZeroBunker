import type { FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Page } from "@zerobunker/ui";

/** Centered 400 px column used by Login / Register / Verify / Forgot (design: Login.dc.html). */
export function AuthLayout({
  title,
  subtitle,
  onSubmit,
  children,
  footer,
}: {
  title: ReactNode;
  subtitle: ReactNode;
  onSubmit: (e: FormEvent) => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Page centered>
      <div style={{ width: "100%", maxWidth: 400, display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="kv-eyebrow">{t("common.eyebrow")}</div>
          <h1 className="kv-h1">{title}</h1>
          <p className="kv-p kv-muted">{subtitle}</p>
        </div>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(e);
          }}
          className="kv-card"
          style={{ display: "flex", flexDirection: "column", gap: 18, padding: 28 }}
        >
          {children}
        </form>
        {footer ? (
          <div className="kv-muted" style={{ textAlign: "center" }}>
            {footer}
          </div>
        ) : null}
      </div>
    </Page>
  );
}
