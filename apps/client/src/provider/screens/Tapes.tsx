import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, DataTable, Notice, Page, PlusIcon, ProgressBar, SectionLabel, Spinner } from "@zerobunker/ui";
import type { Tape } from "../../api/providerTypes";
import { providerApi } from "../api";
import { formatBytes, formatDateTime, formatNumber, percent, shortId } from "../common/format";
import { BackLink, ErrorNotice, Facts, LoadMore, Mono, OrphanedBadge, PageHeader, SearchBox, useDebounced, usePaged } from "../common/ui";
import { TapeDialog } from "../components/TapeDialog";

function Usage({ tape }: { tape: Tape }) {
  const { t } = useTranslation();
  const pct = percent(tape.used_bytes, tape.capacity_bytes);
  return (
    <div className="kv-stack" style={{ gap: 6, minWidth: 160 }}>
      <span className="kv-mono" style={{ fontSize: 12 }}>
        {formatBytes(tape.used_bytes)} / {formatBytes(tape.capacity_bytes)}
      </span>
      <ProgressBar thin value={pct} label={t("provider.tapes.usedAria", { pct: Math.round(pct) })} />
      {tape.orphaned_bytes > 0 ? (
        <span className="kv-danger" style={{ fontSize: 12 }}>
          {t("provider.tapes.orphanedShort", { size: formatBytes(tape.orphaned_bytes) })}
        </span>
      ) : null}
    </div>
  );
}

export function TapesScreen() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePaged<Tape>("v1", providerApi.tapesPath(q));
  const [open, setOpen] = useState(false);
  return (
    <Page>
      <PageHeader
        title={t("provider.tapes.title")}
        sub={t("provider.tapes.sub")}
        actions={
          <Button variant="primary" icon={<PlusIcon size={16} />} onClick={() => setOpen(true)}>
            {t("provider.tapes.register")}
          </Button>
        }
      />
      <div className="pv-toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder={t("provider.tapes.search")} />
      </div>
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          minWidth={820}
          empty={list.items.length === 0 ? t("provider.tapes.empty") : undefined}
          columns={[
            { key: "label", header: t("provider.tapes.label"), width: "16%" },
            { key: "gen", header: t("provider.tapes.generation"), width: "11%" },
            { key: "used", header: t("provider.tapes.used"), width: "26%" },
            { key: "copies", header: t("provider.tapes.copies"), width: "10%", align: "right" },
            { key: "loc", header: t("provider.tapes.location"), width: "22%" },
            { key: "upd", header: t("provider.tapes.updated"), width: "15%" },
          ]}
        >
          {list.items.map((x) => (
            <tr key={x.id}>
              <th scope="row">
                <Link to={`/provider/tapes/${x.id}`} className="kv-rowlink kv-mono">
                  {x.label}
                </Link>
              </th>
              <td>{x.generation}</td>
              <td>
                <Usage tape={x} />
              </td>
              <td className="kv-num">{formatNumber(x.copy_count)}</td>
              <td>{x.location || "—"}</td>
              <td className="kv-muted">{formatDateTime(x.updated_at)}</td>
            </tr>
          ))}
        </DataTable>
      )}
      <LoadMore q={list} />
      <TapeDialog
        open={open}
        onClose={() => setOpen(false)}
        onSaved={(tp) => {
          setOpen(false);
          void qc.invalidateQueries({ queryKey: ["paged"] });
          void qc.invalidateQueries({ queryKey: ["provider", "tapes"] });
          nav(`/provider/tapes/${tp.id}`);
        }}
      />
    </Page>
  );
}

export function TapeDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tape = useQuery({ queryKey: ["provider", "tape", id], queryFn: () => providerApi.tape(id) });
  const [edit, setEdit] = useState(false);
  const x = tape.data;
  return (
    <Page gap={20}>
      <BackLink to="/provider/tapes">{t("provider.tapes.back")}</BackLink>
      <ErrorNotice error={tape.error} />
      {!x ? (
        tape.isLoading ? <Spinner /> : null
      ) : (
        <>
          <PageHeader
            title={<span className="kv-mono">{x.label}</span>}
            sub={`${x.generation} · ${x.location || "—"}`}
            actions={
              <Button variant="secondary" onClick={() => setEdit(true)}>
                {t("provider.tapes.edit")}
              </Button>
            }
          />
          <div className="kv-columns" style={{ gap: "24px 32px" }}>
            <div className="kv-col-main" style={{ gap: 12 }}>
              {x.orphaned_copy_count > 0 ? (
                <Notice tone="error">{t("provider.tapes.orphanedNote", { size: formatBytes(x.orphaned_bytes), count: x.orphaned_copy_count })}</Notice>
              ) : null}
              <SectionLabel>{t("provider.tapes.copiesOnTape")}</SectionLabel>
              <DataTable
                compact
                minWidth={560}
                empty={(x.copies ?? []).length === 0 ? t("provider.tapes.noCopies") : undefined}
                columns={[
                  { key: "copy", header: t("provider.copies.copy"), width: "34%" },
                  { key: "size", header: t("provider.copies.size"), width: "14%", align: "right" },
                  { key: "pos", header: t("provider.copies.position"), width: "16%" },
                  { key: "notes", header: t("provider.copies.notes"), width: "20%" },
                  { key: "at", header: t("provider.copies.at"), width: "16%" },
                ]}
              >
                {(x.copies ?? []).map((c) => (
                  <tr key={c.id} className={c.orphaned_at ? "kv-muted" : undefined}>
                    <th scope="row" style={{ fontWeight: 400 }}>
                      <div className="kv-stack" style={{ gap: 4, alignItems: "flex-start" }}>
                        <span>
                          {t("provider.jobs.copyLabel", { id: shortId(c.copy_id) })} <Mono muted>· {shortId(c.vault_id)}</Mono>
                        </span>
                        <OrphanedBadge at={c.orphaned_at} />
                      </div>
                    </th>
                    <td className="kv-num">{formatBytes(c.archive_bytes)}</td>
                    <td className="kv-mono">{c.position || "—"}</td>
                    <td>{c.notes || "—"}</td>
                    <td className="kv-muted">{formatDateTime(c.created_at)}</td>
                  </tr>
                ))}
              </DataTable>
            </div>
            <Card as="aside" gap={16} className="kv-col-side">
              <SectionLabel>{t("provider.tapes.details")}</SectionLabel>
              <Usage tape={x} />
              <Facts
                items={[
                  [t("provider.tapes.capacity"), formatBytes(x.capacity_bytes)],
                  [t("provider.tapes.free"), formatBytes(Math.max(0, x.capacity_bytes - x.used_bytes))],
                  [t("provider.tapes.copies"), formatNumber(x.copy_count)],
                  [
                    t("provider.tapes.orphaned"),
                    x.orphaned_copy_count > 0 ? (
                      <span className="kv-danger">{t("provider.tapes.orphanedValue", { size: formatBytes(x.orphaned_bytes), count: x.orphaned_copy_count })}</span>
                    ) : (
                      "—"
                    ),
                  ],
                  [t("provider.tapes.notes"), x.notes || "—"],
                  [t("provider.tapes.created"), formatDateTime(x.created_at)],
                  [t("provider.tapes.updated"), formatDateTime(x.updated_at)],
                ]}
              />
            </Card>
          </div>
          <TapeDialog
            open={edit}
            tape={x}
            onClose={() => setEdit(false)}
            onSaved={() => {
              setEdit(false);
              void qc.invalidateQueries({ queryKey: ["provider", "tape", id] });
              void qc.invalidateQueries({ queryKey: ["paged"] });
              void qc.invalidateQueries({ queryKey: ["provider", "tapes"] });
            }}
          />
        </>
      )}
    </Page>
  );
}
