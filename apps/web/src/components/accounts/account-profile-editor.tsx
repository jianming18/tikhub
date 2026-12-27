"use client";

import { IconLoader } from "@tabler/icons-react";
import {
  type AccountProfile,
  accountProfilePatchSchema,
  accountProfileResultSchema,
  ERROR_CODES,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useLayoutEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { useInvalidFieldFocus } from "@/components/shadcn/use-invalid-field-focus";
import {
  ChoiceField,
  NotesField,
  TextField,
} from "@/components/shadcn/workspace-fields";
import { BusinessError } from "@/components/workspace/workspace-ui";
import {
  jsonMutation,
  useWorkspaceAction,
  workspaceRequest,
} from "@/lib/workspace-api";

export function AccountProfileEditor({
  id,
  profile,
  groups,
  onStatus,
  onSaved,
}: {
  id: string;
  profile: AccountProfile;
  groups: { label: string; value: string }[];
  onStatus: (status: { dirty: boolean; pending: boolean }) => void;
  onSaved: () => void;
}) {
  const t = useTranslations("Governance");
  const action = useWorkspaceAction();
  const [groupId, setGroupId] = useState(profile.groupId);
  const [alias, setAlias] = useState(profile.alias ?? "");
  const [notes, setNotes] = useState(profile.notes ?? "");
  const [submitted, setSubmitted] = useState(false);
  const focusInvalid = useInvalidFieldFocus();
  const draft = {
    groupId,
    alias: alias.trim() ? alias : null,
    notes: notes || null,
  };
  const snapshot = JSON.stringify(draft);
  const [initial] = useState(snapshot);
  const dirty = snapshot !== initial;
  useLayoutEffect(() => {
    onStatus({ dirty, pending: action.pending });
  }, [dirty, action.pending, onStatus]);
  const parsed = accountProfilePatchSchema.safeParse(draft);
  const issues = submitted ? parsed.error?.issues : undefined;
  const invalidField = issues?.[0]?.path[0];
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!parsed.success) {
          focusInvalid(event.currentTarget);
          return;
        }
        void action.run(async () => {
          await workspaceRequest(
            `/api/accounts/${encodeURIComponent(id)}/profile`,
            accountProfileResultSchema,
            jsonMutation("PATCH", parsed.data),
          );
          onSaved();
        });
      }}
    >
      <div className="gap-3 flex min-w-0 flex-col">
        <ChoiceField
          label={t("group")}
          options={groups}
          value={groupId}
          clearable={true}
          searchable={true}
          onChange={setGroupId}
        />
        <TextField
          aria-invalid={invalidField === "alias"}
          label={t("alias")}
          value={alias}
          maxLength={100}
          onChange={(event) => setAlias(event.currentTarget.value)}
        />
        <NotesField
          label={t("notes")}
          value={notes}
          maxLength={2000}
          onChange={(event) => setNotes(event.currentTarget.value)}
        />
        <BusinessError
          error={issues ? ERROR_CODES.VALIDATION_ERROR : action.error}
        />
        <div className="flex justify-end gap-2">
          <Button
            disabled={action.pending}
            aria-busy={action.pending}
            type="submit"
          >
            {action.pending && (
              <IconLoader
                aria-hidden
                size={14}
                className="motion-safe:animate-spin"
              />
            )}
            {t("save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
