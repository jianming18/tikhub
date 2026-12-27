"use client";

import {
  IconDatabase,
  IconEdit,
  IconFile,
  IconSend,
  IconStar,
  IconUsers,
} from "@tabler/icons-react";
import {
  type AdminQuotaTier,
  adminQuotaTierSchema,
  quotaTierInputSchema,
  quotaTierSchema,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";
import { NumericField } from "@/components/shadcn/admin-fields";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { InputField } from "@/components/shadcn/editor-fields";
import { FormActions } from "@/components/shadcn/form-actions";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { CheckField } from "@/components/shadcn/workspace-fields";
import { useDiscardGuard } from "@/components/workspace/use-discard-guard";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import {
  bytesToUnitValue,
  formatStorageLimit,
  unitValueToBytes,
} from "@/lib/format-bytes";
import { formatMetric } from "@/lib/overview-format";
import {
  jsonMutation,
  useWorkspaceAction,
  type useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";
import { AdminCapacityInput, type CapacityInput } from "./admin-capacity-input";
import { AdminDrawer } from "./admin-drawer";
import { AdminRowActions } from "./admin-row-actions";
import { AdminConfirm, AdminListState, useAdminForm } from "./admin-ui";

export const tiersSchema = z.array(adminQuotaTierSchema);
const countFields = ["maxAccounts", "maxDailyPublishes"] as const;
const capacityFields = ["maxStorageBytes", "maxFileSizeBytes"] as const;
const fields = [...countFields, ...capacityFields];
const icons = [IconUsers, IconSend, IconDatabase, IconFile];

export function AdminTiers({
  query,
  onClose,
  onChange,
}: {
  onClose: () => void;
  query: ReturnType<typeof useWorkspaceQuery<typeof tiersSchema>>;
  onChange: () => void;
}) {
  const t = useTranslations("Admin.Tiers");
  const labels = useTranslations("AdminInsights.usersOverview");
  const admin = useTranslations("Admin");
  const locale = useLocale();
  const [editor, setEditor] = useState<AdminQuotaTier | "new">();
  const [remove, setRemove] = useState<AdminQuotaTier>();
  const [saved, setSaved] = useState(false);
  const action = useWorkspaceAction();
  const tiers = query.data ?? [];

  function changed() {
    setEditor(undefined);
    setRemove(undefined);
    setSaved(true);
    onChange();
  }

  const nested = !!editor || !!remove;
  return (
    <AdminDrawer nested={nested} onClose={onClose} title={t("title")}>
      <div className="flex min-w-0 flex-col gap-4">
        <div>
          <Button
            size="sm"
            onClick={() => {
              setSaved(false);
              setEditor("new");
            }}
          >
            {t("add")}
          </Button>
        </div>
        <AdminListState {...query} empty={query.data?.length === 0} />
        {!remove && <BusinessError error={action.error} />}
        {saved && <BusinessNotice>{admin("updated")}</BusinessNotice>}
        {tiers.length > 0 && (
          <div className="flex flex-col gap-3">
            {tiers.map((tier) => {
              const protection = tier.isDefault
                ? "defaultProtected"
                : tier.assignedUsers > 0
                  ? "inUse"
                  : null;
              return (
                <article
                  key={tier.id}
                  data-default={tier.isDefault || undefined}
                  className="rounded-lg border border-solid border-border bg-panel p-4 tabular-nums [overflow-wrap:anywhere] data-[default]:border-primary/40 data-[default]:bg-selected"
                >
                  <div className="flex min-w-0 items-center justify-between gap-2 pb-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h4 className="m-0 text-sm font-semibold text-foreground">
                        {tier.name}
                      </h4>
                      {tier.isDefault && (
                        <Badge title={t("default")}>{labels("default")}</Badge>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {labels("assignedUsers", {
                          count: formatMetric(tier.assignedUsers, locale),
                        })}
                      </span>
                      <AdminRowActions
                        name={tier.name}
                        pending={action.pending}
                        protection={protection ? t(protection) : undefined}
                        actions={[
                          {
                            label: admin("edit"),
                            icon: <IconEdit size={16} />,
                            run: () => {
                              setSaved(false);
                              setEditor(tier);
                            },
                          },
                          ...(tier.isDefault
                            ? []
                            : [
                                {
                                  label: t("makeDefault"),
                                  icon: <IconStar size={16} />,
                                  run: () => {
                                    void action.run(async () => {
                                      await workspaceRequest(
                                        `/api/admin/quota-tiers/${tier.id}`,
                                        quotaTierSchema,
                                        jsonMutation("PATCH", {
                                          isDefault: true,
                                        }),
                                      );
                                      changed();
                                    });
                                  },
                                },
                              ]),
                        ]}
                        onDelete={() => {
                          action.clear();
                          setSaved(false);
                          setRemove(tier);
                        }}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 border-t border-solid border-border pt-3 max-[26rem]:grid-cols-1">
                    {fields.map((key, i) => {
                      const Icon = icons[i];
                      return (
                        <div
                          key={key}
                          className="flex min-w-0 items-center justify-between gap-2 text-xs text-muted-foreground"
                        >
                          <span className="flex min-w-0 items-center gap-1.5 font-medium">
                            <Icon size={14} className="shrink-0" />
                            <span className="truncate">{labels(key)}</span>
                          </span>
                          <strong className="shrink-0 font-semibold text-foreground">
                            {key === "maxStorageBytes" ||
                            key === "maxFileSizeBytes"
                              ? formatStorageLimit(tier[key], locale)
                              : formatMetric(tier[key], locale)}
                          </strong>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {editor && (
          <TierEditor
            tier={editor === "new" ? undefined : editor}
            onClose={() => setEditor(undefined)}
            onSaved={changed}
          />
        )}
        {remove && (
          <AdminConfirm
            title={t("deleteTitle")}
            body={t("deleteBody", { name: remove.name })}
            confirm={admin("delete")}
            error={action.error}
            busy={action.pending}
            onClose={() => setRemove(undefined)}
            onConfirm={() => {
              void action.run(async () => {
                await workspaceRequest(
                  `/api/admin/quota-tiers/${remove.id}`,
                  z.null(),
                  { method: "DELETE" },
                );
                changed();
              });
            }}
          />
        )}
      </div>
    </AdminDrawer>
  );
}

function TierEditor({
  tier,
  onClose,
  onSaved,
}: {
  tier?: AdminQuotaTier;
  onClose: () => void;
  onSaved: () => void;
}) {
  useOverlayFocus();
  const t = useTranslations("Admin.Tiers");
  const common = useTranslations("Business");
  const form = useAdminForm();
  const focusInvalidField = useInvalidFieldFocus();
  const [name, setName] = useState(tier?.name ?? "");
  const [limits, setLimits] = useState<
    Record<(typeof countFields)[number], number | string>
  >({
    maxAccounts: tier?.maxAccounts ?? "",
    maxDailyPublishes: tier?.maxDailyPublishes ?? "",
  });
  const [capacities, setCapacities] = useState<
    Record<(typeof capacityFields)[number], CapacityInput>
  >({
    maxStorageBytes: tier
      ? bytesToUnitValue(tier.maxStorageBytes)
      : { value: "", unit: "GB" },
    maxFileSizeBytes: tier
      ? bytesToUnitValue(tier.maxFileSizeBytes)
      : { value: "", unit: "MB" },
  });
  const [isDefault, setDefault] = useState(tier?.isDefault ?? false);
  const snapshot = JSON.stringify([name, limits, capacities, isDefault]);
  const [initial] = useState(snapshot);
  const guard = useDiscardGuard(
    t(tier ? "editTitle" : "add"),
    snapshot !== initial,
    form.pending,
  );
  const [submitted, setSubmitted] = useState(false);
  const storage = capacities.maxStorageBytes;
  const file = capacities.maxFileSizeBytes;
  const maxStorageBytes = unitValueToBytes(Number(storage.value), storage.unit);
  const maxFileSizeBytes = unitValueToBytes(Number(file.value), file.unit);
  const input = {
    name,
    ...limits,
    maxStorageBytes,
    maxFileSizeBytes,
    isDefault,
  };
  const parsed = quotaTierInputSchema.safeParse(input);
  function fieldError(key: keyof typeof input) {
    if (!submitted || parsed.success) return;
    const issue = parsed.error.issues.find((issue) => issue.path[0] === key);
    if (!issue) return;
    if (key === "name")
      return t(issue.code === "too_big" ? "longName" : "missingName");
    if (key === "maxAccounts" || key === "maxDailyPublishes")
      return t("invalidCount");
    if (issue.code === "custom") return t("fileExceedsStorage");
    return t(
      issue.code === "too_small" ? "positiveCapacity" : "capacityTooLarge",
    );
  }

  return (
    <OverlayPanel
      closeLabel={common("close")}
      showCloseButton={!form.pending}
      open
      title={t(tier ? "editTitle" : "add")}
      dismissOnEscape={!guard.confirming}
      dismissOnOutside={!guard.confirming}
      onClose={() => guard.request(onClose)}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (form.pending) return;
          if (!parsed.success) {
            focusInvalidField(event.currentTarget);
            form.clear();
            return;
          }
          form.submit(quotaTierInputSchema, input, async (input) => {
            await workspaceRequest(
              tier
                ? `/api/admin/quota-tiers/${tier.id}`
                : "/api/admin/quota-tiers",
              quotaTierSchema,
              jsonMutation(tier ? "PATCH" : "POST", input),
            );
            onSaved();
            return undefined;
          });
        }}
      >
        <fieldset
          className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0"
          disabled={form.pending}
        >
          <InputField
            label={t("name")}
            error={fieldError("name")}
            required
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
          />
          <div
            className="grid min-w-0 grid-cols-2 items-start gap-4 data-[columns=3]:grid-cols-3 data-[columns=numbers]:grid-cols-3 data-[columns=4]:grid-cols-4"
            data-columns="2"
          >
            {countFields.map((key) => (
              <NumericField
                key={key}
                label={t(key)}
                error={fieldError(key)}
                min={0}
                required
                value={limits[key]}
                onChange={(value) =>
                  setLimits((current) => ({ ...current, [key]: value }))
                }
              />
            ))}
          </div>
          {capacityFields.map((key) => (
            <AdminCapacityInput
              key={key}
              label={t(key)}
              required
              value={capacities[key]}
              onChange={(value) =>
                setCapacities((current) => ({ ...current, [key]: value }))
              }
              error={fieldError(key)}
            />
          ))}
          <CheckField
            label={t("default")}
            checked={isDefault}
            disabled={tier?.isDefault}
            onCheckedChange={setDefault}
          />
          <BusinessError error={form.error} />
          <FormActions>
            <Button
              aria-busy={form.pending}
              disabled={!!form.pending}
              type="submit"
            >
              {common("save")}
            </Button>
          </FormActions>
        </fieldset>
      </form>
      {guard.dialog}
    </OverlayPanel>
  );
}
