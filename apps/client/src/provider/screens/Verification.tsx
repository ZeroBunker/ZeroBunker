import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, Checkbox, DataTable, Notice, Page, SectionLabel, Spinner, TextField } from "@zerobunker/ui";
import type { HostedCopy } from "../../api/providerTypes";
import { providerApi } from "../api";
import { MY_PROVIDER_KEY } from "../useMyProvider";
import { useProvider } from "../useProvider";
import { formatBytes, formatDate, shortId } from "../common/format";
import { ConfirmDialog, ErrorNotice, Mono, PageHeader, TextArea } from "../common/ui";
import { HistoryCard } from "../components/History";
import { VerificationCard } from "./Overview";

interface LostDraft {
  summary: string;
  report: string;
}

/** Monthly verification: confirm every hosted tape is available, or declare lost copies. */
export function VerificationScreen() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const p = useProvider();
  // Copies that can be declared lost: this provider's sealed or archived copies (GET /provider/copies).
  const hosted = useQuery({ queryKey: ["provider", "hosted"], queryFn: providerApi.hostedCopies });
  const copies = useMemo(() => (hosted.data ?? []).filter((c) => c.status === "sealed" || c.status === "archived"), [hosted.data]);
  const [mode, setMode] = useState<"none" | "ok" | "lost">("none");
  const [lost, setLost] = useState<Record<string, LostDraft>>({});
  const [understood, setUnderstood] = useState(false);
  const [done, setDone] = useState<"ok" | "lost" | null>(null);
  const selected = Object.entries(lost);
  const lostValid = selected.length > 0 && selected.every(([, d]) => d.summary.trim().length >= 3 && d.report.trim().length >= 10);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: MY_PROVIDER_KEY });
    await qc.invalidateQueries({ queryKey: ["provider"] });
  };

  const toggle = (j: HostedCopy) =>
    setLost((m) => {
      const n = { ...m };
      if (n[j.id]) delete n[j.id];
      else n[j.id] = { summary: "", report: "" };
      return n;
    });

  return (
    <Page>
      <PageHeader title={t("provider.verification.title")} sub={t("provider.verification.sub")} />
      <VerificationCard provider={p} hideAction />
      {done ? <Notice tone="info">{done === "ok" ? t("provider.verification.doneOk") : t("provider.verification.doneLost")}</Notice> : null}

      <Card as="section" gap={14}>
        <SectionLabel>{t("provider.verification.hostedTitle")}</SectionLabel>
        <p className="kv-p kv-muted" style={{ margin: 0 }}>
          {t("provider.verification.hostedNote", { count: copies.length })}
        </p>
        <ErrorNotice error={hosted.error} />
        {hosted.isLoading ? <Spinner /> : null}
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Button variant="primary" size="lg" onClick={() => setMode("ok")} disabled={hosted.isLoading}>
            {t("provider.verification.allAvailable")}
          </Button>
          <Button variant="secondary" size="lg" onClick={() => setMode(mode === "lost" ? "none" : "lost")} disabled={copies.length === 0}>
            {t("provider.verification.declareLost")}
          </Button>
        </div>
      </Card>

      {mode === "lost" ? (
        <Card as="section" gap={16}>
          <SectionLabel>{t("provider.verification.lostTitle")}</SectionLabel>
          <Notice tone="error">
            <div className="kv-stack" style={{ gap: 6 }}>
              <strong style={{ fontWeight: 600 }}>{t("provider.verification.consequencesTitle")}</strong>
              <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                <li>{t("provider.verification.cons1")}</li>
                <li>{t("provider.verification.cons2")}</li>
                <li>{t("provider.verification.cons3")}</li>
                <li>{t("provider.verification.cons4")}</li>
              </ul>
            </div>
          </Notice>
          <DataTable
            compact
            minWidth={620}
            columns={[
              { key: "sel", header: t("provider.verification.colLost"), width: "14%" },
              { key: "copy", header: t("provider.verification.colCopy"), width: "30%" },
              { key: "size", header: t("provider.verification.colSize"), width: "16%", align: "right" },
              { key: "tapes", header: t("provider.verification.colTapes"), width: "24%" },
              { key: "at", header: t("provider.verification.colArchived"), width: "16%" },
            ]}
          >
            {copies.map((j) => (
              <tr key={j.id}>
                <td>
                  <Checkbox checked={!!lost[j.id]} onChange={() => toggle(j)}>
                    <span className="kv-sr-only">{t("provider.verification.colLost")}</span>
                  </Checkbox>
                </td>
                <th scope="row" style={{ fontWeight: 400 }}>
                  <Mono>{shortId(j.id)}</Mono> <Mono muted>· {t("provider.verification.vault", { id: shortId(j.vault_id) })}</Mono>
                </th>
                <td className="kv-num">{formatBytes(j.archive_bytes)}</td>
                <td className="kv-mono">{j.tapes.map((c) => c.tape_label).join(", ") || "—"}</td>
                <td className="kv-muted">{formatDate(j.archived_at ?? j.sealed_at)}</td>
              </tr>
            ))}
          </DataTable>
          {selected.map(([cid, d]) => (
            <div key={cid} className="pv-lost">
              <span style={{ fontWeight: 600 }}>
                {t("provider.verification.lostCopy")} <Mono>{shortId(cid)}</Mono>
              </span>
              <TextField
                label={t("provider.verification.summary")}
                value={d.summary}
                maxLength={200}
                hint={t("provider.verification.summaryHint")}
                onChange={(e) => setLost((m) => ({ ...m, [cid]: { ...d, summary: e.target.value } }))}
              />
              <TextArea
                label={t("provider.verification.report")}
                value={d.report}
                maxLength={10000}
                rows={5}
                hint={t("provider.verification.reportHint")}
                onChange={(v) => setLost((m) => ({ ...m, [cid]: { ...d, report: v } }))}
              />
            </div>
          ))}
          <Checkbox checked={understood} onChange={setUnderstood} top>
            {t("provider.verification.understood")}
          </Checkbox>
          <LostConfirm
            selected={selected}
            enabled={lostValid && understood}
            onDone={async () => {
              setLost({});
              setUnderstood(false);
              setMode("none");
              setDone("lost");
              await refresh();
            }}
          />
        </Card>
      ) : null}

      <HistoryCard history={p.history} />

      <ConfirmDialog
        open={mode === "ok"}
        title={t("provider.verification.okTitle")}
        confirm={t("provider.verification.okConfirm")}
        onClose={() => setMode("none")}
        onConfirm={async () => {
          await providerApi.verify({ all_available: true });
          setDone("ok");
          await refresh();
        }}
      >
        <p className="kv-p">{t("provider.verification.okNote", { count: copies.length })}</p>
      </ConfirmDialog>

    </Page>
  );
}

function LostConfirm({ selected, enabled, onDone }: { selected: [string, LostDraft][]; enabled: boolean; onDone: () => Promise<void> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="danger" size="lg" disabled={!enabled} onClick={() => setOpen(true)} style={{ alignSelf: "flex-start" }}>
        {t("provider.verification.declareN", { count: selected.length })}
      </Button>
      <ConfirmDialog
        open={open}
        danger
        title={t("provider.verification.lostConfirmTitle", { count: selected.length })}
        confirm={t("provider.verification.lostConfirm")}
        onClose={() => setOpen(false)}
        onConfirm={async () => {
          await providerApi.verify({
            lost: selected.map(([vault_copy_id, d]) => ({ vault_copy_id, summary: d.summary.trim(), report: d.report.trim() })),
          });
          await onDone();
        }}
      >
        <p className="kv-p">{t("provider.verification.lostConfirmNote")}</p>
        <ul className="kv-p" style={{ margin: 0, paddingInlineStart: 20 }}>
          {selected.map(([cid, d]) => (
            <li key={cid}>
              <span className="kv-mono">{shortId(cid)}</span> — {d.summary.trim()}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </>
  );
}
