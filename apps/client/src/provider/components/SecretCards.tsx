// Write-only secret settings: storage credentials, Stripe key, Bitcoin xpub/address.
// Values typed here are sent once through Rust (`secrets.*`) and cleared from state right after,
// whatever the outcome; the API only ever returns `configured` + a short hint.
import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, Checkbox, ChoiceChips, Notice, SectionLabel, StatusBadge, TextField } from "@zerobunker/ui";
import type { CheckResult, Provider } from "../../api/providerTypes";
import { providerApi, secrets } from "../api";
import { MY_PROVIDER_KEY } from "../useMyProvider";
import { formatDateTime } from "../common/format";
import { ConfirmDialog, ErrorNotice } from "../common/ui";
import { dots } from "./logic";

function useSaveProvider() {
  const qc = useQueryClient();
  return async (p: Provider | null | undefined) => {
    if (p && typeof p === "object" && "id" in p) qc.setQueryData(MY_PROVIDER_KEY, p);
    await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
  };
}

export function CheckLine({ check, okText }: { check: CheckResult | null | undefined; okText?: string }) {
  const { t } = useTranslation();
  if (!check) return <span className="kv-muted">{t("provider.secret.notChecked")}</span>;
  return check.ok ? (
    <StatusBadge tone="success" icon>
      {okText ?? t("provider.secret.checkOk", { at: formatDateTime(check.at) })}
    </StatusBadge>
  ) : (
    <span className="kv-danger">
      {t("provider.secret.checkFailed", { at: formatDateTime(check.at) })}
      {check.error ? `: ${check.error}` : ""}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Storage (S3-compatible)
// ---------------------------------------------------------------------------

export function StorageCard({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const save = useSaveProvider();
  const s = p.storage;
  const [editing, setEditing] = useState(!s.configured);
  const [endpoint, setEndpoint] = useState(s.endpoint ?? "");
  const [region, setRegion] = useState(s.region ?? "");
  const [bucket, setBucket] = useState(s.bucket ?? "");
  const [pathStyle, setPathStyle] = useState(s.force_path_style ?? false);
  const [accessKey, setAccessKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const httpsOk = /^https:\/\/[^\s/]+/i.test(endpoint.trim()) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(endpoint.trim());
  // Both keys empty on a configured storage = keep the stored keys (endpoint/region/bucket change only).
  const keepKeys = s.configured && !accessKey.trim() && !secretKey;
  const valid = httpsOk && region.trim() && bucket.trim() && (keepKeys || (accessKey.trim() && secretKey));
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    setErr(null);
    try {
      await save(await providerApi.checkStorage());
    } catch (e2) {
      setErr(e2);
      await save(null);
    } finally {
      setChecking(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setErr(null);
    try {
      const np = await secrets.setStorage({
        endpoint: endpoint.trim(),
        region: region.trim(),
        bucket: bucket.trim(),
        accessKey: accessKey.trim(),
        secretKey,
        forcePathStyle: pathStyle,
      });
      await save(np);
      if (np?.storage?.last_check?.ok) setEditing(false);
    } catch (e2) {
      setErr(e2);
    } finally {
      // Never keep the credentials around, whatever happened.
      setAccessKey("");
      setSecretKey("");
      setBusy(false);
    }
  };

  return (
    <Card as="section" gap={16}>
      <div id="storage" className="kv-stack" style={{ gap: 6 }}>
        <SectionLabel>{t("provider.storage.title")}</SectionLabel>
        <p className="kv-p kv-muted" style={{ margin: 0 }}>
          {t("provider.storage.intro")}
        </p>
      </div>
      {s.configured ? (
        <div className="kv-stack" style={{ gap: 8 }}>
          <dl className="pv-facts">
            <dt>{t("provider.storage.endpoint")}</dt>
            <dd className="pv-mono-sm">{s.endpoint}</dd>
            <dt>{t("provider.storage.region")}</dt>
            <dd className="pv-mono-sm">{s.region}</dd>
            <dt>{t("provider.storage.bucket")}</dt>
            <dd className="pv-mono-sm">{s.bucket}</dd>
            <dt>{t("provider.storage.accessKey")}</dt>
            <dd className="pv-mono-sm">{t("provider.secret.configured", { hint: dots(s.access_key_hint) })}</dd>
            <dt>{t("provider.storage.secretKey")}</dt>
            <dd className="pv-mono-sm">{t("provider.secret.configured", { hint: "····" })}</dd>
            <dt>{t("provider.storage.pathStyle")}</dt>
            <dd>{s.force_path_style ? t("provider.common.yes") : t("provider.common.no")}</dd>
          </dl>
          <CheckLine check={s.last_check} />
          {!editing ? (
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {t("provider.secret.replace")}
              </Button>
              <Button variant="secondary" busy={checking} onClick={() => void recheck()}>
                {t("provider.storage.recheck")}
              </Button>
            </div>
          ) : null}
          {!editing ? <ErrorNotice error={err} /> : null}
        </div>
      ) : (
        <span className="kv-muted">{t("provider.storage.none")}</span>
      )}
      {editing ? (
        <form className="kv-stack" style={{ gap: 14 }} onSubmit={submit} noValidate autoComplete="off">
          <Notice tone="info">{t("provider.storage.example")}</Notice>
          <TextField
            label={t("provider.storage.endpoint")}
            mono
            value={endpoint}
            placeholder="https://fsn1.your-objectstorage.com"
            onChange={(e) => setEndpoint(e.target.value)}
            error={endpoint.trim() && !httpsOk ? t("provider.storage.httpsRequired") : undefined}
            hint={t("provider.storage.endpointHint")}
            spellCheck={false}
          />
          <div className="pv-grid">
            <TextField label={t("provider.storage.region")} mono value={region} placeholder="fsn1" onChange={(e) => setRegion(e.target.value)} spellCheck={false} />
            <TextField label={t("provider.storage.bucket")} mono value={bucket} onChange={(e) => setBucket(e.target.value)} spellCheck={false} />
          </div>
          <div className="pv-grid">
            <TextField
              label={t("provider.storage.accessKey")}
              mono
              value={accessKey}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setAccessKey(e.target.value)}
            />
            <TextField
              label={t("provider.storage.secretKey")}
              type="password"
              mono
              value={secretKey}
              autoComplete="new-password"
              spellCheck={false}
              onChange={(e) => setSecretKey(e.target.value)}
            />
          </div>
          {s.configured ? <span className="kv-muted">{t("provider.storage.keepKeys")}</span> : null}
          <Checkbox checked={pathStyle} onChange={setPathStyle} top>
            {t("provider.storage.pathStyleLong")}
          </Checkbox>
          <span className="kv-muted">{t("provider.storage.checkNote")}</span>
          <ErrorNotice error={err} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Button type="submit" variant="primary" busy={busy} disabled={!valid}>
              {t("provider.storage.saveCheck")}
            </Button>
            {s.configured ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setAccessKey("");
                  setSecretKey("");
                  setEditing(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Payment accounts: Stripe + Bitcoin
// ---------------------------------------------------------------------------

export function PaymentAccountsCard({ provider: p, title }: { provider: Provider; title?: string }) {
  const { t } = useTranslation();
  return (
    <Card as="section" gap={16}>
      <div id="payments">
        <SectionLabel>{title ?? t("provider.payments.title")}</SectionLabel>
      </div>
      <StripeBlock provider={p} />
      <div className="pv-divider">
        <BitcoinBlock provider={p} />
      </div>
      {p.status === "suspended" ? <Notice tone="warn">{t("provider.payments.suspended")}</Notice> : null}
    </Card>
  );
}

function StripeBlock({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const save = useSaveProvider();
  const st = p.payments.stripe;
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const showForm = editing || !st.configured;
  const keyOk = key.trim().length > 0;
  const keyLooksRestricted = /^rk_(live|test)_\S+$/.test(key.trim());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!keyOk) return;
    setBusy(true);
    setErr(null);
    try {
      await save(await secrets.setStripe(key.trim()));
      setEditing(false);
    } catch (e2) {
      setErr(e2);
    } finally {
      setKey("");
      setBusy(false);
    }
  };

  return (
    <div className="kv-stack" style={{ gap: 10 }}>
      <span style={{ fontWeight: 600 }}>{t("provider.payments.stripe")}</span>
      <div className="pv-secret">
        <span className="pv-secret__state">
          {st.configured ? (
            <span className="kv-stack" style={{ gap: 4 }}>
              <span className="pv-mono-sm">{t("provider.secret.configured", { hint: dots(st.key_hint) })}</span>
              <CheckLine check={st.last_check} okText={t("provider.payments.stripeOn")} />
            </span>
          ) : (
            <span className="kv-muted">{t("provider.payments.stripeOff")}</span>
          )}
        </span>
        {st.configured && !editing ? (
          <>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {t("provider.secret.replace")}
            </Button>
            <Button variant="ghost" onClick={() => setRemoveOpen(true)}>
              {t("provider.secret.remove")}
            </Button>
          </>
        ) : null}
      </div>
      {showForm ? (
        <form className="kv-stack" style={{ gap: 10 }} onSubmit={submit} noValidate autoComplete="off">
          <TextField
            label={t("provider.payments.stripeKey")}
            type="password"
            mono
            value={key}
            placeholder="rk_live_…"
            autoComplete="new-password"
            spellCheck={false}
            onChange={(e) => setKey(e.target.value)}
            error={key.trim() && !keyLooksRestricted ? t("provider.payments.stripeKeyInvalid") : undefined}
          />
          <Notice tone="info">
            <div className="kv-stack" style={{ gap: 6 }}>
              <strong style={{ fontWeight: 600 }}>{t("provider.payments.stripePermsTitle")}</strong>
              <span>{t("provider.payments.stripePerms")}</span>
            </div>
          </Notice>
          <ErrorNotice error={err} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Button type="submit" variant="primary" busy={busy} disabled={!keyOk}>
              {t("provider.payments.saveCheck")}
            </Button>
            {st.configured ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setKey("");
                  setEditing(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      <ConfirmDialog
        open={removeOpen}
        title={t("provider.payments.stripeRemoveTitle")}
        confirm={t("provider.secret.remove")}
        danger
        onClose={() => setRemoveOpen(false)}
        onConfirm={async () => save(await providerApi.removeStripe())}
      >
        <p className="kv-p">{t("provider.payments.stripeRemoveNote")}</p>
      </ConfirmDialog>
    </div>
  );
}

function BitcoinBlock({ provider: p }: { provider: Provider }) {
  const { t } = useTranslation();
  const save = useSaveProvider();
  const bt = p.payments.bitcoin;
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<"xpub" | "address">("xpub");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const showForm = editing || !bt.configured;
  const v = value.trim();
  const valueOk = v.length > 0 && !/\s/.test(v);
  // Only a hint: the server parses the key/address and checks the network.
  const looksRight =
    kind === "xpub" ? /^[xyzXYZtuvTUV]pub[1-9A-HJ-NP-Za-km-z]{100,}$/.test(v) : /^(bc1|tb1|bcrt1|[13mn2])[0-9A-Za-z]{20,90}$/.test(v);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valueOk) return;
    setBusy(true);
    setErr(null);
    try {
      await save(await secrets.setBitcoin(kind, v));
      setEditing(false);
    } catch (e2) {
      setErr(e2);
    } finally {
      setValue("");
      setBusy(false);
    }
  };

  return (
    <div className="kv-stack" style={{ gap: 10 }}>
      <span style={{ fontWeight: 600 }}>{t("provider.payments.bitcoin")}</span>
      <div className="pv-secret">
        <span className="pv-secret__state">
          {bt.configured ? (
            <span className="kv-stack" style={{ gap: 4 }}>
              <span className="pv-mono-sm">
                {bt.kind === "address" ? t("provider.payments.btcAddressKind") : t("provider.payments.btcXpubKind")} ·{" "}
                {t("provider.secret.configured", { hint: dots(bt.hint) })}
              </span>
              <span className="kv-success">{t("provider.payments.bitcoinOn")}</span>
            </span>
          ) : (
            <span className="kv-muted">{t("provider.payments.bitcoinOff")}</span>
          )}
        </span>
        {bt.configured && !editing ? (
          <>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {t("provider.secret.replace")}
            </Button>
            <Button variant="ghost" onClick={() => setRemoveOpen(true)}>
              {t("provider.secret.remove")}
            </Button>
          </>
        ) : null}
      </div>
      {bt.configured && bt.kind === "address" ? <Notice tone="warn">{t("provider.payments.btcAddressLimit")}</Notice> : null}
      {showForm ? (
        <form className="kv-stack" style={{ gap: 10 }} onSubmit={submit} noValidate autoComplete="off">
          <ChoiceChips<"xpub" | "address">
            kind="text"
            label={t("provider.payments.bitcoin")}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setValue("");
            }}
            options={[
              { value: "xpub", label: t("provider.payments.btcXpub") },
              { value: "address", label: t("provider.payments.btcAddress") },
            ]}
          />
          <span className="kv-muted">{kind === "xpub" ? t("provider.payments.btcXpubNote") : t("provider.payments.btcAddressLimit")}</span>
          <TextField
            label={kind === "xpub" ? t("provider.payments.btcXpubLabel") : t("provider.payments.btcAddressLabel")}
            type="password"
            mono
            value={value}
            placeholder={t("provider.payments.btcPlaceholder")}
            autoComplete="new-password"
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
            error={v && !looksRight ? t("provider.payments.btcInvalid") : undefined}
          />
          <ErrorNotice error={err} />
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <Button type="submit" variant="primary" busy={busy} disabled={!valueOk}>
              {t("common.save")}
            </Button>
            {bt.configured ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setValue("");
                  setEditing(false);
                }}
              >
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}
      <ConfirmDialog
        open={removeOpen}
        title={t("provider.payments.btcRemoveTitle")}
        confirm={t("provider.secret.remove")}
        danger
        onClose={() => setRemoveOpen(false)}
        onConfirm={async () => save(await providerApi.removeBitcoin())}
      >
        <p className="kv-p">{t("provider.payments.btcRemoveNote")}</p>
      </ConfirmDialog>
    </div>
  );
}
