"use client";

import { IconCheck, IconLoader2 } from "@tabler/icons-react";
import {
  type AdminSettings,
  aiModelsResultSchema,
  aiSettingsTestSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/shadcn/command";
import { Input } from "@/components/shadcn/input";
import { jsonMutation, workspaceRequest } from "@/lib/workspace-api";
import { AdminFeedback, useAdminForm } from "./admin-ui";

export function AiModelField({
  label,
  value,
  error,
  disabled,
  baseUrl,
  protocol,
  apiKey,
  onChange,
}: {
  label: string;
  value: string;
  error?: string;
  disabled?: boolean;
  baseUrl: string;
  protocol: AdminSettings["ai"]["protocol"];
  apiKey?: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("Admin.Settings");
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const syncButtonRef = useRef<HTMLButtonElement>(null);
  const sync = useAdminForm();

  function handleSync() {
    if (disabled || sync.pending) return;
    sync.submit(
      aiSettingsTestSchema,
      {
        baseUrl: baseUrl.trim() || undefined,
        protocol,
        apiKey: apiKey?.trim() ? apiKey : undefined,
      },
      async (parsed) => {
        const result = await workspaceRequest(
          "/api/admin/settings/ai/models",
          aiModelsResultSchema,
          jsonMutation("POST", parsed),
        );
        setModels(result.models);
        setOpen(true);
        return undefined;
      },
    );
  }

  function handleSelect(modelId: string) {
    onChange(modelId);
    setOpen(false);
    sync.reset();
  }

  return (
    <div className="min-w-0">
      <label htmlFor={fieldId} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          id={fieldId}
          value={value}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          onChange={(event) => {
            sync.reset();
            onChange(event.currentTarget.value);
          }}
          className="min-w-0 flex-1"
        />
        <Button
          ref={syncButtonRef}
          type="button"
          variant="outline"
          disabled={disabled || sync.pending}
          aria-busy={sync.pending}
          onClick={handleSync}
          className="shrink-0"
        >
          {sync.pending && <IconLoader2 size={14} className="animate-spin" />}
          {sync.pending ? t("syncingModels") : t("syncModels")}
        </Button>
      </div>
      {error && (
        <p className="m-0 mt-1 text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      {sync.error && (
        <div className="mt-2">
          <AdminFeedback {...sync} />
        </div>
      )}
      <CommandDialog
        open={open}
        onOpenChange={setOpen}
        title={t("modelPickerTitle")}
        description={t("modelPickerDescription")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          syncButtonRef.current?.focus();
        }}
      >
        <CommandInput placeholder={t("modelSearchPlaceholder")} />
        <CommandList className="p-1.5">
          <CommandEmpty>
            {models.length === 0 ? t("modelListEmpty") : t("modelSearchEmpty")}
          </CommandEmpty>
          {models.map((item) => {
            const selected = item === value;
            return (
              <CommandItem
                key={item}
                value={item}
                onSelect={() => handleSelect(item)}
                className="justify-between"
              >
                <span className="min-w-0 truncate">{item}</span>
                {selected && (
                  <IconCheck size={15} className="shrink-0 text-foreground" />
                )}
              </CommandItem>
            );
          })}
        </CommandList>
      </CommandDialog>
    </div>
  );
}
