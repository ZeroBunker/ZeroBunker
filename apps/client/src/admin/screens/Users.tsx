import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, DataTable, Notice, Page, SectionLabel, Spinner, StatusBadge } from "@zerobunker/ui";
import type { AdminUser, AdminVault } from "../../api/providerTypes";
import { useSession } from "../../state/session";
import { adminApi } from "../api";
import { formatBytes, formatDate, formatDateTime, formatNumber } from "../../provider/common/format";
import { BackLink, ConfirmDialog, ErrorNotice, Facts, LoadMore, Mono, PageHeader, SearchBox, Status, useDebounced, usePaged } from "../../provider/common/ui";

function UserState({ u }: { u: AdminUser }) {
  const { t } = useTranslation();
  if (u.deleted_at) return <StatusBadge tone="muted">{t("padmin.users.deleted")}</StatusBadge>;
  if (u.disabled) return <StatusBadge tone="danger">{t("padmin.users.disabled")}</StatusBadge>;
  if (!u.email_verified) return <StatusBadge tone="warn">{t("padmin.users.unverified")}</StatusBadge>;
  return (
    <StatusBadge tone="success" icon>
      {t("padmin.users.active")}
    </StatusBadge>
  );
}

export function UsersScreen() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const list = usePaged<AdminUser>("admin", adminApi.usersPath(q));
  return (
    <Page>
      <PageHeader title={t("padmin.users.title")} />
      <div className="pv-toolbar">
        <SearchBox value={search} onChange={setSearch} placeholder={t("padmin.users.search")} />
      </div>
      <ErrorNotice error={list.error} />
      {list.isLoading ? (
        <Spinner />
      ) : (
        <DataTable
          minWidth={820}
          empty={list.items.length === 0 ? t("provider.common.none") : undefined}
          columns={[
            { key: "email", header: t("padmin.users.email"), width: "30%" },
            { key: "name", header: t("padmin.users.name"), width: "20%" },
            { key: "role", header: t("padmin.users.role"), width: "14%" },
            { key: "vaults", header: t("padmin.users.vaults"), width: "10%", align: "right" },
            { key: "state", header: t("padmin.users.state"), width: "14%" },
            { key: "created", header: t("padmin.users.created"), width: "12%" },
          ]}
        >
          {list.items.map((u) => (
            <tr key={u.id}>
              <th scope="row" style={{ overflowWrap: "anywhere" }}>
                <Link to={`/admin/users/${u.id}`} className="kv-rowlink">
                  {u.email}
                </Link>
              </th>
              <td>{u.name || "—"}</td>
              <td>
                {u.role === "admin" ? t("padmin.users.roleAdmin") : u.provider ? t("padmin.users.roleProvider") : t("padmin.users.roleUser")}
              </td>
              <td className="kv-num">{formatNumber(u.vault_count)}</td>
              <td>
                <UserState u={u} />
              </td>
              <td className="kv-muted">{formatDate(u.created_at)}</td>
            </tr>
          ))}
        </DataTable>
      )}
      <LoadMore q={list} />
    </Page>
  );
}

export function UserDetailScreen() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user: me } = useSession();
  const u = useQuery({ queryKey: ["padmin", "user", id], queryFn: () => adminApi.user(id) });
  const vaults = usePaged<AdminVault>("admin", adminApi.vaultsPath("", id));
  const [open, setOpen] = useState(false);
  const x = u.data;
  return (
    <Page gap={20}>
      <BackLink to="/admin/users">{t("padmin.users.back")}</BackLink>
      <ErrorNotice error={u.error} />
      {!x ? (
        u.isLoading ? <Spinner /> : null
      ) : (
        <>
          <PageHeader
            title={x.email}
            sub={x.name || undefined}
            actions={
              !x.deleted_at && x.id !== me?.id ? (
                <Button variant={x.disabled ? "primary" : "danger"} onClick={() => setOpen(true)}>
                  {x.disabled ? t("padmin.users.enable") : t("padmin.users.disable")}
                </Button>
              ) : null
            }
          />
          {x.deleted_at ? <Notice tone="info">{t("padmin.users.deletedNote", { date: formatDateTime(x.deleted_at) })}</Notice> : null}
          <div className="kv-columns" style={{ gap: "24px 32px" }}>
            <div className="kv-col-main" style={{ gap: 12 }}>
              <SectionLabel>{t("padmin.users.vaultsTitle")}</SectionLabel>
              <VaultTable vaults={vaults.items} />
              <LoadMore q={vaults} />
            </div>
            <Card as="aside" gap={16} className="kv-col-side">
              <SectionLabel>{t("padmin.users.details")}</SectionLabel>
              <UserState u={x} />
              <Facts
                items={[
                  [t("padmin.users.role"), x.role === "admin" ? t("padmin.users.roleAdmin") : t("padmin.users.roleUser")],
                  [
                    t("padmin.users.provider"),
                    x.provider ? <Link to={`/admin/providers/${x.provider.id}`}>{t("padmin.users.openProvider")}</Link> : "—",
                  ],
                  [t("padmin.users.locale"), x.locale],
                  [t("padmin.users.verified"), x.email_verified ? t("provider.common.yes") : t("provider.common.no")],
                  [t("padmin.users.created"), formatDateTime(x.created_at)],
                  [t("padmin.users.id"), <Mono>{x.id}</Mono>],
                ]}
              />
            </Card>
          </div>
          <ConfirmDialog
            open={open}
            title={x.disabled ? t("padmin.users.enableTitle") : t("padmin.users.disableTitle")}
            confirm={x.disabled ? t("padmin.users.enable") : t("padmin.users.disable")}
            danger={!x.disabled}
            onClose={() => setOpen(false)}
            onConfirm={async () => {
              await adminApi.setUserDisabled(x.id, !x.disabled);
              await qc.invalidateQueries({ queryKey: ["padmin", "user", id] });
              await qc.invalidateQueries({ queryKey: ["paged", "admin"] });
            }}
          >
            <p className="kv-p">{x.disabled ? t("padmin.users.enableNote", { email: x.email }) : t("padmin.users.disableNote", { email: x.email })}</p>
          </ConfirmDialog>
        </>
      )}
    </Page>
  );
}

export function VaultTable({ vaults, owner }: { vaults: AdminVault[]; owner?: boolean }) {
  const { t } = useTranslation();
  return (
    <DataTable
      minWidth={owner ? 900 : 720}
      empty={vaults.length === 0 ? t("provider.common.none") : undefined}
      columns={[
        { key: "name", header: t("padmin.vaults.name"), width: owner ? "22%" : "28%" },
        ...(owner ? [{ key: "owner", header: t("padmin.vaults.owner"), width: "22%" }] : []),
        { key: "status", header: t("padmin.vaults.status"), width: "14%" },
        { key: "copies", header: t("padmin.vaults.copies"), width: owner ? "18%" : "24%" },
        { key: "size", header: t("padmin.vaults.size"), width: "12%", align: "right" as const },
        { key: "created", header: t("padmin.vaults.created"), width: "12%" },
      ]}
    >
      {vaults.map((v) => (
        <tr key={v.id}>
          <th scope="row">
            <Link to={`/admin/vaults/${v.id}`} className="kv-rowlink">
              {v.name || <span className="kv-muted">{t("padmin.vaults.nameErased")}</span>}
            </Link>
          </th>
          {owner ? <td style={{ overflowWrap: "anywhere" }}>{v.owner_email}</td> : null}
          <td>
            <Status ns="vault" value={v.status} />
          </td>
          <td>
            {(v.copies ?? []).length
              ? (v.copies ?? []).map((c) => `${c.provider.public_name} (${c.provider.country})`).join(", ")
              : "—"}
          </td>
          <td className="kv-num">{formatBytes(v.archive_bytes ?? v.used_bytes)}</td>
          <td className="kv-muted">{formatDate(v.created_at)}</td>
        </tr>
      ))}
    </DataTable>
  );
}
