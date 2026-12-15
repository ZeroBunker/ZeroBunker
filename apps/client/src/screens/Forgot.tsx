import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Notice, TextField } from "@zerobunker/ui";
import { api } from "../api/client";
import { AuthLayout } from "../components/AuthLayout";
import { errorText } from "../lib/errors";

/** Forgot password → 6-digit code + new password → done. */
export function ForgotScreen() {
  const { t } = useTranslation();
  const [step, setStep] = useState<"email" | "reset" | "done">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (step === "email") {
        await api.forgotPassword(email.trim());
        setStep("reset");
      } else if (step === "reset") {
        if (password.length < 10) {
          setErr(t("register.tooShort"));
          return;
        }
        await api.resetPassword(email.trim(), code, password);
        setPassword("");
        setStep("done");
      }
    } catch (e) {
      setErr(errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title={t("forgot.title")}
      subtitle={step === "email" ? t("forgot.subtitle") : step === "reset" ? t("forgot.sent") : t("forgot.done")}
      onSubmit={submit}
      footer={<Link to="/login" style={{ fontWeight: 500 }}>{t("forgot.backToLogin")}</Link>}
    >
      {step === "email" ? (
        <>
          <TextField id="fp-email" label={t("login.email")} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={err ?? undefined} autoFocus />
          <Button variant="primary" size="lg" block type="submit" busy={busy} disabled={!email}>
            {t("forgot.send")}
          </Button>
        </>
      ) : step === "reset" ? (
        <>
          <TextField
            id="fp-code"
            label={t("forgot.code")}
            inputMode="numeric"
            autoComplete="one-time-code"
            className="kv-otp"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            autoFocus
          />
          <TextField
            id="fp-pass"
            label={t("forgot.newPassword")}
            type="password"
            autoComplete="new-password"
            hint={t("register.passwordHint")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={err ?? undefined}
          />
          <Button variant="primary" size="lg" block type="submit" busy={busy} disabled={code.length !== 6 || !password}>
            {t("forgot.submit")}
          </Button>
        </>
      ) : (
        <>
          <Notice tone="info">{t("forgot.done")}</Notice>
          <Link to="/login" className="kv-btn kv-btn--primary kv-btn--lg kv-btn--block">
            {t("login.submit")}
          </Link>
        </>
      )}
    </AuthLayout>
  );
}
