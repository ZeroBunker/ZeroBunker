import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, Notice, TextField } from "@zerobunker/ui";
import { api } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { errorText, isCode, isStatus } from "../lib/errors";
import { useSession } from "../state/session";

export function LoginScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const loc = useLocation();
  const { setUser, notice } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const u = await api.login(email.trim(), password, remember);
      setPassword("");
      setUser(u);
      const from = (loc.state as { from?: string } | null)?.from;
      nav(u.email_verified ? from || "/" : "/verify", { replace: true });
    } catch (e) {
      setErr(isCode(e, "invalid_credentials") || isStatus(e, 401) ? t("login.invalid") : errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t("login.title")}
      subtitle={t("login.subtitle")}
      onSubmit={submit}
      footer={
        <>
          {t("login.noAccount")}{" "}
          <Link to="/register" style={{ fontWeight: 500 }}>
            {t("login.create")}
          </Link>
        </>
      }
    >
      {notice === "accountDeleted" ? (
        <Notice tone="info" role="status">
          {t("login.accountDeleted")}
        </Notice>
      ) : null}
      <TextField
        id="login-email"
        label={t("login.email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoFocus
      />
      <TextField
        id="login-pass"
        label={t("login.password")}
        labelAside={
          <Link to="/forgot" style={{ fontSize: 13 }}>
            {t("login.forgot")}
          </Link>
        }
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={err ?? undefined}
      />
      <Checkbox checked={remember} onChange={setRemember}>
        {t("login.remember")}
      </Checkbox>
      <Button variant="primary" size="lg" block type="submit" busy={busy} disabled={!email || !password}>
        {t("login.submit")}
      </Button>
    </AuthLayout>
  );
}
