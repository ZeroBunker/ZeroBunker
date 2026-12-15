import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, TextField } from "@zerobunker/ui";
import { native } from "../api/client";
import type { Vault } from "../api/types";
import { errorText } from "../lib/errors";

/**
 * Unlocks a vault's identity in the Rust process: passphrase (unwraps `wrapped_identity`)
 * or age key file (picked with a native dialog, never read by the webview).
 */
export function UnlockDialog({ vault, open, onClose, onUnlocked }: {
  vault: Vault;
  open: boolean;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const { t } = useTranslation();
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      if (vault.key_mode === "passphrase") {
        await native.unlockWithPassphrase(vault, pass);
        setPass("");
        onUnlocked();
      } else if (await native.unlockWithKeyFile(vault)) {
        onUnlocked();
      }
    } catch (x) {
      setErr(x);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("unlock.title")}>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {vault.key_mode === "passphrase" ? (
          <>
            <p className="kv-p kv-muted">{t("unlock.passBody")}</p>
            <TextField
              label={t("unlock.passLabel")}
              type="password"
              autoComplete="off"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              error={err ? errorText(err, t) : undefined}
              gap={6}
            />
          </>
        ) : (
          <>
            <p className="kv-p kv-muted">{t("unlock.keyBody")}</p>
            {err ? <p className="kv-p kv-danger">{errorText(err, t)}</p> : null}
          </>
        )}
        <div className="kv-dialog__actions">
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" type="submit" busy={busy} disabled={vault.key_mode === "passphrase" && !pass}>
            {vault.key_mode === "passphrase" ? t("unlock.submit") : t("unlock.pickKey")}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
