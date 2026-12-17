import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Button, buttonClass, Card, Checkbox, intlLocale, Notice, Page, Spinner } from "@zerobunker/ui";
import { api, native } from "../api/client";
import type { Vault } from "../api/types";
import { StorageSteps } from "../components/Steps";
import { errorText, isCode } from "../lib/errors";
import { formatBytes, formatDate, formatEur } from "../lib/format";
import { keptCopies, vaultPaidCents } from "../lib/pricing";
import { countryName } from "../provider/common/format";
import { copiesPhrase } from "../lib/copies";

export function SealedScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const vault = useQuery({
    queryKey: ["vault", id],
    queryFn: () => api.vault(id),
  });
  const v = vault.data;
  if (vault.error) return <Page><Notice tone="error">{errorText(vault.error, t)}</Notice></Page>;
  if (!v) return <Page><Spinner /></Page>;
  if (v.status === "open" || v.status === "expired") return <Navigate to={`/vaults/${v.id}/staging`} replace />;
  return <SealedView vault={v} />;
}

function SealedView({ vault: v }: { vault: Vault }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [acked, setAcked] = useState(v.archive_code_acknowledged);
  const [copied, setCopied] = useState(false);
  const revealed = useRef(false);
  const paid = vaultPaidCents(v);
  const copies = keptCopies(v);
  const phrase = copiesPhrase(v, t);

  useEffect(() => {
    // Local upload state is no longer needed once the vault is sealed.
    void native.stagingForget(v.id).catch(() => undefined);
    if (v.archive_code_acknowledged || revealed.current) return;
    revealed.current = true;
    api
      .revealCode(v.id)
      .then((r) => setCode(r.code))
      .catch((e) => {
        if (isCode(e, "code_acknowledged")) setAcked(true);
        else setErr(e);
      });
  }, [v.id, v.archive_code_acknowledged]);

  const copy = async () => {
    if (!code) return;
    await writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const pdf = async () => {
    if (!code) return;
    // The PDF writer (src-tauri/src/pdf.rs) uses the standard Helvetica font, which only has Latin
    // characters (Romanian diacritics are transliterated). Other languages get the sheet in English
    // rather than text full of "?".
    const pdfLang = i18n.language === "ro" ? "ro" : "en";
    const fixedT = i18n.getFixedT(pdfLang);
    // Without the bidi isolates added around interpolated values while an RTL language is active.
    const t = ((...args: Parameters<typeof fixedT>) => String(fixedT(...args)).replace(/[\u2066-\u2069]/g, "")) as typeof fixedT;
    const locale = intlLocale(pdfLang);
    try {
      await native.saveCodePdf(`ZeroBunker - ${v.name}.pdf`, [
        { text: t("sealed.pdfTitle"), size: 18 },
        { text: t("sealed.pdfVault", { name: v.name }), size: 12, gap: 12 },
        { text: t("sealed.codeLabel"), size: 10, gap: 24 },
        { text: code, size: 26, mono: true, gap: 4 },
        {
          text: [
            t("sealed.archived", { size: formatBytes(v.archive_bytes, locale) }),
            t("common.copies", { count: phrase.n }),
            t("sealed.sealedAt", { date: formatDate(v.sealed_at, locale) }),
          ].join(" · "),
          size: 10,
          gap: 18,
        },
        { text: `${t("sealed.warnStrong")} ${t("sealed.warnRest")}`, size: 11, gap: 24 },
        { text: t("sealed.pdfFooter"), size: 9, gap: 12 },
      ]);
    } catch (e) {
      setErr(e);
    }
  };

  const print = async () => {
    try {
      await native.print();
    } catch {
      window.print();
    }
  };

  const acknowledge = async (checked: boolean) => {
    if (!checked || acked) return;
    try {
      await api.ackCode(v.id);
      setAcked(true);
      void qc.invalidateQueries({ queryKey: ["vaults"] });
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Page gap={24}>
      <div className="kv-no-print">
        <StorageSteps current={4} />
      </div>
      <div style={{ maxWidth: 720, display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1 className="kv-h1">{phrase.sealedTitle}</h1>
          <p className="kv-p kv-muted" style={{ fontSize: 15 }}>
            {copies.length > 1 ? t("sealed.subtitleN", { name: v.name, copies: phrase.word }) : t("sealed.subtitle", { name: v.name })}
          </p>
        </div>

        {err ? <Notice tone="error" role="alert">{errorText(err, t)}</Notice> : null}

        {code ? (
          <Card tone="accent" padding={28} gap={16}>
            <div className="kv-label-caps">{t("sealed.codeLabel")}</div>
            <div
              className="kv-mono"
              style={{ fontSize: 32, fontWeight: 500, letterSpacing: "0.04em", color: "var(--kv-accent-text)", overflowWrap: "anywhere", userSelect: "all" }}
            >
              {code}
            </div>
            <div className="kv-no-print" style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
              <Button variant="primary" onClick={copy}>
                {copied ? t("sealed.copied") : t("sealed.copy")}
              </Button>
              <Button variant="secondary" onClick={pdf}>
                {t("sealed.pdf")}
              </Button>
              <Button variant="secondary" onClick={print}>
                {t("sealed.print")}
              </Button>
            </div>
          </Card>
        ) : acked ? (
          <Notice tone="info">{t("sealed.alreadyAcked")}</Notice>
        ) : !err ? (
          <Spinner />
        ) : null}

        <div className="kv-stack" style={{ gap: 10 }}>
          {copies.map((c) => (
            <Card key={c.id} row padding="14px 20px" gap={16} style={{ justifyContent: "space-between" }}>
              <div className="kv-stack" style={{ gap: 2 }}>
                <span style={{ fontWeight: 600 }}>{c.provider.public_name}</span>
                <span className="kv-muted">{countryName(c.provider.country)}</span>
              </div>
              <span className="kv-mono" style={{ fontSize: 13 }}>
                {c.tapes.length
                  ? c.tapes.map((tp) => t("sealed.tapeId", { label: tp.label })).join(" · ")
                  : t("sealed.archiving")}
              </span>
            </Card>
          ))}
        </div>

        <Notice>
          <strong style={{ fontWeight: 600 }}>{copies.length > 1 ? t("sealed.warnStrongN") : t("sealed.warnStrong")}</strong>{" "}
          {copies.length > 1 ? t("sealed.warnRestN", { copies: phrase.word }) : t("sealed.warnRest")}
        </Notice>

        <div className="kv-mono kv-muted" style={{ display: "flex", flexWrap: "wrap", gap: "12px 40px", fontSize: 13 }}>
          <span>{t("sealed.archived", { size: formatBytes(v.archive_bytes) })}</span>
          <span>{phrase.short}</span>
          <span>{t("sealed.paid", { amount: formatEur(paid) })}</span>
          <span>{t("sealed.sealedAt", { date: formatDate(v.sealed_at) })}</span>
        </div>

        {/* Deposit certificate card is hidden in v1 (owner decision). */}

        <div
          className="kv-no-print"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px 20px",
            paddingTop: 20,
            borderTop: "1px solid var(--kv-line)",
          }}
        >
          <Checkbox large checked={acked} disabled={acked || (!code && !v.archive_code_acknowledged)} onChange={acknowledge}>
            {t("sealed.ack")}
          </Checkbox>
          <Link to="/" className={buttonClass({ variant: "secondary" })} style={{ padding: "0 22px" }}>
            {t("sealed.backToVaults")}
          </Link>
        </div>
      </div>
    </Page>
  );
}
