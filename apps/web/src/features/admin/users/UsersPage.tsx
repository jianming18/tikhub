"use client";

import {
  IconAdjustments,
  IconBan,
  IconSearch,
  IconUserCheck,
} from "@tabler/icons-react";
import {
  type AdminUser,
  adminUserSchema,
  adminUserSortSchema,
  userRoleSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { ActiveFilters, MoreFilters } from "@/components/admin/admin-compact";
import { AdminRowActions } from "@/components/admin/admin-row-actions";
import { AdminTiers, tiersSchema } from "@/components/admin/admin-tiers";
import {
  AdminConfirm,
  AdminPages,
  AdminSection,
  AdminTable,
  useAdminDetailFocus,
  useAdminList,
  useAdminSearch,
} from "@/components/admin/admin-ui";
import {
  type UserSummary,
  UsersOverview,
} from "@/components/admin/users-overview";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { SelectField } from "@/components/shadcn/editor-fields";
import { TableCell, TableRow } from "@/components/shadcn/table";
import { Avatar } from "@/components/shadcn/workspace-elements";
import { TextField as InputField } from "@/components/shadcn/workspace-fields";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { formatBytes, formatMetric } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";
import { AssignTier } from "./UserDialogs";

type UserDialog = {
  user: AdminUser;
  kind: "tier" | "delete" | "disable";
};
const statuses = userStatusSchema.enum;

export function AdminUsers({
  summary,
  onChange,
}: {
  onChange: () => void;
  summary: UserSummary;
}) {
  const manage = useTranslations("AdminInsights");
  const overview = useTranslations("AdminInsights.usersOverview");
  const t = useTranslations("Admin.Users");
  const common = useTranslations("Business");
  const admin = useTranslations("Admin");
  const [showTiers, setShowTiers] = useState(false);
  const [dialog, setDialog] = useState<UserDialog>();
  const [filters, setFilters] = useState({
    email: "",
    status: "",
    tierId: "",
  });
  useAdminDetailFocus(!!dialog);
  const [sort, setSort] = useState<string>(adminUserSortSchema.enum.newest);
  const debouncedEmail = useAdminSearch(filters.email);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState(false);
  const [enablingId, setEnablingId] = useState<string>();
  const action = useWorkspaceAction();
  const users = useAdminList(
    "/api/admin/users",
    adminUserSchema,
    {
      sort,
      tierId: filters.tierId,
      status: filters.status,
      email: debouncedEmail,
    },
    revision,
  );
  const tiers = useWorkspaceQuery(
    "/api/admin/quota-tiers",
    tiersSchema,
    revision,
  );

  function changed() {
    setDialog(undefined);
    setRevision((value) => value + 1);
    onChange();
  }

  function update(user: AdminUser, kind: "disable" | "enable" | "delete") {
    if (kind === "enable") setEnablingId(user.id);
    void action.run(async () => {
      setNotice(false);
      try {
        const path = `/api/admin/users/${encodeURIComponent(user.id)}`;
        await workspaceRequest(
          path,
          z.null(),
          kind === "delete"
            ? { method: "DELETE" }
            : jsonMutation("PATCH", {
                status:
                  kind === "disable" ? statuses.disabled : statuses.active,
              }),
        );
        setNotice(true);
        changed();
      } finally {
        setEnablingId(undefined);
      }
    });
  }

  function selectDialog(user: AdminUser, kind: UserDialog["kind"]) {
    action.clear();
    setNotice(false);
    setDialog({ user, kind });
  }

  const rows = users.data?.items ?? [];
  const tierAndStatusFilters = [
    {
      id: "tierId",
      label: filters.tierId
        ? (tiers.data?.find((tier) => tier.id === filters.tierId)?.name ??
          filters.tierId)
        : "",
      clear: () => setFilters({ ...filters, tierId: "" }),
    },
    {
      id: "status",
      label: filters.status ? t(`statuses.${filters.status}`) : "",
      clear: () => setFilters({ ...filters, status: "" }),
    },
  ];
  const columns = [
    "identity",
    "state",
    "role",
    "tier",
    "accounts",
    "storage",
    "daily",
    "registered",
    "actions",
  ].map((key) => t(`columns.${key}`));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 [&_table]:tabular-nums [&_table_tbody_td]:[overflow-wrap:anywhere] [&_table_tr>:first-child:not([colspan])]:min-w-60 [&_table_tr>:last-child:not([colspan])]:whitespace-nowrap [&_table_tr>:last-child:not([colspan])]:text-right">
      <UsersOverview
        summary={summary}
        tiers={tiers}
        selectedTierId={filters.tierId}
        onSelectTier={(tierId) =>
          setFilters((prev) => ({
            ...prev,
            tierId: prev.tierId === tierId ? "" : tierId,
          }))
        }
        action={
          <Button variant="outline" onClick={() => setShowTiers(true)}>
            {manage("manageTiers")}
          </Button>
        }
      />
      <div className="@container flex min-h-0 flex-1 flex-col [&>div>div:first-child]:gap-2.5 [&_table_button:focus-visible]:scroll-mx-2 [&_table_button:focus-visible]:scroll-my-16 [&_tbody_tr:focus-within]:bg-muted @min-[36.01rem]:[&_thead_tr>:first-child]:bg-muted @min-[36.01rem]:[&_tr>:first-child]:sticky @min-[36.01rem]:[&_tr>:first-child]:start-0 @min-[36.01rem]:[&_tr>:first-child]:z-[1] @min-[36.01rem]:[&_tr>:first-child]:bg-panel @min-[36.01rem]:[&_tr>:first-child]:shadow-[1px_0_var(--color-border)] @min-[36.01rem]:[&_tbody_tr:focus-within>:first-child]:bg-muted @min-[36.01rem]:[&_tbody_tr:hover>:first-child]:bg-muted @min-[60rem]:[&_table]:table-fixed @min-[60rem]:[&_thead_tr>:nth-child(1)]:w-[23%] @min-[60rem]:[&_thead_tr>:nth-child(2)]:w-[9%] @min-[60rem]:[&_thead_tr>:nth-child(3)]:w-[9%] @min-[60rem]:[&_thead_tr>:nth-child(4)]:w-[10%] @min-[60rem]:[&_thead_tr>:nth-child(5)]:w-[10%] @min-[60rem]:[&_thead_tr>:nth-child(6)]:w-[10%] @min-[60rem]:[&_thead_tr>:nth-child(7)]:w-[11%] @min-[60rem]:[&_thead_tr>:nth-child(8)]:w-[11%] @min-[60rem]:[&_thead_tr>:nth-child(9)]:w-[7%]">
        <AdminSection
          className="flex min-h-0 flex-1 flex-col [&>div]:min-h-0 [&>div]:flex-1"
          title={t("title")}
          total={users.data?.pagination.total}
          action={
            <>
              <InputField
                style={{ width: 240 }}
                aria-label={t("filterEmail")}
                placeholder={t("filterEmail")}
                startIcon={<IconSearch size={16} />}
                value={filters.email}
                onChange={(event) => {
                  setFilters({
                    ...filters,
                    email: event.currentTarget.value,
                  });
                }}
              />
              <MoreFilters
                order={t(`sort.${sort}`)}
                values={tierAndStatusFilters}
              >
                <SelectField
                  style={{ width: 180 }}
                  aria-label={t("order")}
                  value={sort}
                  options={adminUserSortSchema.options.map((value) => ({
                    value,
                    label: t(`sort.${value}`),
                  }))}
                  onChange={(value) => {
                    if (value) setSort(value);
                  }}
                />
                <SelectField
                  style={{ width: 160 }}
                  aria-label={overview("all")}
                  placeholder={overview("all")}
                  clearable
                  value={filters.tierId || null}
                  clearLabel={common("clear")}
                  options={
                    tiers.data?.map((tier) => ({
                      value: tier.id,
                      label: tier.name,
                    })) ?? []
                  }
                  onChange={(value) => {
                    setFilters({ ...filters, tierId: value ?? "" });
                  }}
                />
                <SelectField
                  style={{ width: 150 }}
                  aria-label={t("filterStatus")}
                  placeholder={t("allStatuses")}
                  clearable
                  value={filters.status || null}
                  clearLabel={common("clear")}
                  options={userStatusSchema.options.map((value) => ({
                    value,
                    label: t(`statuses.${value}`),
                  }))}
                  onChange={(value) => {
                    setFilters({ ...filters, status: value ?? "" });
                  }}
                />
              </MoreFilters>
            </>
          }
        >
          {!dialog && <BusinessError error={action.error} />}
          {notice && <BusinessNotice>{admin("updated")}</BusinessNotice>}

          <ActiveFilters
            values={[
              {
                id: "email",
                label: filters.email.trim(),
                clear: () => setFilters({ ...filters, email: "" }),
              },
              ...tierAndStatusFilters,
            ]}
            reset={
              Object.values(filters).some(Boolean)
                ? () => setFilters({ email: "", tierId: "", status: "" })
                : undefined
            }
          />
          <AdminTable
            fill
            query={users}
            empty={admin("emptyUsers")}
            reset={
              Object.values(filters).some(Boolean)
                ? () => {
                    setFilters({ email: "", tierId: "", status: "" });
                  }
                : undefined
            }
            centered={[1, 2, 3, 4, 5, 6, 7]}
            columns={columns}
            label={t("title")}
          >
            {rows.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                pending={action.pending}
                enabling={action.pending && enablingId === user.id}
                onSelect={(kind) => selectDialog(user, kind)}
                onEnable={() => update(user, "enable")}
              />
            ))}
          </AdminTable>
          <AdminPages
            loading={users.loading}
            pagination={users.data?.pagination}
            paging={users}
          />
        </AdminSection>
      </div>
      {showTiers && (
        <AdminTiers
          onClose={() => setShowTiers(false)}
          query={tiers}
          onChange={() => {
            setFilters((prev) => ({ ...prev, tierId: "" }));
            changed();
          }}
        />
      )}
      {dialog?.kind === "tier" && (
        <AssignTier
          user={dialog.user}
          tiers={tiers}
          onSaved={() => {
            setNotice(true);
            changed();
          }}
          onClose={() => setDialog(undefined)}
        />
      )}
      {(dialog?.kind === "delete" || dialog?.kind === "disable") && (
        <AdminConfirm
          title={t(`${dialog.kind}Title`)}
          body={t(`${dialog.kind}Body`, { email: dialog.user.email })}
          confirm={dialog.kind === "delete" ? admin("delete") : t("disable")}
          error={action.error}
          busy={action.pending}
          onClose={() => setDialog(undefined)}
          onConfirm={() =>
            update(dialog.user, dialog.kind === "delete" ? "delete" : "disable")
          }
        />
      )}
    </div>
  );
}

function UserRow({
  user,
  pending,
  enabling,
  onSelect,
  onEnable,
}: {
  user: AdminUser;
  pending: boolean;
  enabling: boolean;
  onSelect: (kind: UserDialog["kind"]) => void;
  onEnable: () => void;
}) {
  const t = useTranslations("Admin.Users");
  const shell = useTranslations("Shell");
  const locale = useLocale();
  const protectedUser = user.role === userRoleSchema.enum.admin;
  const active = user.status === statuses.active;
  return (
    <TableRow>
      <TableCell className="align-middle">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar size={34} name={user.name} aria-hidden="true" />
          <div className="min-w-0">
            <div
              className="m-0 truncate text-sm font-semibold leading-snug"
              title={user.name}
            >
              {user.name}
            </div>
            <div
              className="m-0 truncate text-xs leading-snug text-muted-foreground"
              title={user.email}
            >
              {user.email}
            </div>
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle">
        <Badge>{t(`statuses.${user.status}`)}</Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle">
        {shell(`roles.${user.role}`)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle">
        {user.quotaTier?.name ?? "—"}
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle tabular-nums">
        {formatMetric(user.usage.connectedAccounts, locale)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle tabular-nums">
        {formatBytes(user.usage.storageBytes, locale)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle tabular-nums">
        {formatMetric(user.usage.dailyPublishes, locale)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-center align-middle tabular-nums">
        {user.createdAt.slice(0, 10)}
      </TableCell>
      <TableCell className="align-middle">
        <div
          className="m-0 hidden text-xs text-muted-foreground @max-[36rem]:mb-1 @max-[36rem]:block @max-[36rem]:min-w-44 @max-[36rem]:max-w-48 @max-[36rem]:whitespace-normal @max-[36rem]:[overflow-wrap:anywhere]"
          aria-hidden="true"
        >
          {user.email}
        </div>
        <AdminRowActions
          name={`${user.name} · ${user.email}`}
          pending={pending}
          loading={enabling}
          protection={protectedUser ? t("protected") : undefined}
          actions={
            protectedUser
              ? []
              : [
                  {
                    label: t("assignTier"),
                    icon: <IconAdjustments size={16} />,
                    run: () => onSelect("tier"),
                  },
                  {
                    label: t(active ? "disable" : "enable"),
                    icon: active ? (
                      <IconBan size={16} />
                    ) : (
                      <IconUserCheck size={16} />
                    ),
                    run: active ? () => onSelect("disable") : onEnable,
                  },
                ]
          }
          onDelete={() => onSelect("delete")}
        />
      </TableCell>
    </TableRow>
  );
}
