import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button, Checkbox, storedLanguage, TextField } from "@zerobunker/ui";
import { COUNTRY_CODES, countryName } from "../provider/common/format";
import { MY_PROVIDER_KEY } from "../provider/useMyProvider";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { errorText, isCode, isStatus } from "../lib/errors";
import { useSession } from "../state/session";

// Legal texts of the storage provider that operates the service (currently Krakiun). The owner
// still has to decide where they live for ZeroBunker; until then the links stay unchanged.
const TERMS_URL = "https://krakiun.com/vault/terms";
const PRIVACY_URL = "https://krakiun.com/vault/privacy";

export function RegisterScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { setUser } = useSession();
  const qc = useQueryClient();
  const [role, setRole] = useState<"client" | "provider">("client");
  const [publicName, setPublicName] = useState("");
  const [country, setCountry] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [passErr, setPassErr] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setPassErr(null);
    if (password.length < 10) {
      setPassErr(t("register.tooShort"));
      return;
    }
    if (role === "provider" && (!publicName.trim() || !country)) {
      setErr(t("register.providerFields"));
      return;
    }
    if (!agree) {
      setErr(t("register.mustAccept"));
      return;
    }
    setBusy(true);
    try {
      const u = await api.register(
        email.trim(),
        password,
        name.trim(),
        storedLanguage(),
        true,
        role === "provider" ? { public_name: publicName.trim(), country } : undefined,
      );
      setPassword("");
      await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
      setUser(u);
      nav("/verify", { replace: true });
    } catch (e) {
      setErr(isCode(e, "email_taken") || isStatus(e, 409) ? t("register.taken") : errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const ext = (url: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    void openUrl(url);
  };

  return (
    <AuthLayout
      title={t("register.title")}
      subtitle={t("register.subtitle")}
      onSubmit={submit}
      footer={
        <>
          {t("register.haveAccount")}{" "}
          <Link to="/login" style={{ fontWeight: 500 }}>
            {t("register.login")}
          </Link>
        </>
      }
    >
      <div className="kv-stack" style={{ gap: 8 }}>
        <div style={{ fontWeight: 600 }} id="reg-role">
          {t("register.roleQ")}
        </div>
        <div role="group" aria-labelledby="reg-role" style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
          {(["client", "provider"] as const).map((r) => (
            <button key={r} type="button" className="kv-option kv-option--compact" aria-pressed={role === r} onClick={() => setRole(r)}>
              <span style={{ display: "flex", flexDirection: "column", gap: 2, textAlign: "left" }}>
                <span className="kv-option__title">{t(`register.role_${r}`)}</span>
                <span className="kv-muted" style={{ fontSize: 13 }}>
                  {t(`register.role_${r}Note`)}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <TextField id="reg-name" label={t("register.name")} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <TextField id="reg-email" label={t("register.email")} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <TextField
        id="reg-pass"
        label={t("register.password")}
        type="password"
        autoComplete="new-password"
        hint={t("register.passwordHint")}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={passErr ?? undefined}
      />
      {role === "provider" ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <TextField
            id="reg-brand"
            label={t("register.publicName")}
            placeholder={t("register.publicNamePh")}
            value={publicName}
            onChange={(e) => setPublicName(e.target.value)}
            maxLength={80}
          />
          <div className="kv-field">
            <label htmlFor="reg-country" className="kv-field__label">
              {t("register.country")}
            </label>
            <select id="reg-country" className="kv-select" value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">{t("register.countryPh")}</option>
              {COUNTRY_CODES.map((c) => ({ c, n: countryName(c) }))
                .sort((a, b) => a.n.localeCompare(b.n))
                .map(({ c, n }) => (
                  <option key={c} value={c}>
                    {n}
                  </option>
                ))}
            </select>
          </div>
        </div>
      ) : null}
      <Checkbox checked={agree} onChange={setAgree} top>
        <Trans
          i18nKey="register.terms"
          components={{
            terms: <a href={TERMS_URL} onClick={ext(TERMS_URL)} />,
            privacy: <a href={PRIVACY_URL} onClick={ext(PRIVACY_URL)} />,
          }}
        />
      </Checkbox>
      {err ? <div className="kv-field__error" role="alert">{err}</div> : null}
      <Button variant="primary" size="lg" block type="submit" busy={busy} disabled={!name || !email || !password}>
        {role === "provider" ? t("register.submitProvider") : t("register.submitClient")}
      </Button>
    </AuthLayout>
  );
}
