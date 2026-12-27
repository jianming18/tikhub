"use client";

import { type AdminUser, adminUserUpdateSchema } from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { z } from "zod";
import type { tiersSchema } from "@/components/admin/admin-tiers";
import { useAdminForm } from "@/components/admin/admin-ui";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { FormActions } from "@/components/shadcn/form-actions";
import {
  RadioGroupItem,
  RadioGroupRoot,
} from "@/components/shadcn/radio-group";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import {
  BusinessError,
  BusinessLoading,
} from "@/components/workspace/workspace-ui";
import { formatStorageLimit } from "@/lib/format-bytes";
import { formatMetric } from "@/lib/overview-format";
import {
  jsonMutation,
  type useWorkspaceQuery,
  workspaceRequest,
} from "@/lib/workspace-api";

export function AssignTier({
  user,
  tiers,
  onClose,
  onSaved,
}: {
  user: AdminUser;
  tiers: ReturnType<typeof useWorkspaceQuery<typeof tiersSchema>>;
  onClose: () => void;
  onSaved: () => void;
}) {
  useOverlayFocus();
  const t = useTranslations("Admin.Users");
  const labels = useTranslations("AdminInsights.usersOverview");
  const common = useTranslations("Business");
  const locale = useLocale();
  const form = useAdminForm();
  const [tierId, setTierId] = useState<string | null>(user.tierId);
  const items = tiers.data ?? [];
  const labelId = useId();
  return (
    <OverlayPanel
      closeLabel={common("close")}
      open
      title={t("assignTier")}
      onClose={() => {
        if (!form.pending) onClose();
      }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.submit(adminUserUpdateSchema, { tierId }, async (input) => {
            await workspaceRequest(
              `/api/admin/users/${encodeURIComponent(user.id)}`,
              z.null(),
              jsonMutation("PATCH", input),
            );
            onSaved();
            return undefined;
          });
        }}
      >
        <div className="flex min-w-0 flex-col gap-4">
          <div className="m-0 text-sm" style={{ overflowWrap: "anywhere" }}>
            {user.email}
          </div>
          <BusinessError error={tiers.error} />
          {!tiers.data && tiers.loading && <BusinessLoading />}
          {items.length > 0 && (
            <div className="min-w-0">
              <span
                id={labelId}
                className="mb-2 block text-sm font-medium text-foreground"
              >
                {t("columns.tier")}
              </span>
              <RadioGroupRoot
                aria-labelledby={labelId}
                value={tierId ?? ""}
                disabled={!!form.pending}
                onValueChange={setTierId}
                className="scrollbar-none flex max-h-80 flex-col gap-2 overflow-y-auto overscroll-contain pr-0.5"
              >
                {items.map((tier) => {
                  const selected = tierId === tier.id;
                  const itemId = `${labelId}-${tier.id}`;
                  return (
                    <label
                      key={tier.id}
                      htmlFor={itemId}
                      data-selected={selected || undefined}
                      className="flex cursor-pointer flex-col gap-2 rounded-lg border border-solid border-border bg-panel p-3 transition-colors hover:bg-muted has-[button:focus-visible]:outline-2 has-[button:focus-visible]:outline-offset-2 has-[button:focus-visible]:outline-focus data-[selected]:border-primary data-[selected]:bg-selected"
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {tier.name}
                          </span>
                          {tier.isDefault && <Badge>{labels("default")}</Badge>}
                        </div>
                        <RadioGroupItem id={itemId} value={tier.id} />
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums max-[24rem]:grid-cols-1">
                        <span>
                          {labels("maxAccounts")}：
                          <strong className="font-medium text-foreground">
                            {formatMetric(tier.maxAccounts, locale)}
                          </strong>
                        </span>
                        <span>
                          {labels("maxDailyPublishes")}：
                          <strong className="font-medium text-foreground">
                            {formatMetric(tier.maxDailyPublishes, locale)}
                          </strong>
                        </span>
                        <span>
                          {labels("maxStorageBytes")}：
                          <strong className="font-medium text-foreground">
                            {formatStorageLimit(tier.maxStorageBytes, locale)}
                          </strong>
                        </span>
                        <span>
                          {labels("maxFileSizeBytes")}：
                          <strong className="font-medium text-foreground">
                            {formatStorageLimit(tier.maxFileSizeBytes, locale)}
                          </strong>
                        </span>
                      </div>
                    </label>
                  );
                })}
              </RadioGroupRoot>
            </div>
          )}
          <BusinessError error={form.error} />
          <FormActions>
            <Button
              aria-busy={form.pending}
              disabled={
                !tiers.data ||
                !tierId ||
                tierId === user.tierId ||
                !!form.pending
              }
              type="submit"
            >
              {common("save")}
            </Button>
          </FormActions>
        </div>
      </form>
    </OverlayPanel>
  );
}
