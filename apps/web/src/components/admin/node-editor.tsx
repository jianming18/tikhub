"use client";

import {
  type AdminStorageNode,
  adminStorageNodeSchema,
  ERROR_CODES,
  storageNodeInputSchema,
  storageNodeStatusSchema,
  storagePreflightResultSchema,
  storagePreflightSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import {
  InputField,
  PasswordField,
  SelectField,
} from "@/components/shadcn/editor-fields";
import { FormActions } from "@/components/shadcn/form-actions";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import { useOverlayFocus } from "@/components/shadcn/use-overlay-focus";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { useDiscardGuard } from "@/components/workspace/use-discard-guard";
import {
  BusinessError,
  BusinessNotice,
} from "@/components/workspace/workspace-ui";
import { fetchApi } from "@/lib/api-fetch";
import { nodeCapacityBytes, nodeCapacityInput } from "@/lib/format-bytes";
import {
  jsonMutation,
  useWorkspaceAction,
  WorkspaceRequestError,
  workspaceRequest,
} from "@/lib/workspace-api";
import { AdminCapacityInput, type CapacityInput } from "./admin-capacity-input";
import { useAdminForm } from "./admin-ui";
import { accountInput, parseR2Input } from "./r2-input";

export function NodeEditor({
  node,
  nodes,
  onClose,
  onSaved,
}: {
  node?: AdminStorageNode;
  nodes: AdminStorageNode[];
  onClose: () => void;
  onSaved: () => void;
}) {
  useOverlayFocus();
  const t = useTranslations("Admin.Storage");
  const admin = useTranslations("Admin");
  const common = useTranslations("Business");
  const form = useAdminForm();
  const test = useWorkspaceAction();
  const [tested, setTested] = useState<string>();
  const [capacity, setCapacity] = useState<CapacityInput>(
    node?.capacityLimitBytes
      ? nodeCapacityInput(node.capacityLimitBytes)
      : { value: 0, unit: "GB" },
  );
  const [values, setValues] = useState({
    name: node?.name ?? "",
    accountId: node?.accountId ?? "",
    analyticsToken: "",
    bucket: node?.bucket ?? "",

    status: node?.status ?? storageNodeStatusSchema.enum.active,
    accessKeyId: "",
    secretAccessKey: "",
  });
  const [alternative, setAlternative] = useState("");
  const [report, setReport] =
    useState<z.infer<typeof storagePreflightResultSchema>>();
  const [pasteError, setPasteError] = useState(false);
  const snapshot = JSON.stringify([values, capacity, alternative]);
  const [initial] = useState(snapshot);
  const guard = useDiscardGuard(
    t(node ? "editTitle" : "add"),
    snapshot !== initial,
    form.pending || test.pending,
  );
  const [submitted, setSubmitted] = useState(false);
  const focusInvalid = useInvalidFieldFocus();
  const capacityBytes = nodeCapacityBytes(capacity.value, capacity.unit);
  const input = {
    ...values,
    name: values.name.trim() || values.bucket.trim(),
    analyticsToken: values.analyticsToken.trim() || undefined,
    capacityLimitBytes: capacityBytes,
    accessKeyId: values.accessKeyId.trim() || undefined,
    secretAccessKey: values.secretAccessKey.trim() || undefined,
  };
  const newLocation =
    !node ||
    values.accountId !== node.accountId ||
    values.bucket !== node.bucket;
  const needsKeys =
    newLocation ||
    !node?.hasCredentials ||
    Boolean(values.accessKeyId || values.secretAccessKey);
  const duplicate = nodes.some(
    (row) => row.id !== node?.id && row.accountId === values.accountId.trim(),
  );
  const fullKeys = Boolean(
    values.accessKeyId && values.secretAccessKey && values.analyticsToken,
  );
  const wantsCheck = newLocation || fullKeys;
  const ready =
    report?.storage &&
    report.analytics &&
    report.cors !== "incomplete" &&
    !!report.period;
  function showReport(result: z.infer<typeof storagePreflightResultSchema>) {
    setReport(result);
  }
  function inspect(formElement?: HTMLFormElement) {
    setSubmitted(true);
    const credentials = {
      accountId: values.accountId,
      bucket: values.bucket,
      accessKeyId: values.accessKeyId,
      secretAccessKey: values.secretAccessKey,
      analyticsToken: values.analyticsToken,
    };
    if (duplicate || !storagePreflightSchema.safeParse(credentials).success) {
      if (formElement) focusInvalid(formElement);
      return;
    }
    void test.run(async () => {
      setReport(undefined);
      const query = (analyticsToken: string) =>
        workspaceRequest(
          "/api/admin/storage-nodes/preflight",
          storagePreflightResultSchema,
          jsonMutation("POST", { ...credentials, analyticsToken }),
        );
      let result = await query(credentials.analyticsToken);
      if (alternative && (!result.analytics || !result.period)) {
        const second = await query(alternative);
        if (second.analytics && (!result.analytics || second.period)) {
          setValues({ ...values, analyticsToken: alternative });
          setAlternative(credentials.analyticsToken);
          result = second;
        }
      }
      showReport(result);
    });
  }
  const invalid = (field: keyof typeof input) =>
    (field === "accountId" && duplicate) ||
    (field === "analyticsToken" &&
      newLocation &&
      !values.analyticsToken.trim()) ||
    (needsKeys &&
      (field === "accessKeyId" || field === "secretAccessKey") &&
      !values[field].trim()) ||
    !storageNodeInputSchema.shape[field].safeParse(input[field]).success;
  const fieldError = (field: keyof typeof input) =>
    submitted && invalid(field)
      ? field === "accountId" && duplicate
        ? t("duplicate")
        : common("errors.VALIDATION_ERROR")
      : undefined;

  return (
    <OverlayPanel
      sheet
      size="lg"
      closeLabel={common("close")}
      showCloseButton={!(form.pending || test.pending)}
      open
      title={t(node ? "editTitle" : "add")}
      dismissOnEscape={!guard.confirming}
      dismissOnOutside={!guard.confirming}
      onClose={() => guard.request(onClose)}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (form.pending || test.pending) return;
          if (wantsCheck && !ready) {
            inspect(event.currentTarget);
            return;
          }
          if (storageNodeInputSchema.keyof().options.some(invalid)) {
            focusInvalid(event.currentTarget);
            form.reset();
            return;
          }
          form.submit(storageNodeInputSchema, input, async (input) => {
            const result = await fetchApi(
              node
                ? `/api/admin/storage-nodes/${node.id}`
                : "/api/admin/storage-nodes",
              adminStorageNodeSchema,
              jsonMutation(node ? "PATCH" : "POST", input),
            );
            if (!result.ok) {
              if (
                result.error.code === ERROR_CODES.STORAGE_NODE_UNAVAILABLE &&
                "details" in result.error
              ) {
                const check = storagePreflightResultSchema.safeParse(
                  result.error.details,
                );
                if (check.success) {
                  showReport(check.data);
                  return undefined;
                }
              }
              throw new WorkspaceRequestError(result.error.code);
            }
            onSaved();
            return undefined;
          });
        }}
      >
        <fieldset
          onChange={() => {
            setTested(undefined);
          }}
          className="m-0 grid min-w-0 grid-cols-1 gap-3 border-0 p-0"
          disabled={form.pending || test.pending}
        >
          <div className="flex min-w-0 flex-col gap-2">
            <div className="m-0 text-sm">{t("setupHelp")}</div>
            <InputField
              label={t("paste")}
              placeholder={t("pasteHint")}
              autoComplete="off"
              value=""
              onChange={() => {}}
              error={pasteError ? t("pasteError") : undefined}
              onPaste={(event) => {
                event.preventDefault();
                const parsed = parseR2Input(
                  event.clipboardData.getData("text"),
                );
                setPasteError(!parsed);
                if (!parsed) return;
                const { tokens, ...keys } = parsed;
                setValues({
                  ...values,
                  ...keys,
                  analyticsToken: tokens[0] ?? "",
                });
                setAlternative(tokens[1] ?? "");
                setReport(undefined);
                setTested(undefined);
                setSubmitted(false);
              }}
            />
          </div>
          <InputField
            label={t("fields.bucket")}
            required
            error={fieldError("bucket")}
            value={values.bucket}
            onChange={(event) => {
              setReport(undefined);
              setValues({ ...values, bucket: event.currentTarget.value });
            }}
          />
          <div className="min-w-0 space-y-2 border-t border-solid border-border pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h4 className="m-0 text-xs font-medium text-muted-foreground">
                {t("credentials")}
              </h4>
              {values.accountId && values.accountId.length === 32 && (
                <span className="text-xs text-muted-foreground">
                  {t("accountSummary", { suffix: values.accountId.slice(-6) })}
                </span>
              )}
            </div>
            <div
              className="grid min-w-0 grid-cols-2 items-start gap-4 data-[columns=3]:grid-cols-3 data-[columns=numbers]:grid-cols-3 data-[columns=4]:grid-cols-4"
              data-columns="2"
            >
              <InputField
                label={t("fields.accountId")}
                description={t("endpointHint")}
                required
                style={{ gridColumn: "1 / -1" }}
                error={fieldError("accountId")}
                value={values.accountId}
                onChange={(event) => {
                  setReport(undefined);
                  setAlternative("");
                  setValues({
                    ...values,
                    accountId: accountInput(event.currentTarget.value),
                  });
                }}
              />
              {(
                ["accessKeyId", "secretAccessKey", "analyticsToken"] as const
              ).map((field) => (
                <PasswordField
                  style={{ gridColumn: "1 / -1" }}
                  key={field}
                  label={t(`fields.${field}`)}
                  error={fieldError(field)}
                  value={values[field]}
                  required={newLocation || !node?.hasCredentials}
                  placeholder={
                    node?.hasCredentials ? admin("secretSet") : undefined
                  }
                  autoComplete="new-password"
                  toggleLabel={admin("toggleSecret")}
                  onChange={(event) => {
                    setReport(undefined);
                    if (field === "analyticsToken") setAlternative("");
                    setValues({
                      ...values,
                      [field]: event.currentTarget.value,
                    });
                  }}
                />
              ))}
            </div>
          </div>
          <div className="min-w-0 space-y-2 border-t border-solid border-border pt-3">
            <h4 className="m-0 text-xs font-medium text-muted-foreground">
              {t("advanced")}
            </h4>
            <div
              className="grid min-w-0 grid-cols-2 items-start gap-4 data-[columns=3]:grid-cols-3 data-[columns=numbers]:grid-cols-3 data-[columns=4]:grid-cols-4"
              data-columns="2"
            >
              <InputField
                label={t("fields.name")}
                value={values.name}
                placeholder={values.bucket}
                error={fieldError("name")}
                onChange={(event) =>
                  setValues({ ...values, name: event.currentTarget.value })
                }
              />
              <SelectField
                label={t("columns.state")}
                value={values.status}
                options={storageNodeStatusSchema.options.map((value) => ({
                  value,
                  label: t(`nodeStatuses.${value}`),
                }))}
                onChange={(value) => {
                  const state = storageNodeStatusSchema.safeParse(value);
                  if (state.success)
                    setValues({ ...values, status: state.data });
                }}
              />
              <div className="m-0 text-xs text-muted-foreground">
                {t("statusHelp")}
              </div>
              <AdminCapacityInput
                label={t("capacityLimit")}
                description={t("capacityHint")}
                error={fieldError("capacityLimitBytes")}
                value={capacity}
                onChange={setCapacity}
              />
            </div>
          </div>
          {node?.hasCredentials && (
            <div className="m-0 text-xs text-muted-foreground">
              {admin("keepSecret")}
            </div>
          )}
          {report && (
            <div className="flex min-w-0 flex-col gap-[4px]" role="status">
              <div className="m-0 text-sm">
                {node &&
                (report.issue ||
                  !report.storage ||
                  report.cors === "incomplete")
                  ? `${t("unchanged")} `
                  : ""}
                {checkLabel(report, t)}
              </div>
              {report.storage && (
                <div className="m-0 text-sm">{t(`cors.${report.cors}`)}</div>
              )}
              {report.period && (
                <div className="m-0 text-sm">
                  {t("cycle", {
                    start: report.period.periodStart,
                    end: report.period.periodEnd,
                  })}
                </div>
              )}
            </div>
          )}
          <BusinessError error={form.error} />
          <BusinessError error={test.error} />
          {tested && <BusinessNotice>{tested}</BusinessNotice>}
          <FormActions>
            <Button
              aria-busy={form.pending}
              disabled={
                test.pending ||
                (wantsCheck && !!report && !ready) ||
                !!form.pending
              }
              type="submit"
            >
              {wantsCheck && !report ? t("inspect") : common("save")}
            </Button>
            {((report && wantsCheck) ||
              (!newLocation &&
                values.analyticsToken &&
                values.secretAccessKey &&
                values.accessKeyId)) && (
              <Button
                variant="outline"
                aria-busy={test.pending}
                disabled={!!test.pending}
                type="button"
                onClick={() => inspect()}
              >
                {t("recheck")}
              </Button>
            )}
            {node && (
              <Button
                variant="outline"
                aria-busy={test.pending}
                disabled={form.pending || !!test.pending}
                className="px-2"
                onClick={() =>
                  void test.run(async () => {
                    setTested(undefined);
                    setTested(savedCheckLabel(await testSavedNode(node.id), t));
                  })
                }
              >
                {t("testSaved")}
              </Button>
            )}
          </FormActions>
        </fieldset>
      </form>
      {guard.dialog}
    </OverlayPanel>
  );
}

function checkLabel(
  result: z.infer<typeof storagePreflightResultSchema>,
  t: ReturnType<typeof useTranslations<"Admin.Storage">>,
) {
  if (result.issue === "permission" || (!result.issue && !result.analytics))
    return t("analyticsFix");
  if (result.issue === "bucket" || (!result.issue && !result.storage))
    return t("storageFix");
  if (result.issue === "billing" || result.issue === "period")
    return t("manualHelp");
  if (result.issue) return t(`diagnostic.${result.issue}`);
  return t("check", {
    storage: t(result.storage ? "pass" : "fail"),
    analytics: t(result.analytics ? "pass" : "fail"),
  });
}
export function savedCheckLabel(
  result: z.infer<typeof storagePreflightResultSchema>,
  t: ReturnType<typeof useTranslations<"Admin.Storage">>,
) {
  return [
    checkLabel(result, t),
    result.storage ? t(`cors.${result.cors}`) : "",
    result.period
      ? t("cycle", {
          start: result.period.periodStart,
          end: result.period.periodEnd,
        })
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function testSavedNode(id: string) {
  return workspaceRequest(
    `/api/admin/storage-nodes/${id}/test`,
    storagePreflightResultSchema,
    {
      method: "POST",
    },
  );
}
