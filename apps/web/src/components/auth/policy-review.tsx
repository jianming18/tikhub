"use client";

import {
  authSuccessSchema,
  disconnectResultSchema,
  ERROR_CODES,
  legalVersions,
  type ProfileUser,
  platformSchema,
  policyConsentSchema,
  type SocialAccount,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { z } from "zod";
import { DeleteAccount } from "@/components/settings/account-security";
import { Button } from "@/components/shadcn/button";
import { Separator } from "@/components/shadcn/separator";
import {
  BusinessError,
  WorkspaceConfirm,
} from "@/components/workspace/workspace-ui";
import { jsonPost } from "@/lib/api-fetch";
import { useWorkspaceAction, workspaceRequest } from "@/lib/workspace-api";
import { PolicyConsent } from "./auth-form";

type Connection = Pick<
  SocialAccount,
  "id" | "platform" | "displayName" | "username"
>;

export function PolicyReview({
  user,
  connections,
}: {
  user: ProfileUser;
  connections: Connection[];
}) {
  const t = useTranslations("Auth.review");
  const shell = useTranslations("Shell");
  const action = useWorkspaceAction();
  const [checked, setChecked] = useState(false);
  function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = policyConsentSchema.safeParse({
      acceptedPolicies: new FormData(event.currentTarget).has(
        "acceptedPolicies",
      ),
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    });
    if (!input.success) return;
    void action.run(async () => {
      await workspaceRequest(
        "/api/settings/policies",
        z.null(),
        jsonPost(input.data),
      );
      window.location.reload();
    });
  }
  return (
    <div className="flex min-w-0 flex-col gap-6 wrap-anywhere">
      <div className="flex min-w-0 flex-col gap-2">
        <h1 className="m-0 font-bold text-2xl">{t("title")}</h1>
        <p className="m-0 text-sm font-semibold">
          {t("versions", legalVersions)}
        </p>
        <p className="m-0 text-muted-foreground text-sm">{t("description")}</p>
      </div>
      <form onSubmit={accept}>
        <div className="flex min-w-0 flex-col gap-4">
          <PolicyConsent
            disabled={action.pending}
            onChange={(value) => {
              setChecked(value);
              action.clear();
            }}
          />
          {action.error === ERROR_CODES.VALIDATION_ERROR ? (
            <div role="alert" className="text-sm text-destructive">
              {t("refresh")}
            </div>
          ) : (
            <BusinessError error={action.error} />
          )}
          <Button
            type="submit"
            aria-busy={action.pending}
            disabled={!checked || action.pending}
          >
            {t("accept")}
          </Button>
        </div>
      </form>
      <Separator />
      <p className="m-0 text-sm">{t("consequences")}</p>
      <div className="space-y-3">
        <div className="text-sm font-semibold">{t("options")}</div>
        <div className="flex min-w-0 flex-col gap-4">
          <Connections initial={connections} />
          <DeleteAccount profile={{ user }} />
        </div>
      </div>
      <Button
        disabled={action.pending}
        onClick={() =>
          void action.run(async () => {
            await workspaceRequest(
              "/api/auth/sign-out",
              authSuccessSchema,
              jsonPost({}),
            );
            window.location.replace("/login");
          })
        }
        variant="outline"
      >
        {shell("signOut")}
      </Button>
    </div>
  );
}

function Connections({ initial }: { initial: Connection[] }) {
  const t = useTranslations("Accounts");
  const common = useTranslations("Business");
  const [accounts, setAccounts] = useState(initial);
  const [target, setTarget] = useState<Connection>();
  const [pending, setPending] = useState<boolean>();
  const action = useWorkspaceAction();
  function label(account: Connection) {
    return `${common(`platforms.${account.platform}`)} · ${account.displayName} (@${account.username})`;
  }
  async function disconnect(account: Connection) {
    const result = await workspaceRequest(
      `/api/accounts/${encodeURIComponent(account.id)}`,
      disconnectResultSchema,
      { method: "DELETE" },
    );
    setPending((previous) => previous || result.googleRevocationPending);
    setAccounts((list) => list.filter((item) => item.id !== account.id));
    setTarget(undefined);
  }
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {pending !== undefined && (
        <div role="status" className="text-sm text-muted-foreground">
          {t(pending ? "revocationPending" : "removed")}
        </div>
      )}
      {!accounts.length && (
        <p className="m-0 text-muted-foreground text-sm">{t("empty")}</p>
      )}
      {accounts.map((account) => (
        <div
          key={account.id}
          className="flex min-w-0 items-center flex-wrap gap-4 justify-between"
        >
          <p className="m-0 text-sm">{label(account)}</p>
          <Button
            onClick={() => {
              action.clear();
              setTarget(account);
            }}
            variant="outline"
          >
            {t("unlink")}
          </Button>
        </div>
      ))}
      {target && (
        <WorkspaceConfirm
          title={t("unlinkTitle")}
          confirm={t("unlink")}
          body={[
            t("unlinkBody", { name: label(target) }),
            target.platform === platformSchema.enum.youtube
              ? t("youtubeRevocation")
              : "",
          ].join(" ")}
          busy={action.pending}
          error={action.error}
          onClose={() => setTarget(undefined)}
          onConfirm={() => void action.run(() => disconnect(target))}
        />
      )}
    </div>
  );
}
