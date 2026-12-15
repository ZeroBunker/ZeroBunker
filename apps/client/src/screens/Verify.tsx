import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, TextField } from "@zerobunker/ui";
import { api } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { errorText, isCode } from "../lib/errors";
import { useSession } from "../state/session";

/** 6-digit e-mail verification step (after register, or later from the app). */
export function VerifyScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const loc = useLocation();
  const { user, refreshUser } = useSession();
  // A new provider account continues to its onboarding.
  const next = (loc.state as { next?: string } | null)?.next ?? (user?.provider ? "/provider/settings" : "/");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.verifyEmail(code);
      await refreshUser();
      nav(next, { replace: true });
    } catch (e) {
      setErr(isCode(e, "invalid_code", "invalid_token") ? t("verify.invalid") : errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setErr(null);
    setInfo(null);
    try {
      await api.resendVerification();
      setInfo(t("verify.resent"));
    } catch (e) {
      setErr(errorText(e, t));
    }
  };

  return (
    <AuthLayout
      title={t("verify.title")}
      subtitle={t("verify.subtitle", { email: user?.email ?? "" })}
      onSubmit={submit}
      footer={
        <button type="button" className="kv-link-btn" onClick={() => nav(next, { replace: true })}>
          {t("verify.later")}
        </button>
      }
    >
      <TextField
        id="verify-code"
        label={t("verify.code")}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        className="kv-otp"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        error={err ?? undefined}
        hint={info ?? undefined}
        autoFocus
      />
      <Button variant="primary" size="lg" block type="submit" busy={busy} disabled={code.length !== 6}>
        {t("verify.submit")}
      </Button>
      <Button variant="secondary" block onClick={resend}>
        {t("verify.resend")}
      </Button>
    </AuthLayout>
  );
}
